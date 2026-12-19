const express = require("express");
const multer = require("multer");
const router = express.Router();

const audioUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

const { requireAuth, requireRole } = require("../middleware/codingAuthMiddleware");
const interviewAdminController = require("../controller/interview/interviewAdminController");
const interviewCandidateController = require("../controller/interview/interviewCandidateController");
const interviewQueueController = require("../controller/interview/interviewQueueController");

// ======================== HR INTERVIEW QUEUE ROUTES ========================
// Admin / Examiner Queue Management
router.get("/admin/queues", requireAuth, requireRole("admin", "examiner"), interviewQueueController.listQueues);
router.post("/admin/queues", requireAuth, requireRole("admin", "examiner"), interviewQueueController.createQueue);
router.patch("/admin/queues/:code", requireAuth, requireRole("admin", "examiner"), interviewQueueController.updateQueueConfig);
router.post("/admin/queues/:code/recalculate", requireAuth, requireRole("admin", "examiner"), interviewQueueController.recalculateQueue);
router.post("/admin/queues/:code/entries/:email/status", requireAuth, requireRole("admin", "examiner"), interviewQueueController.updateEntryStatus);
router.delete("/admin/queues/:code", requireAuth, requireRole("admin", "examiner"), interviewQueueController.deleteQueue);

// Student Queue Entry & Live Slot Polling
router.get("/queue/active", interviewQueueController.listActiveQueuesForStudent);
router.post("/queue/:code/join", interviewQueueController.joinQueue);
router.post("/queue/:code/leave", interviewQueueController.leaveQueue);
router.get("/queue/:code/my-slot", interviewQueueController.getMySlot);

// ======================== ADMIN & EXAMINER ROUTES ========================
// Categories
router.get("/admin/categories", requireAuth, requireRole("admin", "examiner"), interviewAdminController.listCategories);
router.post("/admin/categories", requireAuth, requireRole("admin", "examiner"), interviewAdminController.createCategory);
router.delete("/admin/categories/:categoryId", requireAuth, requireRole("admin", "examiner"), interviewAdminController.deleteCategory);

// Interview Question Bank & Answer Rubrics
router.post("/admin/questions", requireAuth, requireRole("admin", "examiner"), interviewAdminController.createQuestion);
router.get("/admin/questions", requireAuth, requireRole("admin", "examiner"), interviewAdminController.listQuestions);
router.get("/admin/questions/:questionId/preview", requireAuth, requireRole("admin", "examiner"), interviewAdminController.getQuestionPreview);
router.put("/admin/questions/:questionId", requireAuth, requireRole("admin", "examiner"), interviewAdminController.updateQuestion);
router.patch("/admin/questions/:questionId/archive", requireAuth, requireRole("admin", "examiner"), interviewAdminController.setQuestionArchived);
router.delete("/admin/questions/:questionId", requireAuth, requireRole("admin", "examiner"), interviewAdminController.deleteQuestion);

// Interview Templates & Configuration
router.post("/admin/templates", requireAuth, requireRole("admin", "examiner"), interviewAdminController.createTemplate);
router.get("/admin/templates", requireAuth, requireRole("admin", "examiner"), interviewAdminController.listTemplates);
router.get("/admin/templates/:templateId", requireAuth, requireRole("admin", "examiner"), interviewAdminController.getTemplateDetails);
router.put("/admin/templates/:templateId", requireAuth, requireRole("admin", "examiner"), interviewAdminController.updateTemplate);
router.post("/admin/templates/:templateId/assign", requireAuth, requireRole("admin", "examiner"), interviewAdminController.assignTemplate);
router.patch("/admin/templates/:templateId/toggle", requireAuth, requireRole("admin", "examiner"), interviewAdminController.toggleTemplateEnabled);
router.delete("/admin/templates/:templateId", requireAuth, requireRole("admin", "examiner"), interviewAdminController.deleteTemplate);

router.get("/admin/students", requireAuth, requireRole("admin", "examiner"), interviewAdminController.listAssignableStudents);
router.post("/admin/tts/preview", requireAuth, requireRole("admin", "examiner"), interviewAdminController.previewSpeech);
router.get("/admin/responses/:responseId/audio", requireAuth, requireRole("admin", "examiner"), interviewAdminController.getResponseAudio);
router.get("/admin/sessions/:sessionId/evaluations", requireAuth, requireRole("admin", "examiner"), interviewAdminController.getSessionEvaluations);
router.patch("/admin/evaluations/:evaluationId/override", requireAuth, requireRole("admin", "examiner"), interviewAdminController.overrideEvaluationScore);

