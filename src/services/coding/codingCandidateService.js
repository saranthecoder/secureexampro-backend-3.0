const crypto = require("crypto");
const AppError = require("../../utils/AppError");
const codingExamRepo = require("../../repositories/coding/codingExamRepository");
const codingQuestionRepo = require("../../repositories/coding/codingQuestionRepository");
const codingAttemptRepo = require("../../repositories/coding/codingAttemptRepository");
const judgeService = require("./judgeService");
const violationService = require("./violationService");
const { findStudentSeat } = require("../seatingAllocationService");
const {
  dedupeUniqueQuestions,
  selectUniqueRandomQuestions,
  repairDuplicateAssignedQuestions,
} = require("../../utils/codingQuestionDedupe");
const {
  computeSubmissionScore,
  aggregateAttemptScore,
  getVerdictLabel,
} = require("./scoringEngine");

const runRateBuckets = new Map();
const activeFinalizations = new Map();

function maskSubmissionForCandidate(sub) {
  const plain = sub && typeof sub.toObject === "function" ? sub.toObject() : { ...(sub || {}) };
  return {
    ...plain,
    verdict: "SAVED",
    compileOutput: "",
    executionTimeMs: 0,
    memoryKb: 0,
    samplePassed: 0,
    sampleTotal: 0,
    hiddenPassed: 0,
    hiddenTotal: 0,
    scoreAwarded: null,
    maxMarks: null,
  };
}

function buildMaskedSubmissionResponse(sub, { duplicateRetry = false } = {}) {
  return {
    ...(duplicateRetry ? { duplicateRetry: true } : {}),
    scoresHidden: true,
    submission: maskSubmissionForCandidate(sub),
    results: [],
    summary: {
      scoresHidden: true,
      submittedOnly: true,
      totalTestCases: 0,
      passedTestCases: 0,
      failedTestCases: 0,
      executionTimeMs: 0,
      memoryKb: 0,
      verdict: "SAVED",
      verdictLabel: "Submitted",
      scoreAwarded: null,
      maxMarks: null,
    },
  };
}

function enforceRunRateLimit(key, maxPerMinute = 20) {
  const now = Date.now();
  const windowStart = now - 60 * 1000;
  const timestamps = (runRateBuckets.get(key) || []).filter((ts) => ts > windowStart);
  if (timestamps.length >= maxPerMinute) {
    throw new AppError(`Rate limit exceeded: max ${maxPerMinute} code runs per minute.`, 429);
  }
  timestamps.push(now);
  runRateBuckets.set(key, timestamps);
}

class CodingCandidateService {
  assertCandidateAssigned(exam, authUser) {
    if (authUser.role === "admin") return;
    if (
      authUser.role === "examiner" &&
      (exam.createdBy === authUser.email || (exam.createdById && exam.createdById.toString() === authUser.id))
    ) {
      return;
    }

    const emailMatch = (exam.assignedCandidates || []).includes(authUser.email);
    const regMatch = authUser.registerId && (exam.assignedRegisterIds || []).includes(authUser.registerId);
    const batchMatch = authUser.batch && (exam.assignedBatches || []).includes(authUser.batch);

    if (!emailMatch && !regMatch && !batchMatch) {
      throw new AppError("Access denied: you are not assigned to this coding examination.", 403);
    }
  }

  isQaStaffRole(authUser) {
    return authUser?.role === "admin" || authUser?.role === "examiner";
  }

  assertExamWindowOpen(exam, now = new Date(), authUser = null) {
    if (this.isQaStaffRole(authUser)) {
      return;
    }
    if (exam.status !== "published") {
      throw new AppError("This coding examination is not currently published.", 403);
    }
    const startMs = new Date(exam.startTime).getTime();
    const endMs = new Date(exam.endTime).getTime();
    const nowMs = now.getTime();

    if (nowMs < startMs) {
      throw new AppError("Examination has not started yet.", 403, { startsAt: exam.startTime });
    }
    if (nowMs > endMs) {
      throw new AppError("Examination window has ended.", 403, { endedAt: exam.endTime });
    }
  }

  questionBelongsToExam(question, exam, attempt = null) {
    if (!question || !exam) return false;
    const belongsToPool =
      (question.examId && question.examId.toString() === exam._id.toString()) ||
      (exam.questionIds || []).some((id) => id.toString() === question._id.toString());
    if (!belongsToPool) return false;

    const assigned = Array.isArray(attempt?.assignedQuestionIds) ? attempt.assignedQuestionIds : [];
    if (assigned.length > 0) {
      return assigned.some((id) => id.toString() === question._id.toString());
    }
    return true;
  }

  selectRandomQuestions(pool = [], count = 0) {
    return selectUniqueRandomQuestions(pool, count);
  }

  scopeQuestionsToAttempt(pool = [], attempt = null) {
    const assigned = Array.isArray(attempt?.assignedQuestionIds) ? attempt.assignedQuestionIds : [];
    if (assigned.length === 0) return dedupeUniqueQuestions(pool);
    const byId = new Map(pool.map((q) => [q._id.toString(), q]));
    const ordered = [];
    for (const qId of assigned) {
      const q = byId.get(qId.toString());
      if (q) ordered.push(q);
    }
    const deduped = dedupeUniqueQuestions(ordered);
    return deduped.length > 0 ? deduped : dedupeUniqueQuestions(pool);
  }

  async ensureUniqueAssignedQuestionsForAttempt(attempt, exam, poolQuestions = []) {
    if (!attempt || !Array.isArray(attempt.assignedQuestionIds) || attempt.assignedQuestionIds.length === 0) {
      return attempt;
    }
    if (!Array.isArray(poolQuestions) || poolQuestions.length === 0) {
      return attempt;
    }

    const poolMap = new Map(poolQuestions.map((q) => [q._id.toString(), q]));
    const resolved = attempt.assignedQuestionIds.map((id) => poolMap.get(String(id))).filter(Boolean);
    const uniqueResolved = dedupeUniqueQuestions(resolved);
    if (uniqueResolved.length === resolved.length && resolved.length === attempt.assignedQuestionIds.length) {
      return attempt;
    }

    // Preserve any question that already has a run or submit submission
    const subs = await codingAttemptRepo.findSubmissionsByAttempt(attempt._id).catch(() => []);
    const protectedIds = new Set(subs.map((s) => String(s.questionId)));

    const repaired = repairDuplicateAssignedQuestions(
      poolQuestions,
      attempt.assignedQuestionIds,
      Number(exam?.questionsPerCandidate || attempt.assignedQuestionIds.length || 0),
      protectedIds
    );
    if (!repaired.changed && repaired.questionIds.length === attempt.assignedQuestionIds.length) {
      return attempt;
    }

    const nextMaxScore = repaired.questions.reduce((sum, q) => sum + Number(q.maxMarks || 0), 0);
    return codingAttemptRepo.updateAttemptById(attempt._id, {
      assignedQuestionIds: repaired.questionIds,
      ...(nextMaxScore > 0 ? { maxScore: nextMaxScore } : {}),
    });
  }

