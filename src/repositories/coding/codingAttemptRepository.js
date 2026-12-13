const CandidateCodingAttempt = require("../../models/CandidateCodingAttempt");
const CodingSubmission = require("../../models/CodingSubmission");
const CodingSubmissionResult = require("../../models/CodingSubmissionResult");
const ExamViolation = require("../../models/ExamViolation");

class CodingAttemptRepository {
  async findAttemptById(attemptId) {
    return CandidateCodingAttempt.findById(attemptId).lean();
  }

  async findAttemptByExamAndEmail(examId, candidateEmail) {
    return CandidateCodingAttempt.findOne({
      examId,
      candidateEmail: candidateEmail.toLowerCase().trim(),
    }).lean();
  }

  async createAttempt(data) {
    return CandidateCodingAttempt.create(data);
  }

  async countAttemptsByExam(examId) {
    return CandidateCodingAttempt.countDocuments({ examId });
  }

  async findAttemptsByExam(examId) {
    return CandidateCodingAttempt.find({ examId }).sort({ createdAt: -1 }).lean();
  }

  async upsertDraft(attemptId, { questionId, currentQuestionId, language, sourceCode }) {
    const attempt = await CandidateCodingAttempt.findById(attemptId);
    if (!attempt) return null;

    const qIdStr = questionId.toString();
    const existingIdx = attempt.savedDrafts.findIndex(
      (d) => d.questionId.toString() === qIdStr && d.language === language
    );

    const now = new Date();
    if (existingIdx >= 0) {
      attempt.savedDrafts[existingIdx].sourceCode = sourceCode;
      attempt.savedDrafts[existingIdx].updatedAt = now;
    } else {
      attempt.savedDrafts.push({
        questionId,
        language,
        sourceCode,
        updatedAt: now,
      });
    }

    attempt.lastActiveQuestionId = currentQuestionId || questionId;
    attempt.lastSavedAt = now;

    await attempt.save();
    return attempt.toObject();
  }

  async atomicClaimForSubmit(attemptId, updateData) {
    return CandidateCodingAttempt.findOneAndUpdate(
      { _id: attemptId, status: "in_progress" },
      { $set: updateData },
      { new: true, runValidators: true }
    ).lean();
  }

  async updateAttemptById(attemptId, updateData) {
    return CandidateCodingAttempt.findByIdAndUpdate(
      attemptId,
      { $set: updateData },
      { new: true, runValidators: true }
    ).lean();
  }

  async bulkUpdateAttemptsForExam(examId, attemptIds, updateData) {
    const res = await CandidateCodingAttempt.updateMany(
      { _id: { $in: attemptIds }, examId, status: "in_progress" },
      { $set: updateData }
    );
    return res.modifiedCount ?? res.nModified ?? 0;
  }

  async incrementViolation(attemptId, { terminate = false, reason = "" } = {}) {
    const update = { $inc: { violationCount: 1 } };
    if (terminate) {
      update.$set = {
        isTerminated: true,
        status: "terminated",
        terminationReason: reason || "Maximum security violations exceeded",
        submittedAt: new Date(),
      };
    }
    return CandidateCodingAttempt.findByIdAndUpdate(attemptId, update, { new: true }).lean();
  }

  async createSubmission(data) {
    return CodingSubmission.create(data);
  }

  async updateSubmissionById(submissionId, updateData) {
    return CodingSubmission.findByIdAndUpdate(
      submissionId,
      { $set: updateData },
      { new: true, runValidators: true }
    ).lean();
  }

  async countQuestionSubmissions(attemptId, questionId, submissionType = "submit") {
    return CodingSubmission.countDocuments({ attemptId, questionId, submissionType });
  }

  async findSubmissionById(submissionId) {
    return CodingSubmission.findById(submissionId).lean();
  }

  async findSubmissionByClientKey(attemptId, clientSubmissionId) {
    if (!clientSubmissionId) return null;
    return CodingSubmission.findOne({ attemptId, clientSubmissionId }).lean();
  }

  async findSubmissionsByAttempt(attemptId, { questionId } = {}) {
    const filter = { attemptId };
    if (questionId) filter.questionId = questionId;
    return CodingSubmission.find(filter).sort({ createdAt: -1 }).lean();
  }

  async createSubmissionResults(results) {
    if (!results || results.length === 0) return [];
    return CodingSubmissionResult.insertMany(results, { ordered: true });
  }

  async replaceSubmissionResults(submissionId, results) {
    await CodingSubmissionResult.deleteMany({ submissionId });
    if (!results || results.length === 0) return [];
    return CodingSubmissionResult.insertMany(results, { ordered: true });
  }

  async findSubmissionResults(submissionId) {
    return CodingSubmissionResult.find({ submissionId }).sort({ isHidden: 1, createdAt: 1 }).lean();
  }

  async createViolation(data) {
    return ExamViolation.create(data);
  }

  async findViolationsByAttempt(attemptId) {
    return ExamViolation.find({ attemptId }).sort({ occurredAt: -1 }).lean();
  }

  async findViolationsByExam(examId) {
    return ExamViolation.find({ examId }).sort({ occurredAt: -1 }).lean();
  }

  async findViolationById(violationId) {
    return ExamViolation.findById(violationId).lean();
  }

  async updateViolationById(violationId, updateData) {
    return ExamViolation.findByIdAndUpdate(
      violationId,
      { $set: updateData },
      { new: true, runValidators: true }
    ).lean();
  }

  async applyViolationUpdate(attemptId, { inc = {}, set = {} } = {}) {
    const update = {};
    if (Object.keys(inc).length > 0) update.$inc = inc;
    if (Object.keys(set).length > 0) update.$set = set;
    return CandidateCodingAttempt.findByIdAndUpdate(attemptId, update, { new: true }).lean();
  }

  async findAttemptsByIds(attemptIds) {
    if (!Array.isArray(attemptIds) || attemptIds.length === 0) return [];
    return CandidateCodingAttempt.find({ _id: { $in: attemptIds } }).lean();
  }

  async deleteAttemptCascade(attemptIds) {
    if (!Array.isArray(attemptIds) || attemptIds.length === 0) return 0;
    const subs = await CodingSubmission.find({ attemptId: { $in: attemptIds } }, { _id: 1 }).lean();
    const subIds = subs.map((s) => s._id);
    await Promise.all([
      subIds.length > 0 ? CodingSubmissionResult.deleteMany({ submissionId: { $in: subIds } }) : Promise.resolve(),
      CodingSubmission.deleteMany({ attemptId: { $in: attemptIds } }),
      ExamViolation.deleteMany({ attemptId: { $in: attemptIds } }),
    ]);
    const res = await CandidateCodingAttempt.deleteMany({ _id: { $in: attemptIds } });
    return res.deletedCount || attemptIds.length;
  }

  async deleteAttemptsForCandidate(examId, candidateEmail) {
    const cleanEmail = String(candidateEmail || "").toLowerCase().trim();
    if (!cleanEmail) return 0;
    const attempts = await CandidateCodingAttempt.find({ examId, candidateEmail: cleanEmail }, { _id: 1 }).lean();
    return this.deleteAttemptCascade(attempts.map((a) => a._id));
  }

  async deleteAttemptsByIds(examId, attemptIds) {
    const filter = { _id: { $in: attemptIds } };
    if (examId) filter.examId = examId;
    const attempts = await CandidateCodingAttempt.find(filter, { _id: 1 }).lean();
    return this.deleteAttemptCascade(attempts.map((a) => a._id));
  }
}

module.exports = new CodingAttemptRepository();
