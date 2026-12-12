const AppError = require("../../utils/AppError");
const codingExamRepo = require("../../repositories/coding/codingExamRepository");
const codingQuestionRepo = require("../../repositories/coding/codingQuestionRepository");
const codingAttemptRepo = require("../../repositories/coding/codingAttemptRepository");
const violationService = require("./violationService");
const User = require("../../models/User");
const { aggregateAttemptScore } = require("./scoringEngine");
const {
  assertObjectId,
  validateSettingsDTO,
  validateQuestionReadyForExam,
  validateJavaIOCompatibility,
} = require("../../validators/codingValidators");

class CodingAdminService {
  async assertExamAccess(examId, authUser) {
    const exam = await codingExamRepo.findById(examId);
    if (!exam) throw new AppError("Coding examination not found.", 404);

    if (authUser.role !== "admin" && exam.createdBy !== authUser.email) {
      throw new AppError("Forbidden: you can only manage examinations you created.", 403);
    }
    return exam;
  }

  async assertQuestionAccess(questionId, authUser) {
    const question = await codingQuestionRepo.findById(questionId);
    if (!question) throw new AppError("Coding question not found.", 404);

    if (question.examId) {
      await this.assertExamAccess(question.examId, authUser);
    } else if (authUser.role !== "admin" && question.createdBy !== authUser.email) {
      throw new AppError("Forbidden: you can only manage questions you created.", 403);
    }
    return question;
  }

  async createExam(dto, authUser) {
    const existing = await codingExamRepo.findByCode(dto.examCode);
    if (existing) {
      throw new AppError(`Exam code '${dto.examCode}' already exists.`, 409);
    }

    const existingTitle = await codingExamRepo.findByTitle(dto.title);
    if (existingTitle) {
      throw new AppError(
        `Exam title '${dto.title}' is already used for exam code '${existingTitle.examCode}'. Please use a unique title for each exam code.`,
        409
      );
    }

    const exam = await codingExamRepo.createExam({
      title: dto.title,
      examCode: dto.examCode,
      description: dto.description,
      durationMinutes: dto.durationMinutes,
      questionsPerCandidate: Number(dto.questionsPerCandidate || 0),
      startTime: dto.startTime,
      endTime: dto.endTime,
      status: dto.status,
      createdBy: authUser.email,
      createdById: authUser.id,
    });

    const settingsInput = dto.settings ? validateSettingsDTO(dto.settings) : {};
    const settings = await codingExamRepo.upsertSettings(exam._id, settingsInput);

    return { exam: exam.toObject(), settings };
  }

  async listExams(authUser) {
    const filter = authUser.role === "admin" ? {} : { createdBy: authUser.email };
    return codingExamRepo.findAllForAdmin(filter);
  }

  async getExamDetails(examId, authUser) {
    const exam = await this.assertExamAccess(examId, authUser);
    const [questions, settings] = await Promise.all([
      codingQuestionRepo.findByExamId(exam._id),
      codingExamRepo.getSettings(exam._id),
    ]);

    const questionsWithCases = await Promise.all(
      questions.map(async (q) => {
        const testCases = await codingQuestionRepo.findTestCasesByQuestion(q._id, { includeHidden: true });
        return { ...q, testCases };
      })
    );

    return { exam, settings, questions: questionsWithCases };
  }

  async updateExam(examId, dto, authUser) {
    const existing = await this.assertExamAccess(examId, authUser);

    const nextStart = dto.startTime || existing.startTime;
    const nextEnd = dto.endTime || existing.endTime;
    if (new Date(nextEnd) <= new Date(nextStart)) {
      throw new AppError("endTime must be after startTime.", 400);
    }

    if (dto.title) {
      const existingTitle = await codingExamRepo.findByTitle(dto.title, examId);
      if (existingTitle) {
        throw new AppError(
          `Exam title '${dto.title}' is already used for exam code '${existingTitle.examCode}'. Please use a unique title for each exam code.`,
          409
        );
      }
    }

    return codingExamRepo.updateById(examId, dto);
  }

