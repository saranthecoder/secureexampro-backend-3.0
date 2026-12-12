const InterviewSession = require("../models/interview/InterviewSession");
const InterviewResponse = require("../models/interview/InterviewResponse");
const InterviewEvaluation = require("../models/interview/InterviewEvaluation");
const InterviewReport = require("../models/interview/InterviewReport");

const MODELS = [
  InterviewSession,
  InterviewResponse,
  InterviewEvaluation,
  InterviewReport,
];

module.exports = {
  id: "004_interview_engine_indexes",
  description: "Create collections and indexes for AI Interview Session Engine, Responses, Evaluations, and Reports.",

  async up() {
    for (const Model of MODELS) {
      await Model.createCollection().catch(() => {});
      await Model.syncIndexes();
    }
  },

  async down() {
    for (const Model of MODELS) {
      const count = await Model.estimatedDocumentCount();
      if (count === 0) {
        await Model.collection.drop().catch(() => {});
      }
    }
  },
};
