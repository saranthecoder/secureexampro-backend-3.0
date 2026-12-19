const crypto = require("crypto");
const InterviewQueue = require("../../models/interview/InterviewQueue");

async function generateUniqueQueueCode(prefix = "HRQ") {
  const clean = String(prefix || "HRQ")
    .replace(/[^A-Z0-9]/gi, "")
    .toUpperCase()
    .slice(0, 5) || "HRQ";

  for (let i = 0; i < 12; i++) {
    const code = `${clean}-${crypto.randomInt(1000, 9999)}`;
    const exists = await InterviewQueue.exists({ queueCode: code });
    if (!exists) return code;
  }
  return `${clean}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
}

/**
 * Computes exact parallel room assignments and time slots for all waiting/scheduled
 * entries in FIFO token order across `numberOfRooms` HR panels.
 */
function recomputeQueueSchedule(queue) {
  const rooms = Math.max(1, Math.min(100, Number(queue.numberOfRooms) || 1));
  const durationMin = Math.max(1, Math.min(240, Number(queue.slotDurationMinutes) || 15));
  const bufferMin = Math.max(0, Math.min(120, Number(queue.bufferMinutes) || 0));
  const stepMs = (durationMin + bufferMin) * 60 * 1000;
  const durationMs = durationMin * 60 * 1000;
  const prefix = String(queue.roomPrefix || "Panel").trim() || "Panel";
  const nowMs = Date.now();
  const rawStartMs = queue.startTime ? new Date(queue.startTime).getTime() : nowMs;
  // Always schedule waiting/scheduled students at an UPCOMING time (>= now), never in the past.
  // When the configured startTime has already passed, snap cleanly up to the next whole minute.
  let safeBaseMs = Number.isFinite(rawStartMs) ? rawStartMs : nowMs;
  if (safeBaseMs < nowMs) {
    safeBaseMs = Math.ceil(nowMs / 60000) * 60000;
  }

  // Track next free timestamp for each room (1..rooms)
  const roomNextFreeMs = new Array(rooms).fill(safeBaseMs);

  // Respect currently in_interview occupants so new slots don't double-book an active panel
  for (const entry of queue.entries || []) {
    if (entry.status === "in_interview" && entry.panelNumber >= 1 && entry.panelNumber <= rooms) {
      const idx = entry.panelNumber - 1;
      const busyUntil = entry.slotEndTime
        ? new Date(entry.slotEndTime).getTime() + bufferMin * 60 * 1000
        : Date.now() + stepMs;
      if (busyUntil > roomNextFreeMs[idx]) {
        roomNextFreeMs[idx] = busyUntil;
      }
    }
  }

  // Assign all waiting/scheduled entries in strict FIFO tokenNumber order
  const pending = (queue.entries || [])
    .filter((e) => e.status === "waiting" || e.status === "scheduled")
    .sort((a, b) => a.tokenNumber - b.tokenNumber);

  for (const entry of pending) {
    // Pick the room that becomes free earliest (ties break to lowest panel number)
    let bestRoomIdx = 0;
    let bestTimeMs = roomNextFreeMs[0];
    for (let r = 1; r < rooms; r++) {
      if (roomNextFreeMs[r] < bestTimeMs) {
        bestTimeMs = roomNextFreeMs[r];
        bestRoomIdx = r;
      }
    }

    entry.panelNumber = bestRoomIdx + 1;
    entry.assignedRoom = `${prefix} ${bestRoomIdx + 1}`;
    entry.slotStartTime = new Date(bestTimeMs);
    entry.slotEndTime = new Date(bestTimeMs + durationMs);
    entry.status = "scheduled";

    roomNextFreeMs[bestRoomIdx] = bestTimeMs + stepMs;
  }
}

function buildQueueSummary(queueDoc, studentEmail = "") {
  const obj = typeof queueDoc.toObject === "function" ? queueDoc.toObject() : { ...queueDoc };
  const cleanEmail = String(studentEmail || "").trim().toLowerCase();
  const activeEntries = (obj.entries || []).filter(
    (e) => e.status === "waiting" || e.status === "scheduled" || e.status === "in_interview"
  );
  const myEntry = cleanEmail
    ? (obj.entries || []).find((e) => e.studentEmail === cleanEmail) || null
    : null;

  let myPosition = 0;
  if (myEntry && (myEntry.status === "waiting" || myEntry.status === "scheduled")) {
    const waitingAhead = (obj.entries || []).filter(
      (e) =>
        (e.status === "waiting" || e.status === "scheduled") &&
        e.tokenNumber < myEntry.tokenNumber
    ).length;
    myPosition = waitingAhead + 1;
  }

  return {
    ...obj,
    stats: {
      totalJoined: (obj.entries || []).filter((e) => e.status !== "left").length,
      waitingCount: (obj.entries || []).filter((e) => e.status === "waiting" || e.status === "scheduled").length,
      inInterviewCount: (obj.entries || []).filter((e) => e.status === "in_interview").length,
      completedCount: (obj.entries || []).filter((e) => e.status === "completed").length,
      noShowCount: (obj.entries || []).filter((e) => e.status === "no_show").length,
      activeCount: activeEntries.length,
    },
    ...(cleanEmail ? { myEntry, myPosition } : {}),
  };
}

module.exports = {
  generateUniqueQueueCode,
  recomputeQueueSchedule,
  buildQueueSummary,
};
