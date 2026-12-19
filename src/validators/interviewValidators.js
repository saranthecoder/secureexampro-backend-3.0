const mongoose = require("mongoose");
const AppError = require("../utils/AppError");

const ALLOWED_QUESTION_DIFFICULTIES = ["Easy", "Medium", "Hard"];
const ALLOWED_TEMPLATE_DIFFICULTIES = ["Easy", "Medium", "Hard", "Mixed"];
const ALLOWED_SEQUENCE_MODES = ["fixed", "predefined_groups"];
const ALLOWED_TEMPLATE_STATUSES = ["draft", "published", "archived"];
const ALLOWED_FOLLOWUP_TRIGGERS = ["always", "on_partial", "on_shallow_explanation"];

function assertObjectId(id, label = "ID") {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(`Invalid ${label} format.`, 400);
  }
}

function normalizeStringList(items) {
  if (!Array.isArray(items)) return [];
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const clean = String(item || "").trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  }
  return out;
}

function validateCategoryDTO(body = {}) {
  const name = String(body.name || "").trim();
  if (name.length < 2 || name.length > 80) {
    throw new AppError("Category name must be between 2 and 80 characters.", 400);
  }
  return {
    name,
    description: String(body.description || "").trim().slice(0, 300),
  };
}

function validateEvaluationCriteria(raw = {}) {
  const defaults = {
    conceptualCorrectness: { weight: 30, guidance: "Core understanding of the fundamental principle." },
    technicalAccuracy: { weight: 30, guidance: "Accurate terminology, behavior, and technical details." },
    explanationClarity: { weight: 20, guidance: "Structured, coherent verbal explanation." },
    completeness: { weight: 20, guidance: "Covers expected concepts, edge cases, or practical examples." },
  };

  const keys = Object.keys(defaults);
  const criteria = {};
  let totalWeight = 0;

  for (const key of keys) {
    const item = raw[key] || {};
    const weight =
      item.weight !== undefined && item.weight !== null && item.weight !== ""
        ? Number(item.weight)
        : defaults[key].weight;

    if (!Number.isFinite(weight) || weight < 0 || weight > 100) {
      throw new AppError(`Invalid evaluation criteria weight for '${key}'.`, 400);
    }
    totalWeight += weight;
    criteria[key] = {
      weight,
      guidance: String(item.guidance ?? defaults[key].guidance).trim(),
    };
  }

  if (Math.round(totalWeight) !== 100) {
    throw new AppError(
      `Evaluation criteria weights must sum to 100% (currently ${totalWeight}%).`,
      400
    );
  }

  return criteria;
}

