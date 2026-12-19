const ClassroomSession = require("../models/ClassroomSession");
const ExamSeatingPlan = require("../models/ExamSeatingPlan");
const InterviewTemplate = require("../models/interview/InterviewTemplate");
const Exam = require("../models/Exam");
const CodingExam = require("../models/CodingExam");
const {
  generateUniqueClassroomCode,
  resolveRoundExamMeta,
  assignClassroomDeskCoordinates,
  launchClassroomRound,
  closeClassroomRound,
  syncScheduledClassrooms,
  broadcastClassroomState,
} = require("../services/classroomSessionService");
const { formatSeatLabel } = require("../services/seatingAllocationService");
const examController = require("./examController");

function getAllocationModeForType(examType) {
  if (examType === "notepad") return "sets";
  if (examType === "cbt") return "shuffle_qa";
  if (examType === "coding") return "random_draw";
  if (examType === "interview") return "individual";
  return "sets";
}

async function buildRoundSnapshots(classroom) {
  const obj = typeof classroom.toObject === "function" ? classroom.toObject() : { ...classroom };
  const liveRound = (obj.rounds || []).find(
    (r) => r.status === "live" || r.roundIndex === obj.activeRoundIndex
  );

  let activeSeatMap = {};
  if (liveRound && liveRound.examCode && liveRound.examType !== "interview") {
    const plan = await ExamSeatingPlan.findOne({
      examCode: liveRound.examCode,
      roomName: obj.roomName || obj.classroomCode,
      status: { $ne: "draft" },
    }).lean();
    if (plan?.seats) {
      for (const s of plan.seats) {
        if (!s.blocked && s.studentEmail) {
          activeSeatMap[s.studentEmail.toLowerCase()] = {
            allocationMode: getAllocationModeForType(liveRound.examType),
            assignedSet: liveRound.examType === "notepad" ? s.assignedSet || "" : "",
            seatLabel: s.seatLabel || "",
            questionCount: Array.isArray(s.questionOrder) ? s.questionOrder.length : 0,
            assignedQuestionCount: Array.isArray(s.assignedQuestionIds) ? s.assignedQuestionIds.length : 0,
            questionOrder: s.questionOrder || [],
            optionOrder: s.optionOrder || {},
          };
        }
      }
    }
  }

  // Real submission / termination status per examCode per studentEmail so
  // already-submitted rounds always show "Submitted" instead of "Click to Start Exam".
  const submittedByExam = {};
  const submittedSummaryByExam = {};
  const participantEmails = (obj.participants || [])
    .map((p) => String(p.studentEmail || "").trim().toLowerCase())
    .filter(Boolean);

  if (participantEmails.length > 0 && Array.isArray(obj.rounds) && obj.rounds.length > 0) {
    const mongoose = require("mongoose");
    const uniqueCodes = new Set();
    for (const r of obj.rounds) {
      const rc = String(r.examCode || "").trim().toUpperCase();
      if (!rc || uniqueCodes.has(rc)) continue;
      uniqueCodes.add(rc);
      submittedByExam[rc] = {};
      submittedSummaryByExam[rc] = {};

      if (r.examType === "cbt" || r.examType === "notepad") {
        const docs = await mongoose.connection
          .collection(`${rc}_results`)
          .find({ studentEmail: { $in: participantEmails } })
          .project({ studentEmail: 1, studentName: 1, score: 1, totalMarks: 1, submittedAt: 1, terminated: 1 })
          .toArray()
          .catch(() => []);
        for (const d of docs) {
          const em = String(d.studentEmail || "").trim().toLowerCase();
          if (em) {
            submittedByExam[rc][em] = d.terminated ? "terminated" : "submitted";
            submittedSummaryByExam[rc][em] = {
              studentEmail: em,
              studentName: d.studentName || "",
              score: Number(d.score || 0),
              totalMarks: Number(d.totalMarks || 0),
              submittedAt: d.submittedAt || null,
              terminated: Boolean(d.terminated),
            };
          }
        }
      } else if (r.examType === "coding" && r.examId) {
        const CandidateCodingAttempt = require("../models/CandidateCodingAttempt");
        const atts = await CandidateCodingAttempt.find({
          examId: r.examId,
          candidateEmail: { $in: participantEmails },
        })
          .select("candidateEmail candidateName status isTerminated totalScore maxScore submittedAt")
          .lean()
          .catch(() => []);
        for (const a of atts) {
          const em = String(a.candidateEmail || "").trim().toLowerCase();
          if (!em) continue;
          const isDone = ["submitted", "auto_submitted", "evaluated"].includes(String(a.status || "").toLowerCase());
          if (a.isTerminated) {
            submittedByExam[rc][em] = "terminated";
            submittedSummaryByExam[rc][em] = {
              studentEmail: em,
              studentName: a.candidateName || "",
              score: Number(a.totalScore || 0),
              totalMarks: Number(a.maxScore || 0),
              submittedAt: a.submittedAt || null,
              terminated: true,
            };
          } else if (isDone) {
            submittedByExam[rc][em] = "submitted";
            submittedSummaryByExam[rc][em] = {
              studentEmail: em,
              studentName: a.candidateName || "",
              score: Number(a.totalScore || 0),
              totalMarks: Number(a.maxScore || 0),
              submittedAt: a.submittedAt || null,
              terminated: false,
            };
          }
        }
      }
    }
  }

  return { ...obj, activeSeatMap, submittedByExam, submittedSummaryByExam };
}

