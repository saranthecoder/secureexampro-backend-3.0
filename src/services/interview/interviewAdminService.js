const AppError = require("../../utils/AppError");
const User = require("../../models/User");
const InterviewEvaluation = require("../../models/interview/InterviewEvaluation");
const InterviewSession = require("../../models/interview/InterviewSession");
const InterviewReport = require("../../models/interview/InterviewReport");
const { getQaStaffEmailSet, buildQaEmailExclusionList } = require("../../utils/qaFilter");
const categoryRepo = require("../../repositories/interview/interviewCategoryRepository");
const questionRepo = require("../../repositories/interview/interviewQuestionRepository");
const templateRepo = require("../../repositories/interview/interviewTemplateRepository");
const sessionRepo = require("../../repositories/interview/interviewSessionRepository");
const interviewEngineService = require("./interviewEngineService");

class InterviewAdminService {
  async assertQuestionAccess(questionId, authUser) {
    const question = await questionRepo.findById(questionId);
    if (!question) throw new AppError("Interview question not found.", 404);
    if (authUser.role !== "admin" && question.createdBy !== authUser.email) {
      throw new AppError("Forbidden: you can only manage questions you created.", 403);
    }
    return question;
  }

  async assertTemplateAccess(templateId, authUser) {
    const template = await templateRepo.findById(templateId);
    if (!template) throw new AppError("Interview template not found.", 404);
    if (authUser.role !== "admin" && template.createdBy !== authUser.email) {
      throw new AppError("Forbidden: you can only manage interview templates you created.", 403);
    }
    return template;
  }

  async ensureCategoryRegistered(categoryName, authUser) {
    await categoryRepo.ensureDefaultCategories();
    const clean = String(categoryName || "").trim();
    if (!clean) return null;
    const existing = await categoryRepo.findByName(clean);
    if (existing) return existing;
    return categoryRepo.createCategory({
      name: clean,
      description: "Custom interview category",
      isDefault: false,
      createdBy: authUser?.email || "admin",
    });
  }

  // ==================== CATEGORIES ====================

  async listCategories() {
    return categoryRepo.findAll();
  }

  async createCategory(dto, authUser) {
    await categoryRepo.ensureDefaultCategories();
    const existing = await categoryRepo.findByName(dto.name);
    if (existing) {
      throw new AppError(`Category '${dto.name}' already exists.`, 409);
    }
    const created = await categoryRepo.createCategory({
      name: dto.name,
      description: dto.description,
      isDefault: false,
      createdBy: authUser.email,
    });
    return created.toObject();
  }

  async deleteCustomCategory(categoryId, authUser) {
    const category = await categoryRepo.findById(categoryId);
    if (!category) throw new AppError("Category not found.", 404);
    if (category.isDefault) {
      throw new AppError("Built-in categories cannot be deleted.", 400);
    }
    if (authUser.role !== "admin" && category.createdBy !== authUser.email) {
      throw new AppError("Forbidden: you can only delete categories you created.", 403);
    }
    await categoryRepo.deleteById(categoryId);
    return { deletedCategoryId: categoryId, name: category.name };
  }

  // ==================== QUESTION BANK & RUBRICS ====================

  async createQuestion(validatedPayload, authUser) {
    const { questionFields, rubricFields } = validatedPayload;
    await this.ensureCategoryRegistered(questionFields.category, authUser);

    return questionRepo.createQuestionWithRubric(
      {
        ...questionFields,
        createdBy: authUser.email,
        createdById: authUser.id,
      },
      {
        ...rubricFields,
        updatedBy: authUser.email,
      }
    );
  }

  async listQuestions(query = {}, authUser) {
    const createdBy = authUser.role === "admin" ? "" : authUser.email;
    return questionRepo.findAllWithRubrics({
      createdBy,
      category: query.category || "ALL",
      difficulty: query.difficulty || "ALL",
      includeArchived: query.includeArchived === "true" || query.includeArchived === "1",
      search: query.search || "",
    });
  }

