const codingAdminService = require("../../services/coding/codingAdminService");
const codingReportsService = require("../../services/coding/codingReportsService");
const judgeService = require("../../services/coding/judgeService");
const leetcodeImportService = require("../../services/coding/leetcodeImportService");
const AppError = require("../../utils/AppError");
const {
  assertObjectId,
  validateCreateExamDTO,
  validateUpdateExamDTO,
  validateQuestionDTO,
  validateTestCasesDTO,
  validateAssignDTO,
  validateSettingsDTO,
  validateReviewViolationDTO,
  validateRunCodeDTO,
} = require("../../validators/codingValidators");

exports.createExam = async (req, res, next) => {
  try {
    const dto = validateCreateExamDTO(req.body);
    const data = await codingAdminService.createExam(dto, req.authUser);
    res.status(201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.listExams = async (req, res, next) => {
  try {
    const exams = await codingAdminService.listExams(req.authUser);
    res.status(200).json({ success: true, count: exams.length, exams });
  } catch (err) {
    next(err);
  }
};

exports.getExamDetails = async (req, res, next) => {
  try {
    assertObjectId(req.params.examId, "examId");
    const data = await codingAdminService.getExamDetails(req.params.examId, req.authUser);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.updateExam = async (req, res, next) => {
  try {
    assertObjectId(req.params.examId, "examId");
    const dto = validateUpdateExamDTO(req.body);
    const exam = await codingAdminService.updateExam(req.params.examId, dto, req.authUser);
    res.status(200).json({ success: true, exam });
  } catch (err) {
    next(err);
  }
};

exports.deleteExam = async (req, res, next) => {
  try {
    assertObjectId(req.params.examId, "examId");
    const force = req.query?.force === "true" || req.query?.force === "1";
    const result = await codingAdminService.deleteExam(req.params.examId, req.authUser, { force });
    res.status(200).json({ success: true, message: "Coding examination deleted.", ...result });
  } catch (err) {
    next(err);
  }
};

exports.createBankQuestion = async (req, res, next) => {
  try {
    const dto = validateQuestionDTO(req.body, false);
    const testCases = Array.isArray(req.body.testCases) && req.body.testCases.length > 0
      ? validateTestCasesDTO({ testCases: req.body.testCases }, null)
      : [];
    const data = await codingAdminService.createBankQuestion(dto, testCases, req.authUser);
    res.status(201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.listBankQuestions = async (req, res, next) => {
  try {
    const questions = await codingAdminService.listBankQuestions(req.query, req.authUser);
    res.status(200).json({ success: true, count: questions.length, questions });
  } catch (err) {
    next(err);
  }
};

exports.getQuestionDetails = async (req, res, next) => {
  try {
    assertObjectId(req.params.questionId, "questionId");
    const data = await codingAdminService.getQuestionDetails(req.params.questionId, req.authUser);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.setQuestionArchived = async (req, res, next) => {
  try {
    assertObjectId(req.params.questionId, "questionId");
    const question = await codingAdminService.setQuestionArchived(
      req.params.questionId,
      req.body.isArchived !== undefined ? Boolean(req.body.isArchived) : true,
      req.authUser
    );
    res.status(200).json({ success: true, question });
  } catch (err) {
    next(err);
  }
};

exports.deleteQuestion = async (req, res, next) => {
  try {
    assertObjectId(req.params.questionId, "questionId");
    const result = await codingAdminService.deleteQuestion(req.params.questionId, req.authUser);
    res.status(200).json({ success: true, message: "Coding question deleted.", ...result });
  } catch (err) {
    next(err);
  }
};

exports.attachBankQuestionsToExam = async (req, res, next) => {
  try {
    assertObjectId(req.params.examId, "examId");
    const questionIds = Array.isArray(req.body.questionIds) ? req.body.questionIds : [];
    if (questionIds.length === 0) {
      throw new AppError("questionIds must be a non-empty array.", 400);
    }
    questionIds.forEach((id) => assertObjectId(id, "questionId"));
    const data = await codingAdminService.attachBankQuestionsToExam(req.params.examId, questionIds, req.authUser);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.addTestCases = async (req, res, next) => {
  try {
    assertObjectId(req.params.questionId, "questionId");
    const cases = validateTestCasesDTO(req.body, null);
    const created = await codingAdminService.addTestCases(req.params.questionId, cases, req.authUser);
    res.status(201).json({ success: true, count: created.length, testCases: created });
  } catch (err) {
    next(err);
  }
};

exports.updateTestCase = async (req, res, next) => {
  try {
    assertObjectId(req.params.testCaseId, "testCaseId");
    const [dto] = validateTestCasesDTO(req.body, null);
    const testCase = await codingAdminService.updateTestCase(req.params.testCaseId, dto, req.authUser);
    res.status(200).json({ success: true, testCase });
  } catch (err) {
    next(err);
  }
};

exports.deleteTestCase = async (req, res, next) => {
  try {
    assertObjectId(req.params.testCaseId, "testCaseId");
    await codingAdminService.deleteTestCase(req.params.testCaseId, req.authUser);
    res.status(200).json({ success: true, message: "Test case deleted." });
  } catch (err) {
    next(err);
  }
};

exports.importFromLeetCode = async (req, res, next) => {
  try {
    const CodingQuestion = require("../../models/CodingQuestion");
    const AppError = require("../../utils/AppError");
    const rawUrl = String(req.body?.url || "").trim();
    const slug = leetcodeImportService.extractSlug(rawUrl);
    const escSlug = slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    // 1. Block immediately before hitting LeetCode if slug or URL is already in active bank
    const existingBySlug = await CodingQuestion.findOne({
      isArchived: { $ne: true },
      $or: [
        { slug: slug.toLowerCase() },
        { sourceUrl: { $regex: new RegExp(`/problems/${escSlug}(?:[/?#]|$)`, "i") } },
      ],
    })
      .select("title slug sourceUrl")
      .lean();

    if (existingBySlug) {
      throw new AppError(
        `Duplicate question blocked: "${existingBySlug.title}" from LeetCode is already in the Coding Question Bank.`,
        409
      );
    }

    const imported = await leetcodeImportService.importFromUrl(rawUrl);

    // 2. Also guard by normalized title in case an older copy was added manually without sourceUrl
    if (imported?.title) {
      const escTitle = String(imported.title).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const existingByTitle = await CodingQuestion.findOne({
        isArchived: { $ne: true },
        title: { $regex: new RegExp(`^${escTitle}$`, "i") },
      })
        .select("title")
        .lean();

      if (existingByTitle) {
        throw new AppError(
          `Duplicate question blocked: "${existingByTitle.title}" already exists in the Coding Question Bank.`,
          409
        );
      }
    }

    res.status(200).json({ success: true, imported });
  } catch (err) {
    next(err);
  }
};

exports.addQuestion = async (req, res, next) => {
  try {
    assertObjectId(req.params.examId, "examId");
    const dto = validateQuestionDTO(req.body, false);
    const question = await codingAdminService.addQuestion(req.params.examId, dto, req.authUser);
    res.status(201).json({ success: true, question });
  } catch (err) {
    next(err);
  }
};

exports.updateQuestion = async (req, res, next) => {
  try {
    assertObjectId(req.params.questionId, "questionId");
    const dto = validateQuestionDTO(req.body, true);
    const question = await codingAdminService.updateQuestion(req.params.questionId, dto, req.authUser);
    res.status(200).json({ success: true, question });
  } catch (err) {
    next(err);
  }
};

exports.addSampleTestCases = async (req, res, next) => {
  try {
    assertObjectId(req.params.questionId, "questionId");
    const cases = validateTestCasesDTO(req.body, false);
    const created = await codingAdminService.addTestCases(req.params.questionId, cases, req.authUser);
    res.status(201).json({ success: true, count: created.length, testCases: created });
  } catch (err) {
    next(err);
  }
};

exports.addHiddenTestCases = async (req, res, next) => {
  try {
    assertObjectId(req.params.questionId, "questionId");
    const cases = validateTestCasesDTO(req.body, true);
    const created = await codingAdminService.addTestCases(req.params.questionId, cases, req.authUser);
    res.status(201).json({ success: true, count: created.length, testCases: created });
  } catch (err) {
    next(err);
  }
};

exports.getQuestionTestCases = async (req, res, next) => {
  try {
    assertObjectId(req.params.questionId, "questionId");
    const testCases = await codingAdminService.getQuestionTestCases(req.params.questionId, req.authUser);
    res.status(200).json({ success: true, count: testCases.length, testCases });
  } catch (err) {
    next(err);
  }
};

exports.assignExamination = async (req, res, next) => {
  try {
    assertObjectId(req.params.examId, "examId");
    const dto = validateAssignDTO(req.body);
    const exam = await codingAdminService.assignExamination(req.params.examId, dto, req.authUser);
    res.status(200).json({ success: true, exam });
  } catch (err) {
    next(err);
  }
};

exports.configureSettings = async (req, res, next) => {
  try {
    assertObjectId(req.params.examId, "examId");
    const dto = validateSettingsDTO(req.body);
    const settings = await codingAdminService.configureSettings(req.params.examId, dto, req.authUser);
    res.status(200).json({ success: true, settings });
  } catch (err) {
    next(err);
  }
};

exports.getExamAttempts = async (req, res, next) => {
  try {
    assertObjectId(req.params.examId, "examId");
    const attempts = await codingAdminService.getExamAttempts(req.params.examId, req.authUser);
    res.status(200).json({ success: true, count: attempts.length, attempts });
  } catch (err) {
    next(err);
  }
};

exports.getAttemptViolations = async (req, res, next) => {
  try {
    assertObjectId(req.params.attemptId, "attemptId");
    const violations = await codingAdminService.getAttemptViolations(req.params.attemptId, req.authUser);
    res.status(200).json({ success: true, count: violations.length, violations });
  } catch (err) {
    next(err);
  }
};

exports.getExamSecurityDashboard = async (req, res, next) => {
  try {
    assertObjectId(req.params.examId, "examId");
    const dashboard = await codingAdminService.getSecurityDashboard(req.params.examId, req.authUser);
    res.status(200).json({ success: true, ...dashboard });
  } catch (err) {
    next(err);
  }
};

exports.reviewViolation = async (req, res, next) => {
  try {
    assertObjectId(req.params.violationId, "violationId");
    const dto = validateReviewViolationDTO(req.body);
    const violation = await codingAdminService.reviewViolation(req.params.violationId, dto, req.authUser);
    res.status(200).json({ success: true, violation });
  } catch (err) {
    next(err);
  }
};

exports.runCode = async (req, res, next) => {
  try {
    const dto = validateRunCodeDTO(req.body);
    const result = await judgeService.executeCode({
      language: dto.language,
      sourceCode: dto.sourceCode,
      stdin: dto.stdin,
      timeLimitMs: 3000,
      memoryLimitMb: 256,
      leetcodeMeta: req.body?.leetcodeMeta || null,
    });
    res.status(200).json({ success: true, result });
  } catch (err) {
    next(err);
  }
};

exports.getReportsOverview = async (req, res, next) => {
  try {
    if (req.query.examId) assertObjectId(req.query.examId, "examId");
    const report = await codingReportsService.getReportsOverview(req.query, req.authUser);
    res.status(200).json({ success: true, ...report });
  } catch (err) {
    next(err);
  }
};

exports.getCandidateDetailedReport = async (req, res, next) => {
  try {
    assertObjectId(req.params.attemptId, "attemptId");
    const report = await codingReportsService.getCandidateDetailedReport(req.params.attemptId, req.authUser);
    res.status(200).json({ success: true, ...report });
  } catch (err) {
    next(err);
  }
};

exports.exportReportsCsv = async (req, res, next) => {
  try {
    if (req.query.examId) assertObjectId(req.query.examId, "examId");
    const { filename, csv } = await codingReportsService.generateCsvExport(req.query, req.authUser);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.status(200).send(csv);
  } catch (err) {
    next(err);
  }
};

exports.listAssignableStudents = async (req, res, next) => {
  try {
    const students = await codingAdminService.listAssignableStudents();
    res.status(200).json({ success: true, count: students.length, students });
  } catch (err) {
    next(err);
  }
};

exports.getLiveExamMonitor = async (req, res, next) => {
  try {
    assertObjectId(req.params.examId, "examId");
    const snapshot = await codingReportsService.getLiveExamMonitor(req.params.examId, req.authUser);
    res.status(200).json({ success: true, ...snapshot });
  } catch (err) {
    next(err);
  }
};

exports.executeProctorAction = async (req, res, next) => {
  try {
    assertObjectId(req.params.attemptId, "attemptId");
    const attempt = await codingAdminService.executeProctorAction(
      req.params.attemptId,
      { action: req.body?.action, reason: req.body?.reason },
      req.authUser
    );
    res.status(200).json({ success: true, attempt });
  } catch (err) {
    next(err);
  }
};

exports.bulkUpdateSubmitAccess = async (req, res, next) => {
  try {
    assertObjectId(req.params.examId, "examId");
    const result = await codingAdminService.bulkUpdateSubmitAccess(
      req.params.examId,
      {
        attemptIds: req.body?.attemptIds,
        action: req.body?.action || "unlock_submit",
      },
      req.authUser
    );
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
};

exports.bulkAllowReattempt = async (req, res, next) => {
  try {
    const result = await codingAdminService.bulkAllowReattempt(
      { attemptIds: req.body?.attemptIds },
      req.authUser
    );
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
};

exports.resetTestAttempt = async (req, res, next) => {
  try {
    assertObjectId(req.params.examId, "examId");
    const result = await codingAdminService.resetTestAttempt(req.params.examId, req.authUser);
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
};

exports.evaluateAttempt = async (req, res, next) => {
  try {
    assertObjectId(req.params.attemptId, "attemptId");
    const result = await codingAdminService.evaluateAttemptByAdmin(
      req.params.attemptId,
      req.body || {},
      req.authUser
    );
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
};

exports.toggleResultRelease = async (req, res, next) => {
  try {
    assertObjectId(req.params.examId, "examId");
    const result = await codingAdminService.toggleExamResultRelease(
      req.params.examId,
      req.body?.isResultReleased,
      req.authUser
    );
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
};

exports.sendCandidateReportEmail = async (req, res, next) => {
  try {
    assertObjectId(req.params.attemptId, "attemptId");
    const result = await codingAdminService.sendCandidateReportEmail(
      req.params.attemptId,
      req.authUser
    );
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
};
