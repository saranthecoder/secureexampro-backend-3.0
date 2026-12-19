const Exam = require("../models/Exam");
const CodingExam = require("../models/CodingExam");
const CodingQuestion = require("../models/CodingQuestion");
const User = require("../models/User");
const ExamSeatingPlan = require("../models/ExamSeatingPlan");
const { getQaStaffEmailSet, isQaStaffEmail } = require("../utils/qaFilter");
const { dedupeUniqueQuestions } = require("../utils/codingQuestionDedupe");
const {
  auditSeatingConflicts,
  generateSeatingPlanPayload,
  formatSeatLabel,
} = require("../services/seatingAllocationService");
const examController = require("./examController");

async function resolveUnifiedExamMeta(examCode) {
  const cleanCode = String(examCode || "").trim().toUpperCase();
  if (!cleanCode) return null;

  const standardExam = await Exam.findOne({ examCode: cleanCode }).lean();
  if (standardExam) {
    const isNotepad =
      standardExam.assessmentType === "paper_code" ||
      standardExam.assessmentType === "coding_hybrid" ||
      (Array.isArray(standardExam.questionSets) && standardExam.questionSets.length > 0);
    const examType = isNotepad ? "notepad" : "cbt";
    const sets = isNotepad
      ? (standardExam.questionSets || []).map((s, idx) => s.setName || `Set ${String.fromCharCode(65 + idx)}`)
      : [];
    const effectiveSets = isNotepad && sets.length === 0 ? ["Set A", "Set B", "Set C", "Set D"] : sets;
    const maxSetProblems = isNotepad
      ? Math.max(
          1,
          ...(standardExam.questionSets || []).map((s) =>
            Array.isArray(s.problems) && s.problems.length > 0 ? s.problems.length : 1
          )
        )
      : (standardExam.questions || []).length;

    return {
      examCode: standardExam.examCode,
      examTitle: standardExam.title || standardExam.examCode,
      examType,
      availableSets: effectiveSets,
      questionCount: maxSetProblems,
      codingDrawCount: 0,
      questionPoolIds: [],
      assignedCandidateEmails: [],
    };
  }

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
      examTitle: codingExam.title || codingExam.examCode,
      examType: "coding",
      availableSets: [],
      questionCount: poolIds.length,
      codingDrawCount: Number(codingExam.questionsPerCandidate || 0),
      questionPoolIds: poolIds,
      assignedCandidateEmails: codingExam.assignedCandidates || [],
    };
  }

  return null;
}

