const mongoose = require("mongoose");

const categoryBreakdownSchema = new mongoose.Schema(
  {
    category: { type: String, required: true },
    score: { type: Number, default: 0 },
    maxScore: { type: Number, default: 0 },
    percentage: { type: Number, default: 0 },
  },
  { _id: false }
);

const questionCriteriaScoreSchema = new mongoose.Schema(
  {
    conceptualCorrectness: { type: Number, default: 0 },
    technicalAccuracy: { type: Number, default: 0 },
    explanationClarity: { type: Number, default: 0 },
    completeness: { type: Number, default: 0 },
    relevance: { type: Number, default: 0 },
    practicalUnderstanding: { type: Number, default: 0 },
  },
  { _id: false }
);

const questionWiseResultSchema = new mongoose.Schema(
  {
    questionId: { type: mongoose.Schema.Types.ObjectId, ref: "InterviewQuestion", required: true },
    order: { type: Number, required: true },
    title: { type: String, required: true },
    category: { type: String, default: "Technical" },
    questionPrompt: { type: String, default: "" },
    submittedAnswer: { type: String, default: "" },
    maxMarks: { type: Number, default: 10 },
    awardedMarks: { type: Number, default: 0 },
    technicalCorrectnessStatus: { type: String, default: "partially_correct" },
    criteriaScores: { type: questionCriteriaScoreSchema, default: () => ({}) },
    matchedConcepts: [{ type: String }],
    missingConcepts: [{ type: String }],
    incorrectStatements: [{ type: String }],
    improvementSuggestions: [{ type: String }],
    feedbackSummary: { type: String, default: "" },
    needsHumanReview: { type: Boolean, default: false },
    evaluationModel: { type: String, default: "" },
    rubricVersion: { type: Number, default: 1 },
  },
  { _id: false }
);

const performanceAnalysisSchema = new mongoose.Schema(
  {
    technicalKnowledge: { type: Number, default: 0 },
    conceptualUnderstanding: { type: Number, default: 0 },
    answerCompleteness: { type: Number, default: 0 },
    communicationClarity: { type: Number, default: 0 },
    problemSolvingExplanation: { type: Number, default: 0 },
  },
  { _id: false }
);

const interviewReportSchema = new mongoose.Schema(
  {
    sessionId: { type: mongoose.Schema.Types.ObjectId, ref: "InterviewSession", required: true, unique: true },
    templateId: { type: mongoose.Schema.Types.ObjectId, ref: "InterviewTemplate", required: true, index: true },
    interviewTitle: { type: String, default: "" },
    interviewCategory: { type: String, default: "" },
    interviewCode: { type: String, default: "" },
    interviewDate: { type: Date, default: Date.now },
    configuredDurationMinutes: { type: Number, default: 20 },
    totalDurationSeconds: { type: Number, default: 0 },

    candidateId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    candidateEmail: { type: String, required: true, lowercase: true, trim: true, index: true },
    candidateName: { type: String, default: "" },
    registerId: { type: String, default: "" },

    totalScore: { type: Number, default: 0 },
    maxScore: { type: Number, default: 0 },
    passingMarks: { type: Number, default: 0 },
    percentage: { type: Number, default: 0 },
    passed: { type: Boolean, default: false },

    questionsTotal: { type: Number, default: 0 },
    questionsAnswered: { type: Number, default: 0 },
    evaluatedCount: { type: Number, default: 0 },

    recommendation: {
      type: String,
      enum: ["Strong Hire", "Hire", "Borderline", "Needs Improvement"],
      default: "Borderline",
    },
    performanceAnalysis: {
      type: performanceAnalysisSchema,
      default: () => ({}),
    },
    categoryBreakdown: { type: [categoryBreakdownSchema], default: [] },
    strengths: [{ type: String }],
    weaknesses: [{ type: String }],
    areasForImprovement: [{ type: String }],
    studyRecommendations: [{ type: String }],
    overallFeedback: { type: String, default: "" },
    questionWiseResults: { type: [questionWiseResultSchema], default: [] },
    isReleasedToCandidate: { type: Boolean, default: false },
    isEmailed: { type: Boolean, default: false },
    emailedAt: { type: Date, default: null },
    emailError: { type: String, default: "" },
    generatedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

interviewReportSchema.index({ templateId: 1, generatedAt: -1 });

module.exports = mongoose.model("InterviewReport", interviewReportSchema);