  assertAttemptOwnership(attempt, authUser) {
    if (!attempt) {
      throw new AppError("Coding examination attempt not found.", 404);
    }
    if (authUser.role !== "admin" && attempt.candidateEmail !== authUser.email) {
      throw new AppError("Forbidden: you do not have access to this examination attempt.", 403);
    }
  }

  async validateOrClaimSession(attempt, sessionId, { forceTakeover = false } = {}) {
    if (!sessionId || !attempt) return attempt;
    const cleanId = String(sessionId).trim().slice(0, 128);
    if (!cleanId) return attempt;

    if (attempt.activeSessionId && attempt.activeSessionId !== cleanId) {
      const hbAgeMs = attempt.lastHeartbeatAt
        ? Date.now() - new Date(attempt.lastHeartbeatAt).getTime()
        : Infinity;
      if (hbAgeMs < 45000 && !forceTakeover) {
        throw new AppError(
          "An active session for this examination is already open in another tab or browser.",
          409,
          { code: "CONCURRENT_SESSION_DETECTED" }
        );
      }
    }

    return codingAttemptRepo.updateAttemptById(attempt._id, {
      activeSessionId: cleanId,
      lastHeartbeatAt: new Date(),
    });
  }

  async evaluatePendingDrafts(attempt, exam, settings, authUser) {
    const drafts = Array.isArray(attempt.savedDrafts) ? attempt.savedDrafts : [];
    if (drafts.length === 0) return;

    const existingSubs = await codingAttemptRepo.findSubmissionsByAttempt(attempt._id);
    const maxSubs = Number(settings?.maxSubmissionsPerQuestion || 0);

    for (const draft of drafts) {
      try {
        if (!draft.sourceCode || !draft.sourceCode.trim()) continue;
        const qIdStr = draft.questionId.toString();
        const question = await codingQuestionRepo.findById(draft.questionId);
        if (!question) continue;

        const starter = question.starterTemplates?.[draft.language] || "";
        if (starter && draft.sourceCode.trim() === starter.trim()) continue;

        const qSubs = existingSubs.filter(
          (s) => s.questionId.toString() === qIdStr && s.submissionType === "submit"
        );
        if (maxSubs > 0 && qSubs.length >= maxSubs) continue;

        const latestSubTs = qSubs.length > 0 ? new Date(qSubs[0].createdAt).getTime() : 0;
        const draftTs = draft.updatedAt ? new Date(draft.updatedAt).getTime() : 0;
        if (qSubs.length > 0 && draftTs <= latestSubTs) continue;

        const targetTestCases = await codingQuestionRepo.findTestCasesByQuestion(question._id, {
          includeHidden: true,
        });
        const pendingSubmission = await codingAttemptRepo.createSubmission({
          attemptId: attempt._id,
          examId: exam._id,
          questionId: question._id,
          candidateId: authUser?.id || attempt.candidateId || null,
          candidateEmail: authUser?.email || attempt.candidateEmail,
          submissionType: "submit",
          language: draft.language,
          sourceCode: draft.sourceCode,
          verdict: "PENDING",
          sampleTotal: targetTestCases.filter((tc) => !tc.isHidden && tc.visibility !== "hidden").length,
          hiddenTotal: targetTestCases.filter((tc) => tc.isHidden || tc.visibility === "hidden").length,
          maxMarks: Number(question.maxMarks || 0),
        });

        const evalResult = await judgeService.evaluateTestCases({
          language: draft.language,
          sourceCode: draft.sourceCode,
          testCases: targetTestCases,
          timeLimitMs: question.timeLimitMs || 2000,
          memoryLimitMb: question.memoryLimitMb || 256,
          comparisonConfig: settings?.outputComparison || {},
          leetcodeMeta: question.leetcodeMeta || null,
        });

        const { scoreAwarded, caseMarks, perCaseMax } = computeSubmissionScore({
          caseResults: evalResult.results,
          questionMaxMarks: Number(question.maxMarks || 0),
          scoringMode: settings?.scoringMode || "weighted",
          isSubmit: true,
        });

        let samplePassed = 0;
        let hiddenPassed = 0;
        const resultRows = evalResult.results.map((r, idx) => {
          if (r.passed) {
            if (r.isHidden) hiddenPassed++;
            else samplePassed++;
          }
          return {
            submissionId: pendingSubmission._id,
            testCaseId: r.testCaseId,
            questionId: question._id,
            isHidden: r.isHidden,
            status: r.status,
            passed: r.passed,
            actualOutput: r.actualOutput || "",
            errorOutput: r.errorOutput || "",
            executionTimeMs: r.executionTimeMs || 0,
            memoryKb: r.memoryKb || 0,
            marksAwarded: caseMarks[idx] ?? 0,
            maxMarks: perCaseMax?.[idx] ?? 0,
          };
        });
        if (resultRows.length > 0) {
          await codingAttemptRepo.createSubmissionResults(resultRows);
        }

        await codingAttemptRepo.updateSubmissionById(pendingSubmission._id, {
          verdict: evalResult.verdict,
          compileOutput: evalResult.compileOutput || "",
          executionTimeMs: evalResult.executionTimeMs || 0,
          memoryKb: evalResult.memoryKb || 0,
          samplePassed,
          hiddenPassed,
          scoreAwarded,
        });
      } catch (err) {
        console.error("Auto-submit draft evaluation warning:", err.message);
      }
    }
  }