exports.getSeatingCatalog = async (_req, res) => {
  try {
    const [standardExams, codingExams, plans, studentsRaw, qaSet] = await Promise.all([
      Exam.find({}).sort({ createdAt: -1 }).lean(),
      CodingExam.find({}).sort({ createdAt: -1 }).lean(),
      ExamSeatingPlan.find({})
        .select(
          "examCode roomName rows columns occupiedCount conflictCount status savedAt headCount customSetCount customSetLabels customQuestionsPerStudent"
        )
        .lean(),
      User.find({ role: "student" })
        .select("name email registerId rollNumber batch createdAt updatedAt")
        .sort({ createdAt: -1, _id: -1 })
        .lean(),
      getQaStaffEmailSet(),
    ]);

    const plansByCode = new Map();
    for (const p of plans) {
      const c = String(p.examCode || "").toUpperCase();
      if (!plansByCode.has(c)) plansByCode.set(c, []);
      plansByCode.get(c).push(p);
    }

    const exams = [];
    for (const ex of standardExams) {
      if (ex.assessmentType === "online_coding") continue;
      const isNotepad =
        ex.assessmentType === "paper_code" ||
        ex.assessmentType === "coding_hybrid" ||
        (Array.isArray(ex.questionSets) && ex.questionSets.length > 0);
      exams.push({
        examCode: ex.examCode,
        title: ex.title,
        examType: isNotepad ? "notepad" : "cbt",
        questionCount: isNotepad
          ? Math.max(
              ...(ex.questionSets || []).map((s) =>
                Array.isArray(s.problems) && s.problems.length > 0 ? s.problems.length : 1
              ),
              1
            )
          : (ex.questions || []).length,
        sets: isNotepad
          ? (ex.questionSets || []).map((s, idx) => s.setName || `Set ${String.fromCharCode(65 + idx)}`)
          : [],
        plans: plansByCode.get(String(ex.examCode || "").toUpperCase()) || [],
      });
    }

    for (const cex of codingExams) {
      exams.push({
        examCode: cex.examCode,
        title: cex.title,
        examType: "coding",
        questionCount: (cex.questionIds || []).length,
        questionsPerCandidate: Number(cex.questionsPerCandidate || 0),
        sets: [],
        assignedCandidates: cex.assignedCandidates || [],
        plans: plansByCode.get(String(cex.examCode || "").toUpperCase()) || [],
      });
    }

    const students = studentsRaw
      .filter((s) => s.email && !isQaStaffEmail(s.email, qaSet))
      .map((s) => ({
        name: s.name || s.email.split("@")[0],
        email: s.email.toLowerCase().trim(),
        registerId: (s.registerId || s.rollNumber || "").toUpperCase().trim(),
        batch: s.batch || "",
        createdAt: s.createdAt || null,
        updatedAt: s.updatedAt || null,
      }));

    res.json({ success: true, exams, students });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.getSeatingPlansByExam = async (req, res) => {
  try {
    const cleanCode = String(req.params.examCode || "").trim().toUpperCase();
    const plans = await ExamSeatingPlan.find({ examCode: cleanCode }).sort({ updatedAt: -1 }).lean();
    res.json({ success: true, plans });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

async function buildPayloadForExam(meta, body = {}) {
  const {
    roomName = "Hall A",
    rows = 5,
    columns = 6,
    neighborMode = "8-way",
    seatingOrderMode = "fisher_yates",
    blockedSeats = [],
    students = [],
    headCount = 0,
    customSetCount = 0,
    customSetLabels = [],
    customQuestionsPerStudent = 0,
    shuffleSeed = null,
  } = body || {};

  let studentList = Array.isArray(students) ? students : [];
  if (studentList.length === 0) {
    const qaSet = await getQaStaffEmailSet();
    const filter = { role: "student" };
    if (meta.examType === "coding" && meta.assignedCandidateEmails.length > 0) {
      filter.email = { $in: meta.assignedCandidateEmails };
    }
    const dbStudents = await User.find(filter)
      .select("name email registerId rollNumber createdAt")
      .sort({ createdAt: -1, _id: -1 })
      .lean();
    studentList = dbStudents.filter((s) => s.email && !isQaStaffEmail(s.email, qaSet));
  }

  return generateSeatingPlanPayload({
    examCode: meta.examCode,
    examTitle: meta.examTitle,
    examType: meta.examType,
    roomName,
    rows,
    columns,
    neighborMode,
    seatingOrderMode,
    blockedSeats,
    students: studentList,
    availableSets: meta.availableSets,
    headCount,
    customSetCount,
    customSetLabels,
    customQuestionsPerStudent,
    questionCount: meta.questionCount,
    codingDrawCount: meta.codingDrawCount,
    questionPoolIds: meta.questionPoolIds,
    shuffleSeed,
  });
}

async function syncAllocatedPlanToExam(meta, savedPlan) {
  if (meta.examType === "notepad" && typeof examController.syncSeatingSetAllocations === "function") {
    examController.syncSeatingSetAllocations(meta.examCode, savedPlan.seats);
  }
  if (meta.examType === "coding") {
    const seatedEmails = (savedPlan.seats || [])
      .filter((s) => !s.blocked && s.studentEmail)
      .map((s) => String(s.studentEmail).trim().toLowerCase());
    if (seatedEmails.length > 0) {
      const codingDoc = await CodingExam.findOne({ examCode: meta.examCode }).select("_id");
      if (codingDoc) {
        await CodingExam.updateOne(
          { _id: codingDoc._id },
          { $addToSet: { assignedCandidates: { $each: seatedEmails } } }
        );
      }
    }
  }
}

exports.previewSeatingPlan = async (req, res) => {
  try {
    const cleanCode = String(req.params.examCode || "").trim().toUpperCase();
    const meta = await resolveUnifiedExamMeta(cleanCode);
    if (!meta) {
      return res.status(404).json({ success: false, message: "Exam not found for seating preview." });
    }

    const payload = await buildPayloadForExam(meta, req.body || {});
    res.json({
      success: true,
      isPreview: true,
      message: `Preview ready: ${payload.rows}×${payload.columns} classroom for ${payload.occupiedCount} candidate(s), ${payload.customSetCount} Set(s), ${payload.conflictCount} surrounding conflict(s). Click Save Order to activate auto-allocation.`,
      plan: { ...payload, status: "draft" },
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.saveSeatingPlan = async (req, res) => {
  try {
    const cleanCode = String(req.params.examCode || "").trim().toUpperCase();
    const meta = await resolveUnifiedExamMeta(cleanCode);
    if (!meta) {
      return res.status(404).json({ success: false, message: "Exam not found for saving seating order." });
    }

    const body = req.body || {};
    let payload;

    if (Array.isArray(body.seats) && body.seats.length > 0) {
      const safeRows = Math.max(1, Math.min(40, Number(body.rows) || 5));
      const safeCols = Math.max(1, Math.min(40, Number(body.columns) || 6));
      const mode = body.neighborMode === "4-way" ? "4-way" : "8-way";
      const cleanSeats = body.seats.map((s) => ({
        row: Number(s.row),
        col: Number(s.col),
        seatLabel: s.seatLabel || formatSeatLabel(Number(s.row), Number(s.col)),
        blocked: Boolean(s.blocked),
        studentEmail: s.blocked ? "" : String(s.studentEmail || "").trim().toLowerCase(),
        studentName: s.blocked ? "" : String(s.studentName || "").trim(),
        registerId: s.blocked ? "" : String(s.registerId || "").trim().toUpperCase(),
        assignedSet: s.blocked ? "" : String(s.assignedSet || "").trim(),
        assignedQuestionIds: s.blocked ? [] : Array.isArray(s.assignedQuestionIds) ? s.assignedQuestionIds : [],
        questionOrder: s.blocked ? [] : Array.isArray(s.questionOrder) ? s.questionOrder : [],
        seatSeed: String(s.seatSeed || ""),
      }));
      const conflicts = auditSeatingConflicts(cleanSeats, safeRows, safeCols, mode, meta.examType);
      payload = {
        examCode: meta.examCode,
        examTitle: meta.examTitle,
        examType: meta.examType,
        roomName: String(body.roomName || "Hall A").trim() || "Hall A",
        rows: safeRows,
        columns: safeCols,
        neighborMode: mode,
        seatingOrderMode: body.seatingOrderMode || "fisher_yates",
        headCount: Number(body.headCount || 0),
        customSetCount: Number(body.customSetCount || 4),
        customSetLabels: Array.isArray(body.customSetLabels) ? body.customSetLabels : [],
        customQuestionsPerStudent: Number(body.customQuestionsPerStudent || 0),
        shuffleSeed: String(body.shuffleSeed || ""),
        setMappings: Array.isArray(body.setMappings) ? body.setMappings : [],
        blockedSeats: cleanSeats.filter((s) => s.blocked).map((s) => ({ row: s.row, col: s.col })),
        seats: cleanSeats,
        totalDesks: cleanSeats.filter((s) => !s.blocked).length,
        occupiedCount: cleanSeats.filter((s) => !s.blocked && Boolean(s.studentEmail)).length,
        conflictCount: conflicts.length,
        conflicts,
      };
    } else {
      payload = await buildPayloadForExam(meta, body);
    }

    const saved = await ExamSeatingPlan.findOneAndUpdate(
      { examCode: meta.examCode, roomName: payload.roomName },
      {
        $set: {
          ...payload,
          status: "saved",
          savedAt: new Date(),
          createdBy: body.createdBy || "",
        },
      },
      { upsert: true, new: true }
    ).lean();

    await syncAllocatedPlanToExam(meta, saved);

    res.json({
      success: true,
      message: `Saved ${saved.roomName} seating order for ${saved.occupiedCount} candidate(s) (${saved.customSetCount || 4} sets, ${saved.conflictCount} conflicts). Students entering the exam will now receive their allocated paper set automatically.`,
      plan: saved,
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.generateSeatingPlan = async (req, res) => {
  try {
    const cleanCode = String(req.params.examCode || "").trim().toUpperCase();
    const meta = await resolveUnifiedExamMeta(cleanCode);
    if (!meta) {
      return res.status(404).json({ success: false, message: "Exam not found for seating allocation." });
    }

    const payload = await buildPayloadForExam(meta, req.body || {});
    const saved = await ExamSeatingPlan.findOneAndUpdate(
      { examCode: meta.examCode, roomName: payload.roomName },
      {
        $set: {
          ...payload,
          status: "saved",
          savedAt: new Date(),
          createdBy: req.body?.createdBy || "",
        },
      },
      { upsert: true, new: true }
    ).lean();

    await syncAllocatedPlanToExam(meta, saved);

    res.json({
      success: true,
      message: `Generated & saved ${saved.rows}×${saved.columns} seating for ${saved.occupiedCount} candidate(s) with ${saved.conflictCount} surrounding conflict(s).`,
      plan: saved,
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.swapOrToggleSeat = async (req, res) => {
  try {
    const cleanCode = String(req.params.examCode || "").trim().toUpperCase();
    const { roomName = "Hall A", action = "swap", seatA, seatB, neighborMode } = req.body || {};

    const plan = await ExamSeatingPlan.findOne({ examCode: cleanCode, roomName: String(roomName).trim() });
    if (!plan) {
      return res.status(404).json({ success: false, message: "Seating plan not found." });
    }

    const mode = neighborMode === "4-way" || neighborMode === "8-way" ? neighborMode : plan.neighborMode;
    plan.neighborMode = mode;

    const findSeat = (coord) =>
      plan.seats.find((s) => s.row === Number(coord?.row) && s.col === Number(coord?.col));

    if (action === "toggle_block" && seatA) {
      const target = findSeat(seatA);
      if (!target) return res.status(404).json({ success: false, message: "Seat not found." });
      target.blocked = !target.blocked;
      if (target.blocked) {
        target.studentEmail = "";
        target.studentName = "";
        target.registerId = "";
        target.assignedSet = "";
        target.assignedQuestionIds = [];
        target.questionOrder = [];
      }
      plan.blockedSeats = plan.seats
        .filter((s) => s.blocked)
        .map((s) => ({ row: s.row, col: s.col }));
    } else if (seatA && seatB) {
      const a = findSeat(seatA);
      const b = findSeat(seatB);
      if (!a || !b) return res.status(404).json({ success: false, message: "Target seats not found." });
      if (a.blocked || b.blocked) {
        return res.status(400).json({ success: false, message: "Cannot swap with a blocked/disabled desk." });
      }

      const fields = ["studentEmail", "studentName", "registerId"];
      for (const f of fields) {
        const tmp = a[f];
        a[f] = b[f];
        b[f] = tmp;
      }

      // If destination desk was previously empty, copy paper/question allocation cleanly
      if (a.studentEmail && !a.questionOrder?.length && !a.assignedSet) {
        a.assignedSet = b.assignedSet;
        a.assignedQuestionIds = [...(b.assignedQuestionIds || [])];
        a.questionOrder = [...(b.questionOrder || [])];
      } else if (b.studentEmail && !b.questionOrder?.length && !b.assignedSet) {
        b.assignedSet = a.assignedSet;
        b.assignedQuestionIds = [...(a.assignedQuestionIds || [])];
        b.questionOrder = [...(a.questionOrder || [])];
      }
    }

    plan.seats.forEach((s) => {
      if (!s.seatLabel) s.seatLabel = formatSeatLabel(s.row, s.col);
    });

    const conflicts = auditSeatingConflicts(plan.seats, plan.rows, plan.columns, mode, plan.examType);
    plan.conflicts = conflicts;
    plan.conflictCount = conflicts.length;
    plan.totalDesks = plan.seats.filter((s) => !s.blocked).length;
    plan.occupiedCount = plan.seats.filter((s) => !s.blocked && Boolean(s.studentEmail)).length;

    await plan.save();

    if (plan.examType === "notepad" && typeof examController.syncSeatingSetAllocations === "function") {
      examController.syncSeatingSetAllocations(plan.examCode, plan.seats);
    }

    res.json({ success: true, plan: plan.toObject() });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.deleteSeatingPlan = async (req, res) => {
  try {
    const cleanCode = String(req.params.examCode || "").trim().toUpperCase();
    const { planId } = req.params;
    await ExamSeatingPlan.deleteOne({ _id: planId, examCode: cleanCode });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};