function validateQuestionWithRubricDTO(body = {}, { isUpdate = false } = {}) {
  const errors = [];

  if (!isUpdate || body.title !== undefined) {
    if (!body.title || typeof body.title !== "string" || !body.title.trim()) {
      errors.push("Question title is required.");
    }
  }
  if (!isUpdate || body.questionDescription !== undefined) {
    if (!body.questionDescription || typeof body.questionDescription !== "string" || !body.questionDescription.trim()) {
      errors.push("Question description (spoken question text) is required.");
    }
  }
  if (!isUpdate || body.category !== undefined) {
    if (!body.category || typeof body.category !== "string" || !body.category.trim()) {
      errors.push("Interview category is required.");
    }
  }
  if (body.difficulty !== undefined && !ALLOWED_QUESTION_DIFFICULTIES.includes(body.difficulty)) {
    errors.push(`difficulty must be one of: ${ALLOWED_QUESTION_DIFFICULTIES.join(", ")}.`);
  }

  let maxMarks;
  if (!isUpdate || body.maxMarks !== undefined) {
    maxMarks = Number(body.maxMarks ?? 10);
    if (!Number.isFinite(maxMarks) || maxMarks < 1 || maxMarks > 1000) {
      errors.push("maxMarks must be between 1 and 1000.");
    }
  }

  let expectedAnswerDurationSeconds;
  if (!isUpdate || body.expectedAnswerDurationSeconds !== undefined) {
    expectedAnswerDurationSeconds = Number(body.expectedAnswerDurationSeconds ?? 90);
    if (!Number.isFinite(expectedAnswerDurationSeconds) || expectedAnswerDurationSeconds < 15 || expectedAnswerDurationSeconds > 600) {
      errors.push("expectedAnswerDurationSeconds must be between 15 and 600 seconds.");
    }
  }

  const rubricInput = body.rubric || {};
  if (!isUpdate || rubricInput.referenceAnswer !== undefined || body.referenceAnswer !== undefined) {
    const refAns = rubricInput.referenceAnswer ?? body.referenceAnswer;
    if (!refAns || typeof refAns !== "string" || !refAns.trim()) {
      errors.push("Reference answer is required in the answer rubric.");
    }
  }

  if (errors.length > 0) {
    throw new AppError("Question validation failed.", 400, errors);
  }

  let followUpQuestion;
  if (!isUpdate || body.followUpQuestion !== undefined) {
    const fu = body.followUpQuestion || {};
    const enabled = Boolean(fu.enabled);
    const prompt = String(fu.prompt || "").trim();
    if (enabled && !prompt) {
      throw new AppError("Follow-up question prompt is required when follow-up is enabled.", 400);
    }
    const triggerCondition = ALLOWED_FOLLOWUP_TRIGGERS.includes(fu.triggerCondition)
      ? fu.triggerCondition
      : "on_partial";
    followUpQuestion = { enabled, prompt, triggerCondition };
  }

  const rawConcepts = rubricInput.keyConcepts ?? body.keyConcepts;
  let keyConcepts;
  if (!isUpdate || rawConcepts !== undefined) {
    keyConcepts = (Array.isArray(rawConcepts) ? rawConcepts : [])
      .map((c) => {
        if (typeof c === "string") {
          const clean = c.trim();
          return clean ? { concept: clean, description: "", weight: 2, required: true } : null;
        }
        const concept = String(c?.concept || "").trim();
        if (!concept) return null;
        const w = Number(c?.weight ?? 2);
        return {
          concept,
          description: String(c?.description || "").trim(),
          weight: Number.isFinite(w) && w >= 1 && w <= 10 ? w : 2,
          required: c?.required !== false,
        };
      })
      .filter(Boolean);

    if (!isUpdate && keyConcepts.length === 0) {
      throw new AppError("At least one key concept is required so evaluation goes beyond keyword matching.", 400);
    }
  }

  const rawKeywords = rubricInput.expectedKeywords ?? body.expectedKeywords;
  const expectedKeywords = rawKeywords !== undefined ? normalizeStringList(rawKeywords) : undefined;

  let evaluationCriteria;
  if (!isUpdate || rubricInput.evaluationCriteria !== undefined) {
    evaluationCriteria = validateEvaluationCriteria(rubricInput.evaluationCriteria || {});
  }

  const questionFields = {};
  if (body.title !== undefined) questionFields.title = body.title.trim();
  if (body.questionDescription !== undefined) questionFields.questionDescription = body.questionDescription.trim();
  if (body.category !== undefined) questionFields.category = body.category.trim();
  if (body.difficulty !== undefined) questionFields.difficulty = body.difficulty;
  else if (!isUpdate) questionFields.difficulty = "Medium";
  if (body.groupTag !== undefined) questionFields.groupTag = String(body.groupTag || "Core").trim() || "Core";
  else if (!isUpdate) questionFields.groupTag = "Core";
  if (maxMarks !== undefined) questionFields.maxMarks = maxMarks;
  if (expectedAnswerDurationSeconds !== undefined) questionFields.expectedAnswerDurationSeconds = expectedAnswerDurationSeconds;
  if (followUpQuestion !== undefined) questionFields.followUpQuestion = followUpQuestion;

  const rubricFields = {};
  const refAnsVal = rubricInput.referenceAnswer ?? body.referenceAnswer;
  if (refAnsVal !== undefined) rubricFields.referenceAnswer = String(refAnsVal).trim();
  if (expectedKeywords !== undefined) rubricFields.expectedKeywords = expectedKeywords;
  else if (!isUpdate) rubricFields.expectedKeywords = [];
  if (keyConcepts !== undefined) rubricFields.keyConcepts = keyConcepts;
  if (evaluationCriteria !== undefined) rubricFields.evaluationCriteria = evaluationCriteria;
  if (rubricInput.semanticEvaluationNotes !== undefined) {
    rubricFields.semanticEvaluationNotes = String(rubricInput.semanticEvaluationNotes || "").trim();
  }
  if (!isUpdate) {
    rubricFields.evaluationMode =
      rubricInput.evaluationMode === "hybrid_concept_rubric" ? "hybrid_concept_rubric" : "semantic_rubric";
  }

  return { questionFields, rubricFields };
}