  async finalizeExpiredAttempt(attempt, exam, settings, authUser = null) {
    if (!attempt) return attempt;
    const key = attempt._id.toString();
    if (activeFinalizations.has(key)) {
      return activeFinalizations.get(key);
    }

    const work = (async () => {
      const freshAttempt = await codingAttemptRepo.findAttemptById(attempt._id);
      if (!freshAttempt || freshAttempt.status !== "in_progress") {
        return freshAttempt || attempt;
      }

      if (settings?.autoSubmitOnTimeUp !== false) {
        await this.evaluatePendingDrafts(freshAttempt, exam, settings, authUser);
        const submissions = await codingAttemptRepo.findSubmissionsByAttempt(freshAttempt._id);
        const totalScore = aggregateAttemptScore(submissions, settings?.submissionAggregation || "best");
        const claimed = await codingAttemptRepo.atomicClaimForSubmit(freshAttempt._id, {
          status: "submitted",
          submittedAt: new Date(),
          submissionMode: "auto_time_up",
          totalScore,
        });
        const finalDoc = claimed || (await codingAttemptRepo.findAttemptById(freshAttempt._id));
        // Re-sync totalScore monotonically after claim so concurrent submissions never leave stale 0
        const latestSubs = await codingAttemptRepo.findSubmissionsByAttempt(freshAttempt._id);
        const finalScore = aggregateAttemptScore(latestSubs, settings?.submissionAggregation || "best");
        if (finalDoc && finalScore > Number(finalDoc.totalScore || 0)) {
          return codingAttemptRepo.updateAttemptById(freshAttempt._id, { totalScore: finalScore });
        }
        return finalDoc;
      }
      return codingAttemptRepo.updateAttemptById(freshAttempt._id, {
        status: "expired",
        submittedAt: new Date(),
      });
    })().finally(() => {
      activeFinalizations.delete(key);
    });

    activeFinalizations.set(key, work);
    return work;
  }

  async assertAttemptWritable(attempt, exam, now = new Date(), authUser = null) {
    if (attempt.attemptsDisabled || attempt.isTerminated || attempt.status === "terminated") {
      throw new AppError("Attempt has been disabled or terminated due to security threshold policy.", 403);
    }
    if (attempt.status === "submitted") {
      throw new AppError("Examination already submitted. Modifications are not permitted.", 403);
    }
    if (attempt.status === "expired") {
      throw new AppError("Examination attempt time has expired.", 403);
    }

    const isQaStaff = this.isQaStaffRole(authUser);
    const effectiveDeadlineMs = isQaStaff
      ? new Date(attempt.expiresAt).getTime()
      : Math.min(new Date(attempt.expiresAt).getTime(), new Date(exam.endTime).getTime());

    if (now.getTime() > effectiveDeadlineMs) {
      const settings = await codingExamRepo.getSettings(exam._id);
      await this.finalizeExpiredAttempt(attempt, exam, settings, authUser);
      throw new AppError("Your examination duration has expired and edits are locked.", 403);
    }

    this.assertExamWindowOpen(exam, now, authUser);
  }

  async joinExamByCode(examCode, authUser) {
    const cleanCode = String(examCode || "").trim().toUpperCase();
    if (!cleanCode) {
      throw new AppError("Please provide a valid examination access code.", 400);
    }

    const exam = await codingExamRepo.findByCode(cleanCode);
    if (!exam) {
      throw new AppError("Invalid exam access code.", 404);
    }

    const now = new Date();
    this.assertExamWindowOpen(exam, now, authUser);

    if (exam.allowCodeJoin === false) {
      this.assertCandidateAssigned(exam, authUser);
    }

    const emailMatch = (exam.assignedCandidates || []).includes(authUser.email);
    const regMatch = authUser.registerId && (exam.assignedRegisterIds || []).includes(authUser.registerId);
    const batchMatch = authUser.batch && (exam.assignedBatches || []).includes(authUser.batch);

    let syncedExam = exam;
    if (!emailMatch && !regMatch && !batchMatch) {
      syncedExam = await codingExamRepo.assignTargets(exam._id, {
        candidateEmails: [authUser.email],
      });
    }

    const existing = await codingAttemptRepo.findAttemptByExamAndEmail(exam._id, authUser.email);
    if (existing) {
      if (existing.isTerminated || existing.status === "terminated") {
        throw new AppError("Your attempt was terminated and cannot be resumed.", 403);
      }
      if (existing.status === "submitted") {
        throw new AppError("You have already submitted this coding examination.", 403);
      }
      if (existing.status === "expired" || now.getTime() > new Date(existing.expiresAt).getTime()) {
        throw new AppError("Your attempt duration has expired.", 403);
      }
    }

    const poolCount = (syncedExam.questionIds || []).length;
    const drawCount = Number(syncedExam.questionsPerCandidate || 0);
    const effectiveQuestionCount =
      existing?.assignedQuestionIds?.length > 0
        ? existing.assignedQuestionIds.length
        : drawCount > 0 && poolCount > 0
          ? Math.min(drawCount, poolCount)
          : poolCount;

    return {
      exam: {
        _id: syncedExam._id,
        title: syncedExam.title,
        examCode: syncedExam.examCode,
        durationMinutes: syncedExam.durationMinutes,
        questionCount: effectiveQuestionCount,
        questionsPerCandidate: drawCount,
        totalMarks: syncedExam.totalMarks,
      },
      attemptStatus: existing ? existing.status : "not_started",
    };
  }

  async getAssignedExams(authUser) {
    const exams = await codingExamRepo.findAssignedForCandidate({
      email: authUser.email,
      registerId: authUser.registerId,
      batch: authUser.batch,
    });

    const enriched = await Promise.all(
      exams.map(async (exam) => {
        const [attempt, settings] = await Promise.all([
          codingAttemptRepo.findAttemptByExamAndEmail(exam._id, authUser.email),
          codingExamRepo.getSettings(exam._id),
        ]);
        const poolCount = (exam.questionIds || []).length;
        const drawCount = Number(exam.questionsPerCandidate || 0);
        const effectiveCount =
          attempt?.assignedQuestionIds?.length > 0
            ? attempt.assignedQuestionIds.length
            : drawCount > 0 && poolCount > 0
              ? Math.min(drawCount, poolCount)
              : poolCount;

        return {
          _id: exam._id,
          title: exam.title,
          examCode: exam.examCode,
          description: exam.description,
          durationMinutes: exam.durationMinutes,
          startTime: exam.startTime,
          endTime: exam.endTime,
          totalMarks: attempt?.maxScore || exam.totalMarks,
          questionCount: effectiveCount,
          questionsPerCandidate: drawCount,
          allowedLanguages: settings?.allowedLanguages || ["java", "python", "cpp", "c", "javascript"],
          attemptStatus: attempt ? attempt.status : "not_started",
          attemptId: attempt ? attempt._id : null,
        };
      })
    );

    return enriched;
  }

