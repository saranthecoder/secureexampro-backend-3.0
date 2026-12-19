const crypto = require("crypto");
const ClassroomSession = require("../models/ClassroomSession");
const Exam = require("../models/Exam");
const CodingExam = require("../models/CodingExam");
const CodingQuestion = require("../models/CodingQuestion");
const InterviewTemplate = require("../models/interview/InterviewTemplate");
const { dedupeUniqueQuestions } = require("../utils/codingQuestionDedupe");
const ExamSeatingPlan = require("../models/ExamSeatingPlan");
const {
  fisherYatesShuffle,
  formatSeatLabel,
  buildCustomSetList,
  generateSeatingPlanPayload,
  auditSeatingConflicts,
} = require("./seatingAllocationService");
const proctorStreamHub = require("./proctorStreamHub");

const roundTransitionLocks = new Set();

async function generateUniqueClassroomCode(prefix = "CLS") {
  const cleanPrefix = String(prefix || "CLS")
    .replace(/[^A-Z0-9]/gi, "")
    .toUpperCase()
    .slice(0, 5) || "CLS";

  for (let i = 0; i < 12; i++) {
    const suffix = crypto.randomInt(1000, 9999);
    const candidate = `${cleanPrefix}-${suffix}`;
    const exists = await ClassroomSession.exists({ classroomCode: candidate });
    if (!exists) return candidate;
  }
  return `${cleanPrefix}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
}

async function resolveRoundExamMeta(examCode, explicitType = "") {
  const cleanCode = String(examCode || "").trim().toUpperCase();
  if (!cleanCode) return null;

  if (explicitType !== "coding" && explicitType !== "interview") {
    const standardExam = await Exam.findOne({ examCode: cleanCode }).lean();
    if (standardExam) {
      const isNotepad =
        standardExam.assessmentType === "paper_code" ||
        standardExam.assessmentType === "coding_hybrid" ||
        (Array.isArray(standardExam.questionSets) && standardExam.questionSets.length > 0);
      const examType = isNotepad ? "notepad" : "cbt";
      const availableSets = isNotepad
        ? (standardExam.questionSets || []).map((s, idx) => s.setName || `Set ${String.fromCharCode(65 + idx)}`)
        : [];
      const questionCount = isNotepad
        ? Math.max(
            1,
            ...(standardExam.questionSets || []).map((s) =>
              Array.isArray(s.problems) && s.problems.length > 0 ? s.problems.length : 1
            )
          )
        : (standardExam.questions || []).length;
      const optionCounts = isNotepad
        ? []
        : (standardExam.questions || []).map((q) =>
            Array.isArray(q.options) ? q.options.length : 0
          );

      return {
        examCode: standardExam.examCode,
        examId: standardExam._id.toString(),
        examTitle: standardExam.title || standardExam.examCode,
        examType,
        availableSets: isNotepad && availableSets.length === 0 ? ["Set A", "Set B", "Set C", "Set D"] : availableSets,
        questionCount,
        optionCounts,
        codingDrawCount: 0,
        questionPoolIds: [],
      };
    }
  }

  if (explicitType !== "interview") {
    const codingExam = await CodingExam.findOne({ examCode: cleanCode }).lean();
    if (codingExam) {
      const refIds = (codingExam.questionIds || []).map((id) => String(id));
      const pool = await CodingQuestion.find({
        $or: [
          { examId: codingExam._id },
          ...(refIds.length > 0 ? [{ _id: { $in: refIds } }] : []),
        ],
      })
        .select("_id title problemStatement createdAt")
        .sort({ createdAt: 1 })
        .lean();
      const uniquePool = dedupeUniqueQuestions(pool);
      const poolIds =
        uniquePool.length > 0
          ? uniquePool.map((q) => q._id.toString())
          : Array.from(new Set(refIds));
      return {
        examCode: codingExam.examCode,
        examId: codingExam._id.toString(),
        examTitle: codingExam.title || codingExam.examCode,
        examType: "coding",
        availableSets: [],
        questionCount: poolIds.length,
        codingDrawCount: Number(codingExam.questionsPerCandidate || 0),
        questionPoolIds: poolIds,
      };
    }
  }

  const interviewTpl = await InterviewTemplate.findOne({ interviewCode: cleanCode }).lean();
  if (interviewTpl) {
    return {
      examCode: interviewTpl.interviewCode,
      examId: interviewTpl._id.toString(),
      examTitle: interviewTpl.title || interviewTpl.interviewCode,
      examType: "interview",
      availableSets: [],
      questionCount: Number(interviewTpl.numberOfQuestions || 5),
      codingDrawCount: 0,
      questionPoolIds: [],
    };
  }

  return null;
}

/**
 * Selects `count` desks from `freeDesks` spread across the entire classroom using
 * farthest-first (max-min Euclidean distance) placement, taking any already-occupied
 * desks into account so students never cluster together when spare seats exist.
 */
function pickSpreadDesks(freeDesks, existingOccupiedCoords, count) {
  if (count <= 0 || freeDesks.length === 0) return [];
  if (count >= freeDesks.length) return freeDesks.slice(0, count);

  const chosen = [];
  const used = new Array(freeDesks.length).fill(false);
  // Track minimum squared distance from each free desk to any chosen/occupied desk
  const minDistSq = new Array(freeDesks.length).fill(Infinity);

  const relaxDistances = (row, col) => {
    for (let i = 0; i < freeDesks.length; i++) {
      if (used[i]) continue;
      const dr = freeDesks[i].row - row;
      const dc = freeDesks[i].col - col;
      const d2 = dr * dr + dc * dc;
      if (d2 < minDistSq[i]) minDistSq[i] = d2;
    }
  };

  if (existingOccupiedCoords.length > 0) {
    for (const occ of existingOccupiedCoords) {
      relaxDistances(occ.row, occ.col);
    }
  } else {
    // Seed with a random starting desk across the full hall (not always A1)
    const startIdx = Math.floor(Math.random() * freeDesks.length);
    used[startIdx] = true;
    chosen.push(freeDesks[startIdx]);
    relaxDistances(freeDesks[startIdx].row, freeDesks[startIdx].col);
  }

  while (chosen.length < count) {
    let bestIdx = -1;
    let bestMinD2 = -1;
    let bestTie = -1;

    for (let i = 0; i < freeDesks.length; i++) {
      if (used[i]) continue;
      const d2 = minDistSq[i];
      const tie = Math.random();
      if (d2 > bestMinD2 || (d2 === bestMinD2 && tie > bestTie)) {
        bestMinD2 = d2;
        bestTie = tie;
        bestIdx = i;
      }
    }

    if (bestIdx === -1) break;
    used[bestIdx] = true;
    chosen.push(freeDesks[bestIdx]);
    relaxDistances(freeDesks[bestIdx].row, freeDesks[bestIdx].col);
  }

  return chosen;
}

/**
 * Assigns classroom desk coordinates (seatRow, seatCol, seatLabel) to all admitted participants
 * without overwriting already-seated admitted students unless `reshuffle` is true.
 * When more desks are available than students, students are automatically spread across
 * the entire classroom using farthest-first distance maximization.
 */
function assignClassroomDeskCoordinates(classroom, { reshuffle = false } = {}) {
  const cfg = classroom.seatingConfig || {};
  const safeRows = Math.max(1, Math.min(40, Number(cfg.rows) || 5));
  const safeCols = Math.max(1, Math.min(40, Number(cfg.columns) || 6));
  const mode = cfg.seatingOrderMode || "fisher_yates";

  const blockedSet = new Set(
    (Array.isArray(cfg.blockedSeats) ? cfg.blockedSeats : []).map((b) => `${Number(b.row)}:${Number(b.col)}`)
  );

  const orderedDesks = [];
  for (let r = 1; r <= safeRows; r++) {
    const cols =
      mode === "snake" && r % 2 === 0
        ? Array.from({ length: safeCols }, (_, i) => safeCols - i)
        : Array.from({ length: safeCols }, (_, i) => i + 1);
    for (const c of cols) {
      if (!blockedSet.has(`${r}:${c}`)) {
        orderedDesks.push({ row: r, col: c, seatLabel: formatSeatLabel(r, c) });
      }
    }
  }

  const admitted = classroom.participants.filter((p) => p.status === "admitted");
  const occupiedKeys = new Set();
  const occupiedCoords = [];

  if (!reshuffle) {
    for (const p of admitted) {
      if (
        p.seatRow > 0 &&
        p.seatRow <= safeRows &&
        p.seatCol > 0 &&
        p.seatCol <= safeCols &&
        !blockedSet.has(`${p.seatRow}:${p.seatCol}`)
      ) {
        occupiedKeys.add(`${p.seatRow}:${p.seatCol}`);
        occupiedCoords.push({ row: p.seatRow, col: p.seatCol });
        if (!p.seatLabel) p.seatLabel = formatSeatLabel(p.seatRow, p.seatCol);
      } else {
        p.seatRow = 0;
        p.seatCol = 0;
        p.seatLabel = "";
      }
    }
  } else {
    for (const p of admitted) {
      p.seatRow = 0;
      p.seatCol = 0;
      p.seatLabel = "";
    }
  }

  let unseated = admitted.filter((p) => !(p.seatRow > 0 && p.seatCol > 0));
  if (mode === "fisher_yates") {
    unseated = fisherYatesShuffle(unseated, `${classroom.classroomCode}_seating_${Date.now()}`);
  } else {
    unseated.sort((a, b) =>
      (a.registerId || a.studentEmail).localeCompare(b.registerId || b.studentEmail)
    );
  }

  const freeDesks = orderedDesks.filter((d) => !occupiedKeys.has(`${d.row}:${d.col}`));
  const targetDesks = pickSpreadDesks(freeDesks, occupiedCoords, unseated.length);

  for (let i = 0; i < unseated.length && i < targetDesks.length; i++) {
    unseated[i].seatRow = targetDesks[i].row;
    unseated[i].seatCol = targetDesks[i].col;
    unseated[i].seatLabel = targetDesks[i].seatLabel;
  }

  classroom.seatingConfig.seatingAssigned = true;
  classroom.seatingConfig.seatingAssignedAt = new Date();
  if (classroom.status === "lobby") {
    classroom.status = "seating_assigned";
  }
}

/**
 * Computes round paper allocations honoring each admitted student's existing classroom seat
 * (seatRow, seatCol, seatLabel) so students keep the same desk across Round 1 -> Round 2 -> Round 3
 * while getting conflict-free custom sets and O(n) Fisher-Yates question permutations per round.
 */
async function allocateRoundOnClassroomSeats(classroom, roundObj, syncNotePadCallback = null) {
  const meta = await resolveRoundExamMeta(roundObj.examCode, roundObj.examType);
  if (!meta) {
    throw new Error(`Examination ${roundObj.examCode} could not be found.`);
  }

  if (meta.examType === "interview") {
    // Interview round does not use ExamSeatingPlan; mark all admitted candidates ready
    const admittedCount = classroom.participants.filter((p) => p.status === "admitted").length;
    return { plan: null, conflictCount: 0, allocatedCount: admittedCount, meta };
  }

  const cfg = classroom.seatingConfig || {};
  const safeRows = Math.max(1, Math.min(40, Number(cfg.rows) || 5));
  const safeCols = Math.max(1, Math.min(40, Number(cfg.columns) || 6));
  const neighborMode = cfg.neighborMode === "4-way" ? "4-way" : "8-way";
  const blockedSeats = Array.isArray(cfg.blockedSeats) ? cfg.blockedSeats : [];

  const admitted = classroom.participants.filter((p) => p.status === "admitted");
  // Ensure every admitted student has a seat coordinate before allocating round papers
  const missingSeat = admitted.some((p) => !(p.seatRow > 0 && p.seatCol > 0));
  if (missingSeat || !cfg.seatingAssigned) {
    assignClassroomDeskCoordinates(classroom, { reshuffle: false });
  }

  // Build seat template using existing student coordinates
  const basePayload = generateSeatingPlanPayload({
    examCode: meta.examCode,
    examTitle: meta.examTitle,
    examType: meta.examType,
    roomName: classroom.roomName || classroom.classroomCode,
    rows: safeRows,
    columns: safeCols,
    neighborMode,
    seatingOrderMode: cfg.seatingOrderMode || "fisher_yates",
    blockedSeats,
    students: admitted.map((p) => ({
      email: p.studentEmail,
      name: p.studentName,
      registerId: p.registerId,
    })),
    availableSets: meta.availableSets,
    customSetCount: Number(roundObj.customSetCount || 4),
    customSetLabels: Array.isArray(roundObj.customSetLabels) ? roundObj.customSetLabels : [],
    customQuestionsPerStudent: Number(roundObj.customQuestionsPerStudent || 0),
    questionCount: meta.questionCount,
    codingDrawCount: meta.codingDrawCount,
    questionPoolIds: meta.questionPoolIds,
    shuffleSeed: `${classroom.classroomCode}_R${roundObj.roundIndex}_${meta.examCode}_${Date.now()}`,
  });

  // Map each admitted student strictly onto their fixed classroom desk (seatRow, seatCol)
  const seatByCoord = new Map();
  for (const s of basePayload.seats) {
    seatByCoord.set(`${s.row}:${s.col}`, {
      ...s,
      studentEmail: "",
      studentName: "",
      registerId: "",
      assignedSet: "",
      assignedQuestionIds: [],
      questionOrder: [],
    });
  }

  const effectiveSets =
    meta.examType === "notepad" && Array.isArray(meta.availableSets) && meta.availableSets.length > 0
      ? meta.availableSets
      : buildCustomSetList({
          availableSets: meta.availableSets,
          customSetCount: meta.examType === "notepad" ? Number(roundObj.customSetCount || 4) : 1,
          customSetLabels: meta.examType === "notepad" && Array.isArray(roundObj.customSetLabels) ? roundObj.customSetLabels : [],
        });
  const shuffledSets = fisherYatesShuffle(
    effectiveSets,
    `${classroom.classroomCode}_R${roundObj.roundIndex}_sets_${Date.now()}`
  );
  const offsets =
    neighborMode === "4-way"
      ? [
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
        ]
      : [
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
          [-1, -1],
          [-1, 1],
          [1, -1],
          [1, 1],
        ];

  const poolCount =
    meta.questionPoolIds.length > 0 ? meta.questionPoolIds.length : Number(meta.questionCount || 0);
  const requestedDraw =
    Number(roundObj.customQuestionsPerStudent || 0) > 0
      ? Number(roundObj.customQuestionsPerStudent)
      : Number(meta.codingDrawCount || 0);
  const drawLimit = requestedDraw > 0 && requestedDraw < poolCount ? requestedDraw : poolCount;
  const baseIndices = Array.from({ length: Math.max(0, poolCount) }, (_, idx) => idx);

  const seatedSorted = admitted
    .filter((p) => p.seatRow > 0 && p.seatCol > 0)
    .sort((a, b) => a.seatRow - b.seatRow || a.seatCol - b.seatCol);

  for (const p of seatedSorted) {
    const desk = seatByCoord.get(`${p.seatRow}:${p.seatCol}`);
    if (!desk || desk.blocked) continue;

    const neighborSeats = [];
    for (const [dr, dc] of offsets) {
      const nb = seatByCoord.get(`${p.seatRow + dr}:${p.seatCol + dc}`);
      if (nb && !nb.blocked && nb.studentEmail) neighborSeats.push(nb);
    }

    let chosenSet = "";
    if (meta.examType === "notepad") {
      if (shuffledSets.length >= 4) {
        const slot = ((p.seatRow - 1) % 2) * 2 + ((p.seatCol - 1) % 2);
        const cand = shuffledSets[slot % shuffledSets.length];
        if (!neighborSeats.some((n) => n.assignedSet === cand)) chosenSet = cand;
      }
      if (!chosenSet) {
        const nbCounts = new Map();
        for (const n of neighborSeats) {
          if (n.assignedSet) nbCounts.set(n.assignedSet, (nbCounts.get(n.assignedSet) || 0) + 1);
        }
        chosenSet =
          shuffledSets.find((s) => !nbCounts.has(s)) ||
          shuffledSets.reduce((best, cur) =>
            (nbCounts.get(cur) || 0) < (nbCounts.get(best) || 0) ? cur : best
          );
      }
    }

    const seatSeed = `${classroom.classroomCode}_R${roundObj.roundIndex}_r${p.seatRow}_c${p.seatCol}_${chosenSet || meta.examType}`;
    let qOrder = baseIndices.length > 0 ? fisherYatesShuffle(baseIndices, seatSeed) : [];
    if (qOrder.length > 1 && neighborSeats.length > 0) {
      const nbFirsts = new Set(
        neighborSeats
          .map((n) => (Array.isArray(n.questionOrder) && n.questionOrder.length > 0 ? n.questionOrder[0] : null))
          .filter((v) => v !== null)
      );
      if (nbFirsts.has(qOrder[0])) {
        const swapIdx = qOrder.findIndex((idx) => !nbFirsts.has(idx));
        if (swapIdx > 0) {
          const tmp = qOrder[0];
          qOrder[0] = qOrder[swapIdx];
          qOrder[swapIdx] = tmp;
        }
      }
    }
    if (drawLimit < qOrder.length) qOrder = qOrder.slice(0, drawLimit);

    const assignedIds =
      meta.questionPoolIds.length === poolCount
        ? qOrder.map((idx) => String(meta.questionPoolIds[idx]))
        : [];

    // For CBT rounds: also generate a per-student Fisher-Yates answer/option shuffle map
    const optionOrder = {};
    if (meta.examType === "cbt" && Array.isArray(meta.optionCounts)) {
      for (const qIdx of qOrder) {
        const optLen = Number(meta.optionCounts[qIdx] || 0);
        if (optLen > 1) {
          const optBase = Array.from({ length: optLen }, (_, k) => k);
          optionOrder[String(qIdx)] = fisherYatesShuffle(optBase, `${seatSeed}_q${qIdx}_opts`);
        }
      }
    }

    desk.studentEmail = p.studentEmail;
    desk.studentName = p.studentName;
    desk.registerId = p.registerId;
    desk.assignedSet = chosenSet;
    desk.questionOrder = qOrder;
    desk.optionOrder = optionOrder;
    desk.assignedQuestionIds = assignedIds;
    desk.seatSeed = seatSeed;
  }

  const finalSeats = [];
  for (let r = 1; r <= safeRows; r++) {
    for (let c = 1; c <= safeCols; c++) {
      finalSeats.push(seatByCoord.get(`${r}:${c}`));
    }
  }

  const conflicts = auditSeatingConflicts(finalSeats, safeRows, safeCols, neighborMode, meta.examType);
  const occupiedCount = finalSeats.filter((s) => !s.blocked && Boolean(s.studentEmail)).length;

  const savedPlan = await ExamSeatingPlan.findOneAndUpdate(
    { examCode: meta.examCode, roomName: classroom.roomName || classroom.classroomCode },
    {
      $set: {
        ...basePayload,
        roomName: classroom.roomName || classroom.classroomCode,
        seats: finalSeats,
        occupiedCount,
        conflictCount: conflicts.length,
        conflicts,
        status: "saved",
        savedAt: new Date(),
        createdBy: classroom.createdBy || "",
      },
    },
    { upsert: true, new: true }
  ).lean();

  if (meta.examType === "notepad" && typeof syncNotePadCallback === "function") {
    syncNotePadCallback(meta.examCode, savedPlan.seats);
  }

  if (meta.examType === "coding") {
    const seatedEmails = admitted.map((p) => p.studentEmail);
    const updateOps = {
      status: "published",
    };
    const codingDoc = await CodingExam.findOne({ examCode: meta.examCode }).select("assignedCandidates startTime endTime");
    if (codingDoc) {
      const nowMs = Date.now();
      const windowPatch = {};
      if (new Date(codingDoc.endTime).getTime() <= nowMs) {
        windowPatch.endTime = roundObj.scheduledEndTime || new Date(nowMs + 2 * 60 * 60 * 1000);
      }
      if (new Date(codingDoc.startTime).getTime() > nowMs) {
        windowPatch.startTime = new Date(nowMs - 60 * 1000);
      }
      const queryUpdate = { $set: { ...updateOps, ...windowPatch } };
      if (seatedEmails.length > 0) {
        queryUpdate.$addToSet = { assignedCandidates: { $each: seatedEmails } };
      }
      await CodingExam.updateOne({ _id: codingDoc._id }, queryUpdate);
    }
  } else {
    // Ensure CBT / NotePad exam window is open for admitted classroom candidates if scheduled now
    const examDoc = await Exam.findOne({ examCode: meta.examCode }).select("startTime endTime");
    if (examDoc) {
      const now = new Date();
      const patch = {};
      if (examDoc.startTime && new Date(examDoc.startTime).getTime() > now.getTime()) {
        patch.startTime = new Date(now.getTime() - 60 * 1000);
      }
      if (examDoc.endTime && new Date(examDoc.endTime).getTime() <= now.getTime()) {
        patch.endTime = roundObj.scheduledEndTime || new Date(now.getTime() + 2 * 60 * 60 * 1000);
      }
      if (Object.keys(patch).length > 0) {
        await Exam.updateOne({ _id: examDoc._id }, { $set: patch });
      }
    }
  }

  return {
    plan: savedPlan,
    conflictCount: conflicts.length,
    allocatedCount: occupiedCount,
    meta,
  };
}

function broadcastClassroomState(classroom) {
  if (!classroom || typeof proctorStreamHub.broadcastRoomEvent !== "function") return;
  const obj = typeof classroom.toObject === "function" ? classroom.toObject() : classroom;
  proctorStreamHub.broadcastRoomEvent(obj.classroomCode, {
    type: "classroom_state_update",
    classroomCode: obj.classroomCode,
    classroom: obj,
  });
}

async function launchClassroomRound(classroomCode, roundIndex, syncNotePadCallback = null) {
  const cleanCode = String(classroomCode || "").trim().toUpperCase();
  const lockKey = `${cleanCode}:${roundIndex}`;
  if (roundTransitionLocks.has(lockKey)) return null;
  roundTransitionLocks.add(lockKey);

  try {
    const classroom = await ClassroomSession.findOne({ classroomCode: cleanCode });
    if (!classroom) throw new Error("Classroom not found.");

    const targetRound = classroom.rounds.find((r) => Number(r.roundIndex) === Number(roundIndex));
    if (!targetRound) throw new Error(`Round ${roundIndex} not found in classroom ${cleanCode}.`);

    const now = new Date();
    // Close any previously live round cleanly before starting this round
    for (const r of classroom.rounds) {
      if (r.roundIndex !== targetRound.roundIndex && r.status === "live") {
        r.status = "closed";
        r.closedAt = now;
      }
    }

    const result = await allocateRoundOnClassroomSeats(classroom, targetRound, syncNotePadCallback);

    // If manually launching/re-launching a round whose scheduledEndTime has already passed
    // (or is about to expire within 60s), extend its window so syncScheduledClassrooms
    // does NOT immediately auto-close the round right after launch.
    const existingStartMs = targetRound.scheduledStartTime
      ? new Date(targetRound.scheduledStartTime).getTime()
      : NaN;
    const existingEndMs = targetRound.scheduledEndTime
      ? new Date(targetRound.scheduledEndTime).getTime()
      : NaN;
    if (Number.isFinite(existingEndMs) && existingEndMs <= now.getTime() + 60 * 1000) {
      const origDurationMs =
        Number.isFinite(existingStartMs) && existingEndMs > existingStartMs
          ? existingEndMs - existingStartMs
          : 60 * 60 * 1000;
      const safeDurationMs = Math.max(5 * 60 * 1000, Math.min(24 * 60 * 60 * 1000, origDurationMs));
      targetRound.scheduledStartTime = now;
      targetRound.scheduledEndTime = new Date(now.getTime() + safeDurationMs);
    }

    targetRound.status = "live";
    targetRound.launchedAt = now;
    targetRound.closedAt = null;
    targetRound.conflictCount = result.conflictCount;
    targetRound.allocatedCount = result.allocatedCount;

    classroom.activeRoundIndex = targetRound.roundIndex;
    classroom.status = "in_progress";

    for (const p of classroom.participants) {
      if (p.status === "admitted") {
        p.currentRoundStatus = "waiting";
      }
    }

    await classroom.save();
    broadcastClassroomState(classroom);
    return { classroom: classroom.toObject(), round: targetRound, ...result };
  } finally {
    roundTransitionLocks.delete(lockKey);
  }
}

async function closeClassroomRound(classroomCode, roundIndex) {
  const cleanCode = String(classroomCode || "").trim().toUpperCase();
  const classroom = await ClassroomSession.findOne({ classroomCode: cleanCode });
  if (!classroom) throw new Error("Classroom not found.");

  const targetRound = classroom.rounds.find((r) => Number(r.roundIndex) === Number(roundIndex));
  if (!targetRound) throw new Error(`Round ${roundIndex} not found.`);

  targetRound.status = "closed";
  targetRound.closedAt = new Date();

  if (classroom.activeRoundIndex === targetRound.roundIndex) {
    classroom.activeRoundIndex = 0;
  }

  for (const p of classroom.participants) {
    if (p.status === "admitted" && p.currentRoundStatus !== "terminated") {
      p.currentRoundStatus = "waiting";
    }
  }

  // Do NOT auto-mark the entire classroom as "completed" when closing an individual round:
  // closing a round should keep students connected in the hall with webcam + screen share active
  // so the admin can launch/re-launch rounds. Only explicit End Drive marks status = "completed".
  const hasLiveRound = classroom.rounds.some((r) => r.status === "live");
  if (!hasLiveRound && classroom.status !== "completed") {
    classroom.status = classroom.seatingConfig?.seatingAssigned ? "seating_assigned" : "lobby";
  }

  await classroom.save();
  broadcastClassroomState(classroom);
  return classroom.toObject();
}

/**
 * Evaluates scheduled start/end times for one classroom or all active classrooms
 * so autoLaunch rounds open & close automatically right on schedule.
 */
async function syncScheduledClassrooms(classroomCode = null, syncNotePadCallback = null) {
  const nowMs = Date.now();
  const query = classroomCode
    ? { classroomCode: String(classroomCode).trim().toUpperCase() }
    : { status: { $ne: "completed" }, "rounds.0": { $exists: true } };

  const classrooms = await ClassroomSession.find(query);
  for (const cls of classrooms) {
    let changed = false;

    // Auto-close expired live rounds
    let closedAny = false;
    for (const r of cls.rounds) {
      if (r.status === "live" && r.scheduledEndTime && new Date(r.scheduledEndTime).getTime() <= nowMs) {
        await closeClassroomRound(cls.classroomCode, r.roundIndex).catch(() => {});
        r.status = "closed";
        closedAny = true;
      }
    }

    // Re-evaluate immediately in the SAME tick so the next scheduled round starts right on time
    // instead of waiting an extra polling interval after the previous round closes.
    const freshCls = closedAny
      ? await ClassroomSession.findOne({ classroomCode: cls.classroomCode })
      : cls;
    if (!freshCls || freshCls.status === "completed") continue;

    // Auto-launch next due round when scheduledStartTime <= now
    const hasLive = freshCls.rounds.some((r) => r.status === "live");
    if (!hasLive) {
      const dueRound = freshCls.rounds
        .filter(
          (r) =>
            r.status === "scheduled" &&
            r.autoLaunch !== false &&
            r.scheduledStartTime &&
            new Date(r.scheduledStartTime).getTime() <= nowMs &&
            (!r.scheduledEndTime || new Date(r.scheduledEndTime).getTime() > nowMs)
        )
        .sort((a, b) => a.roundIndex - b.roundIndex)[0];

      if (dueRound && freshCls.participants.some((p) => p.status === "admitted")) {
        await launchClassroomRound(freshCls.classroomCode, dueRound.roundIndex, syncNotePadCallback).catch((err) => {
          console.error(`Auto-launch failed for ${freshCls.classroomCode} round ${dueRound.roundIndex}:`, err.message);
        });
      }
    }
  }
}

module.exports = {
  generateUniqueClassroomCode,
  resolveRoundExamMeta,
  assignClassroomDeskCoordinates,
  allocateRoundOnClassroomSeats,
  launchClassroomRound,
  closeClassroomRound,
  syncScheduledClassrooms,
  broadcastClassroomState,
};

