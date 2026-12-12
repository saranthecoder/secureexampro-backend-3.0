const mongoose = require("mongoose");

const codingSubmissionSchema = new mongoose.Schema(
  {
    attemptId: { type: mongoose.Schema.Types.ObjectId, ref: "CandidateCodingAttempt", required: true, index: true },
    examId: { type: mongoose.Schema.Types.ObjectId, ref: "CodingExam", required: true, index: true },
    questionId: { type: mongoose.Schema.Types.ObjectId, ref: "CodingQuestion", required: true, index: true },
    candidateId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    candidateEmail: { type: String, required: true, lowercase: true, trim: true, index: true },
    submissionType: {
      type: String,
      enum: ["save", "run", "test", "submit"],
      default: "submit",
    },
    language: {
      type: String,
      enum: ["java", "python", "cpp", "c", "javascript"],
      required: true,
    },
    sourceCode: { type: String, required: true },
    verdict: {
      type: String,
      enum: ["PENDING", "SAVED", "AC", "WA", "CE", "TLE", "MLE", "RE", "IE"],
      default: "PENDING",
    },
    compileOutput: { type: String, default: "" },
    executionTimeMs: { type: Number, default: 0, min: 0 },
    memoryKb: { type: Number, default: 0, min: 0 },
    samplePassed: { type: Number, default: 0, min: 0 },
    sampleTotal: { type: Number, default: 0, min: 0 },
    hiddenPassed: { type: Number, default: 0, min: 0 },
    hiddenTotal: { type: Number, default: 0, min: 0 },
    scoreAwarded: { type: Number, default: 0, min: 0 },
    maxMarks: { type: Number, default: 0, min: 0 },
    clientSubmissionId: { type: String },
  },
  { timestamps: true }
);

codingSubmissionSchema.index({ attemptId: 1, questionId: 1, createdAt: -1 });
codingSubmissionSchema.index({ examId: 1, submissionType: 1, createdAt: -1 });
codingSubmissionSchema.index(
  { attemptId: 1, clientSubmissionId: 1 },
  {
    unique: true,
    partialFilterExpression: { clientSubmissionId: { $type: "string" } },
  }
);

module.exports = mongoose.model("CodingSubmission", codingSubmissionSchema);