  async startExam(examId, authUser, { sessionId = null, forceTakeover = false } = {}) {
    const exam = await codingExamRepo.findById(examId);
    if (!exam) throw new AppError("Coding examination not found.", 404);

    this.assertCandidateAssigned(exam, authUser);

    const now = new Date();
    this.assertExamWindowOpen(exam, now, authUser);

    let existing = await codingAttemptRepo.findAttemptByExamAndEmail(exam._id, authUser.email);
    const settings = await codingExamRepo.getSettings(exam._id);

    if (existing) {
      if (existing.isTerminated || existing.status === "terminated") {
        throw new AppError("Your attempt was terminated and cannot be resumed.", 403);
      }
      if (existing.status === "submitted") {
        throw new AppError("You have already submitted this coding examination.", 403);
      }
      if (existing.status === "expired" || now.getTime() > new Date(existing.expiresAt).getTime()) {
        await this.finalizeExpiredAttempt(existing, exam, settings, authUser);
        throw new AppError("Your attempt duration has expired.", 403);
      }
      existing = await this.validateOrClaimSession(existing, sessionId, { forceTakeover });
      const poolForRepair = await codingQuestionRepo.findByExamId(exam._id);
      existing = await this.ensureUniqueAssignedQuestionsForAttempt(existing, exam, poolForRepair);
      const remainingSeconds = Math.max(0, Math.floor((new Date(existing.expiresAt).getTime() - now.getTime()) / 1000));
      return {
        attempt: existing,
        settings,
        resumed: true,
        serverTime: now.toISOString(),
        remainingSeconds,
      };
    }

    const durationDeadline = now.getTime() + exam.durationMinutes * 60 * 1000;
    const examEndMs = new Date(exam.endTime).getTime();
    const expiresAt = this.isQaStaffRole(authUser)
      ? new Date(durationDeadline)
      : new Date(Math.min(durationDeadline, examEndMs));

    const questionPool = await codingQuestionRepo.findByExamId(exam._id);
    const seat = await findStudentSeat(exam.examCode, authUser.email, authUser.registerId);
    const targetPerCandidate = Number(exam.questionsPerCandidate || 0);
    let chosenQuestions;
    if (seat?.assignedQuestionIds?.length > 0) {
      const poolMap = new Map(questionPool.map((q) => [q._id.toString(), q]));
      const fromSeat = dedupeUniqueQuestions(
        seat.assignedQuestionIds.map((id) => poolMap.get(String(id))).filter(Boolean)
      );
      if (fromSeat.length > 0) {
        if (targetPerCandidate > 0 && fromSeat.length < targetPerCandidate) {
          const repairedSeat = repairDuplicateAssignedQuestions(
            questionPool,
            fromSeat.map((q) => q._id),
            targetPerCandidate
          );
          chosenQuestions = repairedSeat.questions;
        } else {
          chosenQuestions = fromSeat;
        }
      } else {
        chosenQuestions = this.selectRandomQuestions(questionPool, targetPerCandidate);
      }
    } else {
      chosenQuestions = this.selectRandomQuestions(questionPool, targetPerCandidate);
    }
    const assignedQuestionIds = chosenQuestions.map((q) => q._id);
    const computedMaxScore =
      chosenQuestions.length > 0
        ? chosenQuestions.reduce((sum, q) => sum + Number(q.maxMarks || 0), 0)
        : exam.totalMarks || 0;

    let attemptObj;
    try {
      const created = await codingAttemptRepo.createAttempt({
        examId: exam._id,
        examCode: exam.examCode,
        candidateId: authUser.id,
        candidateEmail: authUser.email,
        candidateName: authUser.name,
        registerId: authUser.registerId,
        status: "in_progress",
        startedAt: now,
        expiresAt,
        assignedQuestionIds,
        activeSessionId: sessionId ? String(sessionId).trim().slice(0, 128) : "",
        lastHeartbeatAt: now,
        maxScore: computedMaxScore,
      });
      attemptObj = created.toObject();
    } catch (err) {
      if (err?.code === 11000) {
        // Handle duplicate concurrent start race cleanly
        const winner = await codingAttemptRepo.findAttemptByExamAndEmail(exam._id, authUser.email);
        if (winner) {
          const synced = await this.validateOrClaimSession(winner, sessionId, { forceTakeover });
          const remainingSeconds = Math.max(0, Math.floor((new Date(synced.expiresAt).getTime() - now.getTime()) / 1000));
          return {
            attempt: synced,
            settings,
            resumed: true,
            serverTime: now.toISOString(),
            remainingSeconds,
          };
        }
      }
      throw err;
    }

    const remainingSeconds = Math.max(0, Math.floor((expiresAt.getTime() - now.getTime()) / 1000));
    return {
      attempt: attemptObj,
      settings,
      resumed: false,
      serverTime: now.toISOString(),
      remainingSeconds,
    };
  }

