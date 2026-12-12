const mongoose = require("mongoose");

const keyConceptSchema = new mongoose.Schema(
  {
    concept: { type: String, required: true, trim: true },
    description: { type: String, default: "", trim: true },
    weight: { type: Number, default: 1, min: 1, max: 10 },
    required: { type: Boolean, default: true },
  },
  { _id: false }
);

const evaluationCriteriaSchema = new mongoose.Schema(
  {
    conceptualCorrectness: {
      weight: { type: Number, default: 30, min: 0, max: 100 },
      guidance: { type: String, default: "Core understanding of the fundamental principle." },
    },
    technicalAccuracy: {
      weight: { type: Number, default: 30, min: 0, max: 100 },
      guidance: { type: String, default: "Accurate terminology, behavior, and technical details." },
    },
    explanationClarity: {
      weight: { type: Number, default: 20, min: 0, max: 100 },
      guidance: { type: String, default: "Structured, coherent verbal explanation." },
    },
    completeness: {
      weight: { type: Number, default: 20, min: 0, max: 100 },
      guidance: { type: String, default: "Covers expected concepts, edge cases, or practical examples." },
    },
  },
  { _id: false }
);

const interviewAnswerRubricSchema = new mongoose.Schema(
  {
    questionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "InterviewQuestion",
      required: true,
      unique: true,
      index: true,
    },
    referenceAnswer: { type: String, required: true, trim: true },
    expectedKeywords: [{ type: String, trim: true }],
    keyConcepts: {
      type: [keyConceptSchema],
      default: [],
    },
    evaluationCriteria: {
      type: evaluationCriteriaSchema,
      default: () => ({}),
    },
    evaluationMode: {
      type: String,
      enum: ["semantic_rubric", "hybrid_concept_rubric"],
      default: "semantic_rubric",
    },
    semanticEvaluationNotes: {
      type: String,
      default: "Evaluate conceptual understanding, accuracy, clarity, and completeness semantically; do not rely solely on exact keyword matching.",
      trim: true,
    },
    rubricVersion: { type: Number, default: 1, min: 1 },
    updatedBy: { type: String, lowercase: true, trim: true, default: "" },
  },
  { timestamps: true }
);

module.exports = mongoose.model("InterviewAnswerRubric", interviewAnswerRubricSchema);
