const mongoose = require("mongoose");

const followUpConfigSchema = new mongoose.Schema(
  {
    enabled: { type: Boolean, default: false },
    prompt: { type: String, default: "", trim: true },
    triggerCondition: {
      type: String,
      enum: ["always", "on_partial", "on_shallow_explanation"],
      default: "on_partial",
    },
  },
  { _id: false }
);

const interviewQuestionSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    questionDescription: { type: String, required: true, trim: true },
    category: { type: String, required: true, trim: true, index: true },
    difficulty: {
      type: String,
      enum: ["Easy", "Medium", "Hard"],
      default: "Medium",
      index: true,
    },
    groupTag: { type: String, default: "Core", trim: true, index: true },
    maxMarks: { type: Number, required: true, min: 1, max: 1000, default: 10 },
    expectedAnswerDurationSeconds: { type: Number, required: true, min: 15, max: 600, default: 90 },
    followUpQuestion: {
      type: followUpConfigSchema,
      default: () => ({ enabled: false, prompt: "", triggerCondition: "on_partial" }),
    },
    isArchived: { type: Boolean, default: false, index: true },
    createdBy: { type: String, required: true, lowercase: true, trim: true, index: true },
    createdById: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

interviewQuestionSchema.index({ category: 1, difficulty: 1, isArchived: 1 });

module.exports = mongoose.model("InterviewQuestion", interviewQuestionSchema);
