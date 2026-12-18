const mongoose = require("mongoose");
const AppError = require("../utils/AppError");

const ALLOWED_LANGUAGES = ["java", "python", "cpp", "c", "javascript"];
const ALLOWED_DIFFICULTIES = ["Easy", "Medium", "Hard"];
const ALLOWED_EXAM_STATUSES = ["draft", "published", "archived"];
const ALLOWED_VISIBILITIES = ["sample", "visible", "hidden"];
const ALLOWED_VIOLATION_TYPES = [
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
];
const ALLOWED_THRESHOLD_ACTIONS = ["warn", "flag_review", "disable_attempts", "auto_submit"];
const ALLOWED_REVIEW_STATUSES = ["pending_review", "acknowledged", "cleared", "confirmed_violation"];

function isValidObjectId(id) {
  return mongoose.Types.ObjectId.isValid(id);
}

function assertObjectId(id, label = "ID") {
  if (!isValidObjectId(id)) {
    throw new AppError(`Invalid ${label} format.`, 400);
  }
}

function validateCreateExamDTO(body) {
  const errors = [];
  if (!body.title || typeof body.title !== "string" || !body.title.trim()) {
    errors.push("title is required.");
  }
  if (!body.examCode || typeof body.examCode !== "string" || !/^[A-Za-z0-9_-]{2,32}$/.test(body.examCode.trim())) {
    errors.push("examCode is required (2-32 alphanumeric, underscore, or hyphen characters).");
  }
  const durationMinutes = Number(body.durationMinutes);
  if (!Number.isFinite(durationMinutes) || durationMinutes < 1 || durationMinutes > 600) {
    errors.push("durationMinutes must be between 1 and 600.");
  }
  let questionsPerCandidate = 0;
  if (body.questionsPerCandidate !== undefined && body.questionsPerCandidate !== null && body.questionsPerCandidate !== "") {
    const qpc = Number(body.questionsPerCandidate);
    if (!Number.isInteger(qpc) || qpc < 0 || qpc > 200) {
      errors.push("questionsPerCandidate must be a whole number between 0 (all questions) and 200.");
    } else {
      questionsPerCandidate = qpc;
    }
  }
  const start = new Date(body.startTime);
  const end = new Date(body.endTime);
  if (isNaN(start.getTime())) errors.push("Valid startTime ISO date is required.");
  if (isNaN(end.getTime())) errors.push("Valid endTime ISO date is required.");
  if (!isNaN(start.getTime()) && !isNaN(end.getTime()) && end <= start) {
    errors.push("endTime must be after startTime.");
  }
  if (body.status !== undefined && !ALLOWED_EXAM_STATUSES.includes(body.status)) {
    errors.push(`status must be one of: ${ALLOWED_EXAM_STATUSES.join(", ")}.`);
  }
  if (errors.length) throw new AppError("Validation failed", 400, errors);

  return {
    title: body.title.trim(),
    examCode: body.examCode.trim().toUpperCase(),
    description: typeof body.description === "string" ? body.description.trim() : "",
    durationMinutes,
    questionsPerCandidate,
    startTime: start,
    endTime: end,
    status: body.status || "draft",
    settings: body.settings && typeof body.settings === "object" ? body.settings : undefined,
  };
}

