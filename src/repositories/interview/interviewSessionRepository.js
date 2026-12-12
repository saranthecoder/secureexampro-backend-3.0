const InterviewSession = require("../../models/interview/InterviewSession");
const InterviewResponse = require("../../models/interview/InterviewResponse");
const InterviewEvaluation = require("../../models/interview/InterviewEvaluation");
const InterviewReport = require("../../models/interview/InterviewReport");

class InterviewSessionRepository {
  async createSession(data) {
    return InterviewSession.create(data);
  }

  async findById(sessionId) {
    return InterviewSession.findById(sessionId).lean();
  }

  async findByIdMutable(sessionId) {
    return InterviewSession.findById(sessionId);
  }

  async findActiveOrResumableSession(templateId, candidateEmail) {
    return InterviewSession.findOne({
      templateId,
      candidateEmail: candidateEmail.toLowerCase().trim(),
      status: { $in: ["active", "paused", "interrupted"] },
    }).sort({ attemptNumber: -1 });
  }

  async countAttempts(templateId, candidateEmail) {
    return InterviewSession.countDocuments({
      templateId,
      candidateEmail: candidateEmail.toLowerCase().trim(),
    });
  }

  async findLatestReportForCandidate(sessionId) {
    return InterviewReport.findOne({ sessionId }).lean();
  }

  async findReportsForCandidate(candidateEmail) {
    return InterviewReport.find({
      candidateEmail: candidateEmail.toLowerCase().trim(),
      isReleasedToCandidate: true,
    })
      .sort({ generatedAt: -1 })
      .lean();
  }

  async findResponseByIdempotencyKey(sessionId, idempotencyKey) {
    if (!idempotencyKey) return null;
    return InterviewResponse.findOne({ sessionId, idempotencyKey }).lean();
  }

  async createResponse(data) {
    return InterviewResponse.create(data);
  }

  async updateResponseEvaluationStatus(responseId, status) {
    return InterviewResponse.findByIdAndUpdate(responseId, { $set: { evaluationStatus: status } }, { new: true }).lean();
  }

  async upsertEvaluation(responseId, evalData) {
    return InterviewEvaluation.findOneAndUpdate(
      { responseId },
      { $set: evalData },
      { new: true, upsert: true }
    ).lean();
  }

  async findResponsesBySession(sessionId) {
    return InterviewResponse.find({ sessionId }).sort({ questionOrder: 1, submittedAt: 1 }).lean();
  }

  async findEvaluationsBySession(sessionId) {
    return InterviewEvaluation.find({ sessionId }).sort({ evaluatedAt: 1 }).lean();
  }

  async upsertReport(sessionId, reportData) {
    return InterviewReport.findOneAndUpdate(
      { sessionId },
      { $set: reportData },
      { new: true, upsert: true }
    ).lean();
  }
}

module.exports = new InterviewSessionRepository();