  async getExamQuestions(examId, authUser, { sessionId = null, forceTakeover = false } = {}) {
    const exam = await codingExamRepo.findById(examId);
    if (!exam) throw new AppError("Coding examination not found.", 404);

    this.assertCandidateAssigned(exam, authUser);
    const now = new Date();
    this.assertExamWindowOpen(exam, now, authUser);

    let attempt = await codingAttemptRepo.findAttemptByExamAndEmail(exam._id, authUser.email);
    if (!attempt) {
      throw new AppError("You must start the coding examination before retrieving questions.", 403);
    }
    if (attempt.isTerminated || attempt.status === "terminated") {
      throw new AppError("Your attempt has been terminated.", 403);
    }
    if (attempt.status === "submitted") {
      throw new AppError("Examination already submitted.", 403);
    }

    const settings = await codingExamRepo.getSettings(exam._id);
    if (attempt.status === "expired" || now.getTime() > new Date(attempt.expiresAt).getTime()) {
      await this.finalizeExpiredAttempt(attempt, exam, settings, authUser);
      throw new AppError("Your attempt duration has expired.", 403);
    }

    attempt = await this.validateOrClaimSession(attempt, sessionId, { forceTakeover });

    const [poolQuestions, sampleCases] = await Promise.all([
      codingQuestionRepo.findByExamId(exam._id),
      codingQuestionRepo.findSampleTestCasesByExam(exam._id),
    ]);

    const seat = await findStudentSeat(exam.examCode, authUser.email, authUser.registerId);
    if (!attempt.assignedQuestionIds?.length && poolQuestions.length > 0) {
      let drawn = [];
      if (seat?.assignedQuestionIds?.length > 0) {
        const poolMap = new Map(poolQuestions.map((q) => [q._id.toString(), q]));
        drawn = dedupeUniqueQuestions(
          seat.assignedQuestionIds.map((id) => poolMap.get(String(id))).filter(Boolean)
        );
      }
      if (drawn.length === 0 && Number(exam.questionsPerCandidate || 0) > 0) {
        drawn = this.selectRandomQuestions(poolQuestions, exam.questionsPerCandidate);
      }
      if (drawn.length > 0) {
        const drawnIds = drawn.map((q) => q._id);
        const drawnMax = drawn.reduce((sum, q) => sum + Number(q.maxMarks || 0), 0);
        attempt = await codingAttemptRepo.updateAttemptById(attempt._id, {
          assignedQuestionIds: drawnIds,
          maxScore: drawnMax,
        });
      }
    } else if (attempt.assignedQuestionIds?.length > 0 && poolQuestions.length > 0) {
      attempt = await this.ensureUniqueAssignedQuestionsForAttempt(attempt, exam, poolQuestions);
    }

    const questions = this.scopeQuestionsToAttempt(poolQuestions, attempt);
    const assignedQSet = new Set(questions.map((q) => q._id.toString()));

    const samplesByQuestion = new Map();
    for (const tc of sampleCases) {
      const qKey = tc.questionId.toString();
      if (!assignedQSet.has(qKey)) continue;
      if (!samplesByQuestion.has(qKey)) samplesByQuestion.set(qKey, []);
      samplesByQuestion.get(qKey).push({
        _id: tc._id,
        input: tc.input,
        expectedOutput: tc.expectedOutput,
        explanation: tc.explanation,
        weightage: tc.weightage,
        order: tc.order,
      });
    }

    const sanitizedQuestions = questions.map((q, idx) => ({
      _id: q._id,
      title: q.title,
      difficulty: q.difficulty,
      topicTags: q.topicTags,
      problemStatement: q.problemStatement,
      problemHtml: q.problemHtml || "",
      inputFormat: q.inputFormat,
      outputFormat: q.outputFormat,
      constraints: q.constraints,
      examples: q.examples || [],
      leetcodeMeta: q.leetcodeMeta || null,
      timeLimitMs: q.timeLimitMs,
      memoryLimitMb: q.memoryLimitMb,
      allowedLanguages: q.allowedLanguages,
      starterTemplates: q.starterTemplates,
      maxMarks: q.maxMarks,
      order: idx,
      sampleTestCases: samplesByQuestion.get(q._id.toString()) || [],
    }));

    const scopedTotalMarks = sanitizedQuestions.reduce((sum, q) => sum + Number(q.maxMarks || 0), 0);
    const remainingSeconds = Math.max(0, Math.floor((new Date(attempt.expiresAt).getTime() - now.getTime()) / 1000));

    return {
      exam: {
        _id: exam._id,
        title: exam.title,
        examCode: exam.examCode,
        durationMinutes: exam.durationMinutes,
        startTime: exam.startTime,
        endTime: exam.endTime,
        totalMarks: Number(attempt.maxScore || scopedTotalMarks || exam.totalMarks || 0),
        questionsPerCandidate: Number(exam.questionsPerCandidate || 0),
        poolQuestionCount: poolQuestions.length,
      },
      candidate: {
        name: attempt.candidateName || authUser.name || "Candidate",
        email: attempt.candidateEmail || authUser.email,
        registerId: attempt.registerId || authUser.registerId || "",
      },
      attemptId: attempt._id,
      expiresAt: attempt.expiresAt,
      serverTime: now.toISOString(),
      remainingSeconds,
      submitUnlocked: Boolean(attempt.submitUnlocked),
      requireAdminSubmitApproval: settings?.requireAdminSubmitApproval !== false,
      lastActiveQuestionId: attempt.lastActiveQuestionId || null,
      lastSavedAt: attempt.lastSavedAt || null,
      seatInfo: seat
        ? {
            roomName: seat.roomName,
            row: seat.row,
            col: seat.col,
            seatLabel: seat.seatLabel,
            assignedSet: seat.assignedSet || "",
          }
        : null,
      settings,
      questions: sanitizedQuestions,
      savedDrafts: attempt.savedDrafts || [],
    };
  }

  async heartbeatAttempt(attemptId, authUser, { sessionId = null } = {}) {
    let attempt = await codingAttemptRepo.findAttemptById(attemptId);
    this.assertAttemptOwnership(attempt, authUser);

    const exam = await codingExamRepo.findById(attempt.examId);
    if (!exam) throw new AppError("Associated coding examination not found.", 404);

    if (attempt.status === "in_progress") {
      attempt = await this.validateOrClaimSession(attempt, sessionId);
    }

    const now = new Date();
    const effectiveDeadlineMs = this.isQaStaffRole(authUser)
      ? new Date(attempt.expiresAt).getTime()
      : Math.min(new Date(attempt.expiresAt).getTime(), new Date(exam.endTime).getTime());

    const settings = await codingExamRepo.getSettings(exam._id);
    let autoSubmitted = false;
    if (attempt.status === "in_progress" && now.getTime() >= effectiveDeadlineMs) {
      attempt = await this.finalizeExpiredAttempt(attempt, exam, settings, authUser);
      autoSubmitted = attempt.status === "submitted";
    }

    const remainingSeconds =
      attempt.status === "in_progress"
        ? Math.max(0, Math.floor((effectiveDeadlineMs - now.getTime()) / 1000))
        : 0;

    const showScoresToCandidate = Boolean(settings?.showScoresToCandidate);

    return {
      serverTime: now.toISOString(),
      expiresAt: attempt.expiresAt,
      remainingSeconds,
      status: attempt.status,
      isLocked: attempt.status !== "in_progress" || Boolean(attempt.attemptsDisabled || attempt.isTerminated),
      terminated: attempt.status === "terminated" || Boolean(attempt.isTerminated),
      terminationReason: attempt.terminationReason || "",
      submitUnlocked: Boolean(attempt.submitUnlocked),
      requireAdminSubmitApproval: settings?.requireAdminSubmitApproval !== false,
      scoresHidden: !showScoresToCandidate,
      autoSubmitted,
      totalScore: showScoresToCandidate ? attempt.totalScore || 0 : null,
      maxScore: attempt.maxScore || exam.totalMarks || 0,
      lastSavedAt: attempt.lastSavedAt || null,
      lastActiveQuestionId: attempt.lastActiveQuestionId || null,
    };
  }

