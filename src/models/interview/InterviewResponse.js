const mongoose = require("mongoose");

const interviewResponseSchema = new mongoose.Schema(
  {
    sessionId: { type: mongoose.Schema.Types.ObjectId, ref: "InterviewSession", required: true, index: true },
    templateId: { type: mongoose.Schema.Types.ObjectId, ref: "InterviewTemplate", required: true, index: true },
    questionId: { type: mongoose.Schema.Types.ObjectId, ref: "InterviewQuestion", required: true, index: true },
    candidateId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    questionOrder: { type: Number, required: true, min: 1 },
    subTurn: {
      type: String,
      enum: ["main_question", "follow_up"],
      default: "main_question",
    },
    idempotencyKey: { type: String, default: "" },
    promptSpoken: { type: String, default: "" },
    transcript: { type: String, default: "", trim: true },
    audioDurationSeconds: { type: Number, default: 0, min: 0 },
    audioStorageKey: { type: String, default: "" },
    audioMimeType: { type: String, default: "" },
    sttConfidence: { type: Number, default: null },
    noiseDetected: { type: Boolean, default: false },
    sttSource: {
      type: String,
      enum: ["text", "browser_stt", "whisper", "deepgram", "manual_retry"],
      default: "text",
    },
    evaluationStatus: {
      type: String,
      enum: ["pending", "evaluated", "failed", "clarification_requested"],
      default: "pending",
      index: true,
    },
    submittedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

interviewResponseSchema.index(
  { sessionId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: "string", $gt: "" } },
  }
);
interviewResponseSchema.index({ sessionId: 1, questionOrder: 1, subTurn: 1 });

module.exports = mongoose.model("InterviewResponse", interviewResponseSchema);
