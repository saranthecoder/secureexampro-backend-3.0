const CodingExam = require("../models/CodingExam");
const CodingQuestion = require("../models/CodingQuestion");
const CodingTestCase = require("../models/CodingTestCase");
const CandidateCodingAttempt = require("../models/CandidateCodingAttempt");
const CodingSubmission = require("../models/CodingSubmission");
const CodingSubmissionResult = require("../models/CodingSubmissionResult");
const ExamViolation = require("../models/ExamViolation");
const CodingExamSettings = require("../models/CodingExamSettings");

const MODELS = [
  CodingExam,
  CodingQuestion,
  CodingTestCase,
  CandidateCodingAttempt,
  CodingSubmission,
  CodingSubmissionResult,
  ExamViolation,
  CodingExamSettings,
];

module.exports = {
  id: "001_coding_module_indexes",
  description: "Create collections and synchronize indexes for all 8 Corporate Coding Module entities.",

  async up() {
    for (const Model of MODELS) {
      await Model.createCollection().catch(() => {});
      await Model.syncIndexes();
    }
  },

  async down() {
    // Non-destructive rollback: drops only empty collections created by this module
    for (const Model of MODELS) {
      const count = await Model.estimatedDocumentCount();
      if (count === 0) {
        await Model.collection.drop().catch(() => {});
      }
    }
  },
};
