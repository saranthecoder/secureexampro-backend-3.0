const AppError = require("../../utils/AppError");
const templateRepo = require("../../repositories/interview/interviewTemplateRepository");
const questionRepo = require("../../repositories/interview/interviewQuestionRepository");
const InterviewSession = require("../../models/interview/InterviewSession");
const InterviewReport = require("../../models/interview/InterviewReport");

class InterviewCandidateService {
  isCandidateEligible(template, authUser) {
    if (authUser.role === "admin") return true;
    if (
      authUser.role === "examiner" &&
      (template.createdBy === authUser.email ||
        (template.createdById && template.createdById.toString() === authUser.id))
    ) {
      return true;
    }
    const email = (authUser.email || "").toLowerCase().trim();
    const regId = (authUser.registerId || "").toUpperCase().trim();
    const batch = (authUser.batch || "").trim();

    if (email && (template.assignedCandidates || []).includes(email)) return true;
    if (regId && (template.assignedRegisterIds || []).includes(regId)) return true;
    if (batch && (template.assignedBatches || []).includes(batch)) return true;
    return false;
  }

  async listAssignedTemplates(authUser) {
    const templates = await templateRepo.findAssignedToCandidate(authUser);
    if (templates.length === 0) return [];

    const email = (authUser.email || "").toLowerCase().trim();
    const tIds = templates.map((t) => t._id);

    const [sessions, reports] = await Promise.all([
      InterviewSession.find(
        { templateId: { $in: tIds }, candidateEmail: email },
        { templateId: 1, status: 1, conversationState: 1, expiresAt: 1, attemptNumber: 1, completedAt: 1 }
      )
        .sort({ attemptNumber: -1 })
        .lean(),
      InterviewReport.find(
        { templateId: { $in: tIds }, candidateEmail: email, isReleasedToCandidate: true },
        { templateId: 1, sessionId: 1, totalScore: 1, maxScore: 1, percentage: 1, passed: 1, recommendation: 1, generatedAt: 1 }
      )
        .sort({ generatedAt: -1 })
        .lean(),
    ]);

    const nowMs = Date.now();
    return templates.map((t) => {
      const tIdStr = t._id.toString();
      const tplSessions = sessions.filter((s) => s.templateId.toString() === tIdStr);
      const tplReport = reports.find((r) => r.templateId.toString() === tIdStr) || null;
      const activeSess = tplSessions.find(
        (s) =>
          ["active", "paused", "interrupted"].includes(s.status) &&
          s.expiresAt &&
          new Date(s.expiresAt).getTime() > nowMs
      );

      let completionStatus = "not_started";
      if (activeSess) completionStatus = "in_progress";
      else if (tplSessions.some((s) => ["completed", "auto_submitted"].includes(s.status))) {
        completionStatus = "completed";
      }

      let availabilityStatus = "available";
      if (t.availableFrom && nowMs < new Date(t.availableFrom).getTime()) {
        availabilityStatus = "upcoming";
      } else if (t.deadline && nowMs > new Date(t.deadline).getTime()) {
        availabilityStatus = "expired";
      }

      return {
        _id: t._id,
        title: t.title,
        interviewCode: t.interviewCode,
        description: t.description,
        category: t.category,
        totalDurationMinutes: t.totalDurationMinutes,
        numberOfQuestions: Array.isArray(t.questionSequence) && t.questionSequence.length > 0
          ? t.questionSequence.length
          : t.numberOfQuestions,
        difficultyLevel: t.difficultyLevel,
        allowedLanguage: t.allowedLanguage,
        totalMarks: t.totalMarks,
        passingMarks: t.passingMarks,
        maxAnswerDurationSeconds: t.maxAnswerDurationSeconds,
        allowQuestionSkip: Boolean(t.allowQuestionSkip),
        instructions: t.instructions,
        availableFrom: t.availableFrom,
        deadline: t.deadline,
        allowedAttempts: t.allowedAttempts,
        attemptsUsed: tplSessions.length,
        completionStatus,
        availabilityStatus,
        resumableSessionId: activeSess?._id || null,
        latestReport: tplReport,
        configuredQuestionCount: Array.isArray(t.questionSequence) ? t.questionSequence.length : 0,
      };
    });
  }

  /**
   * Candidate-safe template prompt view (strictly excludes reference answers, keywords, key concepts, and rubrics).
   */
  async getCandidateSafeTemplateDetails(templateId, authUser) {
    const template = await templateRepo.findById(templateId);
    if (!template || !template.isEnabled || template.status === "archived") {
      throw new AppError("Interview not found or disabled.", 404);
    }
    if (!this.isCandidateEligible(template, authUser)) {
      throw new AppError("Forbidden: this interview is not assigned to your account.", 403);
    }

    const isQaStaff = authUser?.role === "admin" || authUser?.role === "examiner";
    const now = Date.now();
    if (!isQaStaff && template.availableFrom && now < new Date(template.availableFrom).getTime()) {
      throw new AppError("Interview window has not started yet.", 403);
    }
    if (!isQaStaff && template.deadline && now > new Date(template.deadline).getTime()) {
      throw new AppError("Interview submission deadline has passed.", 403);
    }

    const qIds = (template.questionSequence || []).map((item) => item.questionId);
    const safeQuestions = await questionRepo.findCandidateSafeByIds(qIds);
    const qMap = new Map(safeQuestions.map((q) => [q._id.toString(), q]));

    const orderedQuestions = (template.questionSequence || [])
      .map((item) => {
        const q = qMap.get(item.questionId.toString());
        if (!q) return null;
        return {
          _id: q._id,
          order: item.order,
          title: q.title,
          questionDescription: q.questionDescription,
          category: q.category,
          difficulty: q.difficulty,
          maxMarks: item.marksOverride ?? q.maxMarks,
          expectedAnswerDurationSeconds: q.expectedAnswerDurationSeconds,
        };
      })
      .filter(Boolean);

    return {
      interview: {
        _id: template._id,
        title: template.title,
        interviewCode: template.interviewCode,
        description: template.description,
        category: template.category,
        totalDurationMinutes: template.totalDurationMinutes,
        numberOfQuestions: template.numberOfQuestions,
        difficultyLevel: template.difficultyLevel,
        allowedLanguage: template.allowedLanguage,
        totalMarks: template.totalMarks,
        passingMarks: template.passingMarks,
        maxAnswerDurationSeconds: template.maxAnswerDurationSeconds,
        instructions: template.instructions,
        availableFrom: template.availableFrom,
        deadline: template.deadline,
        allowedAttempts: template.allowedAttempts,
      },
      questions: orderedQuestions,
    };
  }
}

module.exports = new InterviewCandidateService();
