const express = require("express");
const router = express.Router();

const { requireAuth, requireRole } = require("../middleware/codingAuthMiddleware");
const codingAuthController = require("../controller/coding/codingAuthController");
const codingAdminController = require("../controller/coding/codingAdminController");
const codingCandidateController = require("../controller/coding/codingCandidateController");

// ======================== AUTHENTICATION ========================
router.post("/auth/token", codingAuthController.issueToken);
router.post("/auth/refresh", codingAuthController.refreshToken);

// ======================== ADMIN & EXAMINER ROUTES ========================
router.post("/admin/exams", requireAuth, requireRole("admin", "examiner"), codingAdminController.createExam);
router.get("/admin/exams", requireAuth, requireRole("admin", "examiner"), codingAdminController.listExams);
router.get("/admin/exams/:examId", requireAuth, requireRole("admin", "examiner"), codingAdminController.getExamDetails);
router.put("/admin/exams/:examId", requireAuth, requireRole("admin", "examiner"), codingAdminController.updateExam);
router.delete("/admin/exams/:examId", requireAuth, requireRole("admin", "examiner"), codingAdminController.deleteExam);

router.post("/admin/questions/import-leetcode", requireAuth, requireRole("admin", "examiner"), codingAdminController.importFromLeetCode);
router.post("/admin/questions", requireAuth, requireRole("admin", "examiner"), codingAdminController.createBankQuestion);
router.get("/admin/questions", requireAuth, requireRole("admin", "examiner"), codingAdminController.listBankQuestions);
router.get("/admin/questions/:questionId", requireAuth, requireRole("admin", "examiner"), codingAdminController.getQuestionDetails);
router.patch("/admin/questions/:questionId/archive", requireAuth, requireRole("admin", "examiner"), codingAdminController.setQuestionArchived);
router.delete("/admin/questions/:questionId", requireAuth, requireRole("admin", "examiner"), codingAdminController.deleteQuestion);

router.post("/admin/exams/:examId/questions", requireAuth, requireRole("admin", "examiner"), codingAdminController.addQuestion);
router.post("/admin/exams/:examId/questions/attach", requireAuth, requireRole("admin", "examiner"), codingAdminController.attachBankQuestionsToExam);
router.put("/admin/questions/:questionId", requireAuth, requireRole("admin", "examiner"), codingAdminController.updateQuestion);

router.post("/admin/questions/:questionId/test-cases", requireAuth, requireRole("admin", "examiner"), codingAdminController.addTestCases);
router.post("/admin/questions/:questionId/test-cases/sample", requireAuth, requireRole("admin", "examiner"), codingAdminController.addSampleTestCases);
router.post("/admin/questions/:questionId/test-cases/hidden", requireAuth, requireRole("admin", "examiner"), codingAdminController.addHiddenTestCases);
router.get("/admin/questions/:questionId/test-cases", requireAuth, requireRole("admin", "examiner"), codingAdminController.getQuestionTestCases);
router.put("/admin/test-cases/:testCaseId", requireAuth, requireRole("admin", "examiner"), codingAdminController.updateTestCase);
router.delete("/admin/test-cases/:testCaseId", requireAuth, requireRole("admin", "examiner"), codingAdminController.deleteTestCase);

router.post("/admin/exams/:examId/assign", requireAuth, requireRole("admin", "examiner"), codingAdminController.assignExamination);
router.put("/admin/exams/:examId/settings", requireAuth, requireRole("admin", "examiner"), codingAdminController.configureSettings);