function validateUpdateExamDTO(body) {
  const errors = [];
  const dto = {};

  if (body.title !== undefined) {
    if (typeof body.title !== "string" || !body.title.trim()) errors.push("title cannot be empty.");
    else dto.title = body.title.trim();
  }
  if (body.description !== undefined) {
    dto.description = String(body.description || "").trim();
  }
  if (body.durationMinutes !== undefined) {
    const dur = Number(body.durationMinutes);
    if (!Number.isFinite(dur) || dur < 1 || dur > 600) errors.push("durationMinutes must be between 1 and 600.");
    else dto.durationMinutes = dur;
  }
  if (body.startTime !== undefined) {
    const start = new Date(body.startTime);
    if (isNaN(start.getTime())) errors.push("startTime must be a valid date.");
    else dto.startTime = start;
  }
  if (body.endTime !== undefined) {
    const end = new Date(body.endTime);
    if (isNaN(end.getTime())) errors.push("endTime must be a valid date.");
    else dto.endTime = end;
  }
  if (body.questionsPerCandidate !== undefined) {
    const qpc = Number(body.questionsPerCandidate);
    if (!Number.isInteger(qpc) || qpc < 0 || qpc > 200) {
      errors.push("questionsPerCandidate must be a whole number between 0 (all questions) and 200.");
    } else {
      dto.questionsPerCandidate = qpc;
    }
  }
  if (body.status !== undefined) {
    if (!ALLOWED_EXAM_STATUSES.includes(body.status)) {
      errors.push(`status must be one of: ${ALLOWED_EXAM_STATUSES.join(", ")}.`);
    } else {
      dto.status = body.status;
    }
  }
  if (Object.keys(dto).length === 0) {
    errors.push("At least one updatable field must be provided.");
  }
  if (errors.length) throw new AppError("Validation failed", 400, errors);
  return dto;
}

function validateQuestionDTO(body, isUpdate = false) {
  const errors = [];
  const dto = {};

  if (!isUpdate || body.title !== undefined) {
    if (!body.title || typeof body.title !== "string" || !body.title.trim()) {
      errors.push("title is required.");
    } else {
      dto.title = body.title.trim();
      dto.slug = body.title.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    }
  }
  if (!isUpdate || body.problemStatement !== undefined) {
    if (!body.problemStatement || typeof body.problemStatement !== "string" || !body.problemStatement.trim()) {
      errors.push("problemStatement is required.");
    } else {
      dto.problemStatement = body.problemStatement;
    }
  }
  if (body.difficulty !== undefined) {
    if (!ALLOWED_DIFFICULTIES.includes(body.difficulty)) {
      errors.push(`difficulty must be one of: ${ALLOWED_DIFFICULTIES.join(", ")}.`);
    } else {
      dto.difficulty = body.difficulty;
    }
  }
  if (body.topicTags !== undefined) {
    if (!Array.isArray(body.topicTags)) errors.push("topicTags must be an array.");
    else dto.topicTags = body.topicTags.map((t) => String(t).trim()).filter(Boolean);
  }
  if (body.problemHtml !== undefined) dto.problemHtml = String(body.problemHtml || "");
  if (body.inputFormat !== undefined) dto.inputFormat = String(body.inputFormat);
  if (body.outputFormat !== undefined) dto.outputFormat = String(body.outputFormat);
  if (body.constraints !== undefined) dto.constraints = String(body.constraints);
  if (body.sourceUrl !== undefined) dto.sourceUrl = String(body.sourceUrl || "").trim();
  if (body.isBankQuestion !== undefined) dto.isBankQuestion = Boolean(body.isBankQuestion);
  if (body.isArchived !== undefined) dto.isArchived = Boolean(body.isArchived);
  if (body.leetcodeMeta !== undefined && body.leetcodeMeta && typeof body.leetcodeMeta === "object") {
    dto.leetcodeMeta = {
      methodName: String(body.leetcodeMeta.methodName || "").trim(),
      params: Array.isArray(body.leetcodeMeta.params)
        ? body.leetcodeMeta.params.map((p) => ({
            name: String(p?.name || "").trim(),
            type: String(p?.type || "").trim(),
          }))
        : [],
      returnType: String(body.leetcodeMeta.returnType || "").trim(),
    };
  }
  if (body.examples !== undefined) {
    if (!Array.isArray(body.examples)) {
      errors.push("examples must be an array.");
    } else {
      dto.examples = body.examples.map((ex) => ({
        input: ex?.input !== undefined ? String(ex.input) : "",
        output: ex?.output !== undefined ? String(ex.output) : "",
        explanation: ex?.explanation !== undefined ? String(ex.explanation) : "",
        imageUrl: ex?.imageUrl !== undefined ? String(ex.imageUrl) : "",
      }));
    }
  }
  if (body.timeLimitMs !== undefined) {
    const tl = Number(body.timeLimitMs);
    if (!Number.isFinite(tl) || tl < 100 || tl > 30000) errors.push("timeLimitMs must be between 100 and 30000.");
    else dto.timeLimitMs = tl;
  }
  if (body.memoryLimitMb !== undefined) {
    const ml = Number(body.memoryLimitMb);
    if (!Number.isFinite(ml) || ml < 16 || ml > 1024) errors.push("memoryLimitMb must be between 16 and 1024.");
    else dto.memoryLimitMb = ml;
  }
  if (body.allowedLanguages !== undefined) {
    if (!Array.isArray(body.allowedLanguages) || body.allowedLanguages.length === 0) {
      errors.push("allowedLanguages must be a non-empty array.");
    } else {
      const invalid = body.allowedLanguages.filter((l) => !ALLOWED_LANGUAGES.includes(l));
      if (invalid.length) errors.push(`Unsupported languages: ${invalid.join(", ")}.`);
      else dto.allowedLanguages = [...new Set(body.allowedLanguages)];
    }
  }
  if (body.starterTemplates !== undefined) {
    if (typeof body.starterTemplates !== "object" || body.starterTemplates === null) {
      errors.push("starterTemplates must be an object.");
    } else {
      dto.starterTemplates = body.starterTemplates;
    }
  }
  if (body.maxMarks !== undefined) {
    const mm = Number(body.maxMarks);
    if (!Number.isFinite(mm) || mm < 0) errors.push("maxMarks must be >= 0.");
    else dto.maxMarks = mm;
  }
  if (body.order !== undefined) {
    const ord = Number(body.order);
    if (!Number.isFinite(ord) || ord < 0) errors.push("order must be >= 0.");
    else dto.order = ord;
  }

  if (isUpdate && Object.keys(dto).length === 0) {
    errors.push("At least one updatable field must be provided.");
  }
  if (errors.length) throw new AppError("Validation failed", 400, errors);
  return dto;
}

