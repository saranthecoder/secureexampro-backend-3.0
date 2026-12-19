const InterviewQueue = require("../../models/interview/InterviewQueue");
const {
  generateUniqueQueueCode,
  recomputeQueueSchedule,
  buildQueueSummary,
} = require("../../services/interview/interviewQueueService");

// ======================== ADMIN HANDLERS ========================

exports.listQueues = async (_req, res) => {
  try {
    const list = await InterviewQueue.find({}).sort({ createdAt: -1 });
    res.json({
      success: true,
      queues: list.map((q) => buildQueueSummary(q)),
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.createQueue = async (req, res) => {
  try {
    const {
      queueCode = "",
      title = "HR Panel Interview Queue",
      description = "",
      startTime,
      slotDurationMinutes = 15,
      bufferMinutes = 0,
      numberOfRooms = 3,
      roomPrefix = "Panel",
    } = req.body || {};

    const finalCode = queueCode
      ? String(queueCode).trim().toUpperCase().replace(/\s+/g, "-")
      : await generateUniqueQueueCode("HRQ");

    const exists = await InterviewQueue.exists({ queueCode: finalCode });
    if (exists) {
      return res.status(409).json({
        success: false,
        message: `Queue code ${finalCode} already exists.`,
      });
    }

    const parsedStart = startTime ? new Date(startTime) : new Date();
    const created = await InterviewQueue.create({
      queueCode: finalCode,
      title: String(title || "HR Panel Interview Queue").trim(),
      description: String(description || "").trim(),
      status: "open",
      startTime: Number.isNaN(parsedStart.getTime()) ? new Date() : parsedStart,
      slotDurationMinutes: Math.max(1, Math.min(240, Number(slotDurationMinutes) || 15)),
      bufferMinutes: Math.max(0, Math.min(120, Number(bufferMinutes) || 0)),
      numberOfRooms: Math.max(1, Math.min(100, Number(numberOfRooms) || 3)),
      roomPrefix: String(roomPrefix || "Panel").trim() || "Panel",
      nextTokenNumber: 1,
      entries: [],
      createdBy: String(req.authUser?.email || "").toLowerCase(),
    });

    res.status(201).json({
      success: true,
      message: `Interview Queue ${created.queueCode} created.`,
      queue: buildQueueSummary(created),
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.updateQueueConfig = async (req, res) => {
  try {
    const cleanCode = String(req.params.code || "").trim().toUpperCase();
    const queue = await InterviewQueue.findOne({ queueCode: cleanCode });
    if (!queue) {
      return res.status(404).json({ success: false, message: "Interview queue not found." });
    }

    const {
      title,
      description,
      status,
      startTime,
      slotDurationMinutes,
      bufferMinutes,
      numberOfRooms,
      roomPrefix,
    } = req.body || {};

    if (typeof title === "string" && title.trim()) queue.title = title.trim();
    if (typeof description === "string") queue.description = description.trim();
    if (["open", "paused", "closed"].includes(status)) queue.status = status;
    if (startTime) {
      const d = new Date(startTime);
      if (!Number.isNaN(d.getTime())) queue.startTime = d;
    }
    if (slotDurationMinutes !== undefined) {
      queue.slotDurationMinutes = Math.max(1, Math.min(240, Number(slotDurationMinutes) || 15));
    }
    if (bufferMinutes !== undefined) {
      queue.bufferMinutes = Math.max(0, Math.min(120, Number(bufferMinutes) || 0));
    }
    if (numberOfRooms !== undefined) {
      queue.numberOfRooms = Math.max(1, Math.min(100, Number(numberOfRooms) || 1));
    }
    if (typeof roomPrefix === "string" && roomPrefix.trim()) {
      queue.roomPrefix = roomPrefix.trim();
    }

    recomputeQueueSchedule(queue);
    await queue.save();

    res.json({
      success: true,
      message: "Queue schedule updated & student panel slots recalculated.",
      queue: buildQueueSummary(queue),
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.recalculateQueue = async (req, res) => {
  try {
    const cleanCode = String(req.params.code || "").trim().toUpperCase();
    const queue = await InterviewQueue.findOne({ queueCode: cleanCode });
    if (!queue) {
      return res.status(404).json({ success: false, message: "Interview queue not found." });
    }

    recomputeQueueSchedule(queue);
    await queue.save();

    res.json({
      success: true,
      message: "All waiting student slots recalculated.",
      queue: buildQueueSummary(queue),
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.updateEntryStatus = async (req, res) => {
  try {
    const cleanCode = String(req.params.code || "").trim().toUpperCase();
    const cleanEmail = decodeURIComponent(req.params.email || "").trim().toLowerCase();
    const { action = "", panelNumber, notes } = req.body || {};

    const queue = await InterviewQueue.findOne({ queueCode: cleanCode });
    if (!queue) {
      return res.status(404).json({ success: false, message: "Interview queue not found." });
    }

    const idx = (queue.entries || []).findIndex((e) => e.studentEmail === cleanEmail);
    if (idx < 0) {
      return res.status(404).json({ success: false, message: "Student not found in this queue." });
    }

    const now = new Date();
    const entry = queue.entries[idx];

    if (action === "remove") {
      queue.entries.splice(idx, 1);
    } else if (action === "call" || action === "in_interview") {
      entry.status = "in_interview";
      entry.calledAt = now;
      if (panelNumber && Number(panelNumber) >= 1) {
        entry.panelNumber = Math.min(queue.numberOfRooms, Number(panelNumber));
        entry.assignedRoom = `${queue.roomPrefix || "Panel"} ${entry.panelNumber}`;
      }
      entry.slotStartTime = entry.slotStartTime || now;
      entry.slotEndTime = new Date(
        now.getTime() + (Number(queue.slotDurationMinutes) || 15) * 60 * 1000
      );
    } else if (action === "complete") {
      entry.status = "completed";
      entry.completedAt = now;
    } else if (action === "no_show") {
      entry.status = "no_show";
    } else if (action === "waiting" || action === "requeue") {
      entry.status = "scheduled";
      entry.calledAt = null;
      entry.completedAt = null;
    } else {
      return res.status(400).json({ success: false, message: `Unsupported action: ${action}` });
    }

    if (typeof notes === "string" && action !== "remove") {
      entry.notes = notes.trim().slice(0, 300);
    }

    recomputeQueueSchedule(queue);
    await queue.save();

    res.json({
      success: true,
      queue: buildQueueSummary(queue),
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.deleteQueue = async (req, res) => {
  try {
    const cleanCode = String(req.params.code || "").trim().toUpperCase();
    await InterviewQueue.deleteOne({ queueCode: cleanCode });
    res.json({ success: true, message: `Queue ${cleanCode} deleted.` });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ======================== STUDENT HANDLERS ========================

exports.listActiveQueuesForStudent = async (req, res) => {
  try {
    const email = String(req.query.email || req.authUser?.email || "").trim().toLowerCase();
    const list = await InterviewQueue.find({
      $or: [
        { status: { $in: ["open", "paused"] } },
        ...(email ? [{ "entries.studentEmail": email }] : []),
      ],
    }).sort({ createdAt: -1 });

    res.json({
      success: true,
      queues: list.map((q) => buildQueueSummary(q, email)),
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.joinQueue = async (req, res) => {
  try {
    const cleanCode = String(req.params.code || "").trim().toUpperCase();
    const {
      studentEmail = "",
      studentName = "",
      registerId = "",
      batch = "",
    } = req.body || {};
    const cleanEmail = String(studentEmail || req.authUser?.email || "").trim().toLowerCase();

    if (!cleanEmail) {
      return res.status(400).json({ success: false, message: "Student email is required." });
    }

    const queue = await InterviewQueue.findOne({ queueCode: cleanCode });
    if (!queue) {
      return res.status(404).json({ success: false, message: `Interview queue ${cleanCode} not found.` });
    }
    if (queue.status === "closed") {
      return res.status(403).json({ success: false, message: "This HR Interview Queue is closed." });
    }

    let existing = (queue.entries || []).find((e) => e.studentEmail === cleanEmail);
    if (!existing) {
      const token = queue.nextTokenNumber || 1;
      queue.nextTokenNumber = token + 1;
      queue.entries.push({
        studentEmail: cleanEmail,
        studentName: String(studentName || cleanEmail.split("@")[0]).trim(),
        registerId: String(registerId || "").trim().toUpperCase(),
        batch: String(batch || "").trim(),
        tokenNumber: token,
        status: "scheduled",
        joinedAt: new Date(),
      });
    } else if (existing.status === "left" || existing.status === "no_show") {
      const token = queue.nextTokenNumber || 1;
      queue.nextTokenNumber = token + 1;
      existing.tokenNumber = token;
      existing.status = "scheduled";
      existing.joinedAt = new Date();
      existing.calledAt = null;
      existing.completedAt = null;
    }

    recomputeQueueSchedule(queue);
    await queue.save();

    res.json({
      success: true,
      message: `Entered ${queue.queueCode}. Check your assigned panel & time slot below.`,
      queue: buildQueueSummary(queue, cleanEmail),
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.leaveQueue = async (req, res) => {
  try {
    const cleanCode = String(req.params.code || "").trim().toUpperCase();
    const cleanEmail = String(req.body?.studentEmail || req.authUser?.email || "").trim().toLowerCase();

    const queue = await InterviewQueue.findOne({ queueCode: cleanCode });
    if (!queue) {
      return res.status(404).json({ success: false, message: "Interview queue not found." });
    }

    const existing = (queue.entries || []).find((e) => e.studentEmail === cleanEmail);
    if (existing && (existing.status === "waiting" || existing.status === "scheduled")) {
      existing.status = "left";
      existing.panelNumber = 0;
      existing.assignedRoom = "";
      existing.slotStartTime = null;
      existing.slotEndTime = null;
      recomputeQueueSchedule(queue);
      await queue.save();
    }

    res.json({
      success: true,
      message: "You have left the HR Interview Queue.",
      queue: buildQueueSummary(queue, cleanEmail),
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.getMySlot = async (req, res) => {
  try {
    const cleanCode = String(req.params.code || "").trim().toUpperCase();
    const cleanEmail = String(req.query.email || req.authUser?.email || "").trim().toLowerCase();

    const queue = await InterviewQueue.findOne({ queueCode: cleanCode });
    if (!queue) {
      return res.status(404).json({ success: false, message: "Interview queue not found." });
    }

    res.json({
      success: true,
      queue: buildQueueSummary(queue, cleanEmail),
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};
