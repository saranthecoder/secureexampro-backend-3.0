const AppError = require("../../utils/AppError");
const templateRepo = require("../../repositories/interview/interviewTemplateRepository");
const questionRepo = require("../../repositories/interview/interviewQuestionRepository");
const sessionRepo = require("../../repositories/interview/interviewSessionRepository");
const InterviewAnswerRubric = require("../../models/interview/InterviewAnswerRubric");
const stateMachine = require("./interviewStateMachine");
const dialogue = require("./interviewDialogueBuilder");
const { evaluateInterviewResponse } = require("./interviewEvaluationEngine");

function computeRemainingSeconds(expiresAt, nowMs = Date.now()) {
  if (!expiresAt) return 0;
  return Math.max(0, Math.floor((new Date(expiresAt).getTime() - nowMs) / 1000));
}

function buildSanitizedSessionPayload(sessionDoc, template, responses = []) {
  const s = typeof sessionDoc.toObject === "function" ? sessionDoc.toObject() : sessionDoc;
  const totalQ = (s.preloadedQuestions || []).length;
  const activeQ = s.preloadedQuestions?.[s.currentQuestionIndex] || null;
  const remainingSeconds =
    s.conversationState === "COMPLETED" ? 0 : computeRemainingSeconds(s.expiresAt);

  return {
    sessionId: s._id,
    templateId: s.templateId,
    interviewCode: s.interviewCode,
    title: template?.title || "",
    category: template?.category || "",
    allowedLanguage: template?.allowedLanguage || "English",
    maxAnswerDurationSeconds: template?.maxAnswerDurationSeconds || 120,
    silenceTimeoutSeconds: template?.silenceTimeoutSeconds || 10,
    audioRetentionPolicy: template?.audioRetentionPolicy || "delete_after_transcription",
    allowQuestionSkip: Boolean(template?.allowQuestionSkip),
    instructions: template?.instructions || "",
    attemptNumber: s.attemptNumber,
    conversationState: s.conversationState,
    status: s.status,
    terminated: s.status === "terminated",
    terminationReason: s.terminationReason || "",
    tabSwitchCount: Number(s.tabSwitchCount || 0),
    fullScreenExitCount: Number(s.fullScreenExitCount || 0),
    currentQuestionIndex: s.currentQuestionIndex,
    totalQuestions: totalQ,
    currentSubTurn: s.currentSubTurn,
    currentQuestion: activeQ
      ? {
          questionId: activeQ.questionId,
          order: activeQ.order,
          title: activeQ.title,
          questionDescription: activeQ.questionDescription,
          category: activeQ.category,
          difficulty: activeQ.difficulty,
          maxMarks: activeQ.maxMarks,
          expectedAnswerDurationSeconds: activeQ.expectedAnswerDurationSeconds,
          // Never expose configured follow-up prompt ahead of time or rubrics!
        }
      : null,
    lastInterviewerMessage: s.lastInterviewerMessage,
    conversationTurns: s.conversationTurns || [],
    answeredCount: responses.filter((r) => r.subTurn === "main_question").length,
    startedAt: s.startedAt,
    expiresAt: s.expiresAt,
    completedAt: s.completedAt,
    remainingSeconds,
    serverTime: new Date().toISOString(),
  };
}

function sanitizeSessionReportVisibility(report, template) {
  if (!report) {
    return {
      resultPendingRelease: template ? !Boolean(template.isResultReleased) : false,
    };
  }
  if (report.isReleasedToCandidate === false) {
    return { resultPendingRelease: true };
  }
  return { report, resultPendingRelease: false };
}

class InterviewEngineService {
  isCandidateAssigned(template, authUser) {
    if (authUser.role === "admin") return true;
    if (
      authUser.role === "examiner" &&
      (template.createdBy === authUser.email ||
        (template.createdById && template.createdById.toString() === authUser.id))
    ) {
      return true;
    }
    const email = (authUser.email || "").toLowerCase().trim();
    const regId = (authUser.registerId || "").toUpperCase().trim();
    const batch = (authUser.batch || "").trim();

    if (email && (template.assignedCandidates || []).includes(email)) return true;
    if (regId && (template.assignedRegisterIds || []).includes(regId)) return true;
    if (batch && (template.assignedBatches || []).includes(batch)) return true;
    return false;
  }

  assertTemplateWindowAndEligibility(template, authUser) {
    if (!template || template.status === "archived" || !template.isEnabled) {
      throw new AppError("This AI interview is not active or has been disabled by the administrator.", 403);
    }
    if (template.status !== "published") {
      throw new AppError("This AI interview is still in draft mode.", 403);
    }

    const assigned = this.isCandidateAssigned(template, authUser);
    if (!assigned && !template.allowCodeJoin) {
      throw new AppError("Access denied: you are not assigned to this AI interview.", 403);
    }

    const isQaStaff = authUser?.role === "admin" || authUser?.role === "examiner";
    const now = Date.now();
    if (!isQaStaff && template.availableFrom && now < new Date(template.availableFrom).getTime()) {
      throw new AppError("Interview availability window has not opened yet.", 403, {
        availableFrom: template.availableFrom,
      });
    }
    if (!isQaStaff && template.deadline && now > new Date(template.deadline).getTime()) {
      throw new AppError("Interview deadline has already passed.", 403, {
        deadline: template.deadline,
      });
    }
  }

  assertSessionOwnership(session, authUser) {
    if (!session) throw new AppError("Interview session not found.", 404);
    if (authUser.role !== "admin" && session.candidateEmail !== authUser.email) {
      throw new AppError("Forbidden: you do not have access to this interview session.", 403);
    }
  }

  async enforceSingleSessionLock(session, tabSessionId, { forceTakeover = false } = {}) {
    if (!tabSessionId || !session) return session;
    const cleanId = String(tabSessionId).trim().slice(0, 128);
    if (!cleanId) return session;

    if (session.activeTabSessionId && session.activeTabSessionId !== cleanId) {
      const lastMs = session.lastActivityAt ? new Date(session.lastActivityAt).getTime() : 0;
      if (Date.now() - lastMs < 45000 && !forceTakeover) {
        throw new AppError(
          "An active interview session is already open in another browser tab.",
          409,
          { code: "CONCURRENT_SESSION_DETECTED" }
        );
      }
    }

    if (session.activeTabSessionId !== cleanId) {
      session.activeTabSessionId = cleanId;
      session.lastActivityAt = new Date();
      await session.save();
    }
    return session;
  }

