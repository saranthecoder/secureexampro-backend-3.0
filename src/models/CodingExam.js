const mongoose = require("mongoose");

const codingExamSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    examCode: { type: String, required: true, unique: true, uppercase: true, trim: true, index: true },
    description: { type: String, default: "", trim: true },
    durationMinutes: { type: Number, required: true, min: 1 },
    startTime: { type: Date, required: true, index: true },
    endTime: { type: Date, required: true, index: true },
    status: {
      type: String,
      enum: ["draft", "published", "archived"],
      default: "draft",
      index: true,
    },
    createdBy: { type: String, required: true, lowercase: true, trim: true, index: true },
    createdById: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    assignedCandidates: [{ type: String, lowercase: true, trim: true }],
    assignedRegisterIds: [{ type: String, uppercase: true, trim: true }],
    assignedBatches: [{ type: String, trim: true }],
    allowCodeJoin: { type: Boolean, default: true },
    questionIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "CodingQuestion" }],
    questionsPerCandidate: { type: Number, default: 0, min: 0 },
    totalMarks: { type: Number, default: 0, min: 0 },
    isResultReleased: { type: Boolean, default: false, index: true },
    resultReleasedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

codingExamSchema.index({ assignedCandidates: 1, status: 1 });
codingExamSchema.index({ assignedRegisterIds: 1, status: 1 });
codingExamSchema.index({ assignedBatches: 1, status: 1 });

module.exports = mongoose.model("CodingExam", codingExamSchema);