function validateSequenceList(sequence) {
  if (!Array.isArray(sequence)) return [];
  const normalized = [];
  sequence.forEach((item, idx) => {
    const qId = item?.questionId?._id || item?.questionId;
    if (!qId || !mongoose.Types.ObjectId.isValid(qId)) {
      throw new AppError(`Invalid questionId in questionSequence at position ${idx + 1}.`, 400);
    }
    const order = idx + 1;
    const marksOverride =
      item.marksOverride !== undefined && item.marksOverride !== null && item.marksOverride !== ""
        ? Number(item.marksOverride)
        : null;
    if (marksOverride !== null && (!Number.isFinite(marksOverride) || marksOverride < 1 || marksOverride > 1000)) {
      throw new AppError("marksOverride must be between 1 and 1000.", 400);
    }
    normalized.push({
      questionId: new mongoose.Types.ObjectId(qId),
      order,
      groupName: String(item.groupName || "Core").trim() || "Core",
      enableFollowUp: Boolean(item.enableFollowUp),
      marksOverride,
    });
  });
  return normalized;
}

function validateCreateTemplateDTO(body = {}) {
  const errors = [];

  if (!body.title || typeof body.title !== "string" || !body.title.trim()) {
    errors.push("Interview title is required.");
  }
  const code = String(body.interviewCode || "").trim().toUpperCase();
  if (!/^[A-Z0-9_-]{2,32}$/.test(code)) {
    errors.push("interviewCode is required (2-32 alphanumeric, underscore, or hyphen characters).");
  }
  if (!body.category || typeof body.category !== "string" || !body.category.trim()) {
    errors.push("Interview category is required.");
  }

  const totalDurationMinutes = Number(body.totalDurationMinutes ?? 5);
  if (!Number.isFinite(totalDurationMinutes) || totalDurationMinutes < 1 || totalDurationMinutes > 300) {
    errors.push("totalDurationMinutes must be between 1 and 300.");
  }

  const numberOfQuestions = Number(body.numberOfQuestions ?? 5);
  if (!Number.isFinite(numberOfQuestions) || numberOfQuestions < 1 || numberOfQuestions > 50) {
    errors.push("numberOfQuestions must be between 1 and 50.");
  }

  const difficultyLevel = body.difficultyLevel || "Medium";
  if (!ALLOWED_TEMPLATE_DIFFICULTIES.includes(difficultyLevel)) {
    errors.push(`difficultyLevel must be one of: ${ALLOWED_TEMPLATE_DIFFICULTIES.join(", ")}.`);
  }

  const allowedLanguage = String(body.allowedLanguage || "English").trim() || "English";
  const allowedLanguages = normalizeStringList(
    Array.isArray(body.allowedLanguages) && body.allowedLanguages.length > 0
      ? body.allowedLanguages
      : [allowedLanguage]
  );

  const totalMarks = Number(body.totalMarks ?? 50);
  const passingMarks = Number(body.passingMarks ?? 25);
  if (!Number.isFinite(totalMarks) || totalMarks < 1) {
    errors.push("totalMarks must be >= 1.");
  }
  if (!Number.isFinite(passingMarks) || passingMarks < 0 || passingMarks > totalMarks) {
    errors.push("passingMarks must be between 0 and totalMarks.");
  }

  const maxAnswerDurationSeconds = Number(body.maxAnswerDurationSeconds ?? 120);
  if (!Number.isFinite(maxAnswerDurationSeconds) || maxAnswerDurationSeconds < 15 || maxAnswerDurationSeconds > 600) {
    errors.push("maxAnswerDurationSeconds must be between 15 and 600.");
  }

  const silenceTimeoutSeconds = Number(body.silenceTimeoutSeconds ?? 10);
  if (!Number.isFinite(silenceTimeoutSeconds) || silenceTimeoutSeconds < 3 || silenceTimeoutSeconds > 60) {
    errors.push("silenceTimeoutSeconds must be between 3 and 60.");
  }

  const audioRetentionPolicy =
    body.audioRetentionPolicy === "retain_for_review" ? "retain_for_review" : "delete_after_transcription";

  const sequenceMode = body.sequenceMode || "fixed";
  if (!ALLOWED_SEQUENCE_MODES.includes(sequenceMode)) {
    errors.push(`sequenceMode must be one of: ${ALLOWED_SEQUENCE_MODES.join(", ")}.`);
  }

  const status = body.status || "published";
  if (!ALLOWED_TEMPLATE_STATUSES.includes(status)) {
    errors.push(`status must be one of: ${ALLOWED_TEMPLATE_STATUSES.join(", ")}.`);
  }

  let availableFrom = null;
  let deadline = null;
  if (body.availableFrom) {
    availableFrom = new Date(body.availableFrom);
    if (isNaN(availableFrom.getTime())) errors.push("Invalid availableFrom date.");
  }
  if (body.deadline) {
    deadline = new Date(body.deadline);
    if (isNaN(deadline.getTime())) errors.push("Invalid deadline date.");
  }
  if (availableFrom && deadline && deadline <= availableFrom) {
    errors.push("deadline must be after availableFrom.");
  }

  const allowedAttempts = Number(body.allowedAttempts ?? 1);
  if (!Number.isFinite(allowedAttempts) || allowedAttempts < 1 || allowedAttempts > 10) {
    errors.push("allowedAttempts must be between 1 and 10.");
  }

  if (errors.length > 0) {
    throw new AppError("Interview template validation failed.", 400, errors);
  }

  const questionSequence = validateSequenceList(body.questionSequence || []);

  return {
    title: body.title.trim(),
    interviewCode: code,
    description: String(body.description || "").trim(),
    category: body.category.trim(),
    totalDurationMinutes,
    numberOfQuestions,
    difficultyLevel,
    allowedLanguage,
    allowedLanguages,
    totalMarks,
    passingMarks,
    sequenceMode,
    questionSequence,
    allowFollowUpQuestions: Boolean(body.allowFollowUpQuestions),
    allowQuestionSkip: Boolean(body.allowQuestionSkip),
    maxAnswerDurationSeconds,
    silenceTimeoutSeconds,
    audioRetentionPolicy,
    instructions: String(body.instructions || "").trim(),
    availableFrom,
    deadline,
    allowedAttempts,
    isEnabled: body.isEnabled !== undefined ? Boolean(body.isEnabled) : true,
    allowCodeJoin: body.allowCodeJoin !== undefined ? Boolean(body.allowCodeJoin) : true,
    isResultReleased: body.isResultReleased !== undefined ? Boolean(body.isResultReleased) : false,
    status,
  };
}