  async saveSourceCode(attemptId, dto, authUser, { sessionId = null } = {}) {
    const attempt = await codingAttemptRepo.findAttemptById(attemptId);
    this.assertAttemptOwnership(attempt, authUser);

    const exam = await codingExamRepo.findById(attempt.examId);
    if (!exam) throw new AppError("Associated coding examination not found.", 404);

    await this.assertAttemptWritable(attempt, exam, new Date(), authUser);
    await this.validateOrClaimSession(attempt, sessionId);

    const question = await codingQuestionRepo.findById(dto.questionId);
    if (!this.questionBelongsToExam(question, exam, attempt)) {
      throw new AppError("Question does not belong to your assigned examination paper.", 400);
    }

    const settings = await codingExamRepo.getSettings(exam._id);
    if (dto.submissionType === "submit" && settings?.requireAdminSubmitApproval !== false && !attempt.submitUnlocked) {
      throw new AppError(
        "Submit button is locked. Please ask the administrator to inspect your code and activate Submit access.",
        403,
        { code: "SUBMIT_NOT_ACTIVATED" }
      );
    }
    const allowedLangs = settings?.allowedLanguages?.length ? settings.allowedLanguages : question.allowedLanguages;
    if (!allowedLangs.includes(dto.language)) {
      throw new AppError(`Language '${dto.language}' is not permitted for this examination.`, 400);
    }

    const updated = await codingAttemptRepo.upsertDraft(attemptId, dto);
    return {
      attemptId: updated._id,
      questionId: dto.questionId,
      lastActiveQuestionId: updated.lastActiveQuestionId,
      language: dto.language,
      savedAt: updated.lastSavedAt || new Date(),
      serverTime: new Date().toISOString(),
    };
  }

  async runCode(attemptId, dto, authUser) {
    const attempt = await codingAttemptRepo.findAttemptById(attemptId);
    this.assertAttemptOwnership(attempt, authUser);

    const exam = await codingExamRepo.findById(attempt.examId);
    if (!exam) throw new AppError("Associated coding examination not found.", 404);

    await this.assertAttemptWritable(attempt, exam, new Date(), authUser);

    const settings = await codingExamRepo.getSettings(exam._id);
    const maxPerMin = settings?.maxRunAttemptsPerMinute || 20;
    enforceRunRateLimit(`${attemptId}:${authUser.email}`, maxPerMin);

    let question = null;
    if (dto.questionId) {
      question = await codingQuestionRepo.findById(dto.questionId);
      if (!this.questionBelongsToExam(question, exam, attempt)) {
        throw new AppError("Question does not belong to your assigned examination paper.", 400);
      }
      // Keep draft synced on run to prevent accidental loss
      await codingAttemptRepo.upsertDraft(attemptId, {
        questionId: question._id,
        language: dto.language,
        sourceCode: dto.sourceCode,
      });
    }

    const allowedLangs = settings?.allowedLanguages?.length
      ? settings.allowedLanguages
      : (question?.allowedLanguages || ["java"]);
    if (!allowedLangs.includes(dto.language)) {
      throw new AppError(`Language '${dto.language}' is not permitted for this examination.`, 400);
    }

    const execResult = await judgeService.executeCode({
      language: dto.language,
      sourceCode: dto.sourceCode,
      stdin: dto.stdin,
      timeLimitMs: question?.timeLimitMs || 3000,
      memoryLimitMb: question?.memoryLimitMb || 256,
      leetcodeMeta: question?.leetcodeMeta || null,
    });

    if (question) {
      const storedVerdict = execResult.verdict === "OK" ? "AC" : execResult.verdict;
      await codingAttemptRepo.createSubmission({
        attemptId: attempt._id,
        examId: exam._id,
        questionId: question._id,
        candidateId: authUser.id,
        candidateEmail: authUser.email,
        submissionType: "run",
        language: dto.language,
        sourceCode: dto.sourceCode,
        verdict: storedVerdict,
        compileOutput: execResult.compileOutput || "",
        executionTimeMs: execResult.executionTimeMs || 0,
        memoryKb: execResult.memoryKb || 0,
        maxMarks: question.maxMarks || 0,
      });
    }

    return execResult;
  }