  async deleteExam(examId, authUser, { force = false } = {}) {
    await this.assertExamAccess(examId, authUser);

    const attemptsCount = await codingAttemptRepo.countAttemptsByExam(examId);
    if (attemptsCount > 0 && !force) {
      throw new AppError(
        `Deletion not permitted: ${attemptsCount} candidate attempt(s) already exist for this examination. Archive it instead.`,
        409
      );
    }

    if (attemptsCount > 0 && force) {
      const CodingSubmission = require("../../models/CodingSubmission");
      const CodingSubmissionResult = require("../../models/CodingSubmissionResult");
      const ExamViolation = require("../../models/ExamViolation");
      const CandidateCodingAttempt = require("../../models/CandidateCodingAttempt");

      const subIds = await CodingSubmission.find({ examId }).distinct("_id");
      if (subIds.length > 0) {
        await CodingSubmissionResult.deleteMany({ submissionId: { $in: subIds } });
      }
      await Promise.all([
        CodingSubmission.deleteMany({ examId }),
        ExamViolation.deleteMany({ examId }),
        CandidateCodingAttempt.deleteMany({ examId }),
      ]);
    }

    await codingQuestionRepo.deleteByExamId(examId);
    const deleted = await codingExamRepo.deleteById(examId);
    return { deletedExamId: deleted._id, examCode: deleted.examCode };
  }

  async createBankQuestion(dto, testCases = [], authUser) {
    if (testCases.length > 0) {
      const ioIssues = validateJavaIOCompatibility(testCases, dto);
      if (ioIssues.length > 0) {
        throw new AppError("Test case Java compatibility check failed.", 400, ioIssues);
      }
    }

    const question = await codingQuestionRepo.createQuestion({
      ...dto,
      examId: null,
      isBankQuestion: true,
      isArchived: false,
      createdBy: authUser.email,
    });

    let createdCases = [];
    if (testCases.length > 0) {
      createdCases = await codingQuestionRepo.createTestCases(
        testCases.map((tc) => ({ ...tc, questionId: question._id, examId: null }))
      );
    }

    return { question: question.toObject(), testCases: createdCases };
  }

  async listBankQuestions(query, authUser) {
    const createdBy = authUser.role === "admin" ? "" : authUser.email;
    const questions = await codingQuestionRepo.findBankQuestions({
      search: query.search || "",
      difficulty: query.difficulty || "",
      topic: query.topic || "",
      includeArchived: query.includeArchived === "true" || query.includeArchived === "1",
      createdBy,
    });

    const enriched = await Promise.all(
      questions.map(async (q) => {
        const testCases = await codingQuestionRepo.findTestCasesByQuestion(q._id, { includeHidden: true });
        const validation = validateQuestionReadyForExam(q, testCases);
        return {
          ...q,
          sampleCount: testCases.filter((tc) => !tc.isHidden).length,
          hiddenCount: testCases.filter((tc) => tc.isHidden).length,
          totalTestCases: testCases.length,
          validation,
        };
      })
    );

    return enriched;
  }

  async getQuestionDetails(questionId, authUser) {
    const question = await this.assertQuestionAccess(questionId, authUser);
    const testCases = await codingQuestionRepo.findTestCasesByQuestion(question._id, { includeHidden: true });
    const validation = validateQuestionReadyForExam(question, testCases);
    return { question, testCases, validation };
  }

  async setQuestionArchived(questionId, isArchived, authUser) {
    await this.assertQuestionAccess(questionId, authUser);
    return codingQuestionRepo.updateById(questionId, { isArchived: Boolean(isArchived) });
  }

  async deleteQuestion(questionId, authUser) {
    const question = await this.assertQuestionAccess(questionId, authUser);
    const affectedExamIds = await codingExamRepo.removeQuestionRefFromAllExams(question._id);
    if (question.examId && !affectedExamIds.some((id) => id.toString() === question.examId.toString())) {
      affectedExamIds.push(question.examId);
    }

    await codingQuestionRepo.deleteById(question._id);

    for (const eId of affectedExamIds) {
      const totalMarks = await codingQuestionRepo.sumMarksByExam(eId);
      await codingExamRepo.updateById(eId, { totalMarks });
    }

    return { deletedQuestionId: question._id, title: question.title };
  }

  async attachBankQuestionsToExam(examId, questionIds, authUser) {
    const exam = await this.assertExamAccess(examId, authUser);
    const allIssues = [];

    for (const qId of questionIds) {
      const question = await this.assertQuestionAccess(qId, authUser);
      const testCases = await codingQuestionRepo.findTestCasesByQuestion(qId, { includeHidden: true });
      const check = validateQuestionReadyForExam(question, testCases);
      if (!check.valid) {
        allIssues.push(`${question.title || qId}: ${check.issues.join(" ")}`);
      }
    }

    if (allIssues.length > 0) {
      throw new AppError("Question validation failed before exam assignment.", 400, allIssues);
    }

    for (const qId of questionIds) {
      await codingExamRepo.addQuestionRef(exam._id, qId);
    }

    const totalMarks = await codingQuestionRepo.sumMarksByExam(exam._id);
    const updatedExam = await codingExamRepo.updateById(exam._id, { totalMarks });
    return { exam: updatedExam, attachedCount: questionIds.length };
  }

