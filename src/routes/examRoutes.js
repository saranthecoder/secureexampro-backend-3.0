const express = require("express");
const router = express.Router();
const multer = require("multer");
const isAdmin = require("../middleware/adminMiddleware");
const {
  createExam,
  submitExam,
  getExamByCode,
  getAllExams,
  getAdminExamDetails,
  getExamResults,
  updateExam,
  deleteExam,
  heartbeat,
  getActiveCandidates,
  terminateStudent,
  checkStudentStatus,
  updateProctorConfig,
  sendResultEmail,
  sendAllResultsEmail,
  resetStudentAttempt,
  assignCodingSet,
  bulkAssignCodingSet,
  updateCodingMarks,
  toggleLocalIdeAccess,
  completeCodingExam,
  closeAllCodingPapers,
  updatePaperCodeManualMarks,
  evaluatePaperCodeCandidate,
  evaluateAllPaperCodeCandidates,
  getStudentReports,
  toggleResultRelease,
  sendScores,
  executeCode,
  getPaperCodePdf
} = require("../controller/examController");
const {
  getSeatingCatalog,
  getSeatingPlansByExam,
  previewSeatingPlan,
  saveSeatingPlan,
  generateSeatingPlan,
  swapOrToggleSeat,
  deleteSeatingPlan,
} = require("../controller/seatingController");

const upload = multer({ dest: "uploads/" });

router.post("/execute-code", executeCode);

router.post(
  "/create",
  upload.single("file"),
  createExam
);

router.get("/all", getAllExams);
router.get("/admin-details/:examCode", getAdminExamDetails);
router.get("/results/:examCode", getExamResults);
router.get("/student-reports/:email", getStudentReports);
router.post("/:examCode/release-results", toggleResultRelease);
router.post("/:examCode/send-scores", sendScores);
router.put("/update/:id", updateExam);
router.delete("/delete/:id", deleteExam);
router.put("/proctor-config/:examCode", updateProctorConfig);
router.post("/send-result-email/:examCode", sendResultEmail);
router.post("/send-all-results/:examCode", sendAllResultsEmail);
router.post("/reset-attempt/:examCode", resetStudentAttempt);

// 🔥 Active candidate heartbeat & monitoring routes
router.post("/heartbeat/:examCode/:email", heartbeat);
router.get("/active-candidates/:examCode", getActiveCandidates);
router.post("/terminate/:examCode/:email", terminateStudent);
router.get("/status/:examCode/:email", checkStudentStatus);

// 📌 Coding Hybrid Assessment Evaluation Routes
router.post("/coding/assign-set/:examCode/:email", assignCodingSet);
router.post("/coding/bulk-assign-set/:examCode", bulkAssignCodingSet);
router.post("/coding/update-marks/:examCode/:email", updateCodingMarks);
router.post("/coding/toggle-ide-access/:examCode/:email", toggleLocalIdeAccess);
router.post("/coding/complete-exam/:examCode/:email", completeCodingExam);
router.post("/coding/close-all/:examCode", closeAllCodingPapers);
router.put("/paper-code/manual-marks/:examCode/:email", updatePaperCodeManualMarks);
router.post("/paper-code/evaluate/:examCode/:email", evaluatePaperCodeCandidate);
router.post("/paper-code/evaluate-all/:examCode", evaluateAllPaperCodeCandidates);
router.get("/paper-pdf/:examCode/:setName", getPaperCodePdf);

// 🪑 Classroom Seating & Fisher-Yates Anti-Adjacent Allocation Routes
router.get("/seating/catalog", getSeatingCatalog);
router.get("/seating/:examCode", getSeatingPlansByExam);
router.post("/seating/:examCode/preview", previewSeatingPlan);
router.post("/seating/:examCode/save", saveSeatingPlan);
router.post("/seating/:examCode/generate", generateSeatingPlan);
router.patch("/seating/:examCode/swap", swapOrToggleSeat);
router.delete("/seating/:examCode/:planId", deleteSeatingPlan);

// 🔥 Student fetch questions
router.get(
  "/:examCode",
  getExamByCode
);

// 🔥 Student submit
router.post(
  "/submit/:examCode",
  submitExam
);

module.exports = router;
