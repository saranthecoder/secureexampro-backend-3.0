const mongoose = require("mongoose");

const examViolationSchema = new mongoose.Schema(
  {
    attemptId: { type: mongoose.Schema.Types.ObjectId, ref: "CandidateCodingAttempt", required: true, index: true },
    examId: { type: mongoose.Schema.Types.ObjectId, ref: "CodingExam", required: true, index: true },
    candidateId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    candidateEmail: { type: String, required: true, lowercase: true, trim: true },
    violationType: {
      type: String,
      enum: [
        "TAB_SWITCH",
        "FULLSCREEN_EXIT",
        "COPY_ATTEMPT",
        "PASTE_ATTEMPT",
        "CUT_ATTEMPT",
        "COPY_PASTE_ATTEMPT",
        "RESTRICTED_SHORTCUT",
        "WINDOW_BLUR",
        "SUSPICIOUS_ACTIVITY",
        "DEVTOOLS_ATTEMPT",
        "OS_KEY_BLOCKED",
        "CAMERA_ALERT",
        "NOISE_ALERT",
        "NETWORK_DROP",
        "RETURN_TIMEOUT",
      ],
      required: true,
    },
    details: { type: String, default: "" },
    severity: {
      type: String,
      enum: ["low", "medium", "high"],
      default: "medium",
    },
    occurredAt: { type: Date, default: Date.now },
    clientTimestamp: { type: Date, default: null },
    environment: {
      isFullscreen: { type: Boolean, default: null },
      visibilityState: { type: String, default: "" },
      isKioskBrowser: { type: Boolean, default: false },
      kioskType: { type: String, default: "" },
      userAgent: { type: String, default: "" },
    },
    reviewStatus: {
      type: String,
      enum: ["pending_review", "acknowledged", "cleared", "confirmed_violation"],
      default: "pending_review",
    },
    reviewNotes: { type: String, default: "" },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

examViolationSchema.index({ attemptId: 1, occurredAt: -1 });
examViolationSchema.index({ examId: 1, occurredAt: -1 });

module.exports = mongoose.model("ExamViolation", examViolationSchema);