function validateUpdateTemplateDTO(body = {}) {
  const out = {};
  if (body.title !== undefined) {
    if (!String(body.title).trim()) throw new AppError("Interview title cannot be empty.", 400);
    out.title = String(body.title).trim();
  }
  if (body.description !== undefined) out.description = String(body.description || "").trim();
  if (body.category !== undefined) {
    if (!String(body.category).trim()) throw new AppError("Category cannot be empty.", 400);
    out.category = String(body.category).trim();
  }
  if (body.totalDurationMinutes !== undefined) {
    const val = Number(body.totalDurationMinutes);
    if (!Number.isFinite(val) || val < 1 || val > 300) throw new AppError("totalDurationMinutes must be 1-300.", 400);
    out.totalDurationMinutes = val;
  }
  if (body.numberOfQuestions !== undefined) {
    const val = Number(body.numberOfQuestions);
    if (!Number.isFinite(val) || val < 1 || val > 50) throw new AppError("numberOfQuestions must be 1-50.", 400);
    out.numberOfQuestions = val;
  }
  if (body.difficultyLevel !== undefined) {
    if (!ALLOWED_TEMPLATE_DIFFICULTIES.includes(body.difficultyLevel)) {
      throw new AppError(`Invalid difficultyLevel.`, 400);
    }
    out.difficultyLevel = body.difficultyLevel;
  }
  if (body.allowedLanguage !== undefined) {
    out.allowedLanguage = String(body.allowedLanguage).trim() || "English";
    out.allowedLanguages = normalizeStringList(
      Array.isArray(body.allowedLanguages) ? body.allowedLanguages : [out.allowedLanguage]
    );
  } else if (body.allowedLanguages !== undefined) {
    out.allowedLanguages = normalizeStringList(body.allowedLanguages);
  }
  if (body.totalMarks !== undefined) {
    const val = Number(body.totalMarks);
    if (!Number.isFinite(val) || val < 1) throw new AppError("totalMarks must be >= 1.", 400);
    out.totalMarks = val;
  }
  if (body.passingMarks !== undefined) {
    const val = Number(body.passingMarks);
    if (!Number.isFinite(val) || val < 0) throw new AppError("passingMarks must be >= 0.", 400);
    out.passingMarks = val;
  }
  if (body.sequenceMode !== undefined) {
    if (!ALLOWED_SEQUENCE_MODES.includes(body.sequenceMode)) throw new AppError("Invalid sequenceMode.", 400);
    out.sequenceMode = body.sequenceMode;
  }
  if (body.questionSequence !== undefined) {
    out.questionSequence = validateSequenceList(body.questionSequence);
  }
  if (body.allowFollowUpQuestions !== undefined) out.allowFollowUpQuestions = Boolean(body.allowFollowUpQuestions);
  if (body.allowQuestionSkip !== undefined) out.allowQuestionSkip = Boolean(body.allowQuestionSkip);
  if (body.maxAnswerDurationSeconds !== undefined) {
    const val = Number(body.maxAnswerDurationSeconds);
    if (!Number.isFinite(val) || val < 15 || val > 600) throw new AppError("maxAnswerDurationSeconds must be 15-600.", 400);
    out.maxAnswerDurationSeconds = val;
  }
  if (body.silenceTimeoutSeconds !== undefined) {
    const val = Number(body.silenceTimeoutSeconds);
    if (!Number.isFinite(val) || val < 3 || val > 60) throw new AppError("silenceTimeoutSeconds must be 3-60.", 400);
    out.silenceTimeoutSeconds = val;
  }
  if (body.audioRetentionPolicy !== undefined) {
    out.audioRetentionPolicy =
      body.audioRetentionPolicy === "retain_for_review" ? "retain_for_review" : "delete_after_transcription";
  }
  if (body.instructions !== undefined) out.instructions = String(body.instructions || "").trim();
  if (body.isResultReleased !== undefined) {
    out.isResultReleased = Boolean(body.isResultReleased);
    out.resultReleasedAt = out.isResultReleased ? new Date() : null;
  }
  if (body.availableFrom !== undefined) {
    if (!body.availableFrom) out.availableFrom = null;
    else {
      const d = new Date(body.availableFrom);
      if (isNaN(d.getTime())) throw new AppError("Invalid availableFrom date.", 400);
      out.availableFrom = d;
    }
  }
  if (body.deadline !== undefined) {
    if (!body.deadline) out.deadline = null;
    else {
      const d = new Date(body.deadline);
      if (isNaN(d.getTime())) throw new AppError("Invalid deadline date.", 400);
      out.deadline = d;
    }
  }
  if (body.allowedAttempts !== undefined) {
    const val = Number(body.allowedAttempts);
    if (!Number.isFinite(val) || val < 1 || val > 10) throw new AppError("allowedAttempts must be 1-10.", 400);
    out.allowedAttempts = val;
  }
  if (body.isEnabled !== undefined) out.isEnabled = Boolean(body.isEnabled);
  if (body.allowCodeJoin !== undefined) out.allowCodeJoin = Boolean(body.allowCodeJoin);
  if (body.status !== undefined) {
    if (!ALLOWED_TEMPLATE_STATUSES.includes(body.status)) throw new AppError("Invalid template status.", 400);
    out.status = body.status;
  }
  return out;
}

