const mongoose = require("mongoose");

const resultSchema = new mongoose.Schema({
  examCode: {
    type: String,
    required: true
  },
  studentName:{
    type: String,
    required: true
  },
  studentEmail: {
    type: String,
    required: true
  },
  studentRollNumber: {
    type: String,
    default: ""
  },
  answers: [{
    questionId: mongoose.Schema.Types.ObjectId,
    selectedOption: String,
    timeSpent: { type: Number, default: 0 }
  }],

  codeSubmissions: [{
    questionIndex: { type: Number, default: 0 },
    questionId: String,
    questionTitle: { type: String, default: "" },
    language: { type: String, default: "java" },
    code: { type: String, default: "" },
    verdict: { type: String, default: "PENDING" },
    compileError: { type: String, default: "" },
    runtimeError: { type: String, default: "" },
    executionTimeMs: { type: Number, default: 0 },
    provider: { type: String, default: "" },
    openTestCasesPassed: { type: Number, default: 0 },
    openTestCasesTotal: { type: Number, default: 0 },
    hiddenTestCasesPassed: { type: Number, default: 0 },
    hiddenTestCasesTotal: { type: Number, default: 0 },
    totalTestCasesPassed: { type: Number, default: 0 },
    totalTestCasesCount: { type: Number, default: 0 },
    scoreAwarded: { type: Number, default: 0 },
    maxMarks: { type: Number, default: 0 },
    evaluatedAt: { type: Date, default: null },
    testCaseResults: [{
      caseNumber: Number,
      isHidden: Boolean,
      passed: Boolean,
      status: String,
      input: String,
      expectedOutput: String,
      actualOutput: String,
      errorOutput: String,
      marksAwarded: Number,
      maxMarks: Number,
      executionTimeMs: Number
    }]
  }],

  score: {
    type: Number,
    default: 0
  },

  positiveMarks: {
    type: Number,
    default: 0
  },

  negativeMarks: {
    type: Number,
    default: 0
  },

  totalMarks: {
    type: Number,
    default: 0
  },

  // 🔥 Anti-cheating flags
  terminated: {
    type: Boolean,
    default: false
  },

  tabSwitched: {
    type: Boolean,
    default: false
  },

  // 🔥 Optional: count how many times tab switched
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
  terminationReason: {
    type: String,
    default: ""
  },

  isEmailed: {
    type: Boolean,
    default: false
  },
  assessmentType: {
    type: String,
    default: "standard"
  },
  assignedSet: {
    type: String,
    default: ""
  },
  paperLogicMarks: {
    type: Number,
    default: 0
  },
  executionOutputMarks: {
    type: Number,
    default: 0
  },
  syntaxTotalMarks: {
    type: Number,
    default: 0
  },
  logicTotalMarks: {
    type: Number,
    default: 0
  },
  evaluationMode: {
    type: String,
    default: "syntax_logic"
  },
  totalCodingScore: {
    type: Number,
    default: 0
  },
  codingPhase: {
    type: String,
    enum: ["lobby", "paper_writing", "ide_unlocked", "evaluated", "completed"],
    default: "lobby"
  },
  allowLocalIdeSwitch: {
    type: Boolean,
    default: false
  },
  manuallyCorrected: {
    type: Boolean,
    default: false
  },
  isCompilerEvaluated: {
    type: Boolean,
    default: false
  },
  evaluatedAt: {
    type: Date,
    default: null
  },
  submittedAt: Date

}, { timestamps: true });


// 🔥 Prevent multiple attempts
resultSchema.index({ examCode: 1, studentEmail: 1 }, { unique: true });

module.exports = mongoose.model("Result", resultSchema);
