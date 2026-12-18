const mongoose = require("mongoose");

const codingExamSettingsSchema = new mongoose.Schema(
  {
    examId: { type: mongoose.Schema.Types.ObjectId, ref: "CodingExam", required: true, unique: true, index: true },
    allowedLanguages: {
      type: [String],
      default: ["java", "python", "cpp", "c", "javascript"],
    },
    defaultLanguage: {
      type: String,
      enum: ["java", "python", "cpp", "c", "javascript"],
      default: "java",
    },
    enableFullscreen: { type: Boolean, default: true },
    requireFullscreenBeforeStart: { type: Boolean, default: true },
    enableTabSwitchDetection: { type: Boolean, default: true },
    maxTabSwitches: { type: Number, default: 3, min: 1 },
    maxFullscreenExits: { type: Number, default: 3, min: 1 },
    violationThreshold: { type: Number, default: 5, min: 1 },
    thresholdAction: {
      type: String,
      enum: ["warn", "flag_review", "disable_attempts", "auto_submit"],
      default: "disable_attempts",
    },
    disableClipboard: { type: Boolean, default: true },
    clipboardRestrictions: {
      disableCopyQuestion: { type: Boolean, default: true },
      disablePasteExternal: { type: Boolean, default: true },
      disableCutCode: { type: Boolean, default: true },
      logRestrictedAttempts: { type: Boolean, default: true },
    },
    keyboardRestrictions: {
      enabled: { type: Boolean, default: true },
      blockCopyShortcut: { type: Boolean, default: true },
      blockPasteShortcut: { type: Boolean, default: true },
      blockCutShortcut: { type: Boolean, default: true },
      blockSelectAll: { type: Boolean, default: false },
      blockInspectShortcuts: { type: Boolean, default: true }, // Ctrl+Shift+I/J, Ctrl+U, F12
      blockSavePrint: { type: Boolean, default: true }, // Ctrl+S, Ctrl+P
    },
    enableDevToolsMonitoring: { type: Boolean, default: true },
    kioskMode: {
      allowSafeExamBrowser: { type: Boolean, default: true },
      requireManagedKiosk: { type: Boolean, default: false },
    },
    enableCameraProctoring: { type: Boolean, default: false },
    enableAiProctor: { type: Boolean, default: false },
    maxRunAttemptsPerMinute: { type: Number, default: 20, min: 1 },
    showSampleDetails: { type: Boolean, default: true },
    showHiddenPassCountOnly: { type: Boolean, default: true },
    showScoresToCandidate: { type: Boolean, default: false },
    autoSubmitOnTimeUp: { type: Boolean, default: true },
    autoDisqualifyOnMaxViolations: { type: Boolean, default: true },
    requireAdminSubmitApproval: { type: Boolean, default: true },
    // Output comparison configuration
    outputComparison: {
      mode: {
        type: String,
        enum: ["standard", "strict", "ignore_whitespace", "case_insensitive"],
        default: "standard",
      },
      ignoreTrailingSpaces: { type: Boolean, default: true },
      ignoreTrailingNewlines: { type: Boolean, default: true },
      normalizeCarriageReturn: { type: Boolean, default: true },
    },
    // Scoring & submission history policy
    scoringMode: {
      type: String,
      enum: ["weighted", "partial_equal", "all_or_nothing"],
      default: "weighted",
    },
    submissionAggregation: {
      type: String,
      enum: ["best", "last"],
      default: "best",
    },
    maxSubmissionsPerQuestion: {
      type: Number,
      default: 0, // 0 = unlimited
      min: 0,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("CodingExamSettings", codingExamSettingsSchema);