  async createSubmission(attemptId, dto, authUser, { idempotencyKey = null } = {}) {
    const attempt = await codingAttemptRepo.findAttemptById(attemptId);
    this.assertAttemptOwnership(attempt, authUser);

    const cleanClientKey = idempotencyKey ? String(idempotencyKey).trim().slice(0, 128) : "";

    if (cleanClientKey) {
      const existingDup = await codingAttemptRepo.findSubmissionByClientKey(attempt._id, cleanClientKey);
      if (existingDup) {
        const dupSettings = await codingExamRepo.getSettings(attempt.examId);
        return this.formatExistingSubmissionResponse(existingDup, dupSettings);
      }
    }

    const exam = await codingExamRepo.findById(attempt.examId);
    if (!exam) throw new AppError("Associated coding examination not found.", 404);

    await this.assertAttemptWritable(attempt, exam, new Date(), authUser);

    const question = await codingQuestionRepo.findById(dto.questionId);
    if (!this.questionBelongsToExam(question, exam, attempt)) {
      throw new AppError("Question does not belong to your assigned examination paper.", 400);
    }

    const settings = await codingExamRepo.getSettings(exam._id);
    if (dto.submissionType === "submit" && settings?.requireAdminSubmitApproval !== false && !attempt.submitUnlocked) {
      throw new AppError(
        "Submit button is locked. Please ask the administrator to inspect your code and activate Submit access.",
        403,
        { code: "SUBMIT_NOT_ACTIVATED" }
      );
    }
    const allowedLangs = settings?.allowedLanguages?.length ? settings.allowedLanguages : question.allowedLanguages;
    if (!allowedLangs.includes(dto.language)) {
      throw new AppError(`Language '${dto.language}' is not permitted for this examination.`, 400);
    }

    // Enforce submission limit if configured (> 0)
    const maxSubs = Number(settings?.maxSubmissionsPerQuestion || 0);
    if (dto.submissionType === "submit" && maxSubs > 0) {
      const existingCount = await codingAttemptRepo.countQuestionSubmissions(attempt._id, question._id, "submit");
      if (existingCount >= maxSubs) {
        throw new AppError(
          `Submission limit reached: maximum ${maxSubs} submission(s) allowed for this question.`,
          403
        );
      }
    }

    // Keep draft synced on submission
    await codingAttemptRepo.upsertDraft(attemptId, dto);

    // Retrieve hidden & sample test cases strictly on backend
    const allTestCases = await codingQuestionRepo.findTestCasesByQuestion(question._id, { includeHidden: true });
    const targetTestCases =
      dto.submissionType === "test"
        ? allTestCases.filter((tc) => !tc.isHidden && tc.visibility !== "hidden")
        : allTestCases;

    const sampleCount = allTestCases.filter((tc) => !tc.isHidden && tc.visibility !== "hidden").length;
    const hiddenCount = allTestCases.filter((tc) => tc.isHidden || tc.visibility === "hidden").length;
    const questionMaxMarks = Number(question.maxMarks || 0);

    // Step 5: Persist submission immediately (with retry idempotency key if supplied)
    let pendingSubmission;
    try {
      pendingSubmission = await codingAttemptRepo.createSubmission({
        attemptId: attempt._id,
        examId: exam._id,
        questionId: question._id,
        candidateId: authUser.id,
        candidateEmail: authUser.email,
        submissionType: dto.submissionType,
        language: dto.language,
        sourceCode: dto.sourceCode,
        verdict: "PENDING",
        sampleTotal: sampleCount,
        hiddenTotal: hiddenCount,
        maxMarks: questionMaxMarks,
        ...(cleanClientKey ? { clientSubmissionId: cleanClientKey } : {}),
      });
    } catch (err) {
      if (err?.code === 11000 && cleanClientKey) {
        const racedDup = await codingAttemptRepo.findSubmissionByClientKey(attempt._id, cleanClientKey);
        if (racedDup) {
          return this.formatExistingSubmissionResponse(racedDup);
        }
      }
      throw err;
    }

    let evalResult;
    try {
      evalResult = targetTestCases.length > 0
        ? await judgeService.evaluateTestCases({
            language: dto.language,
            sourceCode: dto.sourceCode,
            testCases: targetTestCases,
            timeLimitMs: question.timeLimitMs || 3000,
            memoryLimitMb: question.memoryLimitMb || 256,
            comparisonConfig: settings?.outputComparison || {},
            leetcodeMeta: question.leetcodeMeta || null,
          })
        : {
            provider: judgeService.getProvider(),
            verdict: "AC",
            compileOutput: "",
            executionTimeMs: 0,
            memoryKb: 0,
            results: [],
          };
    } catch (execErr) {
      const failedSubmission = await codingAttemptRepo.updateSubmissionById(pendingSubmission._id, {
        verdict: "IE",
        compileOutput: execErr.message || "Internal evaluation error",
        scoreAwarded: 0,
      });
      if (!settings?.showScoresToCandidate && dto.submissionType === "submit") {
        return buildMaskedSubmissionResponse(failedSubmission);
      }
      return {
        submission: failedSubmission,
        results: [],
        summary: {
          totalTestCases: targetTestCases.length,
          passedTestCases: 0,
          failedTestCases: targetTestCases.length,
          executionTimeMs: 0,
          memoryKb: 0,
          verdict: "IE",
          verdictLabel: getVerdictLabel("IE"),
          scoreAwarded: 0,
          maxMarks: questionMaxMarks,
        },
      };
    }

    const { scoreAwarded, caseMarks, perCaseMax } = computeSubmissionScore({
      caseResults: evalResult.results,
      questionMaxMarks,
      scoringMode: settings?.scoringMode || "weighted",
      isSubmit: dto.submissionType === "submit",
    });

    let samplePassed = 0;
    let hiddenPassed = 0;

    const caseDetailsById = new Map(targetTestCases.map((tc) => [tc._id.toString(), tc]));
    const resultRowsToInsert = evalResult.results.map((r, idx) => {
      if (r.passed) {
        if (r.isHidden) hiddenPassed++;
        else samplePassed++;
      }

      return {
        submissionId: pendingSubmission._id,
        testCaseId: r.testCaseId,
        questionId: question._id,
        isHidden: r.isHidden,
        status: r.status,
        passed: r.passed,
        actualOutput: r.actualOutput || "",
        errorOutput: r.errorOutput || "",
        executionTimeMs: r.executionTimeMs || 0,
        memoryKb: r.memoryKb || 0,
        marksAwarded: caseMarks[idx] ?? 0,
        maxMarks: perCaseMax?.[idx] ?? 0,
      };
    });

    const createdResults = resultRowsToInsert.length > 0
      ? await codingAttemptRepo.createSubmissionResults(resultRowsToInsert)
      : [];

    const finalizedSubmission = await codingAttemptRepo.updateSubmissionById(pendingSubmission._id, {
      verdict: evalResult.verdict,
      compileOutput: evalResult.compileOutput || "",
      executionTimeMs: evalResult.executionTimeMs || 0,
      memoryKb: evalResult.memoryKb || 0,
      samplePassed,
      hiddenPassed,
      scoreAwarded,
    });

    // Update live attempt totalScore according to configured aggregation policy ("best" vs "last")
    if (dto.submissionType === "submit") {
      const allSubs = await codingAttemptRepo.findSubmissionsByAttempt(attempt._id);
      const totalScore = aggregateAttemptScore(allSubs, settings?.submissionAggregation || "best");
      await codingAttemptRepo.updateAttemptById(attempt._id, { totalScore });
    }

    // Sanitize hidden test cases before returning to candidate
    const showScoresToCandidate = Boolean(settings?.showScoresToCandidate);
    if (!showScoresToCandidate && dto.submissionType === "submit") {
      return buildMaskedSubmissionResponse(finalizedSubmission);
    }

    const sanitizedResults = createdResults.map((doc) => {
      const r = doc.toObject ? doc.toObject() : doc;
      if (r.isHidden) {
        return {
          _id: r._id,
          testCaseId: r.testCaseId,
          isHidden: true,
          status: r.status,
          passed: r.passed,
          executionTimeMs: r.executionTimeMs,
          memoryKb: r.memoryKb,
          marksAwarded: r.marksAwarded,
          maxMarks: r.maxMarks,
        };
      }
      const tc = caseDetailsById.get(r.testCaseId.toString());
      return {
        ...r,
        input: tc?.input || "",
        expectedOutput: tc?.expectedOutput || "",
      };
    });

    const totalCases = targetTestCases.length;
    const passedCases = samplePassed + hiddenPassed;

    return {
      submission: finalizedSubmission,
      results: sanitizedResults,
      summary: {
        totalTestCases: totalCases,
        passedTestCases: passedCases,
        failedTestCases: Math.max(0, totalCases - passedCases),
        executionTimeMs: evalResult.executionTimeMs || 0,
        memoryKb: evalResult.memoryKb || 0,
        verdict: evalResult.verdict,
        verdictLabel: getVerdictLabel(evalResult.verdict),
        scoreAwarded,
        maxMarks: questionMaxMarks,
      },
    };
  }

