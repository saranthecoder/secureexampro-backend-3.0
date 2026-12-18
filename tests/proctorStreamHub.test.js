const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const WebSocket = require("ws");

const proctorStreamHub = require("../src/services/proctorStreamHub");
const { signAuthToken } = require("../src/middleware/codingAuthMiddleware");

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once("open", () => resolve(ws));
    ws.once("error", reject);
  });
}

function nextMessage(ws, predicate = () => true, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off("message", handler);
      reject(new Error("Timed out waiting for WebSocket message"));
    }, timeoutMs);

    function handler(raw) {
      let msg;
      try {
        msg = JSON.parse(raw.toString("utf8"));
      } catch {
        return;
      }
      if (predicate(msg)) {
        clearTimeout(timer);
        ws.off("message", handler);
        resolve(msg);
      }
    }

    ws.on("message", handler);
  });
}

describe("Live Proctor WS Signaling & Viewer-Gated RAM Snapshot Hub", () => {
  let server;
  let wsUrl;

  after(async () => {
    proctorStreamHub.close();
    if (server) {
      await new Promise((r) => server.close(r));
    }
  });

  it("enforces viewer-gated grid snapshots, admin RBAC, and on-demand WebRTC signaling", async () => {
    server = http.createServer((_req, res) => res.end("ok"));
    proctorStreamHub.attach(server);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address();
    wsUrl = `ws://127.0.0.1:${port}/ws/proctor`;

    // 1. Reject student token attempting register_admin
    const studentToken = signAuthToken({
      _id: "507f1f77bcf86cd799439011",
      email: "cand@test.local",
      role: "student",
      name: "Student",
    });
    const fakeAdminWs = await connectWs(wsUrl);
    const authErrPromise = nextMessage(fakeAdminWs, (m) => m.type === "auth_error");
    fakeAdminWs.send(JSON.stringify({ type: "register_admin", token: studentToken, examCode: "EXAM1" }));
    const authErr = await authErrPromise;
    assert.match(authErr.message, /Admin or examiner role required/);
    fakeAdminWs.close();

    // 2. Connect genuine student -> initially snapshotEnabled MUST be false (0 idle usage)
    const studentWs = await connectWs(wsUrl);
    const studRegPromise = nextMessage(studentWs, (m) => m.type === "registered");
    studentWs.send(
      JSON.stringify({
        type: "register_student",
        examType: "notepad",
        examCode: "EXAM1",
        studentEmail: "cand@test.local",
        studentName: "Test Candidate",
        hasScreen: true,
        hasCamera: true,
      })
    );
    const studReg = await studRegPromise;
    assert.equal(studReg.snapshotEnabled, false);

    // 3. Admin connects and watches EXAM1 -> student immediately receives snapshot_control enabled=true
    const adminToken = signAuthToken({
      _id: "507f1f77bcf86cd799439012",
      email: "admin@test.local",
      role: "admin",
      name: "Admin",
    });
    const adminWs = await connectWs(wsUrl);
    const enablePromise = nextMessage(
      studentWs,
      (m) => m.type === "snapshot_control" && m.enabled === true
    );
    const batchPromise = nextMessage(adminWs, (m) => m.type === "grid_snapshot_batch");
    adminWs.send(JSON.stringify({ type: "register_admin", token: adminToken, examCode: "EXAM1" }));
    await enablePromise;
    const batch = await batchPromise;
    assert.equal(batch.snapshots.length, 1);
    assert.equal(batch.snapshots[0].studentEmail, "cand@test.local");

    // 4. Student sends RAM snapshot frame -> admin receives grid_snapshot_update
    const updatePromise = nextMessage(adminWs, (m) => m.type === "grid_snapshot_update");
    studentWs.send(
      JSON.stringify({
        type: "snapshot_frame",
        screenThumb: "data:image/jpeg;base64,SCREEN",
        cameraThumb: "data:image/jpeg;base64,CAM",
        hasScreen: true,
        hasCamera: true,
      })
    );
    const updateMsg = await updatePromise;
    assert.equal(updateMsg.screenThumb, "data:image/jpeg;base64,SCREEN");
    assert.equal(updateMsg.cameraThumb, "data:image/jpeg;base64,CAM");

    // 4b. Student environment alert (detected Chrome extension / AI overlay) -> broadcast to Admin grid
    const envAlertPromise = nextMessage(
      adminWs,
      (m) => m.type === "grid_snapshot_update" && Array.isArray(m.alerts) && m.alerts.length > 0
    );
    studentWs.send(
      JSON.stringify({
        type: "environment_alert",
        alerts: ["Active Browser Extension Resource (grammarly)"],
      })
    );
    const envAlertMsg = await envAlertPromise;
    assert.deepEqual(envAlertMsg.alerts, ["Active Browser Extension Resource (grammarly)"]);

    // 5. On-demand WebRTC signaling round-trip (offer -> answer -> ice)
    const offerReqPromise = nextMessage(studentWs, (m) => m.type === "rtc_request_offer");
    adminWs.send(
      JSON.stringify({
        type: "start_live_feed",
        examCode: "EXAM1",
        studentEmail: "cand@test.local",
      })
    );
    const offerReq = await offerReqPromise;
    assert.ok(offerReq.viewerId);

    const adminOfferPromise = nextMessage(adminWs, (m) => m.type === "rtc_offer");
    studentWs.send(
      JSON.stringify({
        type: "rtc_offer",
        viewerId: offerReq.viewerId,
        sdp: { type: "offer", sdp: "v=0..." },
        trackMeta: { screenTrackId: "sc1", cameraTrackId: "cam1" },
      })
    );
    const relayedOffer = await adminOfferPromise;
    assert.equal(relayedOffer.trackMeta.screenTrackId, "sc1");
    assert.equal(relayedOffer.trackMeta.cameraTrackId, "cam1");

    const studentAnswerPromise = nextMessage(studentWs, (m) => m.type === "rtc_answer");
    adminWs.send(
      JSON.stringify({
        type: "rtc_answer",
        examCode: "EXAM1",
        studentEmail: "cand@test.local",
        sdp: { type: "answer", sdp: "v=0-ans..." },
      })
    );
    const relayedAnswer = await studentAnswerPromise;
    assert.equal(relayedAnswer.sdp.type, "answer");

    // 6. Stop live feed & close admin -> student stops WebRTC peer and snapshots pause cleanly
    const stopPromise = nextMessage(studentWs, (m) => m.type === "rtc_stop");
    adminWs.send(
      JSON.stringify({
        type: "stop_live_feed",
        examCode: "EXAM1",
        studentEmail: "cand@test.local",
      })
    );
    await stopPromise;

    const disablePromise = nextMessage(
      studentWs,
      (m) => m.type === "snapshot_control" && m.enabled === false
    );
    adminWs.close();
    await disablePromise;

    studentWs.close();
  });
});
