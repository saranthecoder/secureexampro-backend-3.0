const mongoose = require("mongoose");
const Exam = require("../models/Exam");
const Result = require("../models/Result");
const XLSX = require("xlsx");
const fs = require("fs");

const activeSubmissions = new Set();
const lobbyAdmissions = new Map();

function getDeterministicWaitSeconds(email, maxDelay) {
  const safeMax = Math.max(5, maxDelay || 10);
  let hash = 0;
  for (let i = 0; i < email.length; i++) {
    hash = email.charCodeAt(i) + ((hash << 5) - hash);
  }
  return 5 + (Math.abs(hash) % (safeMax - 4));
}

function normalizeText(str) {
  if (!str) return "";
  return str
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

function compareFIB(studentAns, correctAns) {
  if (!studentAns || !correctAns) return false;
  const alternatives = correctAns
    .split(/[|/,]/)
    .map(a => normalizeText(a))
    .filter(Boolean);
  
  const fullNormalized = normalizeText(correctAns);
  if (!alternatives.includes(fullNormalized)) {
    alternatives.push(fullNormalized);
  }
  
  const sNorm = normalizeText(studentAns);
  return alternatives.some(alt => sNorm === alt);
}

function compareNumerical(studentAns, correctAns) {
  if (!studentAns || !correctAns) return false;
  const sNormalized = studentAns.trim().replace(/\s+/g, "");
  const cNormalized = correctAns.trim().replace(/\s+/g, "");
  const sFloat = parseFloat(sNormalized);
  const cFloat = parseFloat(cNormalized);
  if (!isNaN(sFloat) && !isNaN(cFloat)) {
    return sFloat === cFloat;
  }
  return sNormalized === cNormalized;
}

function compareDescriptive(studentAns, correctAns) {
  if (!studentAns || !correctAns) return false;
  const sNorm = normalizeText(studentAns);
  const cNorm = normalizeText(correctAns);
  if (sNorm === cNorm) return true;
  if (sNorm.includes(cNorm)) return true;
  return false;
}

exports.createExam = async (req, res) => {
  try {
    const { title, examCode, duration, startTime, endTime, adminEmail, createdBy, cameraMonitor } = req.body;

    examCodeUpper = examCode.toUpperCase().trim();

    // 🔥 Check if examCode already exists
    const existingExam = await Exam.findOne({ examCode: examCodeUpper });

    if (existingExam) {
      return res.status(400).json({
        message: "Exam code already exists. Please use a different code."
      });
    }

    let parsedQuestions = [];

    if (req.file) {
      const workbook = XLSX.readFile(req.file.path);
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const data = XLSX.utils.sheet_to_json(sheet, { raw: false });

      let currentQuestion = null;

      data.forEach(q => {
        // Find question text dynamically across possible naming variants and blank Excel headers
        let questionText = "";
        const keys = Object.keys(q);
        const qKey = keys.find(k => k.toLowerCase().trim() === "question");

        if (qKey) {
          questionText = q[qKey].toString().trim();
        } else if (q["__EMPTY"]) {
          questionText = q["__EMPTY"].toString().trim();
        } else {
          const emptyKey = keys.find(k => k.startsWith("__EMPTY"));
          if (emptyKey) {
            questionText = q[emptyKey].toString().trim();
          }
        }

        // Case-insensitive key matching for option headers and attributes
        const optAKey = keys.find(k => k.toLowerCase().trim() === "option a");
        const optBKey = keys.find(k => k.toLowerCase().trim() === "option b");
        const optCKey = keys.find(k => k.toLowerCase().trim() === "option c");
        const optDKey = keys.find(k => k.toLowerCase().trim() === "option d");
        const ansKey = keys.find(k => k.toLowerCase().trim() === "correct answer");
        const marksKey = keys.find(k => k.toLowerCase().trim() === "marks");
        const negKey = keys.find(k => k.toLowerCase().trim() === "negative marks");
        const secKey = keys.find(k => k.toLowerCase().trim() === "section");
        const codeKey = keys.find(k => k.toLowerCase().trim() === "code snippet");
        const imgKey = keys.find(k => k.toLowerCase().trim() === "image url");
        const typeKey = keys.find(k => k.toLowerCase().trim() === "question type");

        // If Question is blank but we have a previous question, merge the options/answer details
        if (!questionText && currentQuestion) {
          if (optAKey && q[optAKey] !== undefined && q[optAKey] !== null) currentQuestion.options.A = q[optAKey].toString().trim();
          if (optBKey && q[optBKey] !== undefined && q[optBKey] !== null) currentQuestion.options.B = q[optBKey].toString().trim();
          if (optCKey && q[optCKey] !== undefined && q[optCKey] !== null) currentQuestion.options.C = q[optCKey].toString().trim();
          if (optDKey && q[optDKey] !== undefined && q[optDKey] !== null) currentQuestion.options.D = q[optDKey].toString().trim();
          if (ansKey && q[ansKey] !== undefined && q[ansKey] !== null) {
            currentQuestion.correctAnswer = q[ansKey].toString().trim();
            if (currentQuestion.questionType === "MSQ" || currentQuestion.correctAnswer.includes(",")) {
              currentQuestion.isMultipleCorrect = true;
              currentQuestion.questionType = "MSQ";
            }
          }
          return;
        }

        const corrAns = ansKey && q[ansKey] !== undefined && q[ansKey] !== null ? q[ansKey].toString().trim() : "";
        let qType = typeKey && q[typeKey] !== undefined && q[typeKey] !== null ? q[typeKey].toString().trim().toUpperCase() : "";
        
        let isMulti = false;
        if (qType === "MSQ") {
          isMulti = true;
        } else if (qType === "MCQ") {
          isMulti = false;
        } else if (["FIB", "NUM", "DES"].includes(qType)) {
          isMulti = false;
        } else {
          isMulti = corrAns.includes(",");
          qType = isMulti ? "MSQ" : "MCQ";
        }

        currentQuestion = {
          question: questionText || "Blank Question text",
          options: {
            A: optAKey && q[optAKey] !== undefined && q[optAKey] !== null ? q[optAKey].toString().trim() : "",
            B: optBKey && q[optBKey] !== undefined && q[optBKey] !== null ? q[optBKey].toString().trim() : "",
            C: optCKey && q[optCKey] !== undefined && q[optCKey] !== null ? q[optCKey].toString().trim() : "",
            D: optDKey && q[optDKey] !== undefined && q[optDKey] !== null ? q[optDKey].toString().trim() : ""
          },
          correctAnswer: corrAns,
          marks: marksKey && q[marksKey] !== undefined && q[marksKey] !== null ? Number(q[marksKey]) : 1,
          negativeMarks: negKey && q[negKey] !== undefined && q[negKey] !== null ? Number(q[negKey]) : 0,
          isMultipleCorrect: isMulti,
          questionType: qType,
          section: secKey && q[secKey] !== undefined && q[secKey] !== null ? q[secKey].toString().trim() : "General",
          codeSnippet: codeKey && q[codeKey] !== undefined && q[codeKey] !== null ? q[codeKey].toString().trim() : "",
          imageUrl: imgKey && q[imgKey] !== undefined && q[imgKey] !== null ? q[imgKey].toString().trim() : ""
        };

        parsedQuestions.push(currentQuestion);
      });
      fs.unlinkSync(req.file.path);
    } else if (req.body.questions) {
      const rawQuestions = typeof req.body.questions === "string"
        ? JSON.parse(req.body.questions)
        : req.body.questions;

      parsedQuestions = rawQuestions.map(q => {
        const questionText = (q["Question"] || q.question || q["question"] || q.title || q["Problem Statement"] || "").toString().trim();
        const corrAns = (q["Correct Answer"] || q.correctAnswer || q["correctAnswer"] || q.correctAns || "").toString().trim();
        let qType = (q["Question Type"] || q.questionType || q["questionType"] || "").toString().trim().toUpperCase();
        
        const optA = q["Option A"] || q.optionA || q["OptionA"] || (q.options?.A ? q.options.A : "");
        const optB = q["Option B"] || q.optionB || q["OptionB"] || (q.options?.B ? q.options.B : "");
        const optC = q["Option C"] || q.optionC || q["OptionC"] || (q.options?.C ? q.options.C : "");
        const optD = q["Option D"] || q.optionD || q["OptionD"] || (q.options?.D ? q.options.D : "");

        const marksVal = Number(q["Marks"] || q.marks || 1);
        const negVal = Number(q["Negative Marks"] || q.negativeMarks || 0);
        const secVal = (q["Section"] || q.section || "General").toString().trim();

        let isMulti = false;
        if (qType === "MSQ") {
          isMulti = true;
        } else if (qType === "MCQ") {
          isMulti = false;
        } else if (["FIB", "NUM", "DES"].includes(qType)) {
          isMulti = false;
        } else {
          isMulti = corrAns.includes(",") || q.isMultipleCorrect || false;
          qType = isMulti ? "MSQ" : "MCQ";
        }
        return {
          question: questionText,
          options: {
            A: optA ? optA.toString().trim() : "",
            B: optB ? optB.toString().trim() : "",
            C: optC ? optC.toString().trim() : "",
            D: optD ? optD.toString().trim() : ""
          },
          correctAnswer: corrAns,
          marks: isNaN(marksVal) ? 1 : marksVal,
          negativeMarks: isNaN(negVal) ? 0 : negVal,
          isMultipleCorrect: isMulti,
          questionType: qType,
          section: secVal,
          codeSnippet: (q["Code Snippet"] || q.codeSnippet || "").toString().trim(),
          imageUrl: (q["Image URL"] || q.imageUrl || "").toString().trim()
        };
      });
    } else if (req.body.onlineCodingConfig) {
      try {
        const codingPayload = typeof req.body.onlineCodingConfig === "string" ? JSON.parse(req.body.onlineCodingConfig) : req.body.onlineCodingConfig;
        parsedQuestions = codingPayload.map(q => ({
          question: q.question || "Online Coding Problem 1",
          marks: q.marks ? Number(q.marks) : 100,
          questionType: "CODING",
          starterTemplates: q.starterTemplates || {},
          testCases: q.testCases || []
        }));
      } catch (e) {
        console.error("Failed to parse onlineCodingConfig:", e);
      }
    }

    let parsedSets = [];
    if (req.body.questionSets) {
      try {
        parsedSets = typeof req.body.questionSets === "string" ? JSON.parse(req.body.questionSets) : req.body.questionSets;
      } catch (e) {
        parsedSets = [];
      }
    }

    const exam = await Exam.create({
      title,
      examCode: examCodeUpper,
      duration: Number(duration) || 60,
      startTime: (startTime && !isNaN(new Date(startTime).getTime())) ? new Date(startTime) : new Date(),
      endTime: (endTime && !isNaN(new Date(endTime).getTime())) ? new Date(endTime) : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      questions: parsedQuestions,
      createdBy: createdBy || adminEmail || "",
      isResultReleased: false,
      cameraMonitor: req.body.cameraMonitor === "true" || req.body.cameraMonitor === true,
      aiProctorActive: req.body.aiProctorActive === "true" || req.body.aiProctorActive === true,
      micMonitor: req.body.micMonitor === "true" || req.body.micMonitor === true,
      screenShareMonitor: req.body.screenShareMonitor === "true" || req.body.screenShareMonitor === true,
      trackTabSwitches: req.body.trackTabSwitches === "true" || req.body.trackTabSwitches === true,
      trackFullScreenExit: req.body.trackFullScreenExit === "true" || req.body.trackFullScreenExit === true,
      trackInternetIssues: req.body.trackInternetIssues === "true" || req.body.trackInternetIssues === true,
      maxTabSwitches: Number(req.body.maxTabSwitches || 3),
      maxFullScreenExits: Number(req.body.maxFullScreenExits || 3),
      dispatchPolicy: req.body.dispatchPolicy || "manual",
      assessmentType: req.body.assessmentType || "standard",
      questionSets: parsedSets
    });

    res.status(201).json({ message: "Exam created", exam });

  } catch (error) {

    if (error.code === 11000) {
      return res.status(400).json({
        message: "Exam code already exists. Please choose a different code."
      });
    }
    res.status(500).json({ error: error.message });
  }
};

// 🔥 GET ALL EXAMS (Filtered by createdBy for Examiners)
exports.getAllExams = async (req, res) => {
  try {
    const { createdBy, summary } = req.query;
    const filter = {};
    if (createdBy && createdBy.trim()) {
      const clean = createdBy.trim();
      const escReg = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { createdBy: new RegExp(`^${escReg}$`, 'i') },
        { adminEmail: new RegExp(`^${escReg}$`, 'i') }
      ];
    }

    if (summary === "1" || summary === "true") {
      const exams = await Exam.aggregate([
        { $match: filter },
        { $sort: { createdAt: -1 } },
        {
          $project: {
            title: 1,
            examCode: 1,
            duration: 1,
            startTime: 1,
            endTime: 1,
            assessmentType: 1,
            cameraMonitor: 1,
            aiProctorActive: 1,
            micMonitor: 1,
            screenShareMonitor: 1,
            trackTabSwitches: 1,
            trackFullScreenExit: 1,
            trackInternetIssues: 1,
            maxTabSwitches: 1,
            maxFullScreenExits: 1,
            dispatchPolicy: 1,
            isResultReleased: 1,
            createdBy: 1,
            adminEmail: 1,
            createdAt: 1,
            updatedAt: 1,
            questionCount: { $size: { $ifNull: ["$questions", []] } },
            totalMarks: {
              $sum: {
                $map: {
                  input: { $ifNull: ["$questions", []] },
                  as: "q",
                  in: { $ifNull: ["$$q.marks", 1] }
                }
              }
            },
            questionSets: {
              $map: {
                input: { $ifNull: ["$questionSets", []] },
                as: "qs",
                in: {
                  setName: "$$qs.setName",
                  title: "$$qs.title",
                  paperMaxMarks: "$$qs.paperMaxMarks",
                  executionMaxMarks: "$$qs.executionMaxMarks"
                }
              }
            }
          }
        }
      ]);

      return res.status(200).json({
        success: true,
        count: exams.length,
        exams
      });
    }

    const exams = await Exam.find(filter).sort({ createdAt: -1 }).lean();

    res.status(200).json({
      success: true,
      count: exams.length,
      exams
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// 🔥 GET FULL EXAM DETAILS FOR ADMIN / EXAMINER ON DEMAND
exports.getAdminExamDetails = async (req, res) => {
  try {
    const cleanCode = (req.params.examCode || "").trim();
    let exam = await Exam.findOne({ examCode: cleanCode }).lean();
    if (!exam && cleanCode) {
      const escapedCode = cleanCode.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      exam = await Exam.findOne({ examCode: new RegExp(`^${escapedCode}$`, "i") }).lean();
    }
    if (!exam) {
      return res.status(404).json({ message: "Exam not found" });
    }
    res.status(200).json({ success: true, exam });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getExamByCode = async (req, res) => {
  try {
    const { examCode } = req.params;
    const { email, preview } = req.query;
    const cleanCode = (examCode || "").trim();

    let exam = await Exam.findOne({ examCode: cleanCode });
    if (!exam && cleanCode) {
      const escapedCode = cleanCode.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      exam = await Exam.findOne({ examCode: new RegExp(`^${escapedCode}$`, "i") });
    }

    if (!exam)
      return res.status(404).json({ message: "Exam not found" });

    const now = new Date();

    if (now > exam.endTime)
      return res.status(400).json({ message: "Exam ended" });

    const hasNegativeMarking = exam.questions.some((q) => (q.negativeMarks || 0) > 0);
    const maxNegativeMark = hasNegativeMarking ? Math.max(...exam.questions.map(q => q.negativeMarks || 0)) : 0;

    // Paper Code lobby continues independently via Set A/B/C/D allocation
    const isLobbyRequired = false;
    const delaySeconds = 0;

    const startTimeMs = new Date(exam.startTime).getTime();
    const nowMs = now.getTime();

    // If not started yet, return metadata only (empty questions array)
    if (nowMs < startTimeMs) {
      return res.json({
        title: exam.title,
        duration: exam.duration,
        examCode: exam.examCode,
        startTime: exam.startTime,
        endTime: exam.endTime,
        questions: [],
        notStartedYet: true,
        cameraMonitor: exam.cameraMonitor || false,
        aiProctorActive: exam.aiProctorActive || false,
        micMonitor: exam.micMonitor || false,
        screenShareMonitor: exam.screenShareMonitor || false,
        trackTabSwitches: exam.trackTabSwitches !== false,
        trackFullScreenExit: exam.trackFullScreenExit !== false,
        trackInternetIssues: exam.trackInternetIssues !== false,
        maxTabSwitches: exam.maxTabSwitches || 3,
        maxFullScreenExits: exam.maxFullScreenExits || 3,
        assessmentType: exam.assessmentType || "standard",
        questionSets: exam.questionSets || [],
        hasNegativeMarking,
        maxNegativeMark,
        serverTime: now
      });
    }

    // ===============================
    // 🔥 DYNAMIC COLLECTION CHECK
    // ===============================
    const cleanEmail = email ? email.toString().toLowerCase().trim() : "";

    if (cleanEmail) {
      const collectionName = `${exam.examCode.toUpperCase()}_results`;
      const resultCollection = mongoose.connection.collection(collectionName);
      const existingResult = await resultCollection.findOne({
        studentEmail: cleanEmail,
      });

      if (existingResult) {
        return res.status(403).json({
          message: "You have already submitted this exam.",
        });
      }
    }

    // Lobby waiting room staggered check (only when student email is provided, not preview-only, & traffic requires lobby)
    if (cleanEmail) {
      const admissionKey = `${exam.examCode.toUpperCase()}:${cleanEmail}`;

      if (!isLobbyRequired || delaySeconds <= 0) {
        lobbyAdmissions.delete(admissionKey);
      } else if (preview !== "1") {
        let entry = lobbyAdmissions.get(admissionKey);
        const sessionMaxAgeMs = Math.max(60, (exam.duration || 60) + 60) * 60 * 1000;

        if (!entry || entry.mode !== lobbyMode || (nowMs - entry.createdAt > sessionMaxAgeMs)) {
          const waitSec = getDeterministicWaitSeconds(cleanEmail, delaySeconds);
          entry = {
            admittedAt: nowMs + (waitSec * 1000),
            admitted: false,
            mode: lobbyMode,
            createdAt: nowMs
          };
          lobbyAdmissions.set(admissionKey, entry);
        }

        if (!entry.admitted && nowMs < entry.admittedAt) {
          return res.json({
            title: exam.title,
            duration: exam.duration,
            examCode: exam.examCode,
            startTime: exam.startTime,
            endTime: exam.endTime,
            questions: [],
            inWaitingLobby: true,
            waitTimeRemaining: Math.max(1, Math.ceil((entry.admittedAt - nowMs) / 1000)),
            cameraMonitor: exam.cameraMonitor || false,
            aiProctorActive: exam.aiProctorActive || false,
            micMonitor: exam.micMonitor || false,
            screenShareMonitor: exam.screenShareMonitor || false,
            trackTabSwitches: exam.trackTabSwitches !== false,
            trackFullScreenExit: exam.trackFullScreenExit !== false,
            trackInternetIssues: exam.trackInternetIssues !== false,
            maxTabSwitches: exam.maxTabSwitches || 3,
            maxFullScreenExits: exam.maxFullScreenExits || 3,
            assessmentType: exam.assessmentType || "standard",
            questionSets: exam.questionSets || [],
            hasNegativeMarking,
            maxNegativeMark,
            serverTime: now
          });
        }

        entry.admitted = true;
      }
    }


    // ===============================
    // Send Questions (without answers)
    // ===============================

    const isPaperCodeExam =
      exam.assessmentType === "paper_code" || exam.assessmentType === "coding_hybrid";

    const questionsForStudent = isPaperCodeExam
      ? []
      : (exam.questions || []).map((q) => {
      const qText = (q.question || q["Question"] || q.title || q["Problem Statement"] || "").toString().trim();
      const optA = q.options?.A || q["Option A"] || q.optionA || (q.options instanceof Map ? q.options.get("A") : "") || "";
      const optB = q.options?.B || q["Option B"] || q.optionB || (q.options instanceof Map ? q.options.get("B") : "") || "";
      const optC = q.options?.C || q["Option C"] || q.optionC || (q.options instanceof Map ? q.options.get("C") : "") || "";
      const optD = q.options?.D || q["Option D"] || q.optionD || (q.options instanceof Map ? q.options.get("D") : "") || "";

      return {
        _id: q._id || q.id || Math.random().toString(36).substring(7),
        question: qText,
        options: {
          A: optA ? optA.toString().trim() : "",
          B: optB ? optB.toString().trim() : "",
          C: optC ? optC.toString().trim() : "",
          D: optD ? optD.toString().trim() : ""
        },
        section: (q.section || q["Section"] || "General").toString().trim(),
        codeSnippet: (q.codeSnippet || q["Code Snippet"] || "").toString().trim(),
        imageUrl: (q.imageUrl || q["Image URL"] || "").toString().trim(),
        isMultipleCorrect: q.isMultipleCorrect || false,
        questionType: (q.questionType || q["Question Type"] || (q.isMultipleCorrect ? "MSQ" : "MCQ")).toString().trim().toUpperCase(),
        negativeMarks: Number(q.negativeMarks || q["Negative Marks"] || 0),
        marks: Number(q.marks || q["Marks"] || 1),
      };
    });

    res.json({
      title: exam.title,
      duration: exam.duration,
      examCode: exam.examCode,
      startTime: exam.startTime,
      endTime: exam.endTime,
      questions: questionsForStudent,
      cameraMonitor: exam.cameraMonitor || false,
      aiProctorActive: exam.aiProctorActive || false,
      micMonitor: exam.micMonitor || false,
      screenShareMonitor: exam.screenShareMonitor || false,
      trackTabSwitches: exam.trackTabSwitches !== false,
      trackFullScreenExit: exam.trackFullScreenExit !== false,
      trackInternetIssues: exam.trackInternetIssues !== false,
      maxTabSwitches: exam.maxTabSwitches || 3,
      maxFullScreenExits: exam.maxFullScreenExits || 3,
      assessmentType: exam.assessmentType || "standard",
      questionSets: exam.questionSets || [],
      hasNegativeMarking,
      maxNegativeMark,
      serverTime: now
    });
  } catch (error) {
    console.error("Error fetching exam:", error);
    res.status(500).json({ error: error.message });
  }
};


exports.submitExam = async (req, res) => {
  const { examCode } = req.params;
  const { studentEmail } = req.body;
  const lockKey = `${examCode}_${studentEmail}`;

  try {
    const {
      answers = [],
      studentName = "",
      studentRollNumber = "",
      terminated = false,
      tabSwitched = false,
      tabSwitchCount = 0,
      faceWarningCount = 0,
      noiseWarningCount = 0,
      internetIssueCount = 0,
      fullScreenExitCount = 0,
      screenShareViolationCount = 0,
      faceTurnTerminated = false,
      terminatedByAdmin = false
    } = req.body;

    const exam = await Exam.findOne({ examCode });

    if (!exam)
      return res.status(404).json({ message: "Exam not found" });

    const collectionName = `${examCode.toUpperCase()}_results`;

    const resultSchema = new mongoose.Schema({
      studentName: {
        type: String,
        required: true
      },
      studentEmail: String,
      studentRollNumber: {
        type: String,
        default: ""
      },
      answers: [{
        questionId: mongoose.Schema.Types.ObjectId,
        selectedOption: String,
        timeSpent: {
          type: Number,
          default: 0
        }
      }],
      score: Number,
      positiveMarks: Number,
      negativeMarks: Number,
      totalMarks: Number,
      terminated: {
        type: Boolean,
        default: false
      },
      tabSwitched: {
        type: Boolean,
        default: false
      },
      tabSwitchCount: {
        type: Number,
        default: 0
      },
      faceWarningCount: {
        type: Number,
        default: 0
      },
      noiseWarningCount: {
        type: Number,
        default: 0
      },
      internetIssueCount: {
        type: Number,
        default: 0
      },
      fullScreenExitCount: {
        type: Number,
        default: 0
      },
      screenShareViolationCount: {
        type: Number,
        default: 0
      },
      faceTurnTerminated: {
        type: Boolean,
        default: false
      },
      terminatedByAdmin: {
        type: Boolean,
        default: false
      },
      isEmailed: {
        type: Boolean,
        default: false
      },
      submittedAt: Date
    }, { timestamps: true });

    const DynamicResult =
      mongoose.models[collectionName] ||
      mongoose.model(collectionName, resultSchema, collectionName);

    // 🔥 Check if already submitted in DB -> Return 200 OK so client marks as completed cleanly
    if (studentEmail) {
      const alreadySubmitted = await DynamicResult.findOne({
        studentEmail: studentEmail.toLowerCase().trim()
      });

      if (alreadySubmitted) {
        activeSubmissions.delete(lockKey);
        const candKey = `${examCode.toUpperCase()}-${studentEmail.toLowerCase().trim()}`;
        delete activeCandidates[candKey];
        delete activeCandidates[studentEmail.toLowerCase().trim()];

        return res.json({
          message: "Exam submitted successfully",
          alreadySubmitted: true,
          score: alreadySubmitted.score || 0,
          positiveMarks: alreadySubmitted.positiveMarks || 0,
          negativeMarks: alreadySubmitted.negativeMarks || 0,
          totalMarks: alreadySubmitted.totalMarks || 0,
          terminated: alreadySubmitted.terminated || false,
          storedIn: collectionName
        });
      }
    }

    let score = 0;
    let positiveMarks = 0;
    let negativeMarksObtained = 0;
    let totalMarks = 0;

    const safeAnswers = Array.isArray(answers) ? answers : [];

    if (exam.questions && Array.isArray(exam.questions) && exam.questions.length > 0) {
      exam.questions.forEach(q => {
        const questionMaxMarks = q.marks || 0;
        const questionNegMarks = q.negativeMarks || 0;
        totalMarks += questionMaxMarks;

        const ans = safeAnswers.find(
          a => a && a.questionId && (a.questionId === q._id?.toString() || a.questionId === q.id)
        );

        if (!ans || !ans.selectedOption) {
          return;
        }

        const type = q.questionType || (q.isMultipleCorrect ? "MSQ" : "MCQ");
        const studentVal = ans.selectedOption.trim();
        const correctVal = q.correctAnswer ? q.correctAnswer.trim() : "";

        let isCorrect = false;
        let isPartial = false;
        let partialScore = 0;

        if (type === "MCQ") {
          const selected = studentVal.split(",").map(s => s.trim().toUpperCase()).filter(Boolean);
          const correct = correctVal.split(",").map(c => c.trim().toUpperCase()).filter(Boolean);
          isCorrect = selected.length === 1 && selected[0] === correct[0];
        } else if (type === "MSQ") {
          const selected = studentVal.split(",").map(s => s.trim().toUpperCase()).filter(Boolean);
          const correct = correctVal.split(",").map(c => c.trim().toUpperCase()).filter(Boolean);
          const hasIncorrect = selected.some(opt => !correct.includes(opt));
          if (!hasIncorrect) {
            if (selected.length === correct.length) {
              isCorrect = true;
            } else if (selected.length > 0) {
              isPartial = true;
              const fraction = selected.length / correct.length;
              partialScore = Number((questionMaxMarks * fraction).toFixed(2));
            }
          }
        } else if (type === "FIB") {
          isCorrect = compareFIB(studentVal, correctVal);
        } else if (type === "NUM") {
          isCorrect = compareNumerical(studentVal, correctVal);
        } else if (type === "DES") {
          isCorrect = compareDescriptive(studentVal, correctVal);
        }

        if (isCorrect) {
          positiveMarks += questionMaxMarks;
        } else if (isPartial) {
          positiveMarks += partialScore;
        } else {
          negativeMarksObtained += questionNegMarks;
        }
      });

      score = Number((positiveMarks - negativeMarksObtained).toFixed(2));
    }

    // Auto-terminate rule (only if terminated explicitly by Admin)
    let finalTerminated = terminatedByAdmin || false;

    await DynamicResult.create({
      examCode: examCode.toUpperCase(),
      studentName,
      studentEmail,
      studentRollNumber,
      answers,
      score,
      positiveMarks,
      negativeMarks: negativeMarksObtained,
      totalMarks,
      terminated: finalTerminated,
      tabSwitched,
      tabSwitchCount,
      faceWarningCount,
      noiseWarningCount,
      internetIssueCount,
      fullScreenExitCount,
      screenShareViolationCount,
      faceTurnTerminated,
      terminatedByAdmin,
      isEmailed: false,
      submittedAt: new Date()
    });

    if (studentEmail) {
      activeSubmissions.delete(lockKey);
      const candKey = `${examCode.toUpperCase()}-${studentEmail.toLowerCase().trim()}`;
      delete activeCandidates[candKey];
      delete activeCandidates[studentEmail.toLowerCase().trim()];
    }

    if (exam.dispatchPolicy === "automatic") {
      try {
        await sendCandidateResultEmail(studentEmail, examCode, {
          studentName,
          studentEmail,
          studentRollNumber,
          score,
          positiveMarks,
          negativeMarks: negativeMarksObtained,
          totalMarks,
          tabSwitchCount,
          faceWarningCount,
          noiseWarningCount,
          fullScreenExitCount,
          internetIssueCount
        }, exam.title);

        await DynamicResult.updateOne(
          { studentEmail: studentEmail.toLowerCase().trim() },
          { isEmailed: true }
        );
      } catch (mailErr) {
        console.error("Automatic email delivery failed:", mailErr);
      }
    }

    res.json({
      message: "Exam submitted successfully",
      score,
      positiveMarks,
      negativeMarks: negativeMarksObtained,
      totalMarks,
      terminated: finalTerminated,
      storedIn: collectionName
    });

  } catch (error) {
    if (studentEmail) activeSubmissions.delete(lockKey);
    res.status(500).json({ error: error.message });
  }
};

// 🔥 GET EXAM RESULTS
exports.getExamResults = async (req, res) => {
  try {
    const { examCode } = req.params;
    const collectionName = `${examCode.toUpperCase()}_results`;
    const resultCollection = mongoose.connection.collection(collectionName);
    const results = await resultCollection.find().toArray();
    res.json(results);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

const recalculateResultsForExam = async (exam) => {
  const collectionName = `${exam.examCode}_results`;
  try {
    const collections = await mongoose.connection.db.listCollections({ name: collectionName }).toArray();
    if (collections.length === 0) return; // collection does not exist yet (no participants)

    const resultSchema = new mongoose.Schema({
      studentName: String,
      studentEmail: String,
      answers: [{
        questionId: mongoose.Schema.Types.ObjectId,
        selectedOption: String,
        timeSpent: { type: Number, default: 0 }
      }],
      score: Number,
      positiveMarks: Number,
      negativeMarks: Number,
      totalMarks: Number,
      terminated: { type: Boolean, default: false },
      tabSwitched: { type: Boolean, default: false },
      tabSwitchCount: { type: Number, default: 0 },
      faceWarningCount: { type: Number, default: 0 },
      noiseWarningCount: { type: Number, default: 0 },
      internetIssueCount: { type: Number, default: 0 },
      fullScreenExitCount: { type: Number, default: 0 },
      screenShareViolationCount: { type: Number, default: 0 },
      faceTurnTerminated: { type: Boolean, default: false },
      terminatedByAdmin: { type: Boolean, default: false },
      submittedAt: Date
    }, { timestamps: true });

    const DynamicResult =
      mongoose.models[collectionName] ||
      mongoose.model(collectionName, resultSchema, collectionName);

    const results = await DynamicResult.find({});

    for (const r of results) {
      let score = 0;
      let positiveMarks = 0;
      let negativeMarksObtained = 0;
      let totalMarks = 0;

      exam.questions.forEach(q => {
        const questionMaxMarks = q.marks || 0;
        const questionNegMarks = q.negativeMarks || 0;
        totalMarks += questionMaxMarks;

        // Check if grace marks are active for this question
        if (q.isGraceAwarded) {
          positiveMarks += questionMaxMarks; // Award full marks
          return;
        }

        const ans = r.answers.find(
          a => a.questionId === q._id.toString()
        );

        if (!ans || !ans.selectedOption) {
          return;
        }

        const type = q.questionType || (q.isMultipleCorrect ? "MSQ" : "MCQ");
        const studentVal = ans.selectedOption.trim();
        const correctVal = q.correctAnswer ? q.correctAnswer.trim() : "";

        let isCorrect = false;
        let isPartial = false;
        let partialScore = 0;

        if (type === "MCQ") {
          const selected = studentVal.split(",").map(s => s.trim().toUpperCase()).filter(Boolean);
          const correct = correctVal.split(",").map(c => c.trim().toUpperCase()).filter(Boolean);
          isCorrect = selected.length === 1 && selected[0] === correct[0];
        } else if (type === "MSQ") {
          const selected = studentVal.split(",").map(s => s.trim().toUpperCase()).filter(Boolean);
          const correct = correctVal.split(",").map(c => c.trim().toUpperCase()).filter(Boolean);
          const hasIncorrect = selected.some(opt => !correct.includes(opt));
          if (!hasIncorrect) {
            if (selected.length === correct.length) {
              isCorrect = true;
            } else if (selected.length > 0) {
              isPartial = true;
              const fraction = selected.length / correct.length;
              partialScore = Number((questionMaxMarks * fraction).toFixed(2));
            }
          }
        } else if (type === "FIB") {
          isCorrect = compareFIB(studentVal, correctVal);
        } else if (type === "NUM") {
          isCorrect = compareNumerical(studentVal, correctVal);
        } else if (type === "DES") {
          isCorrect = compareDescriptive(studentVal, correctVal);
        }

        if (isCorrect) {
          positiveMarks += questionMaxMarks;
        } else if (isPartial) {
          positiveMarks += partialScore;
        } else {
          negativeMarksObtained += questionNegMarks;
        }
      });

      score = Number((positiveMarks - negativeMarksObtained).toFixed(2));

      await DynamicResult.findByIdAndUpdate(r._id, {
        score,
        positiveMarks,
        negativeMarks: negativeMarksObtained,
        totalMarks
      });
    }
  } catch (err) {
    console.error("Failed to recalculate results:", err);
  }
};

// 🔥 UPDATE EXAM DETAILS
exports.updateExam = async (req, res) => {
  try {
    const { id } = req.params;
    const { title, duration, startTime, endTime, questions } = req.body;
    const updateData = {};
    
    if (title !== undefined) updateData.title = title;
    if (duration !== undefined) updateData.duration = Number(duration);
    if (startTime !== undefined) updateData.startTime = startTime ? new Date(startTime) : undefined;
    if (endTime !== undefined) updateData.endTime = endTime ? new Date(endTime) : undefined;
    if (questions !== undefined) updateData.questions = questions;

    const exam = await Exam.findByIdAndUpdate(
      id,
      updateData,
      { new: true }
    );

    if (exam && questions !== undefined) {
      await recalculateResultsForExam(exam);
    }

    res.json({ message: "Exam updated successfully", exam });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// 🔥 DELETE EXAM
exports.deleteExam = async (req, res) => {
  try {
    const { id } = req.params;
    const exam = await Exam.findByIdAndDelete(id);
    if (!exam) {
      return res.status(404).json({ message: "Exam not found" });
    }

    // Drop results collection if it exists
    const collectionName = `${exam.examCode}_results`;
    try {
      await mongoose.connection.db.dropCollection(collectionName);
    } catch (e) {
      // Ignore if collection doesn't exist
    }

    res.json({ message: "Exam deleted successfully" });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// In-memory store for active candidate metadata: { "examCode-email": { name: "...", timestamp: Date.now() } }
const activeCandidates = {};

// In-memory store for terminated students: { "examCode-email": true }
const terminatedStudents = {};

exports.heartbeat = async (req, res) => {
  try {
    const { examCode, email } = req.params;
    const { name, rollNumber } = req.body;

    const key = `${examCode.toUpperCase()}-${email.toLowerCase()}`;
    const existing = activeCandidates[key] || {};

    activeCandidates[key] = {
      name: name || existing.name || "Candidate",
      rollNumber: rollNumber || existing.rollNumber || "",
      timestamp: Date.now(),
      faceWarningCount: req.body.faceWarningCount || 0,
      noiseWarningCount: req.body.noiseWarningCount || 0,
      tabSwitchCount: req.body.tabSwitchCount || 0,
      fullScreenExitCount: req.body.fullScreenExitCount || 0,
      internetIssueCount: req.body.internetIssueCount || 0,
      screenShareViolationCount: req.body.screenShareViolationCount || 0,
      assignedSet: existing.assignedSet || "",
      codingPhase: existing.codingPhase || "lobby",
      allowLocalIdeSwitch: existing.allowLocalIdeSwitch || false,
      paperLogicMarks: existing.paperLogicMarks || 0,
      executionOutputMarks: existing.executionOutputMarks || 0,
      totalCodingScore: existing.totalCodingScore || 0
    };

    const isTerminated = !!terminatedStudents[key];
    res.json({
      success: true,
      terminated: isTerminated,
      assignedSet: activeCandidates[key].assignedSet,
      codingPhase: activeCandidates[key].codingPhase,
      allowLocalIdeSwitch: activeCandidates[key].allowLocalIdeSwitch
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

exports.getActiveCandidates = async (req, res) => {
  try {
    const { examCode } = req.params;
    const prefix = `${examCode.toUpperCase()}-`;
    const results = {};

    const collectionName = `${examCode.toUpperCase()}_results`;
    const DynamicResult =
      mongoose.models[collectionName] ||
      mongoose.model(collectionName, Result.schema, collectionName);

    let submittedEmailSet = new Set();
    try {
      const submittedDocs = await DynamicResult.find({}, "studentEmail submittedAt terminated codingPhase").lean();
      submittedEmailSet = new Set(
        submittedDocs
          .filter(d => d.submittedAt || d.terminated || d.codingPhase === "completed")
          .map(d => (d.studentEmail || "").toLowerCase().trim())
      );
    } catch (dbErr) {
      // If collection doesn't exist yet, proceed with activeCandidates map
    }

    for (const key in activeCandidates) {
      if (key.startsWith(prefix)) {
        const email = key.substring(prefix.length).toLowerCase().trim();
        if (submittedEmailSet.has(email)) {
          delete activeCandidates[key];
          continue;
        }

        const data = activeCandidates[key];
        const isOffline = Date.now() - data.timestamp > 30000;
        results[email] = {
          name: data.name || "Candidate",
          rollNumber: data.rollNumber || "",
          isOffline,
          timestamp: data.timestamp,
          faceWarningCount: data.faceWarningCount || 0,
          noiseWarningCount: data.noiseWarningCount || 0,
          tabSwitchCount: data.tabSwitchCount || 0,
          fullScreenExitCount: data.fullScreenExitCount || 0,
          internetIssueCount: data.internetIssueCount || 0,
          screenShareViolationCount: data.screenShareViolationCount || 0,
          assignedSet: data.assignedSet || "",
          codingPhase: data.codingPhase || "lobby",
          allowLocalIdeSwitch: data.allowLocalIdeSwitch || false,
          paperLogicMarks: data.paperLogicMarks || 0,
          executionOutputMarks: data.executionOutputMarks || 0,
          totalCodingScore: data.totalCodingScore || 0
        };
      }
    }

    res.json(results);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

exports.terminateStudent = async (req, res) => {
  try {
    const { examCode, email } = req.params;
    const key = `${examCode.toUpperCase()}-${email.toLowerCase()}`;
    terminatedStudents[key] = true;

    const exam = await Exam.findOne({ examCode: examCode.toUpperCase() });
    if (exam) {
      const candName = activeCandidates[key]?.name || "Candidate";
      const totalMarks = exam.questions ? exam.questions.reduce((sum, q) => sum + (q.marks || 0), 0) : 100;

      const collectionName = `${examCode.toUpperCase()}_results`;
      const DynamicResult =
        mongoose.models[collectionName] ||
        mongoose.model(collectionName, Result.schema, collectionName);

      const alreadySubmitted = await DynamicResult.findOne({ studentEmail: email.toLowerCase() });
      if (!alreadySubmitted) {
        const candData = activeCandidates[key] || {};
        await DynamicResult.create({
          examCode: examCode.toUpperCase(),
          studentName: candName,
          studentEmail: email.toLowerCase(),
          studentRollNumber: candData.rollNumber || "",
          answers: [],
          score: 0,
          positiveMarks: 0,
          negativeMarks: 0,
          totalMarks: totalMarks,
          terminated: true,
          tabSwitched: (candData.tabSwitchCount || 0) > 0,
          tabSwitchCount: candData.tabSwitchCount || 0,
          faceWarningCount: candData.faceWarningCount || 0,
          noiseWarningCount: candData.noiseWarningCount || 0,
          internetIssueCount: candData.internetIssueCount || 0,
          fullScreenExitCount: candData.fullScreenExitCount || 0,
          screenShareViolationCount: candData.screenShareViolationCount || 0,
          faceTurnTerminated: false,
          terminatedByAdmin: true,
          submittedAt: new Date()
        });
      }
      delete activeCandidates[key];
      delete activeCandidates[email.toLowerCase()];
    }

    delete activeCandidates[key];
    res.json({ success: true, message: "Student marked as terminated successfully" });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

exports.checkStudentStatus = async (req, res) => {
  try {
    const { examCode, email } = req.params;
    const key = `${examCode.toUpperCase()}-${email.toLowerCase()}`;
    const cand = activeCandidates[key] || {};
    const isTerminated = !!terminatedStudents[key];
    res.json({
      terminated: isTerminated,
      assignedSet: cand.assignedSet || "",
      codingPhase: cand.codingPhase || "lobby",
      allowLocalIdeSwitch: cand.allowLocalIdeSwitch || false
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// 📌 CODING HYBRID EVALUATION CONTROLLERS

exports.assignCodingSet = async (req, res) => {
  try {
    const { examCode, email } = req.params;
    const { assignedSet } = req.body;
    const key = `${examCode.toUpperCase()}-${email.toLowerCase()}`;

    if (!activeCandidates[key]) {
      activeCandidates[key] = { name: "Candidate", timestamp: Date.now() };
    }
    activeCandidates[key].assignedSet = assignedSet;
    if (activeCandidates[key].codingPhase === "lobby" || !activeCandidates[key].codingPhase) {
      activeCandidates[key].codingPhase = "paper_writing";
    }

    res.json({ success: true, message: `Question ${assignedSet} assigned to ${email}`, assignedSet });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

exports.bulkAssignCodingSet = async (req, res) => {
  try {
    const { examCode } = req.params;
    const { emails, assignedSet } = req.body;

    if (!Array.isArray(emails) || emails.length === 0) {
      return res.status(400).json({ error: "No student emails provided." });
    }

    if (!assignedSet) {
      return res.status(400).json({ error: "Assigned set name is required." });
    }

    let updatedCount = 0;
    const prefix = `${examCode.toUpperCase()}-`;

    emails.forEach((email) => {
      if (!email) return;
      const cleanEmail = email.toLowerCase().trim();
      const key = `${prefix}${cleanEmail}`;

      if (!activeCandidates[key]) {
        activeCandidates[key] = { name: "Candidate", timestamp: Date.now() };
      }
      activeCandidates[key].assignedSet = assignedSet;
      if (activeCandidates[key].codingPhase === "lobby" || !activeCandidates[key].codingPhase) {
        activeCandidates[key].codingPhase = "paper_writing";
      }
      updatedCount++;
    });

    res.json({
      success: true,
      message: `Assigned ${assignedSet} to ${updatedCount} candidates successfully.`,
      updatedCount,
      assignedSet
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

exports.updateCodingMarks = async (req, res) => {
  try {
    const { examCode, email } = req.params;
    const { paperLogicMarks, executionOutputMarks } = req.body;
    const key = `${examCode.toUpperCase()}-${email.toLowerCase()}`;

    if (!activeCandidates[key]) {
      activeCandidates[key] = { name: "Candidate", timestamp: Date.now() };
    }

    const paperScore = Number(paperLogicMarks !== undefined ? paperLogicMarks : activeCandidates[key].paperLogicMarks || 0);
    const execScore = Number(executionOutputMarks !== undefined ? executionOutputMarks : activeCandidates[key].executionOutputMarks || 0);

    activeCandidates[key].paperLogicMarks = paperScore;
    activeCandidates[key].executionOutputMarks = execScore;
    activeCandidates[key].totalCodingScore = paperScore + execScore;

    res.json({
      success: true,
      paperLogicMarks: paperScore,
      executionOutputMarks: execScore,
      totalCodingScore: paperScore + execScore
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

exports.toggleLocalIdeAccess = async (req, res) => {
  return res.status(403).json({
    success: false,
    allowLocalIdeSwitch: false,
    message: "Local IDE switching is disabled. Paper Code assessments operate in secure question-paper sharing mode only.",
  });
};

exports.closeAllCodingPapers = async (req, res) => {
  try {
    const cleanCode = (req.params.examCode || "").toUpperCase().trim();
    const exam = await Exam.findOne({ examCode: cleanCode });
    if (!exam) return res.status(404).json({ message: "Exam not found" });

    const collectionName = `${cleanCode}_results`;
    const DynamicResult =
      mongoose.models[collectionName] ||
      mongoose.model(collectionName, Result.schema, collectionName);

    const prefix = `${cleanCode}-`;
    let closedCount = 0;

    for (const key of Object.keys(activeCandidates)) {
      if (!key.startsWith(prefix)) continue;
      const candData = activeCandidates[key];
      if (!candData || candData.codingPhase === "completed") continue;

      const email = key.slice(prefix.length).toLowerCase();

      await DynamicResult.findOneAndUpdate(
        { studentEmail: email },
        {
          examCode: cleanCode,
          studentName: candData.name || "Candidate",
          studentEmail: email,
          assessmentType: exam.assessmentType || "paper_code",
          assignedSet: candData.assignedSet || "Set A",
          paperLogicMarks: 0,
          executionOutputMarks: 0,
          totalCodingScore: 0,
          score: 0,
          positiveMarks: 0,
          negativeMarks: 0,
          totalMarks: 0,
          manuallyCorrected: false,
          codingPhase: "completed",
          allowLocalIdeSwitch: false,
          tabSwitchCount: candData.tabSwitchCount || 0,
          fullScreenExitCount: candData.fullScreenExitCount || 0,
          faceWarningCount: candData.faceWarningCount || 0,
          noiseWarningCount: candData.noiseWarningCount || 0,
          internetIssueCount: candData.internetIssueCount || 0,
          screenShareViolationCount: candData.screenShareViolationCount || 0,
          submittedAt: new Date(),
        },
        { upsert: true, new: true }
      );

      activeCandidates[key].codingPhase = "completed";
      activeCandidates[key].allowLocalIdeSwitch = false;
      closedCount++;
    }

    res.json({
      success: true,
      closedCount,
      message: `Closed ${closedCount} active question paper session(s). Marks can be entered later after manual paper correction.`,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

exports.completeCodingExam = async (req, res) => {
  try {
    const { examCode, email } = req.params;
    const key = `${examCode.toUpperCase()}-${email.toLowerCase()}`;
    const candData = activeCandidates[key] || {};

    const exam = await Exam.findOne({ examCode: examCode.toUpperCase() });
    if (!exam) return res.status(404).json({ message: "Exam not found" });

    const collectionName = `${examCode.toUpperCase()}_results`;
    const DynamicResult =
      mongoose.models[collectionName] ||
      mongoose.model(collectionName, Result.schema, collectionName);

    const filter = { studentEmail: email.toLowerCase() };
    const resultData = {
      examCode: examCode.toUpperCase(),
      studentName: candData.name || "Candidate",
      studentEmail: email.toLowerCase(),
      assessmentType: exam.assessmentType || "paper_code",
      assignedSet: candData.assignedSet || "Set A",
      paperLogicMarks: 0,
      executionOutputMarks: 0,
      totalCodingScore: 0,
      score: 0,
      positiveMarks: 0,
      negativeMarks: 0,
      totalMarks: 0,
      manuallyCorrected: false,
      codingPhase: "completed",
      allowLocalIdeSwitch: false,
      tabSwitchCount: candData.tabSwitchCount || 0,
      fullScreenExitCount: candData.fullScreenExitCount || 0,
      faceWarningCount: candData.faceWarningCount || 0,
      noiseWarningCount: candData.noiseWarningCount || 0,
      internetIssueCount: candData.internetIssueCount || 0,
      screenShareViolationCount: candData.screenShareViolationCount || 0,
      submittedAt: new Date()
    };

    await DynamicResult.findOneAndUpdate(filter, resultData, { upsert: true, new: true });

    if (!activeCandidates[key]) {
      activeCandidates[key] = { name: candData.name || "Candidate", timestamp: Date.now() };
    }
    activeCandidates[key].codingPhase = "completed";
    activeCandidates[key].allowLocalIdeSwitch = false;

    res.json({
      success: true,
      message: "Question paper session closed. Admin can enter marks after manual paper correction.",
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

exports.updatePaperCodeManualMarks = async (req, res) => {
  try {
    const cleanCode = (req.params.examCode || "").toUpperCase().trim();
    const cleanEmail = decodeURIComponent(req.params.email || "").toLowerCase().trim();
    const rawScore = Number(req.body?.score);
    const rawMax = Number(req.body?.totalMarks);

    if (!cleanCode || !cleanEmail) {
      return res.status(400).json({ message: "Exam code and student email are required." });
    }
    if (!Number.isFinite(rawMax) || rawMax <= 0) {
      return res.status(400).json({ message: "Maximum marks must be a positive number." });
    }
    if (!Number.isFinite(rawScore) || rawScore < 0 || rawScore > rawMax) {
      return res.status(400).json({ message: `Score must be between 0 and ${rawMax}.` });
    }

    const exam = await Exam.findOne({ examCode: cleanCode });
    if (!exam) return res.status(404).json({ message: "Exam not found" });

    const collectionName = `${cleanCode}_results`;
    const DynamicResult =
      mongoose.models[collectionName] ||
      mongoose.model(collectionName, Result.schema, collectionName);

    const updated = await DynamicResult.findOneAndUpdate(
      { studentEmail: cleanEmail },
      {
        $set: {
          score: rawScore,
          positiveMarks: rawScore,
          negativeMarks: 0,
          totalMarks: rawMax,
          totalCodingScore: rawScore,
          manuallyCorrected: true,
        },
      },
      { new: true }
    );

    if (!updated) {
      return res.status(404).json({ message: "Candidate submission record not found for this exam." });
    }

    res.json({
      success: true,
      message: `Manual correction marks (${rawScore}/${rawMax}) saved for ${cleanEmail}.`,
      result: updated,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

exports.updateProctorConfig = async (req, res) => {
  try {
    const { examCode } = req.params;
    const {
      aiProctorActive,
      cameraMonitor,
      micMonitor,
      screenShareMonitor,
      trackTabSwitches,
      trackFullScreenExit,
      trackInternetIssues,
      maxTabSwitches,
      maxFullScreenExits,
      dispatchPolicy
    } = req.body;

    const updateFields = {
      aiProctorActive: !!aiProctorActive,
      cameraMonitor: !!cameraMonitor,
      micMonitor: !!micMonitor,
      screenShareMonitor: !!screenShareMonitor,
      trackTabSwitches: !!trackTabSwitches,
      trackFullScreenExit: !!trackFullScreenExit,
      trackInternetIssues: !!trackInternetIssues,
      maxTabSwitches: Number(maxTabSwitches) > 0 ? Number(maxTabSwitches) : 3,
      maxFullScreenExits: Number(maxFullScreenExits) > 0 ? Number(maxFullScreenExits) : 3
    };

    if (dispatchPolicy !== undefined) {
      updateFields.dispatchPolicy = dispatchPolicy;
    }

    const exam = await Exam.findOneAndUpdate(
      { examCode: examCode.toUpperCase() },
      updateFields,
      { new: true }
    );

    if (!exam) return res.status(404).json({ message: "Exam not found" });
    res.json({ success: true, message: "Configurations updated successfully", exam });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// 🔥 RESET STUDENT ATTEMPT (Allow Re-Attempt)
exports.resetStudentAttempt = async (req, res) => {
  try {
    const { examCode } = req.params;
    const { studentEmail } = req.body;

    if (!studentEmail) {
      return res.status(400).json({ message: "Student email is required." });
    }

    const collectionName = `${examCode.toUpperCase()}_results`;
    const resultCollection = mongoose.connection.collection(collectionName);

    const existing = await resultCollection.findOne({ 
      studentEmail: studentEmail.toLowerCase().trim() 
    });

    if (!existing) {
      return res.status(404).json({ message: "No submission found for this student." });
    }

    await resultCollection.deleteOne({ 
      studentEmail: studentEmail.toLowerCase().trim() 
    });

    // Also clear from active submissions lock, termination map, and lobby admission state
    const cleanEmail = studentEmail.toLowerCase().trim();
    const lockKey = `${examCode}_${studentEmail}`;
    const upperLockKey = `${examCode.toUpperCase()}_${cleanEmail}`;
    const candKey = `${examCode.toUpperCase()}-${cleanEmail}`;
    activeSubmissions.delete(lockKey);
    activeSubmissions.delete(upperLockKey);
    delete terminatedStudents[candKey];
    delete activeCandidates[candKey];
    lobbyAdmissions.delete(`${examCode.toUpperCase()}:${cleanEmail}`);

    res.json({ 
      message: `Submission for ${studentEmail} has been removed. The student can now re-attempt the exam.`,
      deletedStudent: existing.studentName
    });
  } catch (error) {
    console.error("Failed to reset student attempt:", error);
    res.status(500).json({ error: error.message });
  }
};

const sendCandidateResultEmail = async (studentEmail, examCode, resultData, examTitle) => {
  const cleanEmail = studentEmail.toLowerCase().trim();
  const mailOptions = {
    from: `"Secure Exam Pro" <${process.env.BREVO_SMTP_SENDER || "aspiringmind05@gmail.com"}>`,
    to: cleanEmail,
    subject: `Exam Result Report - ${examTitle || examCode}`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 12px; background: #ffffff;">
        <h2 style="color: #1e3a8a; border-bottom: 2px solid #e2e8f0; padding-bottom: 10px;">Secure Exam Pro</h2>
        <h3 style="color: #3b82f6;">Placement Assessment Scorecard</h3>
        <p>Hello <strong>${resultData.studentName}</strong>,</p>
        <p>Here are your scorecard details for the assessment <strong>${examTitle || examCode}</strong>:</p>
        
        <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
          <tr style="background: #f8fafc;">
            <th style="padding: 10px; border: 1px solid #e2e8f0; text-align: left;">Name</th>
            <td style="padding: 10px; border: 1px solid #e2e8f0;">${resultData.studentName}</td>
          </tr>
          <tr>
            <th style="padding: 10px; border: 1px solid #e2e8f0; text-align: left;">Email</th>
            <td style="padding: 10px; border: 1px solid #e2e8f0;">${resultData.studentEmail}</td>
          </tr>
          <tr style="background: #f8fafc;">
            <th style="padding: 10px; border: 1px solid #e2e8f0; text-align: left;">Roll Number</th>
            <td style="padding: 10px; border: 1px solid #e2e8f0;">${resultData.studentRollNumber || "N/A"}</td>
          </tr>
          <tr>
            <th style="padding: 10px; border: 1px solid #e2e8f0; text-align: left;">Final Score</th>
            <td style="padding: 10px; border: 1px solid #e2e8f0; font-weight: bold; color: #16a34a;">${resultData.score} / ${resultData.totalMarks}</td>
          </tr>
          <tr style="background: #f8fafc;">
            <th style="padding: 10px; border: 1px solid #e2e8f0; text-align: left;">Correct Answers Marks</th>
            <td style="padding: 10px; border: 1px solid #e2e8f0; color: #16a34a;">+${resultData.positiveMarks}</td>
          </tr>
          <tr>
            <th style="padding: 10px; border: 1px solid #e2e8f0; text-align: left;">Negative Marks Deducted</th>
            <td style="padding: 10px; border: 1px solid #e2e8f0; color: #dc2626;">-${resultData.negativeMarks}</td>
          </tr>
        </table>

        <h3 style="color: #475569; margin-top: 25px;">Proctor Safety & Warning Audits</h3>
        <table style="width: 100%; border-collapse: collapse; margin: 10px 0;">
          <tr style="background: #f8fafc;">
            <th style="padding: 10px; border: 1px solid #e2e8f0; text-align: left;">Tab Switch Violations</th>
            <td style="padding: 10px; border: 1px solid #e2e8f0;">${resultData.tabSwitchCount || 0}</td>
          </tr>
          <tr>
            <th style="padding: 10px; border: 1px solid #e2e8f0; text-align: left;">Head Shifts/Gaze Warnings</th>
            <td style="padding: 10px; border: 1px solid #e2e8f0;">${resultData.faceWarningCount || 0}</td>
          </tr>
          <tr style="background: #f8fafc;">
            <th style="padding: 10px; border: 1px solid #e2e8f0; text-align: left;">Noise/Speaking Violations</th>
            <td style="padding: 10px; border: 1px solid #e2e8f0;">${resultData.noiseWarningCount || 0}</td>
          </tr>
          <tr>
            <th style="padding: 10px; border: 1px solid #e2e8f0; text-align: left;">Fullscreen Exits</th>
            <td style="padding: 10px; border: 1px solid #e2e8f0;">${resultData.fullScreenExitCount || 0}</td>
          </tr>
          <tr style="background: #f8fafc;">
            <th style="padding: 10px; border: 1px solid #e2e8f0; text-align: left;">Network Disconnections</th>
            <td style="padding: 10px; border: 1px solid #e2e8f0;">${resultData.internetIssueCount || 0}</td>
          </tr>
        </table>
        
        <p style="margin-top: 25px; font-size: 12px; color: #94a3b8; text-align: center;">This is an automated performance report dispatched by Secure Exam Pro.</p>
      </div>
    `
  };

  const { sendMail } = require("../config/mail");
  await sendMail(mailOptions);
};

exports.sendResultEmail = async (req, res) => {
  try {
    const { examCode } = req.params;
    const { studentEmail } = req.body;

    const collectionName = `${examCode}_results`;
    const resultCollection = mongoose.connection.collection(collectionName);
    const resultData = await resultCollection.findOne({ studentEmail: studentEmail.toLowerCase().trim() });

    if (!resultData) {
      return res.status(404).json({ message: "Student result record not found." });
    }

    const exam = await Exam.findOne({ examCode });

    await sendCandidateResultEmail(studentEmail, examCode, {
      studentName: resultData.studentName,
      studentEmail: resultData.studentEmail,
      studentRollNumber: resultData.studentRollNumber || "",
      score: resultData.score,
      positiveMarks: resultData.positiveMarks,
      negativeMarks: resultData.negativeMarks,
      totalMarks: resultData.totalMarks,
      tabSwitchCount: resultData.tabSwitchCount || 0,
      faceWarningCount: resultData.faceWarningCount || 0,
      noiseWarningCount: resultData.noiseWarningCount || 0,
      fullScreenExitCount: resultData.fullScreenExitCount || 0,
      internetIssueCount: resultData.internetIssueCount || 0
    }, exam ? exam.title : examCode);

    await resultCollection.updateOne(
      { studentEmail: studentEmail.toLowerCase().trim() },
      { $set: { isEmailed: true } }
    );

    res.json({ message: "Result email dispatched successfully." });
  } catch (error) {
    console.error("Failed to manually dispatch result email:", error);
    res.status(500).json({ error: error.message });
  }
};

exports.sendAllResultsEmail = async (req, res) => {
  try {
    const { examCode } = req.params;

    const exam = await Exam.findOne({ examCode: examCode.toUpperCase() });
    const collectionName = `${examCode.toUpperCase()}_results`;
    const resultCollection = mongoose.connection.collection(collectionName);
    const results = await resultCollection.find().toArray();

    if (!results || results.length === 0) {
      return res.status(404).json({ message: "No candidate result records found for this exam." });
    }

    let successCount = 0;
    let failCount = 0;

    for (const r of results) {
      if (!r.studentEmail) continue;
      try {
        await sendCandidateResultEmail(r.studentEmail, examCode, {
          studentName: r.studentName,
          studentEmail: r.studentEmail,
          studentRollNumber: r.studentRollNumber || "",
          score: r.score,
          positiveMarks: r.positiveMarks,
          negativeMarks: r.negativeMarks,
          totalMarks: r.totalMarks,
          tabSwitchCount: r.tabSwitchCount || 0,
          faceWarningCount: r.faceWarningCount || 0,
          noiseWarningCount: r.noiseWarningCount || 0,
          fullScreenExitCount: r.fullScreenExitCount || 0,
          internetIssueCount: r.internetIssueCount || 0
        }, exam ? exam.title : examCode);

        await resultCollection.updateOne(
          { _id: r._id },
          { $set: { isEmailed: true } }
        );
        successCount++;
      } catch (err) {
        console.error(`Failed to manually email result to ${r.studentEmail}:`, err);
        failCount++;
      }
    }

    res.json({
      message: `Mailing cycle completed. Sent successfully: ${successCount}, Failed: ${failCount}.`,
      successCount,
      failCount
    });
  } catch (error) {
    console.error("Failed to execute batch email dispatch:", error);
    res.status(500).json({ error: error.message });
  }
};

// ==========================================
// 🎓 GET STUDENT COMPREHENSIVE REPORTS
// ==========================================
exports.getStudentReports = async (req, res) => {
  try {
    const { email } = req.params;
    if (!email) {
      return res.status(400).json({ message: "Student email is required" });
    }

    const cleanEmail = email.toLowerCase().trim();
    const emailRegex = new RegExp(`^${cleanEmail.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&')}$`, "i");
    const examSummaries = await Exam.find({}, { questions: 0, questionSets: 0 }).lean();

    const matchedEntries = (await Promise.all(examSummaries.map(async (exam) => {
      const collectionName = `${exam.examCode}_results`;
      const resultCollection = mongoose.connection.collection(collectionName);
      const resultDoc = await resultCollection.findOne({
        studentEmail: { $regex: emailRegex }
      });
      return resultDoc ? { exam, resultDoc } : null;
    }))).filter(Boolean);

    const releasedExamIds = matchedEntries
      .filter((m) => m.exam.isResultReleased)
      .map((m) => m.exam._id);

    const fullReleasedMap = new Map();
    if (releasedExamIds.length > 0) {
      const fullExams = await Exam.find({ _id: { $in: releasedExamIds } }).lean();
      fullExams.forEach((fe) => fullReleasedMap.set(fe._id.toString(), fe));
    }

    const perExamReports = matchedEntries.map(({ exam: summaryExam, resultDoc }) => {
      const exam = fullReleasedMap.get(summaryExam._id.toString()) || summaryExam;

      if (!exam.isResultReleased) {
        return {
          examId: exam._id,
          examCode: exam.examCode,
          examTitle: exam.title,
          assessmentType: exam.assessmentType || "standard",
          duration: exam.duration,
          startTime: exam.startTime,
          endTime: exam.endTime,
          isResultReleased: false,
          statusMessage: "Results pending examiner release",
          score: null
        };
      }

      // Build detailed question analysis
      const questionAnalysis = [];

      // 1. Standard / Paper questions
      (exam.questions || []).forEach((q) => {
        const ansObj = (resultDoc.answers || []).find(
          (a) => a.questionId && a.questionId.toString() === q._id.toString()
        );

        const studentSelected = ansObj ? (ansObj.selectedOption || "") : "";
        const timeSpent = ansObj ? (ansObj.timeSpent || 0) : 0;
        const qType = q.questionType || (q.isMultipleCorrect ? "MSQ" : "MCQ");
        const correctVal = q.correctAnswer || "";
        const questionMarks = q.marks || 1;

        let isCorrect = false;
        let isPartial = false;

        if (studentSelected) {
          if (qType === "MCQ") {
            const selected = studentSelected.split(",").map(s => s.trim().toUpperCase()).filter(Boolean);
            const correct = correctVal.split(",").map(c => c.trim().toUpperCase()).filter(Boolean);
            isCorrect = selected.length === 1 && selected[0] === correct[0];
          } else if (qType === "MSQ") {
            const selected = studentSelected.split(",").map(s => s.trim().toUpperCase()).filter(Boolean);
            const correct = correctVal.split(",").map(c => c.trim().toUpperCase()).filter(Boolean);
            const hasIncorrect = selected.some(opt => !correct.includes(opt));
            if (!hasIncorrect) {
              if (selected.length === correct.length) isCorrect = true;
              else if (selected.length > 0) isPartial = true;
            }
          } else if (qType === "FIB" || qType === "NUM" || qType === "DES" || qType === "CODING") {
            isCorrect = studentSelected.trim().toLowerCase() === correctVal.trim().toLowerCase();
          }
        }

        questionAnalysis.push({
          questionId: q._id,
          section: q.section || "General",
          questionText: q.question,
          options: q.options || {},
          codeSnippet: q.codeSnippet || "",
          imageUrl: q.imageUrl || "",
          explanation: q.explanation || "",
          questionType: qType,
          correctAnswer: correctVal,
          studentAnswer: studentSelected,
          marks: questionMarks,
          negativeMarks: q.negativeMarks || 0,
          isCorrect,
          isPartial,
          timeSpent
        });
      });

      // 2. Question Sets (Coding Assessment & Coding Hybrid)
      if (exam.questionSets && Array.isArray(exam.questionSets) && exam.questionSets.length > 0) {
        exam.questionSets.forEach((set, sIdx) => {
          const setName = set.setName || `Set ${String.fromCharCode(65 + sIdx)}`;
          
          // If candidate has an assigned set, prioritize assigned set or show all sets
          const matchesAssigned = !resultDoc.assignedSet || resultDoc.assignedSet === setName;
          
          if (matchesAssigned) {
            if (set.problems && Array.isArray(set.problems) && set.problems.length > 0) {
              set.problems.forEach((prob, pIdx) => {
                const hasManualScore = Boolean(resultDoc.manuallyCorrected) || Number(resultDoc.totalMarks) > 0;
                const isCorrect = hasManualScore && (resultDoc.score || 0) >= (resultDoc.totalMarks || 100) * 0.5;
                questionAnalysis.push({
                  questionId: `${set._id || sIdx}_prob_${pIdx}`,
                  section: `${setName} - Paper Code`,
                  questionText: `${prob.title || 'Problem ' + (pIdx + 1)}: ${prob.problemStatement || set.problemStatement || set.instructions || 'Hands-on Coding Assessment'}`,
                  options: {},
                  codeSnippet: set.codeTemplate || "",
                  imageUrl: "",
                  explanation: `Sample Input/Output:\n${prob.sampleInputOutput || set.sampleInputOutput || 'N/A'}\n\nInstructions:\n${prob.instructions || set.instructions || 'N/A'}`,
                  questionType: "CODING",
                  correctAnswer: prob.sampleInputOutput || set.sampleInputOutput || "Manual Examiner Evaluation",
                  studentAnswer: hasManualScore
                    ? `Manual Paper Correction: ${resultDoc.score || 0} / ${resultDoc.totalMarks || 0}`
                    : "Pending Manual Correction",
                  marks: resultDoc.totalMarks || 0,
                  negativeMarks: 0,
                  isCorrect,
                  isPartial: false,
                  timeSpent: 0
                });
              });
            } else {
              const hasManualScore = Boolean(resultDoc.manuallyCorrected) || Number(resultDoc.totalMarks) > 0;
              const isCorrect = hasManualScore && (resultDoc.score || 0) >= (resultDoc.totalMarks || 100) * 0.5;
              questionAnalysis.push({
                questionId: set._id || `set_${sIdx}`,
                section: `${setName} - Paper Code`,
                questionText: set.problemStatement || set.instructions || `Hands-on Coding Assessment (${setName})`,
                options: {},
                codeSnippet: set.codeTemplate || "",
                imageUrl: "",
                explanation: `Sample Input/Output:\n${set.sampleInputOutput || 'N/A'}\n\nInstructions:\n${set.instructions || 'N/A'}`,
                questionType: "CODING",
                correctAnswer: set.sampleInputOutput || "Manual Examiner Evaluation",
                studentAnswer: hasManualScore
                  ? `Manual Paper Correction: ${resultDoc.score || 0} / ${resultDoc.totalMarks || 0}`
                  : "Pending Manual Correction",
                marks: resultDoc.totalMarks || 0,
                negativeMarks: 0,
                isCorrect,
                isPartial: false,
                timeSpent: 0
              });
            }
          }
        });
      }

      return {
        examId: exam._id,
        examCode: exam.examCode,
        examTitle: exam.title,
        assessmentType: exam.assessmentType || "standard",
        duration: exam.duration,
        startTime: exam.startTime,
        endTime: exam.endTime,
        questionSets: exam.questionSets || [],
        
        // Result metrics
        score: resultDoc.score || 0,
        positiveMarks: resultDoc.positiveMarks || 0,
        negativeMarks: resultDoc.negativeMarks || 0,
        totalMarks:
          exam.assessmentType === "paper_code" || exam.assessmentType === "coding_hybrid"
            ? resultDoc.totalMarks || 0
            : resultDoc.totalMarks || 100,
        manuallyCorrected: Boolean(resultDoc.manuallyCorrected),
        paperLogicMarks: resultDoc.paperLogicMarks || 0,
        executionOutputMarks: resultDoc.executionOutputMarks || 0,
        assignedSet: resultDoc.assignedSet || "",
        allowLocalIdeSwitch: resultDoc.allowLocalIdeSwitch || false,
        codingPhase: resultDoc.codingPhase || "not_started",
        terminated: resultDoc.terminated || false,
        submittedAt: resultDoc.submittedAt,

        // Anti-cheating Telemetry
        tabSwitchCount: resultDoc.tabSwitchCount || 0,
        faceWarningCount: resultDoc.faceWarningCount || 0,
        noiseWarningCount: resultDoc.noiseWarningCount || 0,
        fullScreenExitCount: resultDoc.fullScreenExitCount || 0,
        internetIssueCount: resultDoc.internetIssueCount || 0,

        // Detailed questions analysis
        questionAnalysis
      };
    });

    const studentReports = perExamReports.filter(Boolean);

    // Also include completed Corporate Coding Assessments (online_coding) for this student
    try {
      const CandidateCodingAttempt = require("../models/CandidateCodingAttempt");
      const CodingExam = require("../models/CodingExam");
      const CodingQuestion = require("../models/CodingQuestion");
      const CodingSubmission = require("../models/CodingSubmission");

      const codingAttempts = await CandidateCodingAttempt.find({
        candidateEmail: { $regex: emailRegex },
        status: { $in: ["submitted", "expired", "terminated"] },
      })
        .sort({ submittedAt: -1, updatedAt: -1 })
        .lean();

      if (codingAttempts.length > 0) {
        const cExamIds = codingAttempts.map((a) => a.examId);
        const [cExams, cSubs] = await Promise.all([
          CodingExam.find({ _id: { $in: cExamIds } }).lean(),
          CodingSubmission.find({ attemptId: { $in: codingAttempts.map((a) => a._id) }, submissionType: "submit" })
            .sort({ submittedAt: -1 })
            .lean(),
        ]);

        const cExamMap = new Map(cExams.map((e) => [e._id.toString(), e]));
        const allQIds = new Set();
        cExams.forEach((e) => (e.questionIds || []).forEach((qId) => allQIds.add(qId.toString())));
        const cQuestions = allQIds.size > 0
          ? await CodingQuestion.find({
              $or: [{ _id: { $in: Array.from(allQIds) } }, { examId: { $in: cExamIds } }],
            }).lean()
          : [];
        const cQMap = new Map(cQuestions.map((q) => [q._id.toString(), q]));

        for (const att of codingAttempts) {
          const ce = cExamMap.get(att.examId.toString());
          if (!ce) continue;

          const attSubs = cSubs.filter((s) => s.attemptId.toString() === att._id.toString());
          const qAnalysis = (ce.questionIds || []).map((qId, idx) => {
            const qDoc = cQMap.get(qId.toString());
            const qSubs = attSubs.filter((s) => s.questionId.toString() === qId.toString());
            const bestSub = qSubs.reduce((best, cur) => (!best || (cur.score || 0) > (best.score || 0) ? cur : best), null);
            const maxQMarks = qDoc?.maxMarks || 100;
            const scored = bestSub?.score || 0;

            return {
              questionId: qId,
              section: "Online Coding",
              questionText: qDoc?.title ? `${qDoc.title}\n${(qDoc.problemStatement || "").slice(0, 260)}` : `Coding Question #${idx + 1}`,
              options: {},
              codeSnippet: bestSub?.sourceCode || "",
              imageUrl: "",
              explanation: bestSub
                ? `Verdict: ${bestSub.verdict || "Evaluated"} • Passed: ${bestSub.passedTestCases ?? 0}/${bestSub.totalTestCases ?? 0} test cases • Execution: ${bestSub.executionTimeMs ?? 0}ms`
                : "No submission recorded for this question.",
              questionType: "CODING",
              correctAnswer: `${maxQMarks} Marks`,
              studentAnswer: bestSub ? `${bestSub.verdict || "Submitted"} (${scored}/${maxQMarks})` : "Not Attempted",
              marks: maxQMarks,
              negativeMarks: 0,
              isCorrect: bestSub?.verdict === "AC" || (maxQMarks > 0 && scored >= maxQMarks),
              isPartial: scored > 0 && scored < maxQMarks,
              timeSpent: 0,
            };
          });

          studentReports.push({
            examId: ce._id,
            examCode: ce.examCode,
            examTitle: ce.title,
            assessmentType: "online_coding",
            duration: ce.durationMinutes,
            startTime: ce.startTime,
            endTime: ce.endTime,
            isResultReleased: true,
            score: att.totalScore || 0,
            positiveMarks: att.totalScore || 0,
            negativeMarks: 0,
            totalMarks: att.maxScore || ce.totalMarks || 100,
            terminated: att.isTerminated || att.status === "terminated",
            submittedAt: att.submittedAt || att.updatedAt,
            tabSwitchCount: att.tabSwitchCount || 0,
            faceWarningCount: 0,
            noiseWarningCount: 0,
            fullScreenExitCount: att.fullscreenExitCount || 0,
            internetIssueCount: 0,
            questionAnalysis: qAnalysis,
          });
        }
      }
    } catch (codingRepErr) {
      console.warn("Coding reports lookup skipped:", codingRepErr.message);
    }

    res.json({
      studentEmail: cleanEmail,
      totalExamsAttempted: studentReports.length,
      reports: studentReports
    });
  } catch (error) {
    console.error("Error fetching student reports:", error);
    res.status(500).json({ error: error.message });
  }
};

// ==========================================
// 🔓 TOGGLE RESULT RELEASE (EXAMINER CONTROL)
// ==========================================
exports.toggleResultRelease = async (req, res) => {
  try {
    const { examCode } = req.params;
    const { isResultReleased } = req.body;

    const exam = await Exam.findOne({ examCode: examCode.toUpperCase().trim() });
    if (!exam) {
      return res.status(404).json({ message: "Exam not found" });
    }

    exam.isResultReleased = isResultReleased !== undefined ? isResultReleased : !exam.isResultReleased;
    await exam.save();

    res.json({
      message: `Exam results ${exam.isResultReleased ? 'released to students' : 'hidden from students'} successfully.`,
      examCode: exam.examCode,
      isResultReleased: exam.isResultReleased
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// ==========================================
// 📧 MANUAL SEND SCORES TO STUDENTS (EXAMINER CONTROL)
// ==========================================
const { sendMail } = require("../config/mail");

exports.sendScores = async (req, res) => {
  try {
    const { examCode } = req.params;
    const cleanCode = examCode.toUpperCase().trim();

    const exam = await Exam.findOne({ examCode: cleanCode });
    if (!exam) {
      return res.status(404).json({ message: "Exam not found" });
    }

    const collectionName = `${cleanCode}_results`;
    const resultCollection = mongoose.connection.collection(collectionName);
    const results = await resultCollection.find({}).toArray();

    if (!results || results.length === 0) {
      return res.status(400).json({ message: "No submitted student results found for this exam." });
    }

    let sentCount = 0;
    let failedCount = 0;

    for (const r of results) {
      if (!r.studentEmail) continue;
      try {
        const mailOptions = {
          from: `"Secure Exam Pro" <${process.env.BREVO_SMTP_SENDER || "aspiringmind05@gmail.com"}>`,
          to: r.studentEmail,
          subject: `Official Scorecard - ${exam.title} (${cleanCode})`,
          html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 12px; background: #ffffff;">
              <h2 style="color: #1e3a8a; text-align: center; margin-bottom: 5px;">Secure Exam Pro</h2>
              <p style="text-align: center; color: #64748b; font-size: 13px; margin-top: 0;">Official Performance Scorecard</p>
              <hr style="border: 0; border-top: 1px solid #e2e8f0; margin: 15px 0;" />
              <p>Hello <strong>${r.studentName || 'Student'}</strong>,</p>
              <p>Your results for <strong>${exam.title}</strong> (${cleanCode}) have been officially evaluated and released by the examiner.</p>
              <div style="background: #f8fafc; border: 1px solid #cbd5e1; padding: 15px; border-radius: 8px; margin: 20px 0;">
                <p style="margin: 5px 0;">Candidate Email: <strong>${r.studentEmail}</strong></p>
                ${r.studentRollNumber ? `<p style="margin: 5px 0;">Roll Number: <strong>${r.studentRollNumber}</strong></p>` : ""}
                <p style="margin: 5px 0; font-size: 18px; color: #1d4ed8;">Final Score: <strong>${
                  (exam.assessmentType === "paper_code" || exam.assessmentType === "coding_hybrid") &&
                  !r.manuallyCorrected &&
                  !(Number(r.totalMarks) > 0)
                    ? "Pending Manual Correction"
                    : `${r.score || 0} / ${r.totalMarks || 100}`
                }</strong></p>
              </div>
              <p style="font-size: 12px; color: #64748b;">You can also view your comprehensive diagnostic breakdown in the Student Portal.</p>
            </div>
          `
        };
        await sendMail(mailOptions);
        await resultCollection.updateOne({ _id: r._id }, { $set: { isEmailed: true } });
        sentCount++;
      } catch (err) {
        console.error(`Failed to send email to ${r.studentEmail}:`, err);
        failedCount++;
      }
    }

    res.json({
      message: `Scorecard emails dispatched manually by examiner. Sent: ${sentCount}, Failed: ${failedCount}`,
      sentCount,
      failedCount
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// 🔥 CODE EXECUTION ENGINE FOR PAPER CODE / CODING ROUND
const { execFile } = require("child_process");
const path = require("path");
const os = require("os");

function runCommandWithTimeout(cmd, args, inputData, timeoutMs = 4000) {
  return new Promise((resolve) => {
    let isSettled = false;

    try {
      const child = execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
        if (isSettled) return;
        isSettled = true;
        if (err) {
          if (err.killed) {
            resolve({ success: false, output: "", error: "Execution Timed Out (Limit: 4s)" });
          } else {
            resolve({ success: false, output: stdout || "", error: stderr || err.message });
          }
        } else {
          resolve({ success: true, output: stdout, error: stderr });
        }
      });

      if (child.stdin) {
        const payload = (inputData && inputData.trim().length > 0) ? inputData : "\n";
        child.stdin.write(payload);
        child.stdin.end();
      }
    } catch (e) {
      if (!isSettled) {
        isSettled = true;
        resolve({ success: false, output: "", error: e.message });
      }
    }
  });
}

function validateJavaCode(code) {
  const lines = code.split("\n");
  let inMethod = false;

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const rawLine = lines[i];
    const line = rawLine.replace(/\/\/.*$/, "").trim();

    if (!line) continue;
    if (line.startsWith("/*") || line.startsWith("*") || line.endsWith("*/")) continue;

    if (line.endsWith("{") || line.includes("static void main")) {
      inMethod = true;
      continue;
    }
    if (line === "}") continue;

    if (inMethod) {
      if (
        !line.endsWith(";") &&
        !line.endsWith("{") &&
        !line.endsWith("}") &&
        !line.startsWith("public") &&
        !line.startsWith("private") &&
        !line.startsWith("protected") &&
        !line.startsWith("class") &&
        !line.startsWith("import") &&
        !line.startsWith("package") &&
        !line.startsWith("if") &&
        !line.startsWith("else") &&
        !line.startsWith("for") &&
        !line.startsWith("while") &&
        !line.startsWith("try") &&
        !line.startsWith("catch")
      ) {
        return {
          valid: false,
          error: `Compilation Error:\nMain.java:${lineNum}: error: ';' expected\n    ${rawLine.trim()}\n    ^`
        };
      }
    }
  }

  return { valid: true };
}

function formatLanguageError(lang, rawError, exitCode, signal) {
  const errStr = (rawError || "").trim();
  const langLower = (lang || "").toLowerCase();

  // Signal / Exit Code Crashes (C / C++)
  if (signal === "SIGSEGV" || exitCode === 139) {
    return { errorType: "Runtime Error", formattedError: "Runtime Error: Segmentation Fault (SIGSEGV)\nInvalid memory access or null pointer dereference." };
  }
  if (signal === "SIGFPE" || exitCode === 136) {
    return { errorType: "Runtime Error", formattedError: "Runtime Error: Floating Point Exception (SIGFPE)\nDivision by zero or arithmetic exception." };
  }
  if (signal === "SIGABRT" || exitCode === 134) {
    return { errorType: "Runtime Error", formattedError: "Runtime Error: Process Aborted (SIGABRT)" };
  }

  if (langLower === "python" || langLower === "py") {
    if (errStr.includes("SyntaxError:") || errStr.includes("IndentationError:") || errStr.includes("TabError:")) {
      return { errorType: "Syntax Error", formattedError: `Syntax Error:\n${errStr}` };
    }
    if (errStr.includes("Error:") || errStr.includes("Traceback")) {
      return { errorType: "Runtime Error", formattedError: `Runtime Error:\n${errStr}` };
    }
  }

  if (langLower === "javascript" || langLower === "js") {
    if (errStr.includes("SyntaxError:")) {
      return { errorType: "Syntax Error", formattedError: `Syntax Error:\n${errStr}` };
    }
    if (errStr.includes("ReferenceError:") || errStr.includes("TypeError:") || errStr.includes("RangeError:") || errStr.includes("Error:")) {
      return { errorType: "Runtime Error", formattedError: `Runtime Error:\n${errStr}` };
    }
  }

  if (langLower === "java") {
    if (errStr.includes("error:") || errStr.includes("Compilation Error")) {
      return { errorType: "Compilation Error", formattedError: errStr.startsWith("Compilation Error:") ? errStr : `Compilation Error:\n${errStr}` };
    }
    if (errStr.includes("Exception") || errStr.includes("Error")) {
      return { errorType: "Runtime Error", formattedError: `Runtime Error:\n${errStr}` };
    }
  }

  if (langLower === "cpp" || langLower === "c++" || langLower === "c") {
    if (errStr.includes("error:")) {
      return { errorType: "Compilation Error", formattedError: errStr.startsWith("Compilation Error:") ? errStr : `Compilation Error:\n${errStr}` };
    }
    if (errStr) {
      return { errorType: "Runtime Error", formattedError: `Runtime Error:\n${errStr}` };
    }
  }

  if (errStr.includes("Compilation Error")) {
    return { errorType: "Compilation Error", formattedError: errStr };
  }
  return { errorType: errStr ? "Runtime Error" : null, formattedError: errStr };
}

exports.executeCode = async (req, res) => {
  try {
    const { language = "python", code = "", input = "", testCases = [], runHidden = false, runOnly = false } = req.body;

    if (!code || !code.trim()) {
      return res.status(400).json({ error: "Code cannot be empty." });
    }

    const tempDir = os.tmpdir();
    const uniqueId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const langLower = language.toLowerCase();

    // Helper: execute code with given input
    const executeWithInput = async (inputData) => {
      if (langLower === "python" || langLower === "py") {
        const scriptPath = path.join(tempDir, `sol_${uniqueId}.py`);
        fs.writeFileSync(scriptPath, code);
        let result;
        try {
          result = await runCommandWithTimeout("python3", [scriptPath], inputData);
        } catch (e) {
          try {
            result = await runCommandWithTimeout("python", [scriptPath], inputData);
          } catch (err) {
            result = { success: false, output: "", error: "Python interpreter not found on server." };
          }
        }
        if (fs.existsSync(scriptPath)) fs.unlinkSync(scriptPath);
        return result;

      } else if (langLower === "javascript" || langLower === "js") {
        const vm = require("vm");
        try {
          new vm.Script(code);
        } catch (synErr) {
          return {
            success: false,
            output: "",
            error: `Syntax Error: ${synErr.message}`,
            errorType: "Syntax Error"
          };
        }

        const scriptPath = path.join(tempDir, `sol_${uniqueId}.js`);
        fs.writeFileSync(scriptPath, code);
        const result = await runCommandWithTimeout("node", [scriptPath], inputData, 4000);
        if (fs.existsSync(scriptPath)) fs.unlinkSync(scriptPath);
        return result;

      } else if (langLower === "java") {
        const judgeService = require("../services/coding/judgeService");
        try {
          const execRes = await judgeService.executeCode({
            language: "java",
            sourceCode: code,
            stdin: inputData,
          });
          if (execRes.verdict === "OK") {
            return { success: true, output: execRes.stdout || "" };
          }
          if (execRes.verdict === "CE") {
            return {
              success: false,
              output: "",
              error: execRes.compileOutput || "Compilation Error",
              errorType: "Compilation Error",
            };
          }
          return {
            success: false,
            output: execRes.stdout || "",
            error: execRes.stderr || execRes.compileOutput || execRes.statusDescription || "Runtime Error",
            errorType: execRes.verdict === "TLE" ? "Time Limit Exceeded" : "Runtime Error",
          };
        } catch (javaErr) {
          // Fall back cleanly if Judge0 & javac are both unreachable
        }
        const classMatch = code.match(/public\s+class\s+(\w+)/);
        const className = classMatch ? classMatch[1] : "Main";
        const javaDir = path.join(tempDir, `java_${uniqueId}`);
        if (!fs.existsSync(javaDir)) fs.mkdirSync(javaDir, { recursive: true });
        const javaFile = path.join(javaDir, `${className}.java`);
        fs.writeFileSync(javaFile, code);

        const compileResult = await runCommandWithTimeout("javac", [javaFile], "", 10000);

        const isMissingJdk = !compileResult.success && (
          (compileResult.error && (compileResult.error.includes("Unable to locate a Java Runtime") || compileResult.error.includes("ENOENT"))) ||
          (compileResult.output && compileResult.output.includes("Unable to locate a Java Runtime")) ||
          (compileResult.error && compileResult.error.includes("command not found"))
        );

        if (isMissingJdk) {
          try { fs.rmSync(javaDir, { recursive: true, force: true }); } catch(e) {}
          // Pre-validate Java Syntax (e.g. mandatory ';' check)
          const syntaxCheck = validateJavaCode(code);
          if (!syntaxCheck.valid) {
            return { success: false, output: "", error: syntaxCheck.error, errorType: "Compilation Error" };
          }
          // Fallback: Polyfilled Java Execution Engine for systems without JDK installed
          try {
            const polyfill = `
global.System = {
  out: {
    println: function(...args) { console.log(...args); },
    print: function(...args) { process.stdout.write(args.map(String).join(" ")); },
    printf: function(fmt, ...args) { console.log(fmt, ...args); }
  },
  err: {
    println: function(...args) { console.error(...args); },
    print: function(...args) { process.stderr.write(args.map(String).join(" ")); }
  }
};

global.Scanner = class {
  constructor(src) {
    this.tokens = ${JSON.stringify((inputData || "").trim().split(/\s+/).filter(Boolean))};
    this.idx = 0;
  }
  next() { return this.tokens[this.idx++] || ""; }
  nextInt() { return parseInt(this.tokens[this.idx++] || "0", 10); }
  nextDouble() { return parseFloat(this.tokens[this.idx++] || "0"); }
  nextLine() { return this.tokens.slice(this.idx++).join(" "); }
  hasNext() { return this.idx < this.tokens.length; }
};
`;

            let jsBody = code
              .replace(/import\s+[^;]+;/g, "")
              .replace(/public\s+class\s+(\w+)/g, "class $1")
              .replace(/public\s+static\s+void\s+main\s*\([^)]*\)/g, "static main()")
              .replace(/\b(int|double|float|long|boolean|char|String|Scanner|var)\s+(\w+)\s*=/g, "let $2 =");

            const fullScriptContent = polyfill + "\n" + jsBody + "\n; try { if (typeof Main !== \"undefined\" && Main.main) Main.main([]); } catch(e) { console.error(\"Runtime Error:\\nException in thread \\\"main\\\" \" + (e.stack || e.message)); }\n";

            const fallbackScript = path.join(tempDir, `java_fallback_${uniqueId}.js`);
            fs.writeFileSync(fallbackScript, fullScriptContent);
            const fbResult = await runCommandWithTimeout("node", [fallbackScript], inputData, 4000);
            if (fs.existsSync(fallbackScript)) fs.unlinkSync(fallbackScript);
            return fbResult;
          } catch (fbErr) {
            return { success: false, output: "", error: `Compilation Error:\n${compileResult.error || compileResult.output}`, errorType: "Compilation Error" };
          }
        }

        if (!compileResult.success) {
          try { fs.rmSync(javaDir, { recursive: true, force: true }); } catch(e) {}
          return { success: false, output: "", error: `Compilation Error:\n${compileResult.error || compileResult.output}`, errorType: "Compilation Error" };
        }
        const runResult = await runCommandWithTimeout("java", ["-cp", javaDir, className], inputData, 5000);
        try { fs.rmSync(javaDir, { recursive: true, force: true }); } catch(e) {}
        return runResult;

      } else if (langLower === "cpp" || langLower === "c++") {
        let cppCode = code;
        // Fix for macOS / Clang: replace <bits/stdc++.h> with standard C++ headers
        if (cppCode.includes("bits/stdc++.h")) {
          const stdHeaders = `#include <iostream>\n#include <vector>\n#include <string>\n#include <algorithm>\n#include <cmath>\n#include <map>\n#include <set>\n#include <queue>\n#include <stack>\n#include <sstream>`;
          cppCode = cppCode.replace(/#include\s*<bits\/stdc\+\+\.h>/g, stdHeaders);
        }
        const srcPath = path.join(tempDir, `sol_${uniqueId}.cpp`);
        const binPath = path.join(tempDir, `sol_${uniqueId}_bin`);
        fs.writeFileSync(srcPath, cppCode);
        const compileResult = await runCommandWithTimeout("g++", ["-o", binPath, srcPath, "-std=c++17"], "", 10000);
        if (!compileResult.success) {
          if (fs.existsSync(srcPath)) fs.unlinkSync(srcPath);
          return { success: false, output: "", error: `Compilation Error:\n${compileResult.error || compileResult.output}`, errorType: "Compilation Error" };
        }
        const runResult = await runCommandWithTimeout(binPath, [], inputData, 5000);
        if (fs.existsSync(srcPath)) fs.unlinkSync(srcPath);
        if (fs.existsSync(binPath)) fs.unlinkSync(binPath);
        return runResult;

      } else if (langLower === "c") {
        const srcPath = path.join(tempDir, `sol_${uniqueId}.c`);
        const binPath = path.join(tempDir, `sol_${uniqueId}_cbin`);
        fs.writeFileSync(srcPath, code);
        const compileResult = await runCommandWithTimeout("gcc", ["-o", binPath, srcPath], "", 10000);
        if (!compileResult.success) {
          if (fs.existsSync(srcPath)) fs.unlinkSync(srcPath);
          return { success: false, output: "", error: `Compilation Error:\n${compileResult.error || compileResult.output}`, errorType: "Compilation Error" };
        }
        const runResult = await runCommandWithTimeout(binPath, [], inputData, 5000);
        if (fs.existsSync(srcPath)) fs.unlinkSync(srcPath);
        if (fs.existsSync(binPath)) fs.unlinkSync(binPath);
        return runResult;

      } else {
        return { success: false, output: "", error: `Unsupported language: ${language}` };
      }
    };

    // MODE 1: Run Only — just execute code with raw input, return terminal output
    if (runOnly) {
      const result = await executeWithInput((input || "").trim());
      const formatted = formatLanguageError(langLower, result.error, result.exitCode, result.signal);
      const finalErrorType = result.errorType || formatted.errorType || null;
      const finalErrorMsg = formatted.formattedError || (result.error || "").trimEnd();

      return res.json({
        success: true,
        runOnly: true,
        output: (result.output || "").trimEnd(),
        error: finalErrorMsg,
        errorType: finalErrorType,
        exitSuccess: result.success && !finalErrorType
      });
    }

function compareOutputValues(actual, expected) {
  if (!actual && !expected) return true;
  const act = (actual || "").trim().replace(/\r\n/g, "\n");
  const exp = (expected || "").trim().replace(/\r\n/g, "\n");

  if (act === exp) return true;

  // 1. Line-by-line whitespace collapsed match
  const actLines = act.split("\n").map(l => l.trim().replace(/\s+/g, " "));
  const expLines = exp.split("\n").map(l => l.trim().replace(/\s+/g, " "));
  if (actLines.join("\n") === expLines.join("\n")) return true;

  // 2. Numeric / Float normalization match (e.g. 10 vs 10.0)
  const isActNum = !isNaN(Number(act));
  const isExpNum = !isNaN(Number(exp));
  if (isActNum && isExpNum) {
    if (Math.abs(Number(act) - Number(exp)) < 1e-6) return true;
  }

  // 3. Array / Vector normalization (e.g. [1, 2, 3] vs 1 2 3 or 1, 2, 3)
  const actTokens = act.replace(/[\[\],]/g, " ").trim().split(/\s+/).filter(Boolean);
  const expTokens = exp.replace(/[\[\],]/g, " ").trim().split(/\s+/).filter(Boolean);
  if (actTokens.length > 0 && actTokens.length === expTokens.length) {
    let allTokensMatch = true;
    for (let k = 0; k < actTokens.length; k++) {
      const aTok = actTokens[k];
      const eTok = expTokens[k];
      if (aTok === eTok) continue;
      if (!isNaN(Number(aTok)) && !isNaN(Number(eTok)) && Math.abs(Number(aTok) - Number(eTok)) < 1e-6) continue;
      allTokensMatch = false;
      break;
    }
    if (allTokensMatch) return true;
  }

  // 4. Boolean normalization (true/True/1 vs false/False/0)
  const normBool = (s) => (s === "true" || s === "True" || s === "1" ? "true" : s === "false" || s === "False" || s === "0" ? "false" : s);
  if (normBool(act) === normBool(exp)) return true;

  return false;
}

    // MODE 2: Run against Test Cases
    const targetTestCases = runHidden
      ? testCases
      : testCases.filter(tc => !tc.isHidden);

    if (!targetTestCases || targetTestCases.length === 0) {
      return res.status(400).json({ error: "No test cases provided for evaluation." });
    }

    const results = [];
    let totalPassed = 0;
    let totalMarksObtained = 0;
    let totalMaxMarks = 0;

    for (let i = 0; i < targetTestCases.length; i++) {
      const tc = targetTestCases[i];
      const cleanInput = (tc.input || "").trim();
      const cleanExpected = (tc.expectedOutput || "").trim();
      const tcWeight = Number(tc.weightage || tc.marks || 25);
      totalMaxMarks += tcWeight;

      const execResult = await executeWithInput(cleanInput);

      const actualTrimmed = (execResult.output || "").trim();
      const isPassed = execResult.success && (cleanExpected === "" || compareOutputValues(actualTrimmed, cleanExpected));
      if (isPassed) {
        totalPassed++;
        totalMarksObtained += tcWeight;
      }

      results.push({
        testCaseIndex: i + 1,
        isHidden: !!tc.isHidden,
        passed: isPassed,
        weightage: tcWeight,
        marksObtained: isPassed ? tcWeight : 0,
        input: tc.isHidden ? "[Hidden]" : tc.input,
        expectedOutput: tc.isHidden ? "[Hidden]" : tc.expectedOutput,
        actualOutput: tc.isHidden ? (isPassed ? "[Passed]" : "[Failed]") : actualTrimmed,
        error: execResult.error || null,
        explanation: tc.explanation || ""
      });
    }

    res.json({
      success: true,
      totalTestCases: targetTestCases.length,
      totalPassed,
      totalMarksObtained,
      totalMaxMarks,
      passPercentage: targetTestCases.length > 0 ? Math.round((totalPassed / targetTestCases.length) * 100) : 0,
      results
    });

  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

exports.activeCandidates = activeCandidates;

// Cache proxied Paper Code PDFs in memory so concurrent students load reliably even on flaky links
const paperPdfCache = new Map();
const PAPER_PDF_CACHE_TTL_MS = 15 * 60 * 1000;
const PAPER_PDF_CACHE_MAX_ENTRIES = 40;

function resolvePdfDownloadUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  const clean = rawUrl.trim();
  const fileMatch =
    clean.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/) ||
    clean.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (fileMatch && fileMatch[1]) {
    return `https://drive.google.com/uc?export=download&id=${fileMatch[1]}`;
  }
  const docMatch = clean.match(/docs\.google\.com\/document\/d\/([a-zA-Z0-9_-]+)/);
  if (docMatch && docMatch[1]) {
    return `https://docs.google.com/document/d/${docMatch[1]}/export?format=pdf`;
  }
  return clean;
}

exports.getPaperCodePdf = async (req, res) => {
  try {
    const cleanCode = (req.params.examCode || "").trim();
    const requestedSet = decodeURIComponent(req.params.setName || "").trim();
    if (!cleanCode) {
      return res.status(400).json({ message: "Exam code is required" });
    }

    const escapedCode = cleanCode.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const exam = await Exam.findOne({ examCode: new RegExp(`^${escapedCode}$`, "i") })
      .select("questionSets")
      .lean();
    if (!exam || !Array.isArray(exam.questionSets) || exam.questionSets.length === 0) {
      return res.status(404).json({ message: "Question sets not found for this exam" });
    }

    const setObj =
      exam.questionSets.find(
        (qs) => (qs.setName || "").trim().toLowerCase() === requestedSet.toLowerCase()
      ) || exam.questionSets[0];

    const downloadUrl = resolvePdfDownloadUrl(setObj?.driveUrl || "");
    if (!downloadUrl) {
      return res.status(404).json({ message: "Question paper URL is not attached for this set" });
    }

    const now = Date.now();
    const cached = paperPdfCache.get(downloadUrl);
    if (cached && now - cached.cachedAt < PAPER_PDF_CACHE_TTL_MS) {
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Length", String(cached.buffer.length));
      res.setHeader("Cache-Control", "public, max-age=300");
      return res.send(cached.buffer);
    }

    let upstream = await fetch(downloadUrl, {
      redirect: "follow",
      signal: AbortSignal.timeout(25000),
      headers: { "User-Agent": "SecureExamPro-PaperViewer/1.0" },
    });

    if (!upstream.ok) {
      return res.status(502).json({
        message: `Unable to fetch question paper document (status ${upstream.status}).`,
      });
    }

    let buf = Buffer.from(await upstream.arrayBuffer());

    // Handle Google Drive virus-scan interstitial HTML page for larger PDFs
    if (buf.subarray(0, 4).toString("utf8") !== "%PDF") {
      const htmlText = buf.toString("utf8", 0, Math.min(buf.length, 4096));
      const confirmMatch = htmlText.match(/confirm=([0-9A-Za-z_-]+)/);
      const uuidMatch = htmlText.match(/uuid=([0-9A-Za-z_-]+)/);
      if (confirmMatch) {
        const retryUrl = `${downloadUrl}&confirm=${confirmMatch[1]}${
          uuidMatch ? `&uuid=${uuidMatch[1]}` : ""
        }`;
        upstream = await fetch(retryUrl, {
          redirect: "follow",
          signal: AbortSignal.timeout(25000),
          headers: { "User-Agent": "SecureExamPro-PaperViewer/1.0" },
        });
        if (upstream.ok) {
          buf = Buffer.from(await upstream.arrayBuffer());
        }
      }
    }

    if (buf.subarray(0, 4).toString("utf8") !== "%PDF") {
      return res.status(422).json({
        message: "Document is not directly streamable as PDF; fallback viewer required.",
      });
    }

    if (paperPdfCache.size >= PAPER_PDF_CACHE_MAX_ENTRIES) {
      const oldestKey = paperPdfCache.keys().next().value;
      if (oldestKey) paperPdfCache.delete(oldestKey);
    }
    paperPdfCache.set(downloadUrl, { buffer: buf, cachedAt: now });

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Length", String(buf.length));
    res.setHeader("Cache-Control", "public, max-age=300");
    return res.send(buf);
  } catch (error) {
    console.error("Failed to stream Paper Code PDF:", error);
    return res.status(502).json({
      message: "Network timeout while loading question paper. Please retry.",
    });
  }
};





