const mongoose = require("mongoose");

const interviewEvaluationSchema = new mongoose.Schema(
  {
    sessionId: { type: mongoose.Schema.Types.ObjectId, ref: "InterviewSession", required: true, index: true },
    responseId: { type: mongoose.Schema.Types.ObjectId, ref: "InterviewResponse", required: true, unique: true },
    templateId: { type: mongoose.Schema.Types.ObjectId, ref: "InterviewTemplate", required: true, index: true },
    questionId: { type: mongoose.Schema.Types.ObjectId, ref: "InterviewQuestion", required: true },

    // Snapshots for structured auditability (question + student answer)
    questionText: { type: String, default: "" },
    studentAnswer: { type: String, default: "" },

    // 6 Evaluation Criteria Scores (0-10 scale)
    conceptualCorrectnessScore: { type: Number, min: 0, max: 10, default: 0 },
    technicalAccuracyScore: { type: Number, min: 0, max: 10, default: 0 },
    explanationClarityScore: { type: Number, min: 0, max: 10, default: 0 },
    completenessScore: { type: Number, min: 0, max: 10, default: 0 },
    relevanceScore: { type: Number, min: 0, max: 10, default: 0 },
    practicalUnderstandingScore: { type: Number, min: 0, max: 10, default: 0 },

    technicalCorrectnessStatus: {
      type: String,
      enum: ["correct", "partially_correct", "incorrect", "alternative_valid", "vague", "off_topic"],
      default: "partially_correct",
    },

    matchedConcepts: [{ type: String }],
    missingConcepts: [{ type: String }],
    incorrectStatements: [{ type: String }],
    improvementSuggestions: [{ type: String }],

    awardedMarks: { type: Number, min: 0, default: 0 },
    maxMarks: { type: Number, min: 1, default: 10 },

    needsClarification: { type: Boolean, default: false },
    shouldAskConfiguredFollowUp: { type: Boolean, default: false },
    constructiveFeedback: { type: String, default: "" },
    feedbackSummary: { type: String, default: "" },

    // Auditability & Human Review Flags
    evaluationMethod: {
      type: String,
      enum: ["llm_rubric", "semantic_rubric_fallback"],
      default: "semantic_rubric_fallback",
    },
    evaluationModel: { type: String, default: "semantic_rubric_engine_v2" },
    rubricVersion: { type: Number, default: 1, min: 1 },
    confidenceScore: { type: Number, min: 0, max: 1, default: 0.8 },
    needsHumanReview: { type: Boolean, default: false, index: true },
    humanReviewReason: { type: String, default: "" },

    adminOverrideMarks: { type: Number, min: 0, default: null },
    reviewedBy: { type: String, default: "" },
    reviewedAt: { type: Date, default: null },
    evaluatedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

module.exports = mongoose.model("InterviewEvaluation", interviewEvaluationSchema);
