const mongoose = require("mongoose");

const questionSequenceItemSchema = new mongoose.Schema(
  {
    questionId: { type: mongoose.Schema.Types.ObjectId, ref: "InterviewQuestion", required: true },
    order: { type: Number, required: true, min: 1 },
    groupName: { type: String, default: "Core", trim: true },
    enableFollowUp: { type: Boolean, default: false },
    marksOverride: { type: Number, default: null, min: 1, max: 1000 },
  },
  { _id: false }
);

const interviewTemplateSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    interviewCode: { type: String, required: true, unique: true, uppercase: true, trim: true, index: true },
    description: { type: String, default: "", trim: true },
    category: { type: String, required: true, trim: true, index: true },
    totalDurationMinutes: { type: Number, required: true, min: 1, max: 300, default: 5 },
    numberOfQuestions: { type: Number, required: true, min: 1, max: 50, default: 5 },
    difficultyLevel: {
      type: String,
      enum: ["Easy", "Medium", "Hard", "Mixed"],
      default: "Medium",
    },
    allowedLanguage: { type: String, required: true, default: "English", trim: true },
    allowedLanguages: { type: [String], default: ["English"] },
    totalMarks: { type: Number, required: true, min: 1, default: 50 },
    passingMarks: { type: Number, required: true, min: 0, default: 25 },
    sequenceMode: {
      type: String,
      enum: ["fixed", "predefined_groups"],
      default: "fixed",
    },
    questionSequence: {
      type: [questionSequenceItemSchema],
      default: [],
    },
    allowFollowUpQuestions: { type: Boolean, default: false },
    allowQuestionSkip: { type: Boolean, default: false },
    maxAnswerDurationSeconds: { type: Number, required: true, min: 15, max: 600, default: 120 },
    silenceTimeoutSeconds: { type: Number, min: 3, max: 60, default: 10 },
    audioRetentionPolicy: {
      type: String,
      enum: ["delete_after_transcription", "retain_for_review"],
      default: "delete_after_transcription",
    },
    instructions: { type: String, default: "", trim: true },

    // Candidate assignment, scheduling & attempt rules
    assignedCandidates: [{ type: String, lowercase: true, trim: true }],
    assignedRegisterIds: [{ type: String, uppercase: true, trim: true }],
    assignedBatches: [{ type: String, trim: true }],
    availableFrom: { type: Date, default: null, index: true },
    deadline: { type: Date, default: null, index: true },
    allowedAttempts: { type: Number, default: 1, min: 1, max: 10 },
    isEnabled: { type: Boolean, default: true, index: true },
    allowCodeJoin: { type: Boolean, default: true },
    isResultReleased: { type: Boolean, default: false, index: true },
    resultReleasedAt: { type: Date, default: null },
    status: {
      type: String,
      enum: ["draft", "published", "archived"],
      default: "published",
      index: true,
    },
    createdBy: { type: String, required: true, lowercase: true, trim: true, index: true },
    createdById: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

interviewTemplateSchema.index({ assignedCandidates: 1, isEnabled: 1 });
interviewTemplateSchema.index({ assignedRegisterIds: 1, isEnabled: 1 });
interviewTemplateSchema.index({ assignedBatches: 1, isEnabled: 1 });

module.exports = mongoose.model("InterviewTemplate", interviewTemplateSchema);