  async getQuestionPreview(questionId, authUser) {
    await this.assertQuestionAccess(questionId, authUser);
    const full = await questionRepo.findWithRubricById(questionId);
    if (!full) throw new AppError("Interview question not found.", 404);

    return {
      question: full,
      preview: {
        questionId: full._id,
        title: full.title,
        spokenQuestionText: full.questionDescription,
        category: full.category,
        difficulty: full.difficulty,
        groupTag: full.groupTag,
        maxMarks: full.maxMarks,
        expectedAnswerDurationSeconds: full.expectedAnswerDurationSeconds,
        followUpQuestion: full.followUpQuestion,
        referenceAnswer: full.rubric?.referenceAnswer || "",
        expectedKeywords: full.rubric?.expectedKeywords || [],
        keyConcepts: full.rubric?.keyConcepts || [],
        evaluationCriteria: full.rubric?.evaluationCriteria || {},
        semanticEvaluationNotes: full.rubric?.semanticEvaluationNotes || "",
      },
    };
  }

  async updateQuestion(questionId, validatedPayload, authUser) {
    await this.assertQuestionAccess(questionId, authUser);
    const { questionFields, rubricFields } = validatedPayload;

    if (questionFields.category) {
      await this.ensureCategoryRegistered(questionFields.category, authUser);
    }

    const updatedQuestion =
      Object.keys(questionFields).length > 0
        ? await questionRepo.updateQuestion(questionId, questionFields)
        : await questionRepo.findById(questionId);

    let updatedRubric;
    if (Object.keys(rubricFields).length > 0) {
      updatedRubric = await questionRepo.upsertRubric(questionId, {
        ...rubricFields,
        updatedBy: authUser.email,
      });
    } else {
      const existing = await questionRepo.findWithRubricById(questionId);
      updatedRubric = existing?.rubric || null;
    }

    return { question: updatedQuestion, rubric: updatedRubric };
  }

  async setQuestionArchived(questionId, isArchived, authUser) {
    await this.assertQuestionAccess(questionId, authUser);
    return questionRepo.updateQuestion(questionId, { isArchived: Boolean(isArchived) });
  }

  async deleteQuestion(questionId, authUser) {
    const q = await this.assertQuestionAccess(questionId, authUser);
    await templateRepo.removeQuestionFromTemplates(q._id);
    await questionRepo.deleteQuestionAndRubric(q._id);
    return { deletedQuestionId: q._id, title: q.title };
  }

  // ==================== INTERVIEW TEMPLATES ====================

  async validateSequenceQuestionOwnership(sequence, authUser) {
    if (!Array.isArray(sequence) || sequence.length === 0) return [];
    const hydrated = [];
    for (const item of sequence) {
      const q = await this.assertQuestionAccess(item.questionId, authUser);
      if (q.isArchived) {
        throw new AppError(`Question '${q.title}' is archived and cannot be included in an interview sequence.`, 400);
      }
      hydrated.push({
        questionId: q._id,
        order: item.order,
        groupName: item.groupName || q.groupTag || "Core",
        enableFollowUp: Boolean(item.enableFollowUp),
        marksOverride: item.marksOverride ?? null,
      });
    }
    return hydrated;
  }

  async createTemplate(dto, authUser) {
    const existingCode = await templateRepo.findByCode(dto.interviewCode);
    if (existingCode) {
      throw new AppError(`Interview code '${dto.interviewCode}' already exists.`, 409);
    }

    const existingTitle = await templateRepo.findByTitle(dto.title);
    if (existingTitle) {
      throw new AppError(
        `Interview title '${dto.title}' is already used for code '${existingTitle.interviewCode}'. Please use a unique title.`,
        409
      );
    }

    await this.ensureCategoryRegistered(dto.category, authUser);
    const verifiedSequence = await this.validateSequenceQuestionOwnership(dto.questionSequence, authUser);

    const template = await templateRepo.createTemplate({
      ...dto,
      questionSequence: verifiedSequence,
      createdBy: authUser.email,
      createdById: authUser.id,
    });

    return template.toObject();
  }