  async formatExistingSubmissionResponse(submission, settings = null) {
    const resolvedSettings = settings || (await codingExamRepo.getSettings(submission.examId));
    if (!resolvedSettings?.showScoresToCandidate && submission.submissionType === "submit") {
      return buildMaskedSubmissionResponse(submission, { duplicateRetry: true });
    }

    const rawResults = await codingAttemptRepo.findSubmissionResults(submission._id);
    const testCases = await codingQuestionRepo.findTestCasesByQuestion(submission.questionId, {
      includeHidden: true,
    });
    const tcMap = new Map(testCases.map((tc) => [tc._id.toString(), tc]));
    const sanitizedResults = rawResults.map((r) => {
      if (r.isHidden) {
        return {
          _id: r._id,
          testCaseId: r.testCaseId,
          isHidden: true,
          status: r.status,
          passed: r.passed,
          executionTimeMs: r.executionTimeMs,
          memoryKb: r.memoryKb,
          marksAwarded: r.marksAwarded,
          maxMarks: r.maxMarks,
        };
      }
      const tc = tcMap.get(r.testCaseId.toString());
      return {
        ...r,
        input: tc?.input || "",
        expectedOutput: tc?.expectedOutput || "",
      };
    });

    const totalCases = (submission.sampleTotal || 0) + (submission.hiddenTotal || 0);
    const passedCases = (submission.samplePassed || 0) + (submission.hiddenPassed || 0);

    return {
      duplicateRetry: true,
      submission,
      results: sanitizedResults,
      summary: {
        totalTestCases: totalCases,
        passedTestCases: passedCases,
        failedTestCases: Math.max(0, totalCases - passedCases),
        executionTimeMs: submission.executionTimeMs || 0,
        memoryKb: submission.memoryKb || 0,
        verdict: submission.verdict,
        verdictLabel: getVerdictLabel(submission.verdict),
        scoreAwarded: submission.scoreAwarded || 0,
        maxMarks: submission.maxMarks || 0,
      },
    };
  }

  async getPreviousSubmissions(attemptId, { questionId } = {}, authUser) {
    const attempt = await codingAttemptRepo.findAttemptById(attemptId);
    this.assertAttemptOwnership(attempt, authUser);

    const [subs, settings] = await Promise.all([
      codingAttemptRepo.findSubmissionsByAttempt(attemptId, { questionId }),
      codingExamRepo.getSettings(attempt.examId),
    ]);
    if (!settings?.showScoresToCandidate) {
      return subs.map((s) => (s.submissionType === "submit" ? maskSubmissionForCandidate(s) : s));
    }
    return subs;
  }

  async getSubmissionResults(submissionId, authUser) {
    const submission = await codingAttemptRepo.findSubmissionById(submissionId);
    if (!submission) throw new AppError("Submission not found.", 404);

    if (authUser.role !== "admin" && authUser.role !== "examiner" && submission.candidateEmail !== authUser.email) {
      throw new AppError("Forbidden: you cannot access another candidate's submission results.", 403);
    }

    const isAdminOrExaminer = ["admin", "examiner"].includes(authUser.role);
    if (!isAdminOrExaminer) {
      const settings = await codingExamRepo.getSettings(submission.examId);
      if (!settings?.showScoresToCandidate && submission.submissionType === "submit") {
        return {
          scoresHidden: true,
          submission: maskSubmissionForCandidate(submission),
          results: [],
        };
      }
    }

    const rawResults = await codingAttemptRepo.findSubmissionResults(submission._id);

    // Strictly redact hidden test case outputs/errors for candidates
    const sanitizedResults = rawResults.map((r) => {
      if (r.isHidden && !isAdminOrExaminer) {
        return {
          _id: r._id,
          testCaseId: r.testCaseId,
          isHidden: true,
          status: r.status,
          passed: r.passed,
          executionTimeMs: r.executionTimeMs,
          memoryKb: r.memoryKb,
          marksAwarded: r.marksAwarded,
          maxMarks: r.maxMarks,
        };
      }
      return r;
    });

    return {
      submission,
      results: sanitizedResults,
    };
  }

  async logViolation(attemptId, dto, authUser) {
    const attempt = await codingAttemptRepo.findAttemptById(attemptId);
    this.assertAttemptOwnership(attempt, authUser);

    return violationService.recordCandidateViolation(attempt, dto, authUser);
  }

  async finishAttempt(attemptId, authUser, { isAuto = false } = {}) {
    const attempt = await codingAttemptRepo.findAttemptById(attemptId);
    this.assertAttemptOwnership(attempt, authUser);

    const [exam, settings] = await Promise.all([
      codingExamRepo.findById(attempt.examId),
      codingExamRepo.getSettings(attempt.examId),
    ]);

    const showScoresToCandidate = Boolean(settings?.showScoresToCandidate);
    const sanitizeAttemptForCandidate = (doc) => {
      if (!doc || showScoresToCandidate) return doc;
      return {
        ...doc,
        totalScore: null,
        scoresHidden: true,
      };
    };

    // Idempotent duplicate submission handling
    if (attempt.status === "submitted") {
      return { attempt: sanitizeAttemptForCandidate(attempt), alreadySubmitted: true, scoresHidden: !showScoresToCandidate };
    }
    if (attempt.isTerminated || attempt.status === "terminated") {
      throw new AppError("Terminated attempts cannot be re-submitted.", 403);
    }

    const now = new Date();
    const expired = now.getTime() >= new Date(attempt.expiresAt).getTime();

    if (!isAuto && !expired && settings?.requireAdminSubmitApproval !== false && !attempt.submitUnlocked) {
      throw new AppError(
        "Submit Exam is locked. Please ask the administrator to inspect your code and activate Submit access.",
        403,
        { code: "SUBMIT_NOT_ACTIVATED" }
      );
    }

    if ((isAuto || expired) && exam && settings?.autoSubmitOnTimeUp !== false) {
      await this.evaluatePendingDrafts(attempt, exam, settings, authUser);
    }

    // Aggregate evaluated submission score per question according to exam settings ("best" vs "last")
    const submissions = await codingAttemptRepo.findSubmissionsByAttempt(attemptId);
    const totalScore = aggregateAttemptScore(submissions, settings?.submissionAggregation || "best");

    const claimed = await codingAttemptRepo.atomicClaimForSubmit(attemptId, {
      status: "submitted",
      submittedAt: now,
      submissionMode: isAuto || expired ? "auto_time_up" : "manual",
      totalScore,
    });

    if (!claimed) {
      const latest = await codingAttemptRepo.findAttemptById(attemptId);
      const latestSubs = await codingAttemptRepo.findSubmissionsByAttempt(attemptId);
      const syncedScore = aggregateAttemptScore(latestSubs, settings?.submissionAggregation || "best");
      const syncedAttempt =
        latest && syncedScore > Number(latest.totalScore || 0)
          ? await codingAttemptRepo.updateAttemptById(attemptId, { totalScore: syncedScore })
          : latest;
      return { attempt: sanitizeAttemptForCandidate(syncedAttempt), alreadySubmitted: true, scoresHidden: !showScoresToCandidate };
    }

    return { attempt: sanitizeAttemptForCandidate(claimed), alreadySubmitted: false, scoresHidden: !showScoresToCandidate };
  }
}

module.exports = new CodingCandidateService();