  async addQuestion(examId, dto, authUser) {
    const exam = await this.assertExamAccess(examId, authUser);

    const question = await codingQuestionRepo.createQuestion({
      ...dto,
      examId: exam._id,
      isBankQuestion: true,
      createdBy: authUser.email,
    });

    const totalMarks = await codingQuestionRepo.sumMarksByExam(exam._id);
    await codingExamRepo.addQuestionRef(exam._id, question._id, totalMarks);

    return question.toObject();
  }

  async updateQuestion(questionId, dto, authUser) {
    const existing = await this.assertQuestionAccess(questionId, authUser);
    const updated = await codingQuestionRepo.updateById(questionId, dto);

    if (existing.examId) {
      const totalMarks = await codingQuestionRepo.sumMarksByExam(existing.examId);
      await codingExamRepo.updateById(existing.examId, { totalMarks });
    }

    return updated;
  }

  async addTestCases(questionId, normalizedCases, authUser) {
    const question = await this.assertQuestionAccess(questionId, authUser);

    const ioIssues = validateJavaIOCompatibility(normalizedCases, question);
    if (ioIssues.length > 0) {
      throw new AppError("Test case Java compatibility check failed.", 400, ioIssues);
    }

    const docs = normalizedCases.map((tc) => ({
      ...tc,
      questionId: question._id,
      examId: question.examId || null,
    }));

    return codingQuestionRepo.createTestCases(docs);
  }

  async updateTestCase(testCaseId, dto, authUser) {
    const existing = await codingQuestionRepo.findTestCaseById(testCaseId);
    if (!existing) throw new AppError("Test case not found.", 404);
    const question = await this.assertQuestionAccess(existing.questionId, authUser);

    const ioIssues = validateJavaIOCompatibility([{ ...existing, ...dto }], question);
    if (ioIssues.length > 0) {
      throw new AppError("Test case Java compatibility check failed.", 400, ioIssues);
    }
    return codingQuestionRepo.updateTestCaseById(testCaseId, dto);
  }

  async deleteTestCase(testCaseId, authUser) {
    const existing = await codingQuestionRepo.findTestCaseById(testCaseId);
    if (!existing) throw new AppError("Test case not found.", 404);
    await this.assertQuestionAccess(existing.questionId, authUser);
    return codingQuestionRepo.deleteTestCaseById(testCaseId);
  }

  async getQuestionTestCases(questionId, authUser) {
    await this.assertQuestionAccess(questionId, authUser);
    return codingQuestionRepo.findTestCasesByQuestion(questionId, { includeHidden: true });
  }

  async assignExamination(examId, assignDto, authUser) {
    await this.assertExamAccess(examId, authUser);
    return codingExamRepo.assignTargets(examId, assignDto);
  }

  async configureSettings(examId, settingsDto, authUser) {
    await this.assertExamAccess(examId, authUser);
    return codingExamRepo.upsertSettings(examId, settingsDto);
  }

  async getExamAttempts(examId, authUser) {
    await this.assertExamAccess(examId, authUser);
    return codingAttemptRepo.findAttemptsByExam(examId);
  }

  async getAttemptViolations(attemptId, authUser) {
    const attempt = await codingAttemptRepo.findAttemptById(attemptId);
    if (!attempt) throw new AppError("Attempt not found.", 404);

    await this.assertExamAccess(attempt.examId, authUser);
    return codingAttemptRepo.findViolationsByAttempt(attemptId);
  }

  async getSecurityDashboard(examId, authUser) {
    await this.assertExamAccess(examId, authUser);
    return violationService.getExamSecurityDashboard(examId);
  }

  async reviewViolation(violationId, dto, authUser) {
    return violationService.reviewViolation(
      violationId,
      dto,
      authUser,
      this.assertExamAccess.bind(this)
    );
  }

  async listAssignableStudents() {
    return User.find({ role: "student" })
      .select("name email registerId rollNumber batch")
      .sort({ name: 1, createdAt: -1 })
      .lean();
  }