  async listTemplates(query = {}, authUser) {
    const createdBy = authUser.role === "admin" ? "" : authUser.email;
    const templates = await templateRepo.findAllForAdmin({
      createdBy,
      category: query.category || "ALL",
      difficulty: query.difficulty || "ALL",
      status: query.status || "ALL",
      search: query.search || "",
    });
    if (!templates || templates.length === 0) return [];

    const qaEmailSet = await getQaStaffEmailSet({
      extraEmails: [authUser?.email, ...templates.map((t) => t.createdBy)],
    });
    const qaExclusionList = buildQaEmailExclusionList(qaEmailSet);
    const templateIds = templates.map((t) => t._id);
    const mailRows = await InterviewReport.aggregate([
      {
        $match: {
          templateId: { $in: templateIds },
          candidateEmail: { $nin: qaExclusionList },
        },
      },
      {
        $group: {
          _id: "$templateId",
          totalResults: { $sum: 1 },
          emailedCount: { $sum: { $cond: [{ $eq: ["$isEmailed", true] }, 1, 0] } },
        },
      },
    ]);

    const mailMap = new Map(
      mailRows.map((row) => [
        row._id.toString(),
        {
          totalResults: row.totalResults || 0,
          emailedCount: row.emailedCount || 0,
          pendingCount: Math.max(0, (row.totalResults || 0) - (row.emailedCount || 0)),
        },
      ])
    );

    return templates.map((tpl) => ({
      ...tpl,
      mailStats: mailMap.get(tpl._id.toString()) || {
        totalResults: 0,
        emailedCount: 0,
        pendingCount: 0,
      },
    }));
  }

  async getTemplateDetails(templateId, authUser) {
    const template = await this.assertTemplateAccess(templateId, authUser);
    const questionIds = (template.questionSequence || []).map((item) => item.questionId);
    const questions = await questionRepo.findByIds(questionIds);
    const qMap = new Map(questions.map((q) => [q._id.toString(), q]));

    const hydratedSequence = (template.questionSequence || []).map((item) => {
      const q = qMap.get(item.questionId.toString());
      return {
        ...item,
        question: q || null,
      };
    });

    return { template, hydratedSequence };
  }

  async updateTemplate(templateId, dto, authUser) {
    const existing = await this.assertTemplateAccess(templateId, authUser);

    if (dto.title) {
      const dupTitle = await templateRepo.findByTitle(dto.title, templateId);
      if (dupTitle) {
        throw new AppError(
          `Interview title '${dto.title}' is already used for code '${dupTitle.interviewCode}'.`,
          409
        );
      }
    }

    const nextTotal = dto.totalMarks !== undefined ? dto.totalMarks : existing.totalMarks;
    const nextPassing = dto.passingMarks !== undefined ? dto.passingMarks : existing.passingMarks;
    if (nextPassing > nextTotal) {
      throw new AppError("passingMarks cannot exceed totalMarks.", 400);
    }

    const nextFrom = dto.availableFrom !== undefined ? dto.availableFrom : existing.availableFrom;
    const nextDeadline = dto.deadline !== undefined ? dto.deadline : existing.deadline;
    if (nextFrom && nextDeadline && new Date(nextDeadline) <= new Date(nextFrom)) {
      throw new AppError("deadline must be after availableFrom.", 400);
    }

    if (dto.category) {
      await this.ensureCategoryRegistered(dto.category, authUser);
    }

    const updatePayload = { ...dto };
    if (dto.questionSequence !== undefined) {
      updatePayload.questionSequence = await this.validateSequenceQuestionOwnership(dto.questionSequence, authUser);
    }

    return templateRepo.updateById(templateId, updatePayload);
  }

  async assignTemplate(templateId, dto, authUser) {
    const existing = await this.assertTemplateAccess(templateId, authUser);
    const nextFrom = dto.availableFrom !== undefined ? dto.availableFrom : existing.availableFrom;
    const nextDeadline = dto.deadline !== undefined ? dto.deadline : existing.deadline;
    if (nextFrom && nextDeadline && new Date(nextDeadline) <= new Date(nextFrom)) {
      throw new AppError("deadline must be after availableFrom.", 400);
    }

    return templateRepo.updateById(templateId, dto);
  }

