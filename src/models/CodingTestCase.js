const mongoose = require("mongoose");

const codingTestCaseSchema = new mongoose.Schema(
  {
    questionId: { type: mongoose.Schema.Types.ObjectId, ref: "CodingQuestion", required: true, index: true },
    examId: { type: mongoose.Schema.Types.ObjectId, ref: "CodingExam", default: null, index: true },
    input: { type: String, default: "" },
    expectedOutput: { type: String, required: true },
    explanation: { type: String, default: "" },
    visibility: {
      type: String,
      enum: ["sample", "visible", "hidden"],
      default: "sample",
      index: true,
    },
    isHidden: { type: Boolean, default: false, index: true },
    weightage: { type: Number, default: 10, min: 0 },
    timeLimitMs: { type: Number, default: null },
    order: { type: Number, default: 0 },
  },
  { timestamps: true }
);

codingTestCaseSchema.index({ questionId: 1, isHidden: 1, order: 1 });

module.exports = mongoose.model("CodingTestCase", codingTestCaseSchema);
