const mongoose = require("mongoose");

const INTERVIEW_STATES = [
  "NOT_STARTED",
  "INITIALIZING",
  "INTERVIEWER_SPEAKING",
  "WAITING_FOR_STUDENT",
  "STUDENT_SPEAKING",
  "PROCESSING_ANSWER",
  "EVALUATING_ANSWER",
  "MOVING_TO_NEXT_QUESTION",
  "COMPLETED",
  "PAUSED",
  "INTERRUPTED",
];

const preloadedQuestionSchema = new mongoose.Schema(
  {
    questionId: { type: mongoose.Schema.Types.ObjectId, ref: "InterviewQuestion", required: true },
    order: { type: Number, required: true },
    title: { type: String, required: true },
    questionDescription: { type: String, required: true },
    category: { type: String, required: true },
    difficulty: { type: String, default: "Medium" },
    groupName: { type: String, default: "Core" },
    maxMarks: { type: Number, required: true },
    expectedAnswerDurationSeconds: { type: Number, default: 90 },
    allowFollowUp: { type: Boolean, default: false },
    configuredFollowUpPrompt: { type: String, default: "" },
    followUpTriggerCondition: { type: String, default: "on_partial" },
  },
  { _id: false }
);

const conversationTurnSchema = new mongoose.Schema(
  {
    turnIndex: { type: Number, required: true },
    speaker: { type: String, enum: ["interviewer", "student"], required: true },
    text: { type: String, required: true },
    questionId: { type: mongoose.Schema.Types.ObjectId, ref: "InterviewQuestion", default: null },
    subTurn: {
      type: String,
      enum: ["greeting", "main_question", "clarification", "follow_up", "transition", "closing"],
      default: "main_question",
    },
    timestamp: { type: Date, default: Date.now },
  },
  { _id: false }
);

const interviewSessionSchema = new mongoose.Schema(
  {
    templateId: { type: mongoose.Schema.Types.ObjectId, ref: "InterviewTemplate", required: true, index: true },
    interviewCode: { type: String, required: true, uppercase: true, trim: true },
    candidateId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    candidateEmail: { type: String, required: true, lowercase: true, trim: true, index: true },
    candidateName: { type: String, default: "" },
    registerId: { type: String, default: "", uppercase: true, trim: true },
    attemptNumber: { type: Number, default: 1, min: 1 },
    activeTabSessionId: { type: String, default: "" },

    conversationState: {
      type: String,
      enum: INTERVIEW_STATES,
      default: "NOT_STARTED",
      index: true,
    },
    stateBeforePauseOrInterrupt: {
      type: String,
      enum: INTERVIEW_STATES,
      default: "WAITING_FOR_STUDENT",
    },
    status: {
      type: String,
      enum: ["active", "paused", "interrupted", "completed", "auto_submitted", "expired", "terminated"],
      default: "active",
      index: true,
    },
    terminatedBy: { type: String, default: "" },
    terminationReason: { type: String, default: "" },
    terminatedAt: { type: Date, default: null },
    tabSwitchCount: { type: Number, default: 0, min: 0 },
    fullScreenExitCount: { type: Number, default: 0, min: 0 },

    preloadedQuestions: {
      type: [preloadedQuestionSchema],
      default: [],
    },
    currentQuestionIndex: { type: Number, default: 0, min: 0 },
    currentSubTurn: {
      type: String,
      enum: ["greeting", "main_question", "follow_up", "completed"],
      default: "greeting",
    },
    followUpUsedForQuestionIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "InterviewQuestion" }],
    clarificationCountForCurrentQuestion: { type: Number, default: 0, min: 0 },

    lastInterviewerMessage: {
      text: { type: String, default: "" },
      subTurn: { type: String, default: "greeting" },
      generatedAt: { type: Date, default: Date.now },
    },
    conversationTurns: {
      type: [conversationTurnSchema],
      default: [],
    },

    startedAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true, index: true },
    completedAt: { type: Date, default: null },
    lastActivityAt: { type: Date, default: Date.now },
    remainingSecondsSnapshot: { type: Number, default: 0 },

    interruptionHistory: [
      {
        stateBefore: { type: String, default: "" },
        reason: { type: String, default: "" },
        occurredAt: { type: Date, default: Date.now },
        resumedAt: { type: Date, default: null },
        _id: false,
      },
    ],
  },
  { timestamps: true }
);

interviewSessionSchema.index({ templateId: 1, candidateEmail: 1, attemptNumber: 1 }, { unique: true });
interviewSessionSchema.index({ templateId: 1, status: 1 });

module.exports = mongoose.model("InterviewSession", interviewSessionSchema);
module.exports.INTERVIEW_STATES = INTERVIEW_STATES;