  async executeProctorAction(attemptId, { action, reason = "" }, authUser) {
    const attempt = await codingAttemptRepo.findAttemptById(attemptId);
    if (!attempt) throw new AppError("Attempt not found.", 404);
    await this.assertExamAccess(attempt.examId, authUser);

    if (
      !["force_submit", "terminate", "clear_flag", "unlock_submit", "lock_submit", "allow_reattempt"].includes(
        action
      )
    ) {
      throw new AppError(
        "action must be force_submit, terminate, clear_flag, unlock_submit, lock_submit, or allow_reattempt.",
        400
      );
    }

    if (action === "allow_reattempt") {
      const deletedCount = await codingAttemptRepo.deleteAttemptsByIds(attempt.examId, [attempt._id]);
      return {
        _id: attempt._id,
        examId: attempt.examId,
        candidateEmail: attempt.candidateEmail,
        reattemptGranted: true,
        deletedCount,
      };
    }

    if (action === "unlock_submit") {
      return codingAttemptRepo.updateAttemptById(attemptId, {
        submitUnlocked: true,
        submitUnlockedAt: new Date(),
        submitUnlockedBy: authUser?.email || "admin",
      });
    }

    if (action === "lock_submit") {
      return codingAttemptRepo.updateAttemptById(attemptId, {
        submitUnlocked: false,
        submitUnlockedAt: null,
        submitUnlockedBy: "",
      });
    }

    if (action === "clear_flag") {
      return codingAttemptRepo.updateAttemptById(attemptId, {
        flaggedForReview: false,
        flagReason: reason || "Cleared from live monitor by administrator",
      });
    }

    if (action === "terminate") {
      return codingAttemptRepo.updateAttemptById(attemptId, {
        isTerminated: true,
        attemptsDisabled: true,
        status: "terminated",
        terminationReason: reason || "Terminated by live administrator/proctor",
        submittedAt: new Date(),
      });
    }

    // force_submit: finalize with evaluated submissions right now
    const [submissions, settings] = await Promise.all([
      codingAttemptRepo.findSubmissionsByAttempt(attemptId),
      codingExamRepo.getSettings(attempt.examId),
    ]);
    const totalScore = aggregateAttemptScore(submissions, settings?.submissionAggregation || "best");
    return codingAttemptRepo.updateAttemptById(attemptId, {
      status: "submitted",
      submittedAt: new Date(),
      submissionMode: "auto_violation",
      totalScore,
    });
  }

  async bulkUpdateSubmitAccess(examId, { attemptIds = [], action = "unlock_submit" }, authUser) {
    await this.assertExamAccess(examId, authUser);

    if (!["unlock_submit", "lock_submit"].includes(action)) {
      throw new AppError("action must be unlock_submit or lock_submit.", 400);
    }

    if (!Array.isArray(attemptIds) || attemptIds.length === 0) {
      throw new AppError("Select at least one active student attempt.", 400);
    }

    attemptIds.forEach((id) => assertObjectId(id, "attemptId"));
    const uniqueIds = [...new Set(attemptIds.map((id) => String(id)))];

    const unlocked = action === "unlock_submit";
    const modifiedCount = await codingAttemptRepo.bulkUpdateAttemptsForExam(examId, uniqueIds, {
      submitUnlocked: unlocked,
      submitUnlockedAt: unlocked ? new Date() : null,
      submitUnlockedBy: unlocked ? (authUser?.email || "admin") : "",
    });

    return {
      modifiedCount,
      requestedCount: uniqueIds.length,
      submitUnlocked: unlocked,
    };
  }

  async bulkAllowReattempt({ attemptIds = [] }, authUser) {
    if (!Array.isArray(attemptIds) || attemptIds.length === 0) {
      throw new AppError("Select at least one student attempt to allow reattempt.", 400);
    }
    attemptIds.forEach((id) => assertObjectId(id, "attemptId"));
    const uniqueIds = [...new Set(attemptIds.map((id) => String(id)))];

    const attempts = await codingAttemptRepo.findAttemptsByIds(uniqueIds);
    if (attempts.length === 0) {
      return { deletedCount: 0, requestedCount: uniqueIds.length };
    }

    const uniqueExamIds = [...new Set(attempts.map((a) => String(a.examId)))];
    for (const eId of uniqueExamIds) {
      await this.assertExamAccess(eId, authUser);
    }

    const deletedCount = await codingAttemptRepo.deleteAttemptCascade(attempts.map((a) => a._id));
    return {
      deletedCount,
      requestedCount: uniqueIds.length,
    };
  }

  async resetTestAttempt(examId, authUser) {
    await this.assertExamAccess(examId, authUser);
    const deletedCount = await codingAttemptRepo.deleteAttemptsForCandidate(examId, authUser?.email);
    return {
      examId,
      candidateEmail: authUser?.email || "",
      deletedCount,
    };
  }
}

module.exports = new CodingAdminService();