  async toggleTemplateEnabled(templateId, isEnabled, authUser) {
    await this.assertTemplateAccess(templateId, authUser);
    return templateRepo.updateById(templateId, { isEnabled: Boolean(isEnabled) });
  }

  async deleteTemplate(templateId, authUser) {
    const existing = await this.assertTemplateAccess(templateId, authUser);
    await templateRepo.deleteById(templateId);
    return { deletedTemplateId: existing._id, title: existing.title };
  }

  async listAssignableStudents(search = "") {
    const filter = { role: "student" };
    if (search && search.trim()) {
      const escaped = search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const rx = new RegExp(escaped, "i");
      filter.$or = [{ name: rx }, { email: rx }, { registerId: rx }, { rollNumber: rx }];
    }
    return User.find(filter, { name: 1, email: 1, registerId: 1, rollNumber: 1 })
      .sort({ name: 1 })
      .limit(200)
      .lean();
  }

  // ==================== ADMIN EVALUATION AUDIT & OVERRIDE ====================

  async getSessionEvaluationsForAdmin(sessionId, authUser) {
    const session = await InterviewSession.findById(sessionIdMutableCheck(sessionId)).lean();
    if (!session) throw new AppError("Interview session not found.", 404);
    await this.assertTemplateAccess(session.templateId, authUser);

    const [responses, evaluations, report] = await Promise.all([
      sessionRepo.findResponsesBySession(session._id),
      sessionRepo.findEvaluationsBySession(session._id),
      sessionRepo.findLatestReportForCandidate(session._id),
    ]);

    return { session, responses, evaluations, report };
  }

  async overrideEvaluationScore(evaluationId, authUser, { awardedMarks, reason = "" }) {
    const ev = await InterviewEvaluation.findById(evaluationId);
    if (!ev) throw new AppError("Evaluation record not found.", 404);
    await this.assertTemplateAccess(ev.templateId, authUser);

    const numMarks = Number(awardedMarks);
    if (!Number.isFinite(numMarks) || numMarks < 0 || numMarks > ev.maxMarks) {
      throw new AppError(`Calibrated marks must be between 0 and ${ev.maxMarks}.`, 400);
    }

    ev.adminOverrideMarks = Number(numMarks.toFixed(2));
    ev.needsHumanReview = false;
    ev.reviewedBy = authUser.email;
    ev.reviewedAt = new Date();
    if (reason && String(reason).trim()) {
      ev.humanReviewReason = String(reason).trim();
    }
    await ev.save();

    // Recompute report totalScore strictly from question-wise scores if session is completed
    const session = await InterviewSession.findById(ev.sessionId);
    let updatedReport = null;
    if (session && session.conversationState === "COMPLETED") {
      const template = await templateRepo.findById(session.templateId);
      await interviewEngineService.finalizeSessionDocument(session, template, session.status || "completed");
      updatedReport = await sessionRepo.findLatestReportForCandidate(session._id);
    }

    return { evaluation: ev.toObject(), report: updatedReport };
  }

  async resetTestAttempt(templateId, authUser) {
    await this.assertTemplateAccess(templateId, authUser);
    const deletedCount = await sessionRepo.deleteSessionsForCandidate(templateId, authUser?.email);
    return {
      templateId,
      candidateEmail: authUser?.email || "",
      deletedCount,
    };
  }

  async resetCandidateAttemptBySession(sessionId, authUser) {
    const session = await sessionRepo.findById(sessionId);
    if (!session) {
      throw new AppError("Interview session not found.", 404);
    }
    await this.assertTemplateAccess(session.templateId, authUser);
    const candidateEmail = String(session.candidateEmail || "").trim().toLowerCase();
    const candidateName = session.candidateName || candidateEmail;
    const deletedCount = await sessionRepo.deleteSessionsForCandidate(session.templateId, candidateEmail);
    return {
      sessionId,
      templateId: String(session.templateId),
      candidateEmail,
      candidateName,
      deletedCount,
    };
  }
}

function sessionIdMutableCheck(id) {
  return id;
}

module.exports = new InterviewAdminService();
