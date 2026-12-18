const interviewCandidateService = require("../../services/interview/interviewCandidateService");
const interviewEngineService = require("../../services/interview/interviewEngineService");
const interviewAnalyticsService = require("../../services/interview/interviewAnalyticsService");
const ttsService = require("../../services/interview/ttsService");
const sttService = require("../../services/interview/sttService");
const sessionRepo = require("../../repositories/interview/interviewSessionRepository");
const templateRepo = require("../../repositories/interview/interviewTemplateRepository");
const AppError = require("../../utils/AppError");
const {
  assertObjectId,
  validateTurnControlDTO,
  validateSubmitResponseDTO,
} = require("../../validators/interviewValidators");

function getTabSessionId(req) {
  return String(req.headers["x-exam-session-id"] || req.body?.tabSessionId || "").trim();
}

exports.listAssignedInterviews = async (req, res, next) => {
  try {
    const interviews = await interviewCandidateService.listAssignedTemplates(req.authUser);
    res.status(200).json({ success: true, count: interviews.length, interviews });
  } catch (err) {
    next(err);
  }
};

exports.getInterviewDetails = async (req, res, next) => {
  try {
    assertObjectId(req.params.templateId, "templateId");
    const data = await interviewCandidateService.getCandidateSafeTemplateDetails(
      req.params.templateId,
      req.authUser
    );
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.joinByCode = async (req, res, next) => {
  try {
    const data = await interviewEngineService.joinByCode(req.body?.interviewCode, req.authUser);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.getEligibility = async (req, res, next) => {
  try {
    assertObjectId(req.params.templateId, "templateId");
    const data = await interviewEngineService.getEligibilityAndInstructions(
      req.params.templateId,
      req.authUser
    );
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.startSession = async (req, res, next) => {
  try {
    assertObjectId(req.params.templateId, "templateId");
    const data = await interviewEngineService.startOrResumeSession(
      req.params.templateId,
      req.authUser,
      {
        tabSessionId: getTabSessionId(req),
        forceTakeover: Boolean(req.body?.forceTakeover),
      }
    );
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.getSessionState = async (req, res, next) => {
  try {
    assertObjectId(req.params.sessionId, "sessionId");
    const data = await interviewEngineService.getSessionState(
      req.params.sessionId,
      req.authUser,
      getTabSessionId(req)
    );
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.turnControl = async (req, res, next) => {
  try {
    assertObjectId(req.params.sessionId, "sessionId");
    const dto = validateTurnControlDTO(req.body);
    const data = await interviewEngineService.handleTurnControl(
      req.params.sessionId,
      req.authUser,
      { ...dto, tabSessionId: getTabSessionId(req) }
    );
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.submitResponse = async (req, res, next) => {
  try {
    assertObjectId(req.params.sessionId, "sessionId");
    const dto = validateSubmitResponseDTO(req.body);
    const idempotencyKey = String(
      req.headers["x-idempotency-key"] || req.body?.idempotencyKey || ""
    ).trim();

    const data = await interviewEngineService.submitAnswerAndAdvance(
      req.params.sessionId,
      req.authUser,
      {
        ...dto,
        idempotencyKey,
        tabSessionId: getTabSessionId(req),
      }
    );
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.heartbeat = async (req, res, next) => {
  try {
    assertObjectId(req.params.sessionId, "sessionId");
    const data = await interviewEngineService.heartbeat(
      req.params.sessionId,
      req.authUser,
      getTabSessionId(req)
    );
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.finishSession = async (req, res, next) => {
  try {
    assertObjectId(req.params.sessionId, "sessionId");
    const data = await interviewEngineService.finishSession(req.params.sessionId, req.authUser, {
      reason: req.body?.reason || "completed",
      terminationReason: req.body?.terminationReason || "",
      terminatedBy: req.body?.terminatedBy || "",
      tabSwitchCount: req.body?.tabSwitchCount,
      fullScreenExitCount: req.body?.fullScreenExitCount,
      tabSessionId: getTabSessionId(req),
    });
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.getSessionReport = async (req, res, next) => {
  try {
    assertObjectId(req.params.sessionId, "sessionId");
    const report = await interviewEngineService.getCandidateReport(req.params.sessionId, req.authUser);
    res.status(200).json({ success: true, report });
  } catch (err) {
    next(err);
  }
};

exports.downloadSessionReportPdf = async (req, res, next) => {
  try {
    assertObjectId(req.params.sessionId, "sessionId");
    const { pdfBuffer, fileName } = await interviewAnalyticsService.buildPdfForSession(
      req.params.sessionId,
      req.authUser
    );
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    res.setHeader("Content-Length", pdfBuffer.length);
    res.status(200).send(pdfBuffer);
  } catch (err) {
    next(err);
  }
};

exports.listCandidateReports = async (req, res, next) => {
  try {
    const reports = await interviewEngineService.listCandidateReports(req.authUser);
    res.status(200).json({ success: true, count: reports.length, reports });
  } catch (err) {
    next(err);
  }
};

exports.speakSessionTurn = async (req, res, next) => {
  try {
    assertObjectId(req.params.sessionId, "sessionId");
    const session = await sessionRepo.findById(req.params.sessionId);
    interviewEngineService.assertSessionOwnership(session, req.authUser);

    const template = await templateRepo.findById(session.templateId);
    const requestedText = typeof req.body?.text === "string" ? req.body.text.trim() : "";

    let textToSpeak = session.lastInterviewerMessage?.text || "";
    if (requestedText) {
      // Strictly ensure requestedText matches an authorized interviewer prompt in this session
      const allowedTexts = new Set(
        [
          session.lastInterviewerMessage?.text,
          ...(session.conversationTurns || [])
            .filter((t) => t.speaker === "interviewer")
            .map((t) => t.text),
        ]
          .filter(Boolean)
          .map((t) => t.trim())
      );
      if (!allowedTexts.has(requestedText)) {
        throw new AppError("Requested audio text is not an active interviewer prompt for this session.", 403);
      }
      textToSpeak = requestedText;
    }

    const accent = req.body?.accent || (template?.allowedLanguage?.toLowerCase().includes("us") ? "en-US" : "en-IN");
    const audio = await ttsService.synthesizeSpeech({ text: textToSpeak, accent });

    res.setHeader("Content-Type", audio.mimeType);
    res.setHeader("Content-Length", audio.buffer.length);
    res.setHeader("X-TTS-Provider", audio.provider);
    res.setHeader("X-TTS-Voice", audio.voice);
    res.setHeader("X-TTS-Cached", String(audio.cached));
    res.setHeader("Access-Control-Expose-Headers", "X-TTS-Provider,X-TTS-Voice,X-TTS-Cached");
    res.status(200).send(audio.buffer);
  } catch (err) {
    next(err);
  }
};

exports.transcribeAudioResponse = async (req, res, next) => {
  try {
    assertObjectId(req.params.sessionId, "sessionId");
    const session = await sessionRepo.findById(req.params.sessionId);
    interviewEngineService.assertSessionOwnership(session, req.authUser);

    if (session.conversationState === "COMPLETED") {
      throw new AppError("Interview session is already completed.", 409);
    }
    // Critical anti-self-capture guard: never process interviewer audio as student speech
    if (session.conversationState === "INTERVIEWER_SPEAKING") {
      throw new AppError(
        "Microphone capture is blocked while Saru (AI interviewer) is speaking.",
        409
      );
    }

    if (!req.file || !req.file.buffer) {
      throw new AppError("No audio file received for transcription.", 400);
    }

    const template = await templateRepo.findById(session.templateId);
    const result = await sttService.transcribeAudio({
      buffer: req.file.buffer,
      mimeType: req.file.mimetype || req.body?.mimeType || "audio/webm",
      language: template?.allowedLanguage || "English",
      clientTranscript: req.body?.clientTranscript || "",
      sessionId: session._id.toString(),
      retentionPolicy: template?.audioRetentionPolicy || "delete_after_transcription",
    });

    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
};

exports.speakInstructions = async (req, res, next) => {
  try {
    assertObjectId(req.params.templateId, "templateId");
    const eligibility = await interviewEngineService.getEligibilityAndInstructions(
      req.params.templateId,
      req.authUser
    );
    const iv = eligibility.interview;
    const textToSpeak = `Hello! I am Saru, your AI interviewer. Welcome to the ${iv.title} interview. You have ${iv.totalDurationMinutes} minutes to answer ${iv.numberOfQuestions} questions. ${
      iv.instructions || "Please listen carefully to each question and respond clearly."
    }`;

    const accent = req.body?.accent || "en-IN";
    const audio = await ttsService.synthesizeSpeech({ text: textToSpeak, accent });

    res.setHeader("Content-Type", audio.mimeType);
    res.setHeader("Content-Length", audio.buffer.length);
    res.setHeader("X-TTS-Provider", audio.provider);
    res.setHeader("X-TTS-Voice", audio.voice);
    res.setHeader("X-TTS-Cached", String(audio.cached));
    res.setHeader("Access-Control-Expose-Headers", "X-TTS-Provider,X-TTS-Voice,X-TTS-Cached");
    res.status(200).send(audio.buffer);
  } catch (err) {
    next(err);
  }
};

exports.transcribeAudioResponse = async (req, res, next) => {
  try {
    assertObjectId(req.params.sessionId, "sessionId");
    const session = await sessionRepo.findById(req.params.sessionId);
    interviewEngineService.assertSessionOwnership(session, req.authUser);

    if (session.conversationState === "COMPLETED") {
      throw new AppError("Interview session is already completed.", 409);
    }
    // Critical anti-self-capture guard: never process interviewer audio as student speech
    if (session.conversationState === "INTERVIEWER_SPEAKING") {
      throw new AppError(
        "Microphone capture is blocked while Saru (AI interviewer) is speaking.",
        409
      );
    }

    if (!req.file || !req.file.buffer) {
      throw new AppError("No audio file received for transcription.", 400);
    }

    const template = await templateRepo.findById(session.templateId);
    const result = await sttService.transcribeAudio({
      buffer: req.file.buffer,
      mimeType: req.file.mimetype || req.body?.mimeType || "audio/webm",
      language: template?.allowedLanguage || "English",
      clientTranscript: req.body?.clientTranscript || "",
      sessionId: session._id.toString(),
      retentionPolicy: template?.audioRetentionPolicy || "delete_after_transcription",
    });

    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
};