router.get("/admin/exams/:examId/attempts", requireAuth, requireRole("admin", "examiner"), codingAdminController.getExamAttempts);
router.get("/admin/exams/:examId/security", requireAuth, requireRole("admin", "examiner"), codingAdminController.getExamSecurityDashboard);
router.get("/admin/attempts/:attemptId/violations", requireAuth, requireRole("admin", "examiner"), codingAdminController.getAttemptViolations);
router.patch("/admin/violations/:violationId/review", requireAuth, requireRole("admin", "examiner"), codingAdminController.reviewViolation);
router.get("/admin/reports/overview", requireAuth, requireRole("admin", "examiner"), codingAdminController.getReportsOverview);
router.get("/admin/reports/attempts/:attemptId", requireAuth, requireRole("admin", "examiner"), codingAdminController.getCandidateDetailedReport);
router.post("/admin/attempts/:attemptId/evaluate", requireAuth, requireRole("admin", "examiner"), codingAdminController.evaluateAttempt);
router.post("/admin/attempts/:attemptId/send-email", requireAuth, requireRole("admin", "examiner"), codingAdminController.sendCandidateReportEmail);
router.post("/admin/exams/:examId/release-results", requireAuth, requireRole("admin", "examiner"), codingAdminController.toggleResultRelease);
router.get("/admin/reports/export", requireAuth, requireRole("admin", "examiner"), codingAdminController.exportReportsCsv);
router.get("/admin/students", requireAuth, requireRole("admin", "examiner"), codingAdminController.listAssignableStudents);
router.get("/admin/exams/:examId/live-monitor", requireAuth, requireRole("admin", "examiner"), codingAdminController.getLiveExamMonitor);
router.post("/admin/exams/:examId/bulk-submit-access", requireAuth, requireRole("admin", "examiner"), codingAdminController.bulkUpdateSubmitAccess);
router.post("/admin/exams/:examId/reset-test-attempt", requireAuth, requireRole("admin", "examiner"), codingAdminController.resetTestAttempt);
router.post("/admin/attempts/bulk-reattempt", requireAuth, requireRole("admin", "examiner"), codingAdminController.bulkAllowReattempt);
router.post("/admin/attempts/:attemptId/proctor-action", requireAuth, requireRole("admin", "examiner"), codingAdminController.executeProctorAction);
router.post("/admin/run", requireAuth, requireRole("admin", "examiner"), codingAdminController.runCode);

// ======================== CANDIDATE ROUTES ========================
router.post("/candidate/exams/join-by-code", requireAuth, requireRole("student", "admin", "examiner"), codingCandidateController.joinExamByCode);
router.get("/candidate/exams", requireAuth, requireRole("student", "admin", "examiner"), codingCandidateController.getAssignedExams);
router.post("/candidate/exams/:examId/start", requireAuth, requireRole("student", "admin", "examiner"), codingCandidateController.startExam);
router.get("/candidate/exams/:examId/questions", requireAuth, requireRole("student", "admin", "examiner"), codingCandidateController.getExamQuestions);
router.get("/candidate/attempts/:attemptId/heartbeat", requireAuth, requireRole("student", "admin", "examiner"), codingCandidateController.heartbeatAttempt);
router.put("/candidate/attempts/:attemptId/save-code", requireAuth, requireRole("student", "admin", "examiner"), codingCandidateController.saveSourceCode);
router.post("/candidate/attempts/:attemptId/run", requireAuth, requireRole("student", "admin", "examiner"), codingCandidateController.runCode);
router.post("/candidate/attempts/:attemptId/submissions", requireAuth, requireRole("student", "admin", "examiner"), codingCandidateController.createSubmission);
router.get("/candidate/attempts/:attemptId/submissions", requireAuth, requireRole("student", "admin", "examiner"), codingCandidateController.getPreviousSubmissions);
router.get("/candidate/submissions/:submissionId/results", requireAuth, requireRole("student", "admin", "examiner"), codingCandidateController.getSubmissionResults);
router.post("/candidate/attempts/:attemptId/violations", requireAuth, requireRole("student", "admin", "examiner"), codingCandidateController.logViolation);
router.post("/candidate/attempts/:attemptId/finish", requireAuth, requireRole("student", "admin", "examiner"), codingCandidateController.finishAttempt);

// ======================== SCOPED ERROR HANDLER ========================
router.use((err, req, res, next) => {
  const statusCode = err.statusCode || (err.name === "ValidationError" ? 400 : 500);
  res.status(statusCode).json({
    success: false,
    message: err.message || "Internal server error",
    ...(err.details ? { details: err.details } : {}),
  });
});

module.exports = router;
