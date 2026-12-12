const InterviewCategory = require("../models/interview/InterviewCategory");
const InterviewQuestion = require("../models/interview/InterviewQuestion");
const InterviewAnswerRubric = require("../models/interview/InterviewAnswerRubric");
const InterviewTemplate = require("../models/interview/InterviewTemplate");

const MODELS = [
  InterviewCategory,
  InterviewQuestion,
  InterviewAnswerRubric,
  InterviewTemplate,
];

module.exports = {
  id: "003_interview_module_indexes",
  description: "Create collections and synchronize indexes for AI Voice Interview management & rubric entities.",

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