exports.getClassroomCatalog = async (_req, res) => {
  try {
    const CodingQuestion = require("../models/CodingQuestion");
    const [standardExams, codingExams, interviews] = await Promise.all([
      Exam.find({})
        .sort({ createdAt: -1 })
        .select("_id title examCode duration assessmentType questionSets.setName questions")
        .lean(),
      CodingExam.find({})
        .sort({ createdAt: -1 })
        .select("_id title examCode durationMinutes questionsPerCandidate questionIds")
        .lean(),
      InterviewTemplate.find({})
        .sort({ createdAt: -1 })
        .select("_id title interviewCode totalDurationMinutes numberOfQuestions")
        .lean(),
    ]);

    // Pre-fetch coding pool counts in one aggregation
    const codingPoolCounts = await CodingQuestion.aggregate([
      { $group: { _id: "$examId", count: { $sum: 1 } } },
    ]).catch(() => []);
    const poolCountByExamId = new Map(
      codingPoolCounts.map((row) => [String(row._id), Number(row.count || 0)])
    );

    const items = [];
    for (const ex of standardExams) {
      if (ex.assessmentType === "online_coding") continue;
      const isNotepad =
        ex.assessmentType === "paper_code" ||
        ex.assessmentType === "coding_hybrid" ||
        (Array.isArray(ex.questionSets) && ex.questionSets.length > 0);
      const setLabels = isNotepad
        ? (ex.questionSets || []).map((s, idx) => s.setName || `Set ${String.fromCharCode(65 + idx)}`)
        : [];
      const qCount = isNotepad ? 0 : Array.isArray(ex.questions) ? ex.questions.length : 0;
      items.push({
        examCode: ex.examCode,
        examId: ex._id.toString(),
        title: ex.title,
        examType: isNotepad ? "notepad" : "cbt",
        allocationMode: isNotepad ? "sets" : "shuffle_qa",
        durationMinutes: Number(ex.duration || 60),
        setCount: setLabels.length,
        setLabels,
        questionCount: qCount,
        shuffleOptions: !isNotepad,
      });
    }
    for (const cex of codingExams) {
      const poolSize =
        poolCountByExamId.get(cex._id.toString()) ||
        (Array.isArray(cex.questionIds) ? cex.questionIds.length : 0);
      const drawCount = Number(cex.questionsPerCandidate || 0) || poolSize;
      items.push({
        examCode: cex.examCode,
        examId: cex._id.toString(),
        title: cex.title,
        examType: "coding",
        allocationMode: "random_draw",
        durationMinutes: Number(cex.durationMinutes || 60),
        poolSize,
        drawCount: Math.min(drawCount, poolSize || drawCount),
      });
    }
    for (const iv of interviews) {
      items.push({
        examCode: iv.interviewCode,
        examId: iv._id.toString(),
        title: iv.title,
        examType: "interview",
        allocationMode: "individual",
        durationMinutes: Number(iv.totalDurationMinutes || 15),
        questionCount: Number(iv.numberOfQuestions || 5),
      });
    }

    res.json({ success: true, exams: items });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.listClassrooms = async (_req, res) => {
  try {
    const list = await ClassroomSession.find({}).sort({ createdAt: -1 }).lean();
    res.json({ success: true, classrooms: list });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.createClassroom = async (req, res) => {
  try {
    const {
      classroomCode = "",
      title = "Live Examination Classroom",
      roomName = "Hall A",
      rows = 5,
      columns = 6,
      neighborMode = "8-way",
      seatingOrderMode = "fisher_yates",
      rounds = [],
      createdBy = "",
    } = req.body || {};

    const finalCode = classroomCode
      ? String(classroomCode).trim().toUpperCase().replace(/\s+/g, "-")
      : await generateUniqueClassroomCode("CLS");

    const exists = await ClassroomSession.exists({ classroomCode: finalCode });
    if (exists) {
      return res.status(409).json({ success: false, message: `Classroom code ${finalCode} already exists.` });
    }

    const formattedRounds = [];
    for (let i = 0; i < (Array.isArray(rounds) ? rounds.length : 0); i++) {
      const r = rounds[i];
      if (!r?.examCode) continue;
      const meta = await resolveRoundExamMeta(r.examCode, r.examType);
      if (!meta) continue;
      const dynamicSets =
        meta.examType === "notepad" && Array.isArray(meta.availableSets)
          ? meta.availableSets
          : [];
      formattedRounds.push({
        roundIndex: i + 1,
        examCode: meta.examCode,
        examId: meta.examId,
        examTitle: meta.examTitle,
        examType: meta.examType,
        allocationMode: getAllocationModeForType(meta.examType),
        scheduledStartTime: r.scheduledStartTime ? new Date(r.scheduledStartTime) : null,
        scheduledEndTime: r.scheduledEndTime ? new Date(r.scheduledEndTime) : null,
        autoLaunch: r.autoLaunch !== false,
        customSetCount: meta.examType === "notepad" ? dynamicSets.length : 0,
        customSetLabels: meta.examType === "notepad" ? dynamicSets : [],
        customQuestionsPerStudent: Math.max(0, Number(r.customQuestionsPerStudent || 0)),
        status: "scheduled",
      });
    }

    const created = await ClassroomSession.create({
      classroomCode: finalCode,
      title: String(title || "Live Examination Classroom").trim(),
      roomName: String(roomName || "Hall A").trim(),
      status: "lobby",
      seatingConfig: {
        rows: Math.max(1, Math.min(40, Number(rows) || 5)),
        columns: Math.max(1, Math.min(40, Number(columns) || 6)),
        neighborMode: neighborMode === "4-way" ? "4-way" : "8-way",
        seatingOrderMode: seatingOrderMode || "fisher_yates",
        blockedSeats: [],
        seatingAssigned: false,
      },
      participants: [],
      rounds: formattedRounds,
      activeRoundIndex: 0,
      createdBy: String(createdBy || "").toLowerCase(),
    });

    res.status(201).json({
      success: true,
      message: `Classroom ${created.classroomCode} created successfully.`,
      classroom: created.toObject(),
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.getClassroomState = async (req, res) => {
  try {
    const cleanCode = String(req.params.code || "").trim().toUpperCase();
    await syncScheduledClassrooms(cleanCode, examController.syncSeatingSetAllocations);

    const classroom = await ClassroomSession.findOne({ classroomCode: cleanCode });
    if (!classroom) {
      return res.status(404).json({ success: false, message: "Classroom code not found." });
    }

    const payload = await buildRoundSnapshots(classroom);
    res.json({ success: true, classroom: payload, serverTime: new Date().toISOString() });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.updateClassroomRounds = async (req, res) => {
  try {
    const cleanCode = String(req.params.code || "").trim().toUpperCase();
    const { rounds = [], title, roomName, lockRounds } = req.body || {};

    const classroom = await ClassroomSession.findOne({ classroomCode: cleanCode });
    if (!classroom) {
      return res.status(404).json({ success: false, message: "Classroom not found." });
    }

    if (classroom.roundsLocked && Array.isArray(rounds)) {
      return res.status(409).json({
        success: false,
        message: "Rounds are locked. Unlock rounds before adding, reordering, or deleting.",
      });
    }

    if (title) classroom.title = String(title).trim();
    if (roomName) classroom.roomName = String(roomName).trim();

    if (Array.isArray(rounds)) {
      const nextRounds = [];
      for (let i = 0; i < rounds.length; i++) {
        const r = rounds[i];
        if (!r?.examCode) continue;
        const meta = await resolveRoundExamMeta(r.examCode, r.examType);
        if (!meta) continue;
        const existingRound = classroom.rounds.find(
          (er) => Number(er.roundIndex) === Number(r.roundIndex) && er.examCode === meta.examCode
        );
        const dynamicSets =
          meta.examType === "notepad" && Array.isArray(meta.availableSets)
            ? meta.availableSets
            : [];
        nextRounds.push({
          roundIndex: i + 1,
          examCode: meta.examCode,
          examId: meta.examId,
          examTitle: meta.examTitle,
          examType: meta.examType,
          allocationMode: getAllocationModeForType(meta.examType),
          scheduledStartTime: r.scheduledStartTime ? new Date(r.scheduledStartTime) : null,
          scheduledEndTime: r.scheduledEndTime ? new Date(r.scheduledEndTime) : null,
          autoLaunch: r.autoLaunch !== false,
          customSetCount: meta.examType === "notepad" ? dynamicSets.length : 0,
          customSetLabels: meta.examType === "notepad" ? dynamicSets : [],
          customQuestionsPerStudent: Math.max(0, Number(r.customQuestionsPerStudent || 0)),
          status: existingRound?.status || "scheduled",
          launchedAt: existingRound?.launchedAt || null,
          closedAt: existingRound?.closedAt || null,
          conflictCount: existingRound?.conflictCount || 0,
          allocatedCount: existingRound?.allocatedCount || 0,
        });
      }
      classroom.rounds = nextRounds;
      const liveNow = nextRounds.find((nr) => nr.status === "live");
      classroom.activeRoundIndex = liveNow ? liveNow.roundIndex : 0;
    }

    if (typeof lockRounds === "boolean") {
      classroom.roundsLocked = lockRounds;
      classroom.roundsLockedAt = lockRounds ? new Date() : null;
    }

    await classroom.save();
    broadcastClassroomState(classroom);
    res.json({ success: true, classroom: await buildRoundSnapshots(classroom) });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.setRoundsLock = async (req, res) => {
  try {
    const cleanCode = String(req.params.code || "").trim().toUpperCase();
    const locked = Boolean(req.body?.locked);

    const classroom = await ClassroomSession.findOne({ classroomCode: cleanCode });
    if (!classroom) {
      return res.status(404).json({ success: false, message: "Classroom not found." });
    }

    classroom.roundsLocked = locked;
    classroom.roundsLockedAt = locked ? new Date() : null;
    await classroom.save();
    broadcastClassroomState(classroom);

    res.json({
      success: true,
      message: locked
        ? "Rounds saved and locked successfully."
        : "Rounds unlocked. You can now reorder, add, or delete rounds.",
      classroom: await buildRoundSnapshots(classroom),
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.joinClassroom = async (req, res) => {
  try {
    const cleanCode = String(req.params.code || "").trim().toUpperCase();
    const { studentEmail, studentName = "", registerId = "", batch = "" } = req.body || {};
    const cleanEmail = String(studentEmail || "").trim().toLowerCase();

    if (!cleanEmail) {
      return res.status(400).json({ success: false, message: "Student email is required to join classroom." });
    }

    const classroom = await ClassroomSession.findOne({ classroomCode: cleanCode });
    if (!classroom) {
      return res.status(404).json({ success: false, message: `Invalid Classroom Code (${cleanCode}).` });
    }

    let participant = classroom.participants.find((p) => p.studentEmail === cleanEmail);
    if (!participant) {
      classroom.participants.push({
        studentEmail: cleanEmail,
        studentName: String(studentName || cleanEmail.split("@")[0]).trim(),
        registerId: String(registerId || "").trim().toUpperCase(),
        batch: String(batch || "").trim(),
        status: "pending",
        requestedAt: new Date(),
      });
      await classroom.save();
      broadcastClassroomState(classroom);
    } else if (participant.status === "terminated") {
      return res.status(403).json({
        success: false,
        message: "You have been terminated from this classroom for malpractice/copying and cannot rejoin or attend further exams.",
      });
    } else if (participant.status === "rejected") {
      // Allow re-request if student tries joining again after fixing setup
      participant.status = "pending";
      participant.requestedAt = new Date();
      participant.rejectedAt = null;
      await classroom.save();
      broadcastClassroomState(classroom);
    }

    const payload = await buildRoundSnapshots(classroom);
    res.json({
      success: true,
      classroom: payload,
      participant: classroom.participants.find((p) => p.studentEmail === cleanEmail),
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.admitOrRejectParticipants = async (req, res) => {
  try {
    const cleanCode = String(req.params.code || "").trim().toUpperCase();
    const { action = "admit", emails = [] } = req.body || {};

    const classroom = await ClassroomSession.findOne({ classroomCode: cleanCode });
    if (!classroom) {
      return res.status(404).json({ success: false, message: "Classroom not found." });
    }

    const emailSet = new Set(
      (Array.isArray(emails) ? emails : []).map((e) => String(e || "").trim().toLowerCase()).filter(Boolean)
    );
    const now = new Date();

    if (action === "remove") {
      classroom.participants = (classroom.participants || []).filter(
        (p) => !emailSet.has(p.studentEmail)
      );
    } else {
      for (const p of classroom.participants) {
        const targetMatch =
          action === "admit_all" || action === "reject_all"
            ? p.status === "pending"
            : emailSet.has(p.studentEmail);
        if (!targetMatch) continue;

        if (action === "admit" || action === "admit_all") {
          p.status = "admitted";
          p.admittedAt = now;
          p.rejectedAt = null;
        } else if (action === "reject" || action === "reject_all") {
          p.status = "rejected";
          p.rejectedAt = now;
          p.seatRow = 0;
          p.seatCol = 0;
          p.seatLabel = "";
        } else if (action === "terminate") {
          p.status = "terminated";
          p.currentRoundStatus = "terminated";
          p.seatRow = 0;
          p.seatCol = 0;
          p.seatLabel = "";
        } else if (action === "reinstate") {
          p.status = "admitted";
          p.currentRoundStatus = "waiting";
          p.violationCount = 0;
          p.lastViolationReason = "";
          p.admittedAt = now;
          p.rejectedAt = null;
        }
      }
    }

    // When admin explicitly reinstates a student, also clear stale terminated records
    // inside this classroom's CBT / NotePad / Coding rounds so they can re-enter cleanly.
    if (action === "reinstate" && emailSet.size > 0) {
      const targetEmails = Array.from(emailSet);
      const roundExamCodes = (classroom.rounds || [])
        .map((r) => String(r.examCode || "").trim().toUpperCase())
        .filter(Boolean);
      const roundExamIds = (classroom.rounds || [])
        .map((r) => r.examId)
        .filter(Boolean);

      if (roundExamCodes.length > 0) {
        const mongoose = require("mongoose");
        const Result = require("../models/Result");
        await Result.deleteMany({
          examCode: { $in: roundExamCodes },
          studentEmail: { $in: targetEmails },
          terminated: true,
        }).catch(() => {});

        // Also clear from dynamic per-exam `${EXAMCODE}_results` collections used by getExamByCode
        for (const rc of roundExamCodes) {
          await mongoose.connection
            .collection(`${rc}_results`)
            .deleteMany({
              studentEmail: { $in: targetEmails },
              terminated: true,
            })
            .catch(() => {});
        }
      }
      if (roundExamIds.length > 0) {
        const CandidateCodingAttempt = require("../models/CandidateCodingAttempt");
        await CandidateCodingAttempt.updateMany(
          {
            examId: { $in: roundExamIds },
            candidateEmail: { $in: targetEmails },
            isTerminated: true,
          },
          {
            $set: {
              isTerminated: false,
              terminationReason: "",
              status: "in_progress",
              tabSwitchCount: 0,
              fullscreenExitCount: 0,
            },
          }
        ).catch(() => {});
      }
    }

    // If classroom seating has already been assigned, auto-seat newly admitted/reinstated students onto open desks
    if (
      (action === "admit" || action === "admit_all" || action === "reinstate") &&
      classroom.seatingConfig?.seatingAssigned
    ) {
      assignClassroomDeskCoordinates(classroom, { reshuffle: false });
    }

    await classroom.save();
    broadcastClassroomState(classroom);
    res.json({ success: true, classroom: await buildRoundSnapshots(classroom) });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.assignSeating = async (req, res) => {
  try {
    const cleanCode = String(req.params.code || "").trim().toUpperCase();
    const {
      rows,
      columns,
      neighborMode,
      seatingOrderMode,
      blockedSeats,
      reshuffle = true,
    } = req.body || {};

    const classroom = await ClassroomSession.findOne({ classroomCode: cleanCode });
    if (!classroom) {
      return res.status(404).json({ success: false, message: "Classroom not found." });
    }

    if (rows !== undefined) classroom.seatingConfig.rows = Math.max(1, Math.min(40, Number(rows) || 5));
    if (columns !== undefined) classroom.seatingConfig.columns = Math.max(1, Math.min(40, Number(columns) || 6));
    if (neighborMode === "4-way" || neighborMode === "8-way") {
      classroom.seatingConfig.neighborMode = neighborMode;
    }
    if (seatingOrderMode) classroom.seatingConfig.seatingOrderMode = seatingOrderMode;
    if (Array.isArray(blockedSeats)) classroom.seatingConfig.blockedSeats = blockedSeats;

    assignClassroomDeskCoordinates(classroom, { reshuffle: Boolean(reshuffle) });

    await classroom.save();
    broadcastClassroomState(classroom);
    res.json({
      success: true,
      message: `Seating order assigned for ${
        classroom.participants.filter((p) => p.status === "admitted" && p.seatLabel).length
      } admitted candidate(s).`,
      classroom: await buildRoundSnapshots(classroom),
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.swapOrBlockDesk = async (req, res) => {
  try {
    const cleanCode = String(req.params.code || "").trim().toUpperCase();
    const { action = "swap", seatA, seatB } = req.body || {};

    const classroom = await ClassroomSession.findOne({ classroomCode: cleanCode });
    if (!classroom) {
      return res.status(404).json({ success: false, message: "Classroom not found." });
    }

    if (action === "toggle_block" && seatA) {
      const r = Number(seatA.row);
      const c = Number(seatA.col);
      const blocked = classroom.seatingConfig.blockedSeats || [];
      const idx = blocked.findIndex((b) => b.row === r && b.col === c);
      if (idx >= 0) {
        blocked.splice(idx, 1);
      } else {
        blocked.push({ row: r, col: c });
        const occupant = classroom.participants.find((p) => p.seatRow === r && p.seatCol === c);
        if (occupant) {
          occupant.seatRow = 0;
          occupant.seatCol = 0;
          occupant.seatLabel = "";
        }
      }
      classroom.seatingConfig.blockedSeats = blocked;
    } else if (seatA && seatB) {
      const rA = Number(seatA.row);
      const cA = Number(seatA.col);
      const rB = Number(seatB.row);
      const cB = Number(seatB.col);

      const occA = classroom.participants.find((p) => p.status === "admitted" && p.seatRow === rA && p.seatCol === cA);
      const occB = classroom.participants.find((p) => p.status === "admitted" && p.seatRow === rB && p.seatCol === cB);

      if (occA) {
        occA.seatRow = rB;
        occA.seatCol = cB;
        occA.seatLabel = formatSeatLabel(rB, cB);
      }
      if (occB) {
        occB.seatRow = rA;
        occB.seatCol = cA;
        occB.seatLabel = formatSeatLabel(rA, cA);
      }
    }

    await classroom.save();
    broadcastClassroomState(classroom);
    res.json({ success: true, classroom: await buildRoundSnapshots(classroom) });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.launchRound = async (req, res) => {
  try {
    const cleanCode = String(req.params.code || "").trim().toUpperCase();
    const roundIndex = Number(req.params.roundIndex);

    const outcome = await launchClassroomRound(cleanCode, roundIndex, examController.syncSeatingSetAllocations);
    const classroomPayload = await buildRoundSnapshots(outcome.classroom);

    res.json({
      success: true,
      message: `Round ${roundIndex} (${outcome.round.examTitle}) is LIVE for ${outcome.allocatedCount} student(s) with ${outcome.conflictCount} surrounding conflict(s).`,
      classroom: classroomPayload,
      round: outcome.round,
    });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.closeRound = async (req, res) => {
  try {
    const cleanCode = String(req.params.code || "").trim().toUpperCase();
    const roundIndex = Number(req.params.roundIndex);

    const updated = await closeClassroomRound(cleanCode, roundIndex);
    const classroomPayload = await buildRoundSnapshots(updated);

    res.json({
      success: true,
      message: `Round ${roundIndex} closed.`,
      classroom: classroomPayload,
    });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.getActiveClassroomExamMap = async (req, res) => {
  try {
    const rooms = await ClassroomSession.find({ status: { $ne: "completed" } })
      .select("classroomCode title status activeRoundIndex rounds")
      .lean();
    const map = {};
    for (const room of rooms) {
      for (const r of room.rounds || []) {
        const code = String(r.examCode || "").trim().toUpperCase();
        if (!code) continue;
        // Prefer classrooms with a live round on this exam if multiple exist
        if (!map[code] || r.status === "live") {
          map[code] = {
            classroomCode: room.classroomCode,
            title: room.title,
            classroomStatus: room.status,
            roundIndex: r.roundIndex,
            roundStatus: r.status,
            examType: r.examType,
          };
        }
      }
    }
    res.json({ success: true, examMap: map });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.endClassroomDrive = async (req, res) => {
  try {
    const cleanCode = String(req.params.code || "").trim().toUpperCase();
    const classroom = await ClassroomSession.findOne({ classroomCode: cleanCode });
    if (!classroom) {
      return res.status(404).json({ success: false, message: "Classroom not found." });
    }
    const now = new Date();
    for (const r of classroom.rounds || []) {
      if (r.status === "live") {
        r.status = "closed";
        r.closedAt = now;
      }
    }
    classroom.activeRoundIndex = 0;
    classroom.status = "completed";
    await classroom.save();
    broadcastClassroomState(classroom);
    res.json({
      success: true,
      message: `Classroom drive ${cleanCode} ended. All live rounds closed.`,
      classroom: await buildRoundSnapshots(classroom),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || "Failed to end classroom drive." });
  }
};

exports.updateParticipantStatus = async (req, res) => {
  try {
    const cleanCode = String(req.params.code || "").trim().toUpperCase();
    const {
      studentEmail,
      roundStatus = "in_exam",
      roundIndex = 0,
      incrementViolation = false,
      violationReason = "",
      screenShareActive,
      cameraActive,
    } = req.body || {};
    const cleanEmail = String(studentEmail || "").trim().toLowerCase();

    const classroom = await ClassroomSession.findOne({ classroomCode: cleanCode });
    if (!classroom) {
      return res.status(404).json({ success: false, message: "Classroom not found." });
    }

    const p = classroom.participants.find((x) => x.studentEmail === cleanEmail);
    if (p) {
      if (p.status === "terminated") {
        // Terminated participants stay permanently barred from further rounds
        return res.json({ success: true, terminated: true });
      }
      if (typeof screenShareActive === "boolean") {
        p.screenShareActive = screenShareActive;
      }
      if (typeof cameraActive === "boolean") {
        p.cameraActive = cameraActive;
      }
      if (incrementViolation) {
        p.violationCount = (p.violationCount || 0) + 1;
        if (violationReason) p.lastViolationReason = String(violationReason).trim().slice(0, 160);
      }
      const autoTerminate = p.violationCount >= 3 || roundStatus === "terminated";
      if (autoTerminate) {
        p.status = "terminated";
        p.currentRoundStatus = "terminated";
        p.seatRow = 0;
        p.seatCol = 0;
        p.seatLabel = "";
      } else {
        if (["waiting", "in_exam", "submitted"].includes(roundStatus)) {
          p.currentRoundStatus = roundStatus;
        }
        if (roundStatus === "submitted" && Number(roundIndex) > 0) {
          p.lastRoundSubmitted = Number(roundIndex);
        }
      }
      await classroom.save();
      broadcastClassroomState(classroom);
      return res.json({
        success: true,
        terminated: p.status === "terminated",
        violationCount: p.violationCount || 0,
      });
    }

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.updateClassroomDetails = async (req, res) => {
  try {
    const cleanCode = String(req.params.code || "").trim().toUpperCase();
    const { title, roomName, rows, columns, neighborMode, seatingOrderMode } = req.body || {};

    const classroom = await ClassroomSession.findOne({ classroomCode: cleanCode });
    if (!classroom) {
      return res.status(404).json({ success: false, message: "Classroom not found." });
    }

    if (typeof title === "string" && title.trim()) {
      classroom.title = title.trim();
    }
    if (typeof roomName === "string" && roomName.trim()) {
      classroom.roomName = roomName.trim();
    }

    const nextRows = rows !== undefined ? Math.max(1, Math.min(40, Number(rows) || classroom.seatingConfig.rows)) : classroom.seatingConfig.rows;
    const nextCols = columns !== undefined ? Math.max(1, Math.min(40, Number(columns) || classroom.seatingConfig.columns)) : classroom.seatingConfig.columns;
    const gridChanged = nextRows !== classroom.seatingConfig.rows || nextCols !== classroom.seatingConfig.columns;

    classroom.seatingConfig.rows = nextRows;
    classroom.seatingConfig.columns = nextCols;

    if (neighborMode === "8-way" || neighborMode === "4-way") {
      classroom.seatingConfig.neighborMode = neighborMode;
    }
    if (["fisher_yates", "register_id", "snake"].includes(seatingOrderMode)) {
      classroom.seatingConfig.seatingOrderMode = seatingOrderMode;
    }

    if (gridChanged) {
      // Remove blocked seats outside the new grid bounds
      classroom.seatingConfig.blockedSeats = (classroom.seatingConfig.blockedSeats || []).filter(
        (b) => b.row >= 1 && b.row <= nextRows && b.col >= 1 && b.col <= nextCols
      );
      // Clear seat assignments for participants whose desk no longer exists
      let clearedAny = false;
      for (const p of classroom.participants || []) {
        if (p.seatRow > nextRows || p.seatCol > nextCols) {
          p.seatRow = 0;
          p.seatCol = 0;
          p.seatLabel = "";
          clearedAny = true;
        }
      }
      if (clearedAny) {
        classroom.seatingConfig.seatingAssigned = false;
      }
    }

    await classroom.save();
    broadcastClassroomState(classroom);

    res.json({
      success: true,
      message: "Classroom details updated successfully.",
      classroom: await buildRoundSnapshots(classroom),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || "Failed to update classroom." });
  }
};

exports.deleteClassroom = async (req, res) => {
  try {
    const cleanCode = String(req.params.code || "").trim().toUpperCase();
    await ClassroomSession.deleteOne({ classroomCode: cleanCode });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};
