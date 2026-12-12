const CandidateCodingAttempt = require("../models/CandidateCodingAttempt");
const CodingSubmission = require("../models/CodingSubmission");
const ExamViolation = require("../models/ExamViolation");

module.exports = {
  id: "002_coding_reporting_indexes",
  description:
    "Synchronize compound indexes for Phase 7 security dashboard and Phase 9 coding examination reporting queries.",

  async up() {
    await Promise.all([
      CandidateCodingAttempt.syncIndexes(),
      CodingSubmission.syncIndexes(),
      ExamViolation.syncIndexes(),
    ]);
  },

  async down() {
    // Non-destructive rollback: keeps existing collections intact
  },
};