// Admin Interview Analytics, Candidate Comparison & Exports
router.get("/admin/analytics/overview", requireAuth, requireRole("admin", "examiner"), interviewAdminController.getAnalyticsOverview);
router.get("/admin/analytics/compare", requireAuth, requireRole("admin", "examiner"), interviewAdminController.compareCandidates);
router.get("/admin/analytics/export", requireAuth, requireRole("admin", "examiner"), interviewAdminController.exportAnalytics);
router.get("/admin/reports/:sessionId", requireAuth, requireRole("admin", "examiner"), interviewAdminController.getDetailedAdminReport);
router.patch("/admin/reports/:sessionId/release", requireAuth, requireRole("admin", "examiner"), interviewAdminController.toggleReportRelease);
router.post("/admin/reports/:sessionId/send-email", requireAuth, requireRole("admin", "examiner"), interviewAdminController.sendCandidateReportEmail);
router.post("/admin/templates/:templateId/release-results", requireAuth, requireRole("admin", "examiner"), interviewAdminController.toggleTemplateResultRelease);
router.get("/admin/reports/:sessionId/pdf", requireAuth, requireRole("admin", "examiner"), interviewAdminController.downloadAdminReportPdf);
router.post("/admin/reports/download-zip", requireAuth, requireRole("admin", "examiner"), interviewAdminController.downloadAllReportsZip);
router.post("/admin/sessions/:sessionId/terminate", requireAuth, requireRole("admin", "examiner"), interviewAdminController.terminateActiveSession);
router.post("/admin/sessions/:sessionId/reattempt", requireAuth, requireRole("admin", "examiner"), interviewAdminController.resetCandidateAttemptBySession);
router.post("/admin/templates/:templateId/reset-test-attempt", requireAuth, requireRole("admin", "examiner"), interviewAdminController.resetTestAttempt);

// ======================== CANDIDATE SAFE ROUTES ========================
router.post("/candidate/interviews/join-by-code", requireAuth, requireRole("student", "admin", "examiner"), interviewCandidateController.joinByCode);
router.get("/candidate/interviews", requireAuth, requireRole("student", "admin", "examiner"), interviewCandidateController.listAssignedInterviews);
router.get("/candidate/interviews/:templateId", requireAuth, requireRole("student", "admin", "examiner"), interviewCandidateController.getInterviewDetails);
router.get("/candidate/interviews/:templateId/eligibility", requireAuth, requireRole("student", "admin", "examiner"), interviewCandidateController.getEligibility);
router.post("/candidate/interviews/:templateId/start", requireAuth, requireRole("student", "admin", "examiner"), interviewCandidateController.startSession);
router.post("/candidate/interviews/:templateId/instructions-tts", requireAuth, requireRole("student", "admin", "examiner"), interviewCandidateController.speakInstructions);

router.get("/candidate/sessions/:sessionId/state", requireAuth, requireRole("student", "admin", "examiner"), interviewCandidateController.getSessionState);
router.post("/candidate/sessions/:sessionId/tts", requireAuth, requireRole("student", "admin", "examiner"), interviewCandidateController.speakSessionTurn);
router.post("/candidate/sessions/:sessionId/turn", requireAuth, requireRole("student", "admin", "examiner"), interviewCandidateController.turnControl);
router.post("/candidate/sessions/:sessionId/transcribe", requireAuth, requireRole("student", "admin", "examiner"), audioUpload.single("audio"), interviewCandidateController.transcribeAudioResponse);
router.post("/candidate/sessions/:sessionId/responses", requireAuth, requireRole("student", "admin", "examiner"), interviewCandidateController.submitResponse);
router.get("/candidate/sessions/:sessionId/heartbeat", requireAuth, requireRole("student", "admin", "examiner"), interviewCandidateController.heartbeat);
router.post("/candidate/sessions/:sessionId/finish", requireAuth, requireRole("student", "admin", "examiner"), interviewCandidateController.finishSession);
router.get("/candidate/sessions/:sessionId/report", requireAuth, requireRole("student", "admin", "examiner"), interviewCandidateController.getSessionReport);
router.get("/candidate/sessions/:sessionId/report/pdf", requireAuth, requireRole("student", "admin", "examiner"), interviewCandidateController.downloadSessionReportPdf);
router.get("/candidate/reports", requireAuth, requireRole("student", "admin", "examiner"), interviewCandidateController.listCandidateReports);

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