  async buildPreloadedQuestionsSnapshot(template) {
    const seq = Array.isArray(template.questionSequence) ? [...template.questionSequence] : [];
    seq.sort((a, b) => Number(a.order || 0) - Number(b.order || 0));

    const seenIds = new Set();
    const uniqueSeq = [];
    for (const item of seq) {
      const idStr = item.questionId?.toString();
      if (!idStr || seenIds.has(idStr)) continue;
      seenIds.add(idStr);
      uniqueSeq.push(item);
    }

    const qIds = uniqueSeq.map((item) => item.questionId);
    const loadedQuestions = await questionRepo.findByIds(qIds);
    const qMap = new Map(loadedQuestions.map((q) => [q._id.toString(), q]));

    const snapshot = [];
    uniqueSeq.forEach((item) => {
      const q = qMap.get(item.questionId.toString());
      if (!q || q.isArchived) return;
      snapshot.push({
        questionId: q._id,
        order: snapshot.length + 1,
        title: q.title,
        questionDescription: q.questionDescription,
        category: q.category,
        difficulty: q.difficulty,
        groupName: item.groupName || q.groupTag || "Core",
        maxMarks: item.marksOverride ?? q.maxMarks ?? 10,
        expectedAnswerDurationSeconds: q.expectedAnswerDurationSeconds || template.maxAnswerDurationSeconds || 90,
        allowFollowUp: Boolean(template.allowFollowUpQuestions && (item.enableFollowUp || q.followUpQuestion?.enabled)),
        configuredFollowUpPrompt: q.followUpQuestion?.enabled ? String(q.followUpQuestion?.prompt || "").trim() : "",
        followUpTriggerCondition: q.followUpQuestion?.triggerCondition || "on_partial",
      });
    });

    if (snapshot.length === 0) {
      throw new AppError(
        "No active questions are configured in this interview template yet.",
        400
      );
    }

    return snapshot;
  }

  // ==================== STEP 1-3: JOIN, ELIGIBILITY & INSTRUCTIONS ====================

  async joinByCode(interviewCode, authUser) {
    const cleanCode = String(interviewCode || "").trim().toUpperCase();
    if (!cleanCode) throw new AppError("Interview access code is required.", 400);

    const template = await templateRepo.findByCode(cleanCode);
    if (!template || template.status === "archived" || !template.isEnabled) {
      throw new AppError(`No active AI interview found with code '${cleanCode}'.`, 404);
    }
    if (!template.allowCodeJoin && !this.isCandidateAssigned(template, authUser)) {
      throw new AppError("This interview does not allow joining by code without prior assignment.", 403);
    }

    this.assertTemplateWindowAndEligibility(template, authUser);

    if (template.allowCodeJoin && !this.isCandidateAssigned(template, authUser) && authUser.email) {
      await templateRepo.updateById(template._id, {
        assignedCandidates: Array.from(new Set([...(template.assignedCandidates || []), authUser.email])),
      });
    }

    return this.getEligibilityAndInstructions(template._id, authUser);
  }

  async getEligibilityAndInstructions(templateId, authUser) {
    const template = await templateRepo.findById(templateId);
    if (!template) throw new AppError("Interview template not found.", 404);
    this.assertTemplateWindowAndEligibility(template, authUser);

    const [attemptsUsed, resumable] = await Promise.all([
      sessionRepo.countAttempts(template._id, authUser.email),
      sessionRepo.findActiveOrResumableSession(template._id, authUser.email),
    ]);

    const hasResumable = Boolean(resumable && computeRemainingSeconds(resumable.expiresAt) > 0);
    if (!hasResumable && attemptsUsed >= (template.allowedAttempts || 1)) {
      throw new AppError(
        `Maximum allowed attempts (${template.allowedAttempts || 1}) reached for this interview.`,
        403
      );
    }

    return {
      eligible: true,
      conversationState: hasResumable ? resumable.conversationState : "NOT_STARTED",
      hasResumableSession: hasResumable,
      resumableSessionId: hasResumable ? resumable._id : null,
      attemptsUsed,
      allowedAttempts: template.allowedAttempts || 1,
      interview: {
        _id: template._id,
        title: template.title,
        interviewCode: template.interviewCode,
        description: template.description,
        category: template.category,
        totalDurationMinutes: template.totalDurationMinutes,
        numberOfQuestions: (template.questionSequence || []).length || template.numberOfQuestions,
        difficultyLevel: template.difficultyLevel,
        allowedLanguage: template.allowedLanguage,
        totalMarks: template.totalMarks,
        passingMarks: template.passingMarks,
        maxAnswerDurationSeconds: template.maxAnswerDurationSeconds,
        allowQuestionSkip: Boolean(template.allowQuestionSkip),
        instructions: template.instructions,
        availableFrom: template.availableFrom,
        deadline: template.deadline,
      },
    };
  }

  // ==================== STEP 4-6: INITIALIZE / RESUME CONVERSATION ====================

  async startOrResumeSession(templateId, authUser, { tabSessionId = "", forceTakeover = false } = {}) {
    const template = await templateRepo.findById(templateId);
    if (!template) throw new AppError("Interview template not found.", 404);
    this.assertTemplateWindowAndEligibility(template, authUser);

    let existing = await sessionRepo.findActiveOrResumableSession(template._id, authUser.email);
    if (existing) {
      const rem = computeRemainingSeconds(existing.expiresAt);
      if (rem <= 0) {
        await this.finalizeSessionDocument(existing, template, "auto_submitted");
      } else {
        existing = await this.enforceSingleSessionLock(existing, tabSessionId, { forceTakeover });

        // Recover gracefully from browser refresh, disconnect, pause, or interrupted state
        if (
          ["INTERRUPTED", "PAUSED", "STUDENT_SPEAKING", "PROCESSING_ANSWER", "EVALUATING_ANSWER"].includes(
            existing.conversationState
          )
        ) {
          const resumeTarget =
            existing.currentSubTurn === "greeting" ? "INTERVIEWER_SPEAKING" : "WAITING_FOR_STUDENT";
          const lastInt = existing.interruptionHistory?.[existing.interruptionHistory.length - 1];
          if (lastInt && !lastInt.resumedAt) {
            lastInt.resumedAt = new Date();
          }
          existing.conversationState = resumeTarget;
          existing.status = "active";
          existing.lastActivityAt = new Date();
          existing.remainingSecondsSnapshot = rem;
          await existing.save();
        }

        const responses = await sessionRepo.findResponsesBySession(existing._id);
        return {
          resumed: true,
          ...buildSanitizedSessionPayload(existing, template, responses),
        };
      }
    }

    const attemptsUsed = await sessionRepo.countAttempts(template._id, authUser.email);
    if (attemptsUsed >= (template.allowedAttempts || 1)) {
      throw new AppError(
        `Maximum allowed attempts (${template.allowedAttempts || 1}) reached for this interview.`,
        403
      );
    }

    const preloadedQuestions = await this.buildPreloadedQuestionsSnapshot(template);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + Number(template.totalDurationMinutes || 5) * 60 * 1000);
    const greetingText = dialogue.buildGreetingDialogue({
      candidateName: authUser.name,
      category: template.category,
      title: template.title,
      totalQuestions: preloadedQuestions.length,
    });