function validateTestCasesDTO(body, forcedHidden = null) {
  const rawList = Array.isArray(body.testCases) ? body.testCases : [body];
  if (rawList.length === 0) {
    throw new AppError("At least one test case is required.", 400);
  }
  const errors = [];
  const normalized = rawList.map((tc, idx) => {
    if (!tc || typeof tc !== "object") {
      errors.push(`Test case at index ${idx} must be an object.`);
      return null;
    }
    if (tc.expectedOutput === undefined || tc.expectedOutput === null || String(tc.expectedOutput).trim().length === 0) {
      errors.push(`Test case #${idx + 1}: expectedOutput is required.`);
    }
    const weightage = tc.weightage !== undefined ? Number(tc.weightage) : 10;
    if (!Number.isFinite(weightage) || weightage < 0) {
      errors.push(`Test case #${idx + 1}: weightage must be >= 0.`);
    }

    let visibility;
    if (forcedHidden === true) {
      visibility = "hidden";
    } else if (forcedHidden === false) {
      visibility = tc.visibility === "visible" ? "visible" : "sample";
    } else {
      visibility = tc.visibility || (tc.isHidden ? "hidden" : "sample");
      if (!ALLOWED_VISIBILITIES.includes(visibility)) {
        errors.push(`Test case #${idx + 1}: visibility must be one of ${ALLOWED_VISIBILITIES.join(", ")}.`);
      }
    }

    const isHidden = visibility === "hidden";

    return {
      input: tc.input !== undefined && tc.input !== null ? String(tc.input) : "",
      expectedOutput: tc.expectedOutput !== undefined && tc.expectedOutput !== null ? String(tc.expectedOutput) : "",
      explanation: tc.explanation ? String(tc.explanation) : "",
      visibility,
      isHidden,
      weightage,
      timeLimitMs: tc.timeLimitMs !== undefined && tc.timeLimitMs !== null ? Number(tc.timeLimitMs) : null,
      order: tc.order !== undefined ? Number(tc.order) : idx,
    };
  });

  if (errors.length) throw new AppError("Validation failed", 400, errors);
  return normalized;
}