function validateAssignInterviewDTO(body = {}) {
  const out = {};
  if (body.assignedCandidates !== undefined) {
    out.assignedCandidates = normalizeStringList(body.assignedCandidates).map((e) => e.toLowerCase());
  }
  if (body.assignedRegisterIds !== undefined) {
    out.assignedRegisterIds = normalizeStringList(body.assignedRegisterIds).map((r) => r.toUpperCase());
  }
  if (body.assignedBatches !== undefined) {
    out.assignedBatches = normalizeStringList(body.assignedBatches);
  }
  if (body.availableFrom !== undefined) {
    if (!body.availableFrom) out.availableFrom = null;
    else {
      const d = new Date(body.availableFrom);
      if (isNaN(d.getTime())) throw new AppError("Invalid availableFrom date.", 400);
      out.availableFrom = d;
    }
  }
  if (body.deadline !== undefined) {
    if (!body.deadline) out.deadline = null;
    else {
      const d = new Date(body.deadline);
      if (isNaN(d.getTime())) throw new AppError("Invalid deadline date.", 400);
      out.deadline = d;
    }
  }
  if (body.allowedAttempts !== undefined) {
    const val = Number(body.allowedAttempts);
    if (!Number.isFinite(val) || val < 1 || val > 10) {
      throw new AppError("allowedAttempts must be between 1 and 10.", 400);
    }
    out.allowedAttempts = val;
  }
  if (body.isEnabled !== undefined) out.isEnabled = Boolean(body.isEnabled);
  if (body.allowCodeJoin !== undefined) out.allowCodeJoin = Boolean(body.allowCodeJoin);
  return out;
}