    // State flow: NOT_STARTED -> INITIALIZING -> INTERVIEWER_SPEAKING
    stateMachine.assertTransition("NOT_STARTED", "INITIALIZING");
    stateMachine.assertTransition("INITIALIZING", "INTERVIEWER_SPEAKING");

    const session = await sessionRepo.createSession({
      templateId: template._id,
      interviewCode: template.interviewCode,
      candidateId: authUser.id,
      candidateEmail: authUser.email,
      candidateName: authUser.name || authUser.email,
      registerId: authUser.registerId || "",
      attemptNumber: attemptsUsed + 1,
      activeTabSessionId: tabSessionId || "",
      conversationState: "INTERVIEWER_SPEAKING",
      stateBeforePauseOrInterrupt: "INTERVIEWER_SPEAKING",
      status: "active",
      preloadedQuestions,
      currentQuestionIndex: 0,
      currentSubTurn: "greeting",
      followUpUsedForQuestionIds: [],
      clarificationCountForCurrentQuestion: 0,
      lastInterviewerMessage: {
        text: greetingText,
        subTurn: "greeting",
        generatedAt: now,
      },
      conversationTurns: [
        {
          turnIndex: 1,
          speaker: "interviewer",
          text: greetingText,
          questionId: null,
          subTurn: "greeting",
          timestamp: now,
        },
      ],
      startedAt: now,
      expiresAt,
      lastActivityAt: now,
      remainingSecondsSnapshot: Number(template.totalDurationMinutes || 5) * 60,
    });

