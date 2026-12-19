const fs = require("fs");
const interviewAdminService = require("../../services/interview/interviewAdminService");
const interviewAnalyticsService = require("../../services/interview/interviewAnalyticsService");
const ttsService = require("../../services/interview/ttsService");
const sttService = require("../../services/interview/sttService");
const InterviewResponse = require("../../models/interview/InterviewResponse");
const AppError = require("../../utils/AppError");
const {
  assertObjectId,
  validateCategoryDTO,
  validateQuestionWithRubricDTO,
  validateCreateTemplateDTO,
  validateUpdateTemplateDTO,
  validateAssignInterviewDTO,
} = require("../../validators/interviewValidators");

// ==================== CATEGORIES ====================

exports.listCategories = async (req, res, next) => {
  try {
    const categories = await interviewAdminService.listCategories();
    res.status(200).json({ success: true, count: categories.length, categories });
  } catch (err) {
    next(err);
  }
};

exports.createCategory = async (req, res, next) => {
  try {
    const dto = validateCategoryDTO(req.body);
    const category = await interviewAdminService.createCategory(dto, req.authUser);
    res.status(201).json({ success: true, category });
  } catch (err) {
    next(err);
  }
};

exports.deleteCategory = async (req, res, next) => {
  try {
    assertObjectId(req.params.categoryId, "categoryId");
    const result = await interviewAdminService.deleteCustomCategory(req.params.categoryId, req.authUser);
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
};

// ==================== QUESTION BANK & RUBRICS ====================

exports.createQuestion = async (req, res, next) => {
  try {
    const validated = validateQuestionWithRubricDTO(req.body, { isUpdate: false });
    const data = await interviewAdminService.createQuestion(validated, req.authUser);
    res.status(201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.listQuestions = async (req, res, next) => {
  try {
    const questions = await interviewAdminService.listQuestions(req.query, req.authUser);
    res.status(200).json({ success: true, count: questions.length, questions });
  } catch (err) {
    next(err);
  }
};

exports.getQuestionPreview = async (req, res, next) => {
  try {
    assertObjectId(req.params.questionId, "questionId");
    const data = await interviewAdminService.getQuestionPreview(req.params.questionId, req.authUser);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.updateQuestion = async (req, res, next) => {
  try {
    assertObjectId(req.params.questionId, "questionId");
    const validated = validateQuestionWithRubricDTO(req.body, { isUpdate: true });
    const data = await interviewAdminService.updateQuestion(req.params.questionId, validated, req.authUser);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.setQuestionArchived = async (req, res, next) => {
  try {
    assertObjectId(req.params.questionId, "questionId");
    const question = await interviewAdminService.setQuestionArchived(
      req.params.questionId,
      req.body?.isArchived,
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
    const result = await interviewAdminService.deleteQuestion(req.params.questionId, req.authUser);
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
};

// ==================== INTERVIEW TEMPLATES ====================

exports.createTemplate = async (req, res, next) => {
  try {
    const dto = validateCreateTemplateDTO(req.body);
    const template = await interviewAdminService.createTemplate(dto, req.authUser);
    res.status(201).json({ success: true, template });
  } catch (err) {
    next(err);
  }
};

exports.listTemplates = async (req, res, next) => {
  try {
    const templates = await interviewAdminService.listTemplates(req.query, req.authUser);
    res.status(200).json({ success: true, count: templates.length, templates });
  } catch (err) {
    next(err);
  }
};

exports.getTemplateDetails = async (req, res, next) => {
  try {
    assertObjectId(req.params.templateId, "templateId");
    const data = await interviewAdminService.getTemplateDetails(req.params.templateId, req.authUser);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.updateTemplate = async (req, res, next) => {
  try {
    assertObjectId(req.params.templateId, "templateId");
    const dto = validateUpdateTemplateDTO(req.body);
    const template = await interviewAdminService.updateTemplate(req.params.templateId, dto, req.authUser);
    res.status(200).json({ success: true, template });
  } catch (err) {
    next(err);
  }
};

exports.assignTemplate = async (req, res, next) => {
  try {
    assertObjectId(req.params.templateId, "templateId");
    const dto = validateAssignInterviewDTO(req.body);
    const template = await interviewAdminService.assignTemplate(req.params.templateId, dto, req.authUser);
    res.status(200).json({ success: true, template });
  } catch (err) {
    next(err);
  }
};

exports.toggleTemplateEnabled = async (req, res, next) => {
  try {
    assertObjectId(req.params.templateId, "templateId");
    const template = await interviewAdminService.toggleTemplateEnabled(
      req.params.templateId,
      req.body?.isEnabled,
      req.authUser
    );
    res.status(200).json({ success: true, template });
  } catch (err) {
    next(err);
  }
};

exports.deleteTemplate = async (req, res, next) => {
  try {
    assertObjectId(req.params.templateId, "templateId");
    const result = await interviewAdminService.deleteTemplate(req.params.templateId, req.authUser);
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
};

exports.listAssignableStudents = async (req, res, next) => {
  try {
    const students = await interviewAdminService.listAssignableStudents(req.query.search || "");
    res.status(200).json({ success: true, count: students.length, students });
  } catch (err) {
    next(err);
  }
};

exports.previewSpeech = async (req, res, next) => {
  try {
    const text = String(req.body?.text || "").trim();
    const accent = String(req.body?.accent || "en-IN").trim();
    const audio = await ttsService.synthesizeSpeech({ text, accent });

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

exports.getResponseAudio = async (req, res, next) => {
  try {
    assertObjectId(req.params.responseId, "responseId");
    const responseDoc = await InterviewResponse.findById(req.params.responseId).lean();
    if (!responseDoc) throw new AppError("Interview response not found.", 404);

    await interviewAdminService.assertTemplateAccess(responseDoc.templateId, req.authUser);

    if (!responseDoc.audioStorageKey) {
      throw new AppError(
        "Audio recording was discarded immediately after transcription per template retention policy.",
        404
      );
    }

    const filePath = sttService.resolveRetainedAudioPath(responseDoc.audioStorageKey);
    if (!fs.existsSync(filePath)) {
      throw new AppError("Retained audio file is no longer present on disk.", 404);
    }

    const stat = await fs.promises.stat(filePath);
    res.setHeader("Content-Type", responseDoc.audioMimeType || "audio/webm");
    res.setHeader("Content-Length", stat.size);
    fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    next(err);
  }
};

exports.getSessionEvaluations = async (req, res, next) => {
  try {
    assertObjectId(req.params.sessionId, "sessionId");
    const data = await interviewAdminService.getSessionEvaluationsForAdmin(
      req.params.sessionId,
      req.authUser
    );
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.overrideEvaluationScore = async (req, res, next) => {
  try {
    assertObjectId(req.params.evaluationId, "evaluationId");
    const result = await interviewAdminService.overrideEvaluationScore(
      req.params.evaluationId,
      req.authUser,
      { awardedMarks: req.body?.awardedMarks, reason: req.body?.reason }
    );
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
};

// ==================== ANALYTICS, COMPARISON & EXPORTS ====================

exports.getAnalyticsOverview = async (req, res, next) => {
  try {
    const data = await interviewAnalyticsService.getAnalyticsOverview(req.query, req.authUser);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.compareCandidates = async (req, res, next) => {
  try {
    const sessionIds = req.query.sessionIds
      ? String(req.query.sessionIds)
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
    const data = await interviewAnalyticsService.compareCandidates(
      {
        templateId: req.query.templateId || "",
        category: req.query.category || "",
        sessionIds,
      },
      req.authUser
    );
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.getDetailedAdminReport = async (req, res, next) => {
  try {
    assertObjectId(req.params.sessionId, "sessionId");
    const data = await interviewAnalyticsService.getDetailedReportForAdmin(req.params.sessionId, req.authUser);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.toggleReportRelease = async (req, res, next) => {
  try {
    assertObjectId(req.params.sessionId, "sessionId");
    const report = await interviewAnalyticsService.setReportReleaseStatus(
      req.params.sessionId,
      req.body?.isReleasedToCandidate,
      req.authUser
    );
    res.status(200).json({ success: true, report });
  } catch (err) {
    next(err);
  }
};

exports.toggleTemplateResultRelease = async (req, res, next) => {
  try {
    assertObjectId(req.params.templateId, "templateId");
    const result = await interviewAnalyticsService.toggleTemplateResultRelease(
      req.params.templateId,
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
    assertObjectId(req.params.sessionId, "sessionId");
    const result = await interviewAnalyticsService.sendCandidateReportEmail(
      req.params.sessionId,
      req.authUser
    );
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
};

exports.downloadAdminReportPdf = async (req, res, next) => {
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

exports.downloadAllReportsZip = async (req, res, next) => {
  try {
    const { buildZipBuffer } = require("../../utils/zipBuilder");
    const rawIds = Array.isArray(req.body?.sessionIds) ? req.body.sessionIds : [];
    let sessionIds = rawIds.map((id) => String(id || "").trim()).filter(Boolean);

    if (sessionIds.length === 0) {
      const overview = await interviewAnalyticsService.getAnalyticsOverview(
        req.body?.filters || {},
        req.authUser
      );
      sessionIds = (overview?.candidateReports || [])
        .map((r) => String(r.sessionId || "").trim())
        .filter(Boolean);
    }

    if (sessionIds.length === 0) {
      return res.status(404).json({
        success: false,
        message: "No completed interview reports found to package into a ZIP.",
      });
    }

    // Cap single ZIP archive to prevent unbounded memory usage
    const limitedIds = sessionIds.slice(0, 150);
    const entries = [];
    for (const sid of limitedIds) {
      try {
        assertObjectId(sid, "sessionId");
        const { pdfBuffer, fileName } = await interviewAnalyticsService.buildPdfForSession(
          sid,
          req.authUser
        );
        if (pdfBuffer && pdfBuffer.length > 0) {
          entries.push({ name: fileName || `interview_${sid}.pdf`, data: pdfBuffer });
        }
      } catch {
        // Skip individual inaccessible/missing session PDFs cleanly
      }
    }

    if (entries.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Unable to generate any PDF reports for the selected interviews.",
      });
    }

    const zipBuffer = buildZipBuffer(entries);
    const dateTag = new Date().toISOString().slice(0, 10);
    const zipFileName = `interview_reports_${dateTag}.zip`;

    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${zipFileName}"`);
    res.setHeader("Content-Length", zipBuffer.length);
    res.status(200).send(zipBuffer);
  } catch (err) {
    next(err);
  }
};

exports.exportAnalytics = async (req, res, next) => {
  try {
    const format = String(req.query.format || "xlsx").toLowerCase();
    const { buffer, mimeType, fileName } = await interviewAnalyticsService.exportAnalyticsWorkbook(
      req.query,
      format,
      req.authUser
    );
    res.setHeader("Content-Type", mimeType);
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    res.setHeader("Content-Length", buffer.length);
    res.status(200).send(buffer);
  } catch (err) {
    next(err);
  }
};

exports.terminateActiveSession = async (req, res, next) => {
  try {
    assertObjectId(req.params.sessionId, "sessionId");
    const data = await interviewAnalyticsService.terminateSessionByAdmin(
      req.params.sessionId,
      req.body?.reason || "",
      req.authUser
    );
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

exports.resetTestAttempt = async (req, res, next) => {
  try {
    assertObjectId(req.params.templateId, "templateId");
    const result = await interviewAdminService.resetTestAttempt(req.params.templateId, req.authUser);
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
};

exports.resetCandidateAttemptBySession = async (req, res, next) => {
  try {
    assertObjectId(req.params.sessionId, "sessionId");
    const result = await interviewAdminService.resetCandidateAttemptBySession(req.params.sessionId, req.authUser);
    res.status(200).json({
      success: true,
      message: `Re-attempt granted for ${result.candidateName || result.candidateEmail}.`,
      ...result,
    });
  } catch (err) {
    next(err);
  }
};
