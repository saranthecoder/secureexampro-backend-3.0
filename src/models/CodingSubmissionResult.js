const mongoose = require("mongoose");

const codingSubmissionResultSchema = new mongoose.Schema(
  {
    submissionId: { type: mongoose.Schema.Types.ObjectId, ref: "CodingSubmission", required: true, index: true },
    testCaseId: { type: mongoose.Schema.Types.ObjectId, ref: "CodingTestCase", required: true },
    questionId: { type: mongoose.Schema.Types.ObjectId, ref: "CodingQuestion", required: true },
    isHidden: { type: Boolean, default: false },
    status: {
      type: String,
      enum: ["PENDING", "PASSED", "FAILED", "CE", "TLE", "MLE", "RE", "IE"],
      default: "PENDING",
    },
    passed: { type: Boolean, default: false },
    actualOutput: { type: String, default: "" },
    errorOutput: { type: String, default: "" },
    executionTimeMs: { type: Number, default: 0, min: 0 },
    memoryKb: { type: Number, default: 0, min: 0 },
    marksAwarded: { type: Number, default: 0, min: 0 },
    maxMarks: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true }
);

codingSubmissionResultSchema.index({ submissionId: 1, isHidden: 1 });

module.exports = mongoose.model("CodingSubmissionResult", codingSubmissionResultSchema);
