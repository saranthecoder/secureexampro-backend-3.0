const mongoose = require("mongoose");

const draftCodeSchema = new mongoose.Schema(
  {
    questionId: { type: mongoose.Schema.Types.ObjectId, ref: "CodingQuestion", required: true },
    language: {
      type: String,
      enum: ["java", "python", "cpp", "c", "javascript"],
      required: true,
    },
    sourceCode: { type: String, default: "" },
    updatedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const candidateCodingAttemptSchema = new mongoose.Schema(
  {
    examId: { type: mongoose.Schema.Types.ObjectId, ref: "CodingExam", required: true, index: true },
    examCode: { type: String, required: true, uppercase: true, trim: true },
    candidateId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
    candidateEmail: { type: String, required: true, lowercase: true, trim: true, index: true },
    candidateName: { type: String, default: "", trim: true },
    registerId: { type: String, default: "", uppercase: true, trim: true },
    status: {
      type: String,
      enum: ["not_started", "in_progress", "submitted", "terminated", "expired"],
      default: "in_progress",
      index: true,
    },
    startedAt: { type: Date, default: Date.now },
    submittedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true },
    assignedQuestionIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "CodingQuestion" }],
    savedDrafts: [draftCodeSchema],
    lastActiveQuestionId: { type: mongoose.Schema.Types.ObjectId, ref: "CodingQuestion", default: null },
    lastSavedAt: { type: Date, default: null },
    submissionMode: {
      type: String,
      enum: ["none", "manual", "auto_time_up", "auto_violation"],
      default: "none",
    },
    activeSessionId: { type: String, default: "" },
    lastHeartbeatAt: { type: Date, default: null },
    totalScore: { type: Number, default: 0, min: 0 },
    maxScore: { type: Number, default: 0, min: 0 },
    violationCount: { type: Number, default: 0, min: 0 },
    tabSwitchCount: { type: Number, default: 0, min: 0 },
    fullscreenExitCount: { type: Number, default: 0, min: 0 },
    clipboardViolationCount: { type: Number, default: 0, min: 0 },
    shortcutViolationCount: { type: Number, default: 0, min: 0 },
    flaggedForReview: { type: Boolean, default: false },
    flagReason: { type: String, default: "" },
    attemptsDisabled: { type: Boolean, default: false },
    thresholdActionTaken: {
      type: String,
      enum: ["none", "warn", "flag_review", "disable_attempts", "auto_submit"],
      default: "none",
    },
    environmentInfo: {
      isKioskBrowser: { type: Boolean, default: false },
      kioskType: { type: String, default: "" },
      userAgent: { type: String, default: "" },
    },
    isTerminated: { type: Boolean, default: false },
    terminationReason: { type: String, default: "" },
    submitUnlocked: { type: Boolean, default: false },
    submitUnlockedAt: { type: Date, default: null },
    submitUnlockedBy: { type: String, default: "" },
    lastEvaluatedAt: { type: Date, default: null },
    lastEvaluatedBy: { type: String, default: "" },
    isEmailed: { type: Boolean, default: false },
    emailedAt: { type: Date, default: null },
    emailError: { type: String, default: "" },
  },
  { timestamps: true }
);

candidateCodingAttemptSchema.index({ examId: 1, candidateEmail: 1 }, { unique: true });
candidateCodingAttemptSchema.index({ examId: 1, status: 1 });

module.exports = mongoose.model("CandidateCodingAttempt", candidateCodingAttemptSchema);
