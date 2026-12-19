const { WebSocketServer } = require("ws");
const crypto = require("crypto");
const { verifyAuthToken } = require("../middleware/codingAuthMiddleware");

const HEARTBEAT_INTERVAL_MS = 25000;
const STALE_CONNECTION_MS = 70000;
const DEFAULT_SNAPSHOT_INTERVAL_MS = 5000;

function normalizeCode(code) {
  return String(code || "").trim().toUpperCase();
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function makeStreamKey(examCode, email) {
  const c = normalizeCode(examCode);
  const e = normalizeEmail(email);
  return c && e ? `${c}:${e}` : "";
}

function safeJsonSend(ws, payload) {
  if (!ws || ws.readyState !== 1) return false;
  try {
    ws.send(JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

class ProctorStreamHub {
  constructor() {
    this.wss = null;
    this.students = new Map(); // streamKey -> student record
    this.admins = new Map(); // viewerId -> admin record
    this.heartbeatTimer = null;
  }

  attach(httpServer) {
    if (this.wss) return this.wss;

    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: 1024 * 1024, // 1 MB hard cap per signaling/snapshot message
    });

    httpServer.on("upgrade", (req, socket, head) => {
      try {
        const urlPath = String(req.url || "").split("?")[0];
        if (urlPath !== "/ws/proctor") {
          socket.destroy();
          return;
        }
        this.wss.handleUpgrade(req, socket, head, (ws) => {
          this.wss.emit("connection", ws, req);
        });
      } catch {
        try {
          socket.destroy();
        } catch {}
      }
    });

    this.wss.on("connection", (ws) => {
      ws.isAlive = true;
      ws.lastSeenAt = Date.now();
      ws.meta = { role: "unregistered" };

      ws.on("pong", () => {
        ws.isAlive = true;
        ws.lastSeenAt = Date.now();
      });

      ws.on("message", (raw) => {
        ws.isAlive = true;
        ws.lastSeenAt = Date.now();
        let msg;
        try {
          msg = JSON.parse(raw.toString("utf8"));
        } catch {
          return;
        }
        if (!msg || typeof msg !== "object") return;
        this.handleMessage(ws, msg);
      });

      ws.on("close", () => {
        this.handleDisconnect(ws);
      });

      ws.on("error", () => {
        this.handleDisconnect(ws);
      });
    });

    this.heartbeatTimer = setInterval(() => {
      const now = Date.now();
      for (const ws of this.wss.clients) {
        if (!ws.isAlive || now - (ws.lastSeenAt || now) > STALE_CONNECTION_MS) {
          try {
            ws.terminate();
          } catch {}
          continue;
        }
        ws.isAlive = false;
        try {
          ws.ping();
        } catch {}
      }
    }, HEARTBEAT_INTERVAL_MS);

    if (typeof this.heartbeatTimer.unref === "function") {
      this.heartbeatTimer.unref();
    }

    return this.wss;
  }

  close() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.wss) {
      try {
        this.wss.close();
      } catch {}
      this.wss = null;
    }
    this.students.clear();
    this.admins.clear();
  }

  isScopeWatched(examCode) {
    const cleanCode = normalizeCode(examCode);
    for (const admin of this.admins.values()) {
      if (!admin.watchScope) continue;
      if (admin.watchScope === "__ALL__" || admin.watchScope === cleanCode) {
        return true;
      }
    }
    return false;
  }

  syncSnapshotControlForStudent(student) {
    if (!student) return;
    const nextEnabled = this.isScopeWatched(student.examCode);
    if (student.snapshotEnabled !== nextEnabled) {
      student.snapshotEnabled = nextEnabled;
      safeJsonSend(student.ws, {
        type: "snapshot_control",
        enabled: nextEnabled,
        intervalMs: DEFAULT_SNAPSHOT_INTERVAL_MS,
      });
    }
  }

  syncAllStudentsSnapshotControl() {
    for (const student of this.students.values()) {
      this.syncSnapshotControlForStudent(student);
    }
  }

  serializeStudentSnapshot(student) {
    return {
      streamKey: student.streamKey,
      examType: student.examType,
      examCode: student.examCode,
      studentEmail: student.studentEmail,
      studentName: student.studentName,
      hasCamera: Boolean(student.hasCamera),
      hasScreen: Boolean(student.hasScreen),
      screenThumb: student.latestScreenThumb || null,
      cameraThumb: student.latestCameraThumb || null,
      alerts: Array.isArray(student.alerts) ? student.alerts : [],
      updatedAt: student.updatedAt,
      online: student.ws && student.ws.readyState === 1,
    };
  }

  sendMatchingBatchToAdmin(admin) {
    if (!admin || !admin.watchScope) return;
    const items = [];
    for (const student of this.students.values()) {
      if (admin.watchScope === "__ALL__" || student.examCode === admin.watchScope) {
        items.push(this.serializeStudentSnapshot(student));
      }
    }
    safeJsonSend(admin.ws, {
      type: "grid_snapshot_batch",
      examCode: admin.watchScope,
      snapshots: items,
    });
  }

  broadcastStudentUpdate(student) {
    const payload = {
      type: "grid_snapshot_update",
      ...this.serializeStudentSnapshot(student),
    };
    for (const admin of this.admins.values()) {
      if (!admin.watchScope) continue;
      if (admin.watchScope === "__ALL__" || admin.watchScope === student.examCode) {
        safeJsonSend(admin.ws, payload);
      }
    }
  }

  broadcastRoomEvent(roomCode, payload) {
    const cleanRoom = normalizeCode(roomCode);
    if (!cleanRoom || !payload) return;

    for (const admin of this.admins.values()) {
      if (admin.watchScope === "__ALL__" || admin.watchScope === cleanRoom) {
        safeJsonSend(admin.ws, payload);
      }
    }
    for (const student of this.students.values()) {
      if (student.examCode === cleanRoom) {
        safeJsonSend(student.ws, payload);
      }
    }
  }

  handleMessage(ws, msg) {
    const type = String(msg.type || "");

    if (type === "ping") {
      safeJsonSend(ws, { type: "pong", serverTime: Date.now() });
      return;
    }

    // 1. Register Student Stream Source
    if (type === "register_student") {
      const streamKey = makeStreamKey(msg.examCode, msg.studentEmail);
      if (!streamKey) return;

      const prev = this.students.get(streamKey);
      if (prev && prev.ws && prev.ws !== ws) {
        try {
          prev.ws.close(4001, "Replaced by newer exam tab");
        } catch {}
      }

      const studentRecord = {
        ws,
        streamKey,
        examType: String(msg.examType || "cbt").slice(0, 32),
        examCode: normalizeCode(msg.examCode),
        studentEmail: normalizeEmail(msg.studentEmail),
        studentName: String(msg.studentName || "").slice(0, 120),
        hasCamera: Boolean(msg.hasCamera),
        hasScreen: Boolean(msg.hasScreen),
        latestScreenThumb: prev?.latestScreenThumb || null,
        latestCameraThumb: prev?.latestCameraThumb || null,
        alerts: Array.isArray(msg.alerts) ? msg.alerts.slice(0, 10) : prev?.alerts || [],
        updatedAt: Date.now(),
        snapshotEnabled: false,
        activeWatchers: new Set(),
      };

      ws.meta = { role: "student", streamKey };
      this.students.set(streamKey, studentRecord);
      this.syncSnapshotControlForStudent(studentRecord);
      this.broadcastStudentUpdate(studentRecord);
      safeJsonSend(ws, {
        type: "registered",
        role: "student",
        streamKey,
        snapshotEnabled: studentRecord.snapshotEnabled,
        intervalMs: DEFAULT_SNAPSHOT_INTERVAL_MS,
      });
      return;
    }

    // 2. Register Admin / Examiner Watcher
    if (type === "register_admin") {
      try {
        const claims = verifyAuthToken(msg.token);
        if (!["admin", "examiner"].includes(claims.role)) {
          safeJsonSend(ws, { type: "auth_error", message: "Admin or examiner role required." });
          return;
        }
        const viewerId =
          ws.meta?.viewerId || `adm_${crypto.randomBytes(6).toString("hex")}`;
        const watchScope = msg.examCode ? normalizeCode(msg.examCode) : "";

        const adminRecord = {
          ws,
          viewerId,
          email: normalizeEmail(claims.email),
          role: claims.role,
          watchScope,
          liveTargets: new Set(),
        };

        ws.meta = { role: "admin", viewerId };
        this.admins.set(viewerId, adminRecord);
        this.syncAllStudentsSnapshotControl();
        if (watchScope) {
          this.sendMatchingBatchToAdmin(adminRecord);
        }
        safeJsonSend(ws, { type: "registered", role: "admin", viewerId });
      } catch (err) {
        safeJsonSend(ws, {
          type: "auth_error",
          message: err?.message || "Invalid admin authentication token.",
        });
      }
      return;
    }

    // 3. Student status / snapshot messages
    if (ws.meta?.role === "student") {
      const student = this.students.get(ws.meta.streamKey);
      if (!student) return;

      if (type === "update_tracks") {
        student.hasCamera = Boolean(msg.hasCamera);
        student.hasScreen = Boolean(msg.hasScreen);
        student.updatedAt = Date.now();
        this.broadcastStudentUpdate(student);
        return;
      }

      if (type === "environment_alert") {
        student.alerts = Array.isArray(msg.alerts)
          ? msg.alerts.map((a) => String(a).slice(0, 160)).slice(0, 10)
          : [];
        student.updatedAt = Date.now();
        this.broadcastStudentUpdate(student);
        return;
      }

      if (type === "snapshot_frame") {
        // Hard guard against oversized payloads
        const screenThumb =
          typeof msg.screenThumb === "string" && msg.screenThumb.length <= 220000
            ? msg.screenThumb
            : null;
        const cameraThumb =
          typeof msg.cameraThumb === "string" && msg.cameraThumb.length <= 120000
            ? msg.cameraThumb
            : null;
        if (screenThumb !== null) student.latestScreenThumb = screenThumb;
        if (cameraThumb !== null) student.latestCameraThumb = cameraThumb;
        student.hasCamera = Boolean(msg.hasCamera);
        student.hasScreen = Boolean(msg.hasScreen);
        student.updatedAt = Date.now();
        this.broadcastStudentUpdate(student);
        return;
      }

      if (type === "rtc_offer" || type === "rtc_ice") {
        const viewerId = String(msg.viewerId || "");
        const admin = this.admins.get(viewerId);
        if (!admin) return;
        safeJsonSend(admin.ws, {
          type,
          streamKey: student.streamKey,
          studentEmail: student.studentEmail,
          examCode: student.examCode,
          sdp: msg.sdp,
          candidate: msg.candidate,
          trackMeta: msg.trackMeta,
        });
        return;
      }

      return;
    }

    // 4. Admin commands: watch grid & on-demand WebRTC live feed
    if (ws.meta?.role === "admin") {
      const admin = this.admins.get(ws.meta.viewerId);
      if (!admin) return;

      if (type === "watch_grid") {
        admin.watchScope = msg.examCode ? normalizeCode(msg.examCode) : "__ALL__";
        this.syncAllStudentsSnapshotControl();
        this.sendMatchingBatchToAdmin(admin);
        return;
      }

      if (type === "unwatch_grid") {
        admin.watchScope = "";
        this.syncAllStudentsSnapshotControl();
        return;
      }

      if (type === "start_live_feed") {
        const streamKey = makeStreamKey(msg.examCode, msg.studentEmail);
        const student = this.students.get(streamKey);
        if (!student || student.ws.readyState !== 1) {
          safeJsonSend(admin.ws, {
            type: "live_feed_unavailable",
            streamKey,
            message: "Candidate live stream is not currently connected.",
          });
          return;
        }
        admin.liveTargets.add(streamKey);
        student.activeWatchers.add(admin.viewerId);
        safeJsonSend(student.ws, {
          type: "rtc_request_offer",
          viewerId: admin.viewerId,
        });
        return;
      }

      if (type === "stop_live_feed") {
        const streamKey = makeStreamKey(msg.examCode, msg.studentEmail);
        admin.liveTargets.delete(streamKey);
        const student = this.students.get(streamKey);
        if (student) {
          student.activeWatchers.delete(admin.viewerId);
          safeJsonSend(student.ws, {
            type: "rtc_stop",
            viewerId: admin.viewerId,
          });
        }
        return;
      }

      if (type === "rtc_answer" || type === "rtc_ice") {
        const streamKey = makeStreamKey(msg.examCode, msg.studentEmail);
        const student = this.students.get(streamKey);
        if (!student) return;
        safeJsonSend(student.ws, {
          type,
          viewerId: admin.viewerId,
          sdp: msg.sdp,
          candidate: msg.candidate,
        });
      }
    }
  }

  handleDisconnect(ws) {
    const meta = ws.meta;
    if (!meta || meta.role === "unregistered") return;

    if (meta.role === "student") {
      const existing = this.students.get(meta.streamKey);
      if (existing && existing.ws === ws) {
        this.students.delete(meta.streamKey);
        for (const viewerId of existing.activeWatchers) {
          const admin = this.admins.get(viewerId);
          if (admin) {
            admin.liveTargets.delete(existing.streamKey);
            safeJsonSend(admin.ws, {
              type: "live_feed_ended",
              streamKey: existing.streamKey,
              studentEmail: existing.studentEmail,
            });
          }
        }
        for (const admin of this.admins.values()) {
          if (admin.watchScope === "__ALL__" || admin.watchScope === existing.examCode) {
            safeJsonSend(admin.ws, {
              type: "grid_snapshot_remove",
              streamKey: existing.streamKey,
              studentEmail: existing.studentEmail,
              examCode: existing.examCode,
            });
          }
        }
      }
      return;
    }

    if (meta.role === "admin") {
      const admin = this.admins.get(meta.viewerId);
      if (admin) {
        for (const streamKey of admin.liveTargets) {
          const student = this.students.get(streamKey);
          if (student) {
            student.activeWatchers.delete(admin.viewerId);
            safeJsonSend(student.ws, {
              type: "rtc_stop",
              viewerId: admin.viewerId,
            });
          }
        }
        this.admins.delete(meta.viewerId);
        this.syncAllStudentsSnapshotControl();
      }
    }
  }
}

module.exports = new ProctorStreamHub();
