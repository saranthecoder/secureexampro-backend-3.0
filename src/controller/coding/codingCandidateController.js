const codingCandidateService = require("../../services/coding/codingCandidateService");
const {
  assertObjectId,
  validateSaveCodeDTO,
  validateCreateSubmissionDTO,
  validateViolationDTO,
  validateRunCodeDTO,
} = require("../../validators/codingValidators");

exports.joinExamByCode = async (req, res, next) => {
  try {
    const data = await codingCandidateService.joinExamByCode(req.body?.examCode, req.authUser);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.getAssignedExams = async (req, res, next) => {
  try {
    const exams = await codingCandidateService.getAssignedExams(req.authUser);
    res.status(200).json({ success: true, count: exams.length, exams });
  } catch (err) {
    next(err);
  }
};

exports.startExam = async (req, res, next) => {
  try {
    assertObjectId(req.params.examId, "examId");
    const sessionId = req.headers["x-exam-session-id"] || req.body?.sessionId || null;
    const forceTakeover = Boolean(req.body?.forceTakeover);
    const data = await codingCandidateService.startExam(req.params.examId, req.authUser, {
      sessionId,
      forceTakeover,
    });
    res.status(data.resumed ? 200 : 201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.getExamQuestions = async (req, res, next) => {
  try {
    assertObjectId(req.params.examId, "examId");
    const sessionId = req.headers["x-exam-session-id"] || req.query?.sessionId || null;
    const forceTakeover = req.query?.forceTakeover === "true";
    const data = await codingCandidateService.getExamQuestions(req.params.examId, req.authUser, {
      sessionId,
      forceTakeover,
    });
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.saveSourceCode = async (req, res, next) => {
  try {
    assertObjectId(req.params.attemptId, "attemptId");
    const dto = validateSaveCodeDTO(req.body);
    const sessionId = req.headers["x-exam-session-id"] || null;
    const data = await codingCandidateService.saveSourceCode(req.params.attemptId, dto, req.authUser, { sessionId });
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.createSubmission = async (req, res, next) => {
  try {
    assertObjectId(req.params.attemptId, "attemptId");
    const dto = validateCreateSubmissionDTO(req.body);
    const idempotencyKey =
      req.headers["x-idempotency-key"] || req.body?.clientSubmissionId || null;
    const { submission, results, summary, duplicateRetry, scoresHidden } =
      await codingCandidateService.createSubmission(
        req.params.attemptId,
        dto,
        req.authUser,
        { idempotencyKey }
      );
    res
      .status(duplicateRetry ? 200 : 201)
      .json({
        success: true,
        submission,
        results,
        summary,
        duplicateRetry: Boolean(duplicateRetry),
        scoresHidden: Boolean(scoresHidden),
      });
  } catch (err) {
    next(err);
  }
};

exports.getPreviousSubmissions = async (req, res, next) => {
  try {
    assertObjectId(req.params.attemptId, "attemptId");
    const questionId = req.query.questionId;
    if (questionId) assertObjectId(questionId, "questionId");
    const submissions = await codingCandidateService.getPreviousSubmissions(
      req.params.attemptId,
      { questionId },
      req.authUser
    );
    res.status(200).json({ success: true, count: submissions.length, submissions });
  } catch (err) {
    next(err);
  }
};

exports.getSubmissionResults = async (req, res, next) => {
  try {
    assertObjectId(req.params.submissionId, "submissionId");
    const data = await codingCandidateService.getSubmissionResults(req.params.submissionId, req.authUser);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.logViolation = async (req, res, next) => {
  try {
    assertObjectId(req.params.attemptId, "attemptId");
    const dto = validateViolationDTO(req.body);
    const data = await codingCandidateService.logViolation(req.params.attemptId, dto, req.authUser);
    res.status(201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.heartbeatAttempt = async (req, res, next) => {
  try {
    assertObjectId(req.params.attemptId, "attemptId");
    const sessionId = req.headers["x-exam-session-id"] || req.query?.sessionId || null;
    const data = await codingCandidateService.heartbeatAttempt(req.params.attemptId, req.authUser, { sessionId });
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.finishAttempt = async (req, res, next) => {
  try {
    assertObjectId(req.params.attemptId, "attemptId");
    const isAuto = Boolean(req.body?.isAuto);
    const data = await codingCandidateService.finishAttempt(
      req.params.attemptId,
      req.authUser,
      { isAuto }
    );
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.runCode = async (req, res, next) => {
  try {
    assertObjectId(req.params.attemptId, "attemptId");
    const dto = validateRunCodeDTO(req.body);
    const result = await codingCandidateService.runCode(req.params.attemptId, dto, req.authUser);
    res.status(200).json({ success: true, result });
  } catch (err) {
    next(err);
  }
};