function isLeetCodeSolutionQuestion(question = null) {
  if (!question) return false;
  if (question.leetcodeMeta?.methodName) return true;
  const javaCode = question.starterTemplates?.java || "";
  const hasSolution = /\bclass\s+Solution\b/.test(javaCode);
  const hasMain = /\bpublic\s+static\s+void\s+main\s*\(/.test(javaCode);
  return hasSolution && !hasMain;
}

function validateJavaIOCompatibility(testCases = [], question = null) {
  const issues = [];
  const leetCodeStyle = isLeetCodeSolutionQuestion(question);
  testCases.forEach((tc, idx) => {
    const label = `${tc.visibility || (tc.isHidden ? "hidden" : "sample")} test case #${idx + 1}`;
    if (!tc.expectedOutput || !String(tc.expectedOutput).trim()) {
      issues.push(`${label} has an empty expectedOutput.`);
    }
    if (/[\u0000]/.test(String(tc.input || "")) || /[\u0000]/.test(String(tc.expectedOutput || ""))) {
      issues.push(`${label} contains null bytes incompatible with Java stdin/stdout.`);
    }
    if (!leetCodeStyle && /^\s*[a-zA-Z_]\w*\s*=\s*\[/m.test(String(tc.input || ""))) {
      issues.push(
        `${label} input looks like raw variable assignment (e.g. 'nums = [...]') instead of Java Scanner stdin format.`
      );
    }
  });
  return issues;
}

function validateQuestionReadyForExam(question, testCases = []) {
  const issues = [];
  if (!question) {
    return { valid: false, issues: ["Question not found."] };
  }
  if (question.isArchived) {
    issues.push(`Question '${question.title}' is archived and cannot be assigned to an examination.`);
  }
  if (!question.title || !question.title.trim()) {
    issues.push("Problem title is required.");
  }
  if (!question.problemStatement || !question.problemStatement.trim()) {
    issues.push("Problem description is required.");
  }
  if (!Number.isFinite(Number(question.maxMarks)) || Number(question.maxMarks) <= 0) {
    issues.push("Marks must be greater than 0.");
  }
  const javaStarter = question.starterTemplates?.java || "";
  if (!javaStarter.trim() || !/\bclass\s+[A-Za-z_]\w*/.test(javaStarter)) {
    issues.push("Java starter template must define a valid Java class (e.g. class Solution or public class Main).");
  }
  if (!Array.isArray(testCases) || testCases.length === 0) {
    issues.push("At least one test case is required before assigning to an examination.");
  } else {
    const hasVisible = testCases.some((tc) => !tc.isHidden && tc.visibility !== "hidden");
    if (!hasVisible) {
      issues.push("At least one sample/visible test case is required for candidate preview & Run Code.");
    }
    issues.push(...validateJavaIOCompatibility(testCases, question));
  }
  return { valid: issues.length === 0, issues };
}

function validateAssignDTO(body) {
  const candidateEmails = Array.isArray(body.candidateEmails) ? body.candidateEmails.map((e) => String(e).toLowerCase().trim()).filter(Boolean) : [];
  const registerIds = Array.isArray(body.registerIds) ? body.registerIds.map((r) => String(r).toUpperCase().trim()).filter(Boolean) : [];
  const batches = Array.isArray(body.batches) ? body.batches.map((b) => String(b).trim()).filter(Boolean) : [];

  if (candidateEmails.length === 0 && registerIds.length === 0 && batches.length === 0) {
    throw new AppError("Provide at least one of candidateEmails, registerIds, or batches.", 400);
  }
  return { candidateEmails, registerIds, batches };
}

function validateSettingsDTO(body) {
  const errors = [];
  const dto = {};

  if (body.allowedLanguages !== undefined) {
    if (!Array.isArray(body.allowedLanguages) || body.allowedLanguages.length === 0) {
      errors.push("allowedLanguages must be a non-empty array.");
    } else {
      const invalid = body.allowedLanguages.filter((l) => !ALLOWED_LANGUAGES.includes(l));
      if (invalid.length) errors.push(`Unsupported languages: ${invalid.join(", ")}.`);
      else dto.allowedLanguages = [...new Set(body.allowedLanguages)];
    }
  }
  if (body.defaultLanguage !== undefined) {
    if (!ALLOWED_LANGUAGES.includes(body.defaultLanguage)) {
      errors.push(`defaultLanguage must be one of: ${ALLOWED_LANGUAGES.join(", ")}.`);
    } else {
      dto.defaultLanguage = body.defaultLanguage;
    }
  }
  const boolFields = [
    "enableFullscreen",
    "requireFullscreenBeforeStart",
    "enableTabSwitchDetection",
    "disableClipboard",
    "enableDevToolsMonitoring",
    "enableCameraProctoring",
    "enableAiProctor",
    "showSampleDetails",
    "showHiddenPassCountOnly",
    "showScoresToCandidate",
    "autoSubmitOnTimeUp",
    "autoDisqualifyOnMaxViolations",
    "requireAdminSubmitApproval",
  ];
  boolFields.forEach((f) => {
    if (body[f] !== undefined) {
      if (typeof body[f] !== "boolean") errors.push(`${f} must be a boolean.`);
      else dto[f] = body[f];
    }
  });
  const numFields = [
    { key: "maxTabSwitches", min: 1, max: 50 },
    { key: "maxFullscreenExits", min: 1, max: 50 },
    { key: "violationThreshold", min: 1, max: 100 },
    { key: "maxRunAttemptsPerMinute", min: 1, max: 120 },
  ];
  numFields.forEach(({ key, min, max }) => {
    if (body[key] !== undefined) {
      const v = Number(body[key]);
      if (!Number.isFinite(v) || v < min || v > max) errors.push(`${key} must be between ${min} and ${max}.`);
      else dto[key] = v;
    }
  });

  if (body.thresholdAction !== undefined) {
    if (!ALLOWED_THRESHOLD_ACTIONS.includes(body.thresholdAction)) {
      errors.push(`thresholdAction must be one of: ${ALLOWED_THRESHOLD_ACTIONS.join(", ")}.`);
    } else {
      dto.thresholdAction = body.thresholdAction;
    }
  } else if (body.autoDisqualifyOnMaxViolations === true) {
    dto.thresholdAction = "disable_attempts";
  }

  if (body.clipboardRestrictions !== undefined) {
    if (typeof body.clipboardRestrictions !== "object" || body.clipboardRestrictions === null) {
      errors.push("clipboardRestrictions must be an object.");
    } else {
      const cr = {};
      ["disableCopyQuestion", "disablePasteExternal", "disableCutCode", "logRestrictedAttempts"].forEach((k) => {
        if (body.clipboardRestrictions[k] !== undefined) {
          if (typeof body.clipboardRestrictions[k] !== "boolean") {
            errors.push(`clipboardRestrictions.${k} must be a boolean.`);
          } else {
            cr[k] = body.clipboardRestrictions[k];
          }
        }
      });
      dto.clipboardRestrictions = cr;
    }
  }

  if (body.keyboardRestrictions !== undefined) {
    if (typeof body.keyboardRestrictions !== "object" || body.keyboardRestrictions === null) {
      errors.push("keyboardRestrictions must be an object.");
    } else {
      const kr = {};
      [
        "enabled",
        "blockCopyShortcut",
        "blockPasteShortcut",
        "blockCutShortcut",
        "blockSelectAll",
        "blockInspectShortcuts",
        "blockSavePrint",
      ].forEach((k) => {
        if (body.keyboardRestrictions[k] !== undefined) {
          if (typeof body.keyboardRestrictions[k] !== "boolean") {
            errors.push(`keyboardRestrictions.${k} must be a boolean.`);
          } else {
            kr[k] = body.keyboardRestrictions[k];
          }
        }
      });
      dto.keyboardRestrictions = kr;
    }
  }

  if (body.kioskMode !== undefined) {
    if (typeof body.kioskMode !== "object" || body.kioskMode === null) {
      errors.push("kioskMode must be an object.");
    } else {
      const km = {};
      ["allowSafeExamBrowser", "requireManagedKiosk"].forEach((k) => {
        if (body.kioskMode[k] !== undefined) {
          if (typeof body.kioskMode[k] !== "boolean") {
            errors.push(`kioskMode.${k} must be a boolean.`);
          } else {
            km[k] = body.kioskMode[k];
          }
        }
      });
      dto.kioskMode = km;
    }
  }

  if (body.maxSubmissionsPerQuestion !== undefined) {
    const v = Number(body.maxSubmissionsPerQuestion);
    if (!Number.isFinite(v) || v < 0 || v > 500) {
      errors.push("maxSubmissionsPerQuestion must be between 0 (unlimited) and 500.");
    } else {
      dto.maxSubmissionsPerQuestion = v;
    }
  }
  if (body.scoringMode !== undefined) {
    if (!["weighted", "partial_equal", "all_or_nothing"].includes(body.scoringMode)) {
      errors.push("scoringMode must be one of: weighted, partial_equal, all_or_nothing.");
    } else {
      dto.scoringMode = body.scoringMode;
    }
  }
  if (body.submissionAggregation !== undefined) {
    if (!["best", "last"].includes(body.submissionAggregation)) {
      errors.push("submissionAggregation must be one of: best, last.");
    } else {
      dto.submissionAggregation = body.submissionAggregation;
    }
  }
  if (body.outputComparison !== undefined) {
    if (typeof body.outputComparison !== "object" || body.outputComparison === null) {
      errors.push("outputComparison must be an object.");
    } else {
      const oc = {};
      if (body.outputComparison.mode !== undefined) {
        if (!["standard", "strict", "ignore_whitespace", "case_insensitive"].includes(body.outputComparison.mode)) {
          errors.push("outputComparison.mode must be standard, strict, ignore_whitespace, or case_insensitive.");
        } else {
          oc.mode = body.outputComparison.mode;
        }
      }
      ["ignoreTrailingSpaces", "ignoreTrailingNewlines", "normalizeCarriageReturn"].forEach((k) => {
        if (body.outputComparison[k] !== undefined) {
          if (typeof body.outputComparison[k] !== "boolean") errors.push(`outputComparison.${k} must be a boolean.`);
          else oc[k] = body.outputComparison[k];
        }
      });
      dto.outputComparison = oc;
    }
  }

  if (Object.keys(dto).length === 0) {
    errors.push("At least one setting field must be provided.");
  }
  if (errors.length) throw new AppError("Validation failed", 400, errors);
  return dto;
}

function validateSaveCodeDTO(body) {
  const errors = [];
  if (!body.questionId || !isValidObjectId(body.questionId)) {
    errors.push("Valid questionId is required.");
  }
  if (body.currentQuestionId !== undefined && body.currentQuestionId !== null && !isValidObjectId(body.currentQuestionId)) {
    errors.push("Invalid currentQuestionId format.");
  }
  if (!body.language || !ALLOWED_LANGUAGES.includes(body.language)) {
    errors.push(`language must be one of: ${ALLOWED_LANGUAGES.join(", ")}.`);
  }
  if (typeof body.sourceCode !== "string") {
    errors.push("sourceCode must be a string.");
  }
  if (body.sourceCode && body.sourceCode.length > 200000) {
    errors.push("sourceCode exceeds maximum allowed length (200KB).");
  }
  if (errors.length) throw new AppError("Validation failed", 400, errors);
  return {
    questionId: body.questionId,
    ...(body.currentQuestionId ? { currentQuestionId: body.currentQuestionId } : {}),
    language: body.language,
    sourceCode: body.sourceCode,
  };
}

function validateCreateSubmissionDTO(body) {
  const base = validateSaveCodeDTO(body);
  if (!base.sourceCode.trim()) {
    throw new AppError("sourceCode cannot be empty.", 400);
  }
  const submissionType = body.submissionType || "submit";
  if (!["run", "test", "submit"].includes(submissionType)) {
    throw new AppError("submissionType must be one of: run, test, submit.", 400);
  }
  return { ...base, submissionType };
}

function validateViolationDTO(body) {
  const errors = [];
  if (!body.violationType || !ALLOWED_VIOLATION_TYPES.includes(body.violationType)) {
    errors.push(`violationType must be one of: ${ALLOWED_VIOLATION_TYPES.join(", ")}.`);
  }
  if (body.severity !== undefined && !["low", "medium", "high"].includes(body.severity)) {
    errors.push("severity must be low, medium, or high.");
  }
  let parsedClientTs = null;
  if (body.clientTimestamp !== undefined && body.clientTimestamp !== null) {
    const dt = new Date(body.clientTimestamp);
    if (isNaN(dt.getTime())) errors.push("clientTimestamp must be a valid date.");
    else parsedClientTs = dt;
  }
  if (errors.length) throw new AppError("Validation failed", 400, errors);

  const env = body.environment && typeof body.environment === "object" ? body.environment : null;
  return {
    violationType: body.violationType,
    details: body.details ? String(body.details).slice(0, 500) : "",
    severity: body.severity || "medium",
    clientTimestamp: parsedClientTs,
    environment: env
      ? {
          isFullscreen: typeof env.isFullscreen === "boolean" ? env.isFullscreen : null,
          visibilityState: env.visibilityState ? String(env.visibilityState).slice(0, 32) : "",
          isKioskBrowser: Boolean(env.isKioskBrowser),
          kioskType: env.kioskType ? String(env.kioskType).slice(0, 64) : "",
          userAgent: env.userAgent ? String(env.userAgent).slice(0, 300) : "",
        }
      : {},
  };
}

function validateReviewViolationDTO(body) {
  const errors = [];
  if (!body.reviewStatus || !ALLOWED_REVIEW_STATUSES.includes(body.reviewStatus)) {
    errors.push(`reviewStatus must be one of: ${ALLOWED_REVIEW_STATUSES.join(", ")}.`);
  }
  if (errors.length) throw new AppError("Validation failed", 400, errors);
  return {
    reviewStatus: body.reviewStatus,
    reviewNotes: body.reviewNotes ? String(body.reviewNotes).slice(0, 1000) : "",
  };
}

function validateRunCodeDTO(body) {
  const errors = [];
  if (body.questionId !== undefined && !isValidObjectId(body.questionId)) {
    errors.push("Invalid questionId format.");
  }
  const language = body.language || "java";
  if (!ALLOWED_LANGUAGES.includes(language)) {
    errors.push(`language must be one of: ${ALLOWED_LANGUAGES.join(", ")}.`);
  }
  if (typeof body.sourceCode !== "string" || !body.sourceCode.trim()) {
    errors.push("sourceCode is required and cannot be empty.");
  } else if (body.sourceCode.length > 200000) {
    errors.push("sourceCode exceeds maximum allowed length (200KB).");
  }
  const stdin = body.stdin !== undefined && body.stdin !== null ? String(body.stdin) : "";
  if (stdin.length > 1048576) {
    errors.push("stdin exceeds maximum allowed length (1MB).");
  }
  if (errors.length) throw new AppError("Validation failed", 400, errors);
  return {
    questionId: body.questionId || null,
    language,
    sourceCode: body.sourceCode,
    stdin,
  };
}

module.exports = {
  ALLOWED_LANGUAGES,
  assertObjectId,
  validateCreateExamDTO,
  validateUpdateExamDTO,
  validateQuestionDTO,
  validateTestCasesDTO,
  validateAssignDTO,
  validateSettingsDTO,
  validateSaveCodeDTO,
  validateCreateSubmissionDTO,
  validateViolationDTO,
  validateReviewViolationDTO,
  validateRunCodeDTO,
  validateJavaIOCompatibility,
  validateQuestionReadyForExam,
};