    return {
      resumed: false,
      ...buildSanitizedSessionPayload(session, template, []),
    };
  }

  async getSessionState(sessionId, authUser, tabSessionId = "") {
    let session = await sessionRepo.findByIdMutable(sessionId);
    this.assertSessionOwnership(session, authUser);
    const template = await templateRepo.findById(session.templateId);

    if (session.conversationState !== "COMPLETED" && computeRemainingSeconds(session.expiresAt) <= 0) {
      session = await this.finalizeSessionDocument(session, template, "auto_submitted");
    } else if (session.conversationState !== "COMPLETED") {
      session = await this.enforceSingleSessionLock(session, tabSessionId);
    }

    const responses = await sessionRepo.findResponsesBySession(session._id);
    const rawReport =
      session.conversationState === "COMPLETED"
        ? await sessionRepo.findLatestReportForCandidate(session._id)
        : null;

    return {
      ...buildSanitizedSessionPayload(session, template, responses),
      ...(session.conversationState === "COMPLETED"
        ? sanitizeSessionReportVisibility(rawReport, template)
        : {}),
    };
  }

  // ==================== CONVERSATION CONTROLLER TRANSITIONS ====================

  async handleTurnControl(sessionId, authUser, { action, targetState, reason = "", tabSessionId = "" }) {
    let session = await sessionRepo.findByIdMutable(sessionId);
    this.assertSessionOwnership(session, authUser);
    const template = await templateRepo.findById(session.templateId);

    if (session.status === "terminated") {
      throw new AppError("This interview session has been terminated by the administrator.", 403);
    }
    if (session.conversationState === "COMPLETED") {
      throw new AppError("Interview is already completed.", 409);
    }
    if (computeRemainingSeconds(session.expiresAt) <= 0) {
      session = await this.finalizeSessionDocument(session, template, "auto_submitted");
      const responses = await sessionRepo.findResponsesBySession(session._id);
      return {
        lastQuestionFeedback: safeConstructiveFeedback,
        ...buildSanitizedSessionPayload(session, template, responses),
      };
    }

    session = await this.enforceSingleSessionLock(session, tabSessionId);
    const now = new Date();
    const activeQ = session.preloadedQuestions?.[session.currentQuestionIndex];

    if (action === "begin_questions" && session.currentSubTurn === "greeting") {
      // Transition from opening greeting -> Question 1 (INTERVIEWER_SPEAKING)
      const q1Text = dialogue.buildQuestionDialogue({
        question: activeQ,
        index: 0,
        totalQuestions: session.preloadedQuestions.length,
        isAfterAnswer: false,
      });
      session.currentSubTurn = "main_question";
      session.conversationState = "INTERVIEWER_SPEAKING";
      session.lastInterviewerMessage = { text: q1Text, subTurn: "main_question", generatedAt: now };
      session.conversationTurns.push({
        turnIndex: session.conversationTurns.length + 1,
        speaker: "interviewer",
        text: q1Text,
        questionId: activeQ?.questionId || null,
        subTurn: "main_question",
        timestamp: now,
      });
    } else if (action === "prompt_delivered") {
      stateMachine.assertTransition(session.conversationState, "WAITING_FOR_STUDENT");
      session.conversationState = "WAITING_FOR_STUDENT";
    } else if (action === "start_speaking") {
      stateMachine.assertTransition(session.conversationState, "STUDENT_SPEAKING");
      session.conversationState = "STUDENT_SPEAKING";
    } else if (action === "cancel_speaking") {
      stateMachine.assertTransition(session.conversationState, "WAITING_FOR_STUDENT");
      session.conversationState = "WAITING_FOR_STUDENT";
    } else if (action === "nudge_silence") {
      if (!["WAITING_FOR_STUDENT", "INTERVIEWER_SPEAKING"].includes(session.conversationState)) {
        throw new AppError("Silence prompt is only valid while waiting for the student.", 409);
      }
      const silenceMsg = dialogue.buildSilencePromptDialogue();
      session.conversationState = "WAITING_FOR_STUDENT";
      session.lastInterviewerMessage = { text: silenceMsg, subTurn: "clarification", generatedAt: now };
      session.conversationTurns.push({
        turnIndex: session.conversationTurns.length + 1,
        speaker: "interviewer",
        text: silenceMsg,
        questionId: activeQ?.questionId || null,
        subTurn: "clarification",
        timestamp: now,
      });
    } else if (action === "pause") {
      stateMachine.assertTransition(session.conversationState, "PAUSED");
      session.stateBeforePauseOrInterrupt = session.conversationState;
      session.conversationState = "PAUSED";
      session.status = "paused";
      session.interruptionHistory.push({
        stateBefore: session.stateBeforePauseOrInterrupt,
        reason: reason || "Paused",
        occurredAt: now,
      });
    } else if (action === "interrupt") {
      stateMachine.assertTransition(session.conversationState, "INTERRUPTED");
      session.stateBeforePauseOrInterrupt = session.conversationState;
      session.conversationState = "INTERRUPTED";
      session.status = "interrupted";
      session.interruptionHistory.push({
        stateBefore: session.stateBeforePauseOrInterrupt,
        reason: reason || "Network or connection interruption",
        occurredAt: now,
      });
    } else if (action === "resume") {
      if (!["PAUSED", "INTERRUPTED"].includes(session.conversationState)) {
        throw new AppError("Session is not paused or interrupted.", 409);
      }
      const next =
        session.currentSubTurn === "greeting" ? "INTERVIEWER_SPEAKING" : "WAITING_FOR_STUDENT";
      stateMachine.assertTransition(session.conversationState, next);
      session.conversationState = next;
      session.status = "active";
      const last = session.interruptionHistory?.[session.interruptionHistory.length - 1];
      if (last && !last.resumedAt) last.resumedAt = now;
    } else if (action === "advance_attempt_guard") {
      // Explicit state guard endpoint/action so tests & clients verify STUDENT_SPEAKING lock
      stateMachine.assertNotStillSpeakingBeforeAdvance(session.conversationState);
      stateMachine.assertTransition(session.conversationState, targetState || "MOVING_TO_NEXT_QUESTION");
    } else {
      throw new AppError(`Unsupported interview turn action: '${action}'.`, 400);
    }

    session.lastActivityAt = now;
    session.remainingSecondsSnapshot = computeRemainingSeconds(session.expiresAt);
    await session.save();

    const responses = await sessionRepo.findResponsesBySession(session._id);
    return buildSanitizedSessionPayload(session, template, responses);
  }

  // ==================== SUBMIT RESPONSE, EVALUATE & ADVANCE ====================

  async submitAnswerAndAdvance(
    sessionId,
    authUser,
    {
      transcript = "",
      audioDurationSeconds = 0,
      audioStorageKey = "",
      audioMimeType = "",
      sttConfidence = null,
      noiseDetected = false,
      sttSource = "text",
      idempotencyKey = "",
      tabSessionId = "",
      allowSkipIfEmpty = false,
    }
  ) {
    let session = await sessionRepo.findByIdMutable(sessionId);
    this.assertSessionOwnership(session, authUser);
    const template = await templateRepo.findById(session.templateId);

    // Handle idempotent duplicate retries cleanly
    if (idempotencyKey) {
      const existingResp = await sessionRepo.findResponseByIdempotencyKey(session._id, idempotencyKey);
      if (existingResp) {
        const responses = await sessionRepo.findResponsesBySession(session._id);
        const report =
          session.conversationState === "COMPLETED"
            ? await sessionRepo.findLatestReportForCandidate(session._id)
            : null;
        return {
          deduplicated: true,
          ...buildSanitizedSessionPayload(session, template, responses),
          ...(report ? { report } : {}),
        };
      }
    }

    if (session.status === "terminated") {
      throw new AppError("This interview session has been terminated by the administrator.", 403);
    }
    if (session.conversationState === "COMPLETED") {
      throw new AppError("Interview session is already completed.", 409);
    }
    if (session.currentSubTurn === "greeting") {
      throw new AppError("Please begin the first question before submitting an answer.", 409);
    }
    if (computeRemainingSeconds(session.expiresAt) <= 0) {
      session = await this.finalizeSessionDocument(session, template, "auto_submitted");
      throw new AppError("Interview time has expired. Your session has been automatically finalized.", 410);
    }

    session = await this.enforceSingleSessionLock(session, tabSessionId);

    if (!["WAITING_FOR_STUDENT", "STUDENT_SPEAKING", "INTERVIEWER_SPEAKING"].includes(session.conversationState)) {
      throw new AppError(
        `Cannot submit answer while in conversation state '${session.conversationState}'.`,
        409
      );
    }

    // Validated transitions: -> PROCESSING_ANSWER -> EVALUATING_ANSWER
    stateMachine.assertTransition(session.conversationState, "PROCESSING_ANSWER");
    session.conversationState = "PROCESSING_ANSWER";
    const now = new Date();
    const activeQ = session.preloadedQuestions[session.currentQuestionIndex];
    if (!activeQ) {
      throw new AppError("Active preloaded question could not be found.", 500);
    }

    const cleanTranscript = String(transcript || "").trim();
    if (allowSkipIfEmpty && !template?.allowQuestionSkip) {
      throw new AppError(
        "Question skipping is disabled for this interview by the administrator. Please speak or enter your response.",
        403
      );
    }
    const subTurnType = session.currentSubTurn === "follow_up" ? "follow_up" : "main_question";

    session.conversationTurns.push({
      turnIndex: session.conversationTurns.length + 1,
      speaker: "student",
      text: cleanTranscript || "[No spoken response provided]",
      questionId: activeQ.questionId,
      subTurn: subTurnType,
      timestamp: now,
    });

    const responseDoc = await sessionRepo.createResponse({
      sessionId: session._id,
      templateId: template._id,
      questionId: activeQ.questionId,
      candidateId: authUser.id,
      questionOrder: activeQ.order,
      subTurn: subTurnType,
      idempotencyKey: idempotencyKey || "",
      promptSpoken: session.lastInterviewerMessage?.text || activeQ.questionDescription,
      transcript: cleanTranscript,
      audioDurationSeconds: Number(audioDurationSeconds || 0),
      audioStorageKey: String(audioStorageKey || ""),
      audioMimeType: String(audioMimeType || ""),
      sttConfidence: sttConfidence !== null && sttConfidence !== undefined ? Number(sttConfidence) : null,
      noiseDetected: Boolean(noiseDetected),
      sttSource,
      evaluationStatus: "pending",
      submittedAt: now,
    });

    stateMachine.assertTransition("PROCESSING_ANSWER", "EVALUATING_ANSWER");
    session.conversationState = "EVALUATING_ANSWER";

    const rubric = await InterviewAnswerRubric.findOne({ questionId: activeQ.questionId }).lean();
    const alreadyAskedFollowUp = (session.followUpUsedForQuestionIds || []).some(
      (id) => id.toString() === activeQ.questionId.toString()
    );

    const evalOutcome = await evaluateInterviewResponse({
      question: activeQ,
      rubric,
      transcript: cleanTranscript,
      maxMarks: activeQ.maxMarks,
      templateAllowFollowUp: Boolean(template.allowFollowUpQuestions),
      sequenceItemAllowsFollowUp: Boolean(activeQ.allowFollowUp),
      configuredFollowUpPrompt: activeQ.configuredFollowUpPrompt,
      followUpTriggerCondition: activeQ.followUpTriggerCondition,
      alreadyAskedFollowUp,
    });

    // If unclear/too brief and first clarification attempt on this question -> ask to elaborate
    if (
      evalOutcome.needsClarification &&
      !allowSkipIfEmpty &&
      session.clarificationCountForCurrentQuestion === 0 &&
      subTurnType === "main_question"
    ) {
      await sessionRepo.updateResponseEvaluationStatus(responseDoc._id, "clarification_requested");
      session.clarificationCountForCurrentQuestion += 1;
      const clarifyPrompt = dialogue.buildClarificationDialogue();
      session.conversationState = "INTERVIEWER_SPEAKING";
      session.lastInterviewerMessage = {
        text: clarifyPrompt,
        subTurn: "clarification",
        generatedAt: now,
      };
      session.conversationTurns.push({
        turnIndex: session.conversationTurns.length + 1,
        speaker: "interviewer",
        text: clarifyPrompt,
        questionId: activeQ.questionId,
        subTurn: "clarification",
        timestamp: now,
      });
      session.lastActivityAt = now;
      session.remainingSecondsSnapshot = computeRemainingSeconds(session.expiresAt);
      await session.save();

      const responses = await sessionRepo.findResponsesBySession(session._id);
      return {
        clarificationRequested: true,
        ...buildSanitizedSessionPayload(session, template, responses),
      };
    }

    // Save structured Phase 6 evaluation
    await sessionRepo.upsertEvaluation(responseDoc._id, {
      sessionId: session._id,
      responseId: responseDoc._id,
      templateId: template._id,
      questionId: activeQ.questionId,
      questionText: evalOutcome.questionText,
      studentAnswer: evalOutcome.studentAnswer,
      conceptualCorrectnessScore: evalOutcome.conceptualCorrectnessScore,
      technicalAccuracyScore: evalOutcome.technicalAccuracyScore,
      explanationClarityScore: evalOutcome.explanationClarityScore,
      completenessScore: evalOutcome.completenessScore,
      relevanceScore: evalOutcome.relevanceScore,
      practicalUnderstandingScore: evalOutcome.practicalUnderstandingScore,
      technicalCorrectnessStatus: evalOutcome.technicalCorrectnessStatus,
      matchedConcepts: evalOutcome.matchedConcepts,
      missingConcepts: evalOutcome.missingConcepts,
      incorrectStatements: evalOutcome.incorrectStatements,
      improvementSuggestions: evalOutcome.improvementSuggestions,
      awardedMarks: evalOutcome.awardedMarks,
      maxMarks: activeQ.maxMarks,
      needsClarification: evalOutcome.needsClarification,
      shouldAskConfiguredFollowUp: evalOutcome.shouldAskConfiguredFollowUp,
      constructiveFeedback: evalOutcome.constructiveFeedback,
      feedbackSummary: evalOutcome.feedbackSummary,
      evaluationMethod: evalOutcome.evaluationMethod,
      evaluationModel: evalOutcome.evaluationModel,
      rubricVersion: evalOutcome.rubricVersion,
      confidenceScore: evalOutcome.confidenceScore,
      needsHumanReview: evalOutcome.needsHumanReview,
      humanReviewReason: evalOutcome.humanReviewReason,
      evaluatedAt: now,
    });
    await sessionRepo.updateResponseEvaluationStatus(responseDoc._id, "evaluated");

    const safeConstructiveFeedback = {
      questionTitle: activeQ.title,
      constructiveFeedback: evalOutcome.constructiveFeedback,
      improvementSuggestions: evalOutcome.improvementSuggestions,
    };

    // Check configured follow-up (NEVER invent unconfigured follow-ups)
    if (subTurnType === "main_question" && evalOutcome.shouldAskConfiguredFollowUp) {
      session.followUpUsedForQuestionIds.push(activeQ.questionId);
      session.currentSubTurn = "follow_up";
      const followUpMsg = dialogue.buildFollowUpDialogue(activeQ.configuredFollowUpPrompt);
      session.conversationState = "INTERVIEWER_SPEAKING";
      session.lastInterviewerMessage = { text: followUpMsg, subTurn: "follow_up", generatedAt: now };
      session.conversationTurns.push({
        turnIndex: session.conversationTurns.length + 1,
        speaker: "interviewer",
        text: followUpMsg,
        questionId: activeQ.questionId,
        subTurn: "follow_up",
        timestamp: now,
      });
      session.lastActivityAt = now;
      session.remainingSecondsSnapshot = computeRemainingSeconds(session.expiresAt);
      await session.save();

      const responses = await sessionRepo.findResponsesBySession(session._id);
      return {
        followUpTriggered: true,
        lastQuestionFeedback: safeConstructiveFeedback,
        ...buildSanitizedSessionPayload(session, template, responses),
      };
    }

    // Move to next preloaded question or complete interview
    stateMachine.assertTransition("EVALUATING_ANSWER", "MOVING_TO_NEXT_QUESTION");
    session.conversationState = "MOVING_TO_NEXT_QUESTION";

    const nextIndex = session.currentQuestionIndex + 1;
    if (nextIndex < session.preloadedQuestions.length) {
      session.currentQuestionIndex = nextIndex;
      session.currentSubTurn = "main_question";
      session.clarificationCountForCurrentQuestion = 0;

      const nextQ = session.preloadedQuestions[nextIndex];
      const nextPrompt = dialogue.buildQuestionDialogue({
        question: nextQ,
        index: nextIndex,
        totalQuestions: session.preloadedQuestions.length,
        isAfterAnswer: true,
      });
      session.conversationState = "INTERVIEWER_SPEAKING";
      session.lastInterviewerMessage = { text: nextPrompt, subTurn: "main_question", generatedAt: now };
      session.conversationTurns.push({
        turnIndex: session.conversationTurns.length + 1,
        speaker: "interviewer",
        text: nextPrompt,
        questionId: nextQ.questionId,
        subTurn: "main_question",
        timestamp: now,
      });
      session.lastActivityAt = now;
      session.remainingSecondsSnapshot = computeRemainingSeconds(session.expiresAt);
      await session.save();

      const responses = await sessionRepo.findResponsesBySession(session._id);
      return {
        lastQuestionFeedback: safeConstructiveFeedback,
        ...buildSanitizedSessionPayload(session, template, responses),
      };
    }

    // Completed all questions -> generate final InterviewReport
    session = await this.finalizeSessionDocument(session, template, "completed");
    const [responses, rawReport] = await Promise.all([
      sessionRepo.findResponsesBySession(session._id),
      sessionRepo.findLatestReportForCandidate(session._id),
    ]);
    return {
      ...buildSanitizedSessionPayload(session, template, responses),
      ...sanitizeSessionReportVisibility(rawReport, template),
    };
  }

  async heartbeat(sessionId, authUser, tabSessionId = "") {
    let session = await sessionRepo.findByIdMutable(sessionId);
    this.assertSessionOwnership(session, authUser);
    const template = await templateRepo.findById(session.templateId);

    const remainingSeconds =
      session.conversationState === "COMPLETED" ? 0 : computeRemainingSeconds(session.expiresAt);

    if (session.status === "terminated") {
      const rawReport = await sessionRepo.findLatestReportForCandidate(session._id);
      return {
        expired: true,
        terminated: true,
        terminationReason: session.terminationReason || "Terminated by administrator.",
        conversationState: session.conversationState,
        status: session.status,
        remainingSeconds: 0,
        serverTime: new Date().toISOString(),
        ...sanitizeSessionReportVisibility(rawReport, template),
      };
    }

    if (session.conversationState !== "COMPLETED" && remainingSeconds <= 0) {
      session = await this.finalizeSessionDocument(session, template, "auto_submitted");
      const rawReport = await sessionRepo.findLatestReportForCandidate(session._id);
      return {
        expired: true,
        conversationState: session.conversationState,
        remainingSeconds: 0,
        serverTime: new Date().toISOString(),
        ...sanitizeSessionReportVisibility(rawReport, template),
      };
    }

    if (session.conversationState !== "COMPLETED") {
      session = await this.enforceSingleSessionLock(session, tabSessionId);
      session.lastActivityAt = new Date();
      session.remainingSecondsSnapshot = remainingSeconds;
      await session.save();
    }

    return {
      expired: false,
      conversationState: session.conversationState,
      status: session.status,
      remainingSeconds,
      expiresAt: session.expiresAt,
      serverTime: new Date().toISOString(),
    };
  }

  async finishSession(
    sessionId,
    authUser,
    { reason = "completed", terminationReason = "", terminatedBy = "", tabSwitchCount, fullScreenExitCount, tabSessionId = "" } = {}
  ) {
    let session = await sessionRepo.findByIdMutable(sessionId);
    this.assertSessionOwnership(session, authUser);
    const template = await templateRepo.findById(session.templateId);

    if (session.conversationState !== "COMPLETED") {
      session = await this.enforceSingleSessionLock(session, tabSessionId);
      session = await this.finalizeSessionDocument(session, template, reason, {
        terminationReason,
        terminatedBy,
        tabSwitchCount,
        fullScreenExitCount,
      });
    }

    const [responses, rawReport] = await Promise.all([
      sessionRepo.findResponsesBySession(session._id),
      sessionRepo.findLatestReportForCandidate(session._id),
    ]);
    return {
      ...buildSanitizedSessionPayload(session, template, responses),
      ...sanitizeSessionReportVisibility(rawReport, template),
    };
  }

  async finalizeSessionDocument(session, template, finishStatus = "completed", terminationMeta = {}) {
    const now = new Date();
    const preloaded = session.preloadedQuestions || [];
    const [evals, responses] = await Promise.all([
      sessionRepo.findEvaluationsBySession(session._id),
      sessionRepo.findResponsesBySession(session._id),
    ]);

    // Map latest student transcript per question (combining main + follow-up if present)
    const transcriptByQuestion = new Map();
    for (const resp of responses) {
      const qKey = resp.questionId.toString();
      const text = String(resp.transcript || "").trim();
      if (!text) continue;
      if (!transcriptByQuestion.has(qKey)) {
        transcriptByQuestion.set(qKey, text);
      } else {
        transcriptByQuestion.set(qKey, `${transcriptByQuestion.get(qKey)}\n[Follow-up]: ${text}`);
      }
    }

    // Aggregate per question using calibrated override if reviewed, strictly bounded & sum-consistent
    const evalByQuestion = new Map();
    for (const ev of evals) {
      const qKey = ev.questionId.toString();
      const effectiveMarks =
        ev.adminOverrideMarks !== null && ev.adminOverrideMarks !== undefined
          ? Number(ev.adminOverrideMarks)
          : Number(ev.awardedMarks || 0);

      const evCriteria = {
        conceptualCorrectness: Number(ev.conceptualCorrectnessScore || 0),
        technicalAccuracy: Number(ev.technicalAccuracyScore || 0),
        explanationClarity: Number(ev.explanationClarityScore || 0),
        completeness: Number(ev.completenessScore || 0),
        relevance: Number(ev.relevanceScore || 0),
        practicalUnderstanding: Number(ev.practicalUnderstandingScore || 0),
      };

      const prev = evalByQuestion.get(qKey);
      if (!prev) {
        evalByQuestion.set(qKey, {
          awardedMarks: effectiveMarks,
          studentAnswer: String(ev.studentAnswer || transcriptByQuestion.get(qKey) || "").trim(),
          technicalCorrectnessStatus: ev.technicalCorrectnessStatus || "partially_correct",
          criteriaScores: evCriteria,
          matchedConcepts: [...(ev.matchedConcepts || [])],
          missingConcepts: [...(ev.missingConcepts || [])],
          incorrectStatements: [...(ev.incorrectStatements || [])],
          improvementSuggestions: [...(ev.improvementSuggestions || [])],
          feedbackSummary: ev.constructiveFeedback || ev.feedbackSummary || "",
          needsHumanReview: Boolean(ev.needsHumanReview),
          evaluationModel: ev.evaluationModel || "semantic_rubric_engine_v2",
          rubricVersion: Number(ev.rubricVersion || 1),
        });
      } else {
        const blended = Math.max(
          prev.awardedMarks,
          Math.min(ev.maxMarks, prev.awardedMarks * 0.7 + effectiveMarks * 0.45)
        );
        prev.awardedMarks = Number(blended.toFixed(2));
        if (transcriptByQuestion.get(qKey)) {
          prev.studentAnswer = transcriptByQuestion.get(qKey);
        }
        prev.criteriaScores = {
          conceptualCorrectness: Number(
            Math.max(prev.criteriaScores.conceptualCorrectness, evCriteria.conceptualCorrectness).toFixed(2)
          ),
          technicalAccuracy: Number(
            Math.max(prev.criteriaScores.technicalAccuracy, evCriteria.technicalAccuracy).toFixed(2)
          ),
          explanationClarity: Number(
            Math.max(prev.criteriaScores.explanationClarity, evCriteria.explanationClarity).toFixed(2)
          ),
          completeness: Number(Math.max(prev.criteriaScores.completeness, evCriteria.completeness).toFixed(2)),
          relevance: Number(Math.max(prev.criteriaScores.relevance, evCriteria.relevance).toFixed(2)),
          practicalUnderstanding: Number(
            Math.max(prev.criteriaScores.practicalUnderstanding, evCriteria.practicalUnderstanding).toFixed(2)
          ),
        };
        prev.matchedConcepts = Array.from(new Set([...prev.matchedConcepts, ...(ev.matchedConcepts || [])]));
        prev.missingConcepts = prev.missingConcepts.filter((c) => !prev.matchedConcepts.includes(c));
        prev.incorrectStatements = Array.from(
          new Set([...prev.incorrectStatements, ...(ev.incorrectStatements || [])])
        );
        prev.improvementSuggestions = Array.from(
          new Set([...prev.improvementSuggestions, ...(ev.improvementSuggestions || [])])
        );
        prev.needsHumanReview = prev.needsHumanReview || Boolean(ev.needsHumanReview);
        const rebuiltParts = [];
        if (prev.matchedConcepts.length > 0) {
          rebuiltParts.push(`You correctly explained ${prev.matchedConcepts.join(", ")}.`);
        }
        if (prev.incorrectStatements.length > 0) {
          rebuiltParts.push(`Correction needed: ${prev.incorrectStatements.join(" ")}`);
        }
        if (prev.missingConcepts.length > 0) {
          rebuiltParts.push(`However, you should also explain ${prev.missingConcepts.join(", ")}.`);
        }
        prev.feedbackSummary =
          rebuiltParts.join(" ") || ev.constructiveFeedback || ev.feedbackSummary || prev.feedbackSummary;
      }
    }

    let totalScore = 0;
    let maxScore = 0;
    const categoryMap = new Map();
    const questionWiseResults = [];
    const strengths = new Set();
    const weaknesses = new Set();
    const improvements = new Set();
    const studyTopics = new Set();

    let techSum = 0;
    let conceptSum = 0;
    let completeSum = 0;
    let commSum = 0;
    let problemSolvingSum = 0;
    let evaluatedQuestionsCount = 0;

    for (const pq of preloaded) {
      const qMax = Number(pq.maxMarks || 10);
      maxScore += qMax;
      const qIdStr = pq.questionId.toString();
      const ev = evalByQuestion.get(qIdStr);
      const qAwarded = ev
        ? Number(Math.min(qMax, Math.max(0, Number(ev.awardedMarks || 0))).toFixed(2))
        : 0;
      totalScore = Number((totalScore + qAwarded).toFixed(2));

      if (!categoryMap.has(pq.category)) {
        categoryMap.set(pq.category, { category: pq.category, score: 0, maxScore: 0 });
      }
      const catBucket = categoryMap.get(pq.category);
      catBucket.score = Number((catBucket.score + qAwarded).toFixed(2));
      catBucket.maxScore += qMax;

      if (ev) {
        evaluatedQuestionsCount += 1;
        techSum += Number(ev.criteriaScores?.technicalAccuracy || 0);
        conceptSum += Number(ev.criteriaScores?.conceptualCorrectness || 0);
        completeSum += Number(ev.criteriaScores?.completeness || 0);
        commSum += Number(ev.criteriaScores?.explanationClarity || 0);
        problemSolvingSum +=
          (Number(ev.criteriaScores?.practicalUnderstanding || 0) +
            Number(ev.criteriaScores?.relevance || 0)) /
          2;

        if (qAwarded / Math.max(1, qMax) >= 0.7) {
          const conceptsNote =
            (ev.matchedConcepts || []).length > 0
              ? ` — demonstrated: ${ev.matchedConcepts.slice(0, 3).join(", ")}`
              : "";
          strengths.add(`${pq.category}: ${pq.title}${conceptsNote}`);
        } else {
          if ((ev.missingConcepts || []).length > 0) {
            weaknesses.add(`${pq.title}: missing ${ev.missingConcepts.slice(0, 2).join(", ")}`);
            improvements.add(`Review ${pq.title} (${ev.missingConcepts.slice(0, 2).join(", ")})`);
            ev.missingConcepts.slice(0, 3).forEach((mc) => studyTopics.add(`${pq.category}: ${mc}`));
          } else {
            weaknesses.add(`${pq.title}: incomplete technical depth (${qAwarded}/${qMax})`);
            improvements.add(`Strengthen answer structure and depth for ${pq.title}`);
            studyTopics.add(`${pq.category}: ${pq.title}`);
          }
        }
        (ev.improvementSuggestions || []).slice(0, 2).forEach((s) => studyTopics.add(s));
      } else {
        weaknesses.add(`Unanswered question: ${pq.title}`);
        improvements.add(`Complete practice on ${pq.title} (${pq.category})`);
        studyTopics.add(`${pq.category}: ${pq.title}`);
      }

      const submittedAnswerText = ev?.studentAnswer || transcriptByQuestion.get(qIdStr) || "";

      questionWiseResults.push({
        questionId: pq.questionId,
        order: pq.order,
        title: pq.title,
        category: pq.category || template?.category || "Technical",
        questionPrompt: pq.questionDescription || pq.title,
        submittedAnswer: submittedAnswerText,
        maxMarks: qMax,
        awardedMarks: qAwarded,
        technicalCorrectnessStatus: ev?.technicalCorrectnessStatus || "off_topic",
        criteriaScores: ev?.criteriaScores || {
          conceptualCorrectness: 0,
          technicalAccuracy: 0,
          explanationClarity: 0,
          completeness: 0,
          relevance: 0,
          practicalUnderstanding: 0,
        },
        matchedConcepts: ev?.matchedConcepts || [],
        missingConcepts: ev?.missingConcepts || [],
        incorrectStatements: ev?.incorrectStatements || [],
        improvementSuggestions: ev?.improvementSuggestions || [],
        feedbackSummary: ev?.feedbackSummary || "No response recorded for this question.",
        needsHumanReview: Boolean(ev?.needsHumanReview),
        evaluationModel: ev?.evaluationModel || "semantic_rubric_engine_v2",
        rubricVersion: Number(ev?.rubricVersion || 1),
      });
    }

    const toDimensionPercent = (sumTenScale) =>
      evaluatedQuestionsCount > 0
        ? Number(Math.min(100, Math.max(0, ((sumTenScale / evaluatedQuestionsCount) * 10))).toFixed(1))
        : 0;

    const performanceAnalysis = {
      technicalKnowledge: toDimensionPercent(techSum),
      conceptualUnderstanding: toDimensionPercent(conceptSum),
      answerCompleteness: toDimensionPercent(completeSum),
      communicationClarity: toDimensionPercent(commSum),
      problemSolvingExplanation: toDimensionPercent(problemSolvingSum),
    };

    totalScore = Number(totalScore.toFixed(2));
    const percentage = maxScore > 0 ? Number(((totalScore / maxScore) * 100).toFixed(2)) : 0;
    const passingMarks = Number(template?.passingMarks ?? Math.ceil(maxScore * 0.5));
    const passed = totalScore >= passingMarks;

    let recommendation = "Needs Improvement";
    if (percentage >= 85) recommendation = "Strong Hire";
    else if (percentage >= 65) recommendation = "Hire";
    else if (percentage >= 50) recommendation = "Borderline";

    const startedMs = session.startedAt ? new Date(session.startedAt).getTime() : now.getTime();
    const elapsedSeconds = Math.max(0, Math.round((now.getTime() - startedMs) / 1000));
    const configuredDurationMinutes = Number(template?.totalDurationMinutes || 5);
    const totalDurationSeconds = Math.min(configuredDurationMinutes * 60, elapsedSeconds);

    const closingMsg = dialogue.buildClosingDialogue({
      candidateName: session.candidateName,
      title: template?.title || "Technical Interview",
    });

    session.conversationState = "COMPLETED";
    session.currentSubTurn = "completed";
    session.status =
      finishStatus === "terminated"
        ? "terminated"
        : finishStatus === "auto_submitted"
          ? "auto_submitted"
          : "completed";
    if (finishStatus === "terminated") {
      session.terminatedAt = session.terminatedAt || now;
      session.terminationReason = String(
        terminationMeta?.terminationReason ||
          session.terminationReason ||
          "Terminated due to exiting fullscreen or switching tabs."
      ).slice(0, 300);
      session.terminatedBy = String(
        terminationMeta?.terminatedBy || session.terminatedBy || "proctoring_guard"
      ).slice(0, 120);
    }
    if (Number.isFinite(Number(terminationMeta?.tabSwitchCount))) {
      session.tabSwitchCount = Math.max(Number(session.tabSwitchCount || 0), Number(terminationMeta.tabSwitchCount));
    }
    if (Number.isFinite(Number(terminationMeta?.fullScreenExitCount))) {
      session.fullScreenExitCount = Math.max(
        Number(session.fullScreenExitCount || 0),
        Number(terminationMeta.fullScreenExitCount)
      );
    }
    session.completedAt = now;
    session.remainingSecondsSnapshot = 0;
    session.lastInterviewerMessage = { text: closingMsg, subTurn: "closing", generatedAt: now };
    session.conversationTurns.push({
      turnIndex: session.conversationTurns.length + 1,
      speaker: "interviewer",
      text: closingMsg,
      questionId: null,
      subTurn: "closing",
      timestamp: now,
    });
    await session.save();

    await sessionRepo.upsertReport(session._id, {
      sessionId: session._id,
      templateId: session.templateId,
      interviewTitle: template?.title || "AI Technical Interview",
      interviewCategory: template?.category || "Technical",
      interviewCode: template?.interviewCode || session.interviewCode || "",
      interviewDate: session.startedAt || now,
      configuredDurationMinutes,
      totalDurationSeconds,
      candidateId: session.candidateId,
      candidateEmail: session.candidateEmail,
      candidateName: session.candidateName,
      registerId: session.registerId,
      totalScore,
      maxScore,
      passingMarks,
      percentage,
      passed,
      questionsTotal: preloaded.length,
      questionsAnswered: evalByQuestion.size,
      evaluatedCount: evals.length,
      recommendation,
      performanceAnalysis,
      categoryBreakdown: Array.from(categoryMap.values()).map((c) => ({
        ...c,
        score: Number(c.score.toFixed(2)),
        percentage: c.maxScore > 0 ? Number(((c.score / c.maxScore) * 100).toFixed(1)) : 0,
      })),
      strengths: Array.from(strengths).slice(0, 6),
      weaknesses: Array.from(weaknesses).slice(0, 6),
      areasForImprovement: Array.from(improvements).slice(0, 6),
      studyRecommendations: Array.from(studyTopics).slice(0, 6),
      overallFeedback:
        finishStatus === "terminated"
          ? `Interview terminated (${session.terminationReason || "security violation"}). Completed ${evalByQuestion.size} of ${preloaded.length} preloaded questions with ${percentage}% overall score.`
          : `Completed ${evalByQuestion.size} of ${preloaded.length} preloaded questions with ${percentage}% overall score (${recommendation}).`,
      questionWiseResults,
      isReleasedToCandidate: Boolean(template?.isResultReleased),
      generatedAt: now,
    });

    return session;
  }

  async getCandidateReport(sessionId, authUser) {
    const session = await sessionRepo.findById(sessionId);
    this.assertSessionOwnership(session, authUser);
    const report = await sessionRepo.findLatestReportForCandidate(sessionId);
    if (!report) {
      throw new AppError("Interview report has not been generated yet.", 404);
    }
    if (authUser.role === "student" && report.isReleasedToCandidate === false) {
      throw new AppError("This interview report has not been released to candidates yet.", 403);
    }
    if (!report.interviewTitle) {
      const template = await templateRepo.findById(report.templateId);
      return {
        ...report,
        interviewTitle: template?.title || "AI Technical Interview",
        interviewCategory: template?.category || "Technical",
        interviewCode: template?.interviewCode || session.interviewCode || "",
      };
    }
    return report;
  }

  async listCandidateReports(authUser) {
    const reports = await sessionRepo.findReportsForCandidate(authUser.email);
    if (reports.length === 0) return [];
    const InterviewTemplate = require("../../models/interview/InterviewTemplate");
    const tIds = Array.from(new Set(reports.map((r) => r.templateId.toString())));
    const templates = await InterviewTemplate.find(
      { _id: { $in: tIds } },
      { title: 1, category: 1, interviewCode: 1 }
    ).lean();
    const tMap = new Map(templates.map((t) => [t._id.toString(), t]));
    return reports.map((r) => {
      const t = tMap.get(r.templateId.toString());
      const released = r.isReleasedToCandidate !== false;
      if (!released) {
        return {
          _id: r._id,
          sessionId: r.sessionId,
          templateId: r.templateId,
          interviewTitle: r.interviewTitle || t?.title || "AI Technical Interview",
          category: r.interviewCategory || t?.category || "Technical",
          interviewCode: r.interviewCode || t?.interviewCode || "",
          isReleasedToCandidate: false,
          statusMessage: "Results pending examiner release",
          totalScore: null,
          maxScore: null,
          percentage: null,
          passed: false,
          questionsAnswered: r.questionsAnswered,
          questionsTotal: r.questionsTotal,
          recommendation: "Pending Release",
          generatedAt: r.generatedAt,
        };
      }
      return {
        ...r,
        interviewTitle: r.interviewTitle || t?.title || "AI Technical Interview",
        category: r.interviewCategory || t?.category || "Technical",
        interviewCode: r.interviewCode || t?.interviewCode || "",
      };
    });
  }
}

module.exports = new InterviewEngineService();