function validateTurnControlDTO(body = {}) {
  const allowedActions = [
    "begin_questions",
    "prompt_delivered",
    "start_speaking",
    "cancel_speaking",
    "nudge_silence",
    "pause",
    "interrupt",
    "resume",
    "advance_attempt_guard",
  ];
  const action = String(body.action || "").trim();
  if (!allowedActions.includes(action)) {
    throw new AppError(`Invalid turn control action '${action}'.`, 400);
  }
  return {
    action,
    targetState: body.targetState ? String(body.targetState).trim() : "",
    reason: body.reason ? String(body.reason).trim().slice(0, 300) : "",
  };
}

function validateSubmitResponseDTO(body = {}) {
  const allowedSources = ["text", "browser_stt", "whisper", "deepgram", "manual_retry"];
  const sttSource = allowedSources.includes(body.sttSource) ? body.sttSource : "text";
  const audioDurationSeconds = Number(body.audioDurationSeconds || 0);
  const sttConfidence =
    body.sttConfidence !== undefined && body.sttConfidence !== null && body.sttConfidence !== ""
      ? Number(body.sttConfidence)
      : null;
  return {
    transcript: typeof body.transcript === "string" ? body.transcript : String(body.transcript || ""),
    audioDurationSeconds: Number.isFinite(audioDurationSeconds) && audioDurationSeconds >= 0 ? audioDurationSeconds : 0,
    audioStorageKey: typeof body.audioStorageKey === "string" ? body.audioStorageKey.trim() : "",
    audioMimeType: typeof body.audioMimeType === "string" ? body.audioMimeType.trim() : "",
    sttConfidence: Number.isFinite(sttConfidence) ? sttConfidence : null,
    noiseDetected: Boolean(body.noiseDetected),
    sttSource,
    allowSkipIfEmpty: Boolean(body.allowSkipIfEmpty),
  };
}

module.exports = {
  assertObjectId,
  validateCategoryDTO,
  validateQuestionWithRubricDTO,
  validateCreateTemplateDTO,
  validateUpdateTemplateDTO,
  validateAssignInterviewDTO,
  validateTurnControlDTO,
  validateSubmitResponseDTO,
};
