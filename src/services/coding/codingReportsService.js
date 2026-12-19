const AppError = require("../../utils/AppError");
const CodingExam = require("../../models/CodingExam");
const CodingExamSettings = require("../../models/CodingExamSettings");
const CodingQuestion = require("../../models/CodingQuestion");
const CodingTestCase = require("../../models/CodingTestCase");
const CandidateCodingAttempt = require("../../models/CandidateCodingAttempt");
const { aggregateAttemptScore } = require("./scoringEngine");
const CodingSubmission = require("../../models/CodingSubmission");
const CodingSubmissionResult = require("../../models/CodingSubmissionResult");
const ExamViolation = require("../../models/ExamViolation");
const User = require("../../models/User");
const {
  getQaStaffEmailSet,
  isQaStaffEmail,
  buildQaEmailExclusionList,
} = require("../../utils/qaFilter");

const CLIPBOARD_TYPES = new Set(["COPY_ATTEMPT", "PASTE_ATTEMPT", "CUT_ATTEMPT", "COPY_PASTE_ATTEMPT"]);
const SHORTCUT_TYPES = new Set(["RESTRICTED_SHORTCUT", "DEVTOOLS_ATTEMPT", "OS_KEY_BLOCKED"]);

function round2(n) {
  return Number((Number(n || 0)).toFixed(2));
}

function escapeCsvCell(val) {
  const s = String(val ?? "");
  return `"${s.replace(/"/g, '""')}"`;
}

function scopeQuestionsToAttempt(examQuestions = [], attempt = null) {
  const assignedIds = Array.isArray(attempt?.assignedQuestionIds) ? attempt.assignedQuestionIds : [];
  if (assignedIds.length === 0) return examQuestions;
  const qMap = new Map(examQuestions.map((q) => [q._id.toString(), q]));
  const scoped = [];
  for (const id of assignedIds) {
    const q = qMap.get(id.toString());
    if (q) scoped.push(q);
  }
  return scoped.length > 0 ? scoped : examQuestions;
}

class CodingReportsService {
  async resolveVisibleExams(authUser, requestedExamId = null) {
    const examFilter = {};
    if (authUser.role !== "admin") {
      examFilter.createdBy = authUser.email.toLowerCase().trim();
    }

    const allAccessibleExams = await CodingExam.find(examFilter).sort({ createdAt: -1 }).lean();

    if (requestedExamId) {
      const target = allAccessibleExams.find((e) => e._id.toString() === String(requestedExamId));
      if (!target) {
        const exists = await CodingExam.findById(requestedExamId).select("_id").lean();
        if (!exists) throw new AppError("Coding examination not found.", 404);
        throw new AppError("Forbidden: you do not have permission to view reports for this examination.", 403);
      }
      return { allAccessibleExams, scopedExams: [target] };
    }

    return { allAccessibleExams, scopedExams: allAccessibleExams };
  }

  async getReportsOverview(query = {}, authUser) {
    const {
      examId = "",
      batch = "",
      search = "",
      dateFrom = "",
      dateTo = "",
      resultStatus = "all",
      minScore = "",
      maxScore = "",
    } = query;

    const { allAccessibleExams, scopedExams } = await this.resolveVisibleExams(
      authUser,
      examId ? String(examId).trim() : null
    );

    const scopedExamIds = scopedExams.map((e) => e._id);
    const examMap = new Map(scopedExams.map((e) => [e._id.toString(), e]));

    // If batch filter is supplied, narrow scopedExams to exams covering that batch unless user batch matches
    const batchTrim = String(batch || "").trim().toLowerCase();

    const accessibleIds = allAccessibleExams.map((e) => e._id);
    const qaEmailSet = await getQaStaffEmailSet({
      extraEmails: [authUser?.email, ...allAccessibleExams.map((e) => e.createdBy)],
    });
    const qaExclusionList = buildQaEmailExclusionList(qaEmailSet);

    const [attempts, settingsDocs, emailStatRows] = await Promise.all([
      scopedExamIds.length > 0
        ? CandidateCodingAttempt.find({ examId: { $in: scopedExamIds } }).sort({ createdAt: -1 }).lean()
        : [],
      scopedExamIds.length > 0
        ? CodingExamSettings.find({ examId: { $in: scopedExamIds } }).lean()
        : [],
      accessibleIds.length > 0
        ? CandidateCodingAttempt.aggregate([
            { $match: { examId: { $in: accessibleIds }, candidateEmail: { $nin: qaExclusionList } } },
            {
              $group: {
                _id: "$examId",
                totalResults: { $sum: 1 },
                emailedCount: { $sum: { $cond: [{ $eq: ["$isEmailed", true] }, 1, 0] } },
              },
            },
          ])
        : [],
    ]);
    const emailStatsByExam = new Map(
      emailStatRows.map((r) => [r._id.toString(), { totalResults: r.totalResults || 0, emailedCount: r.emailedCount || 0 }])
    );

    const settingsByExam = new Map(settingsDocs.map((s) => [s.examId.toString(), s]));

    // Load all questions referenced by scoped exams (via examId or exam.questionIds)
    const referencedQIds = new Set();
    for (const ex of scopedExams) {
      (ex.questionIds || []).forEach((id) => referencedQIds.add(id.toString()));
    }
    const questions =
      scopedExamIds.length > 0
        ? await CodingQuestion.find({
            $or: [{ examId: { $in: scopedExamIds } }, { _id: { $in: Array.from(referencedQIds) } }],
          })
            .sort({ order: 1, createdAt: 1 })
            .lean()
        : [];

    const questionById = new Map(questions.map((q) => [q._id.toString(), q]));

    // Map each exam to its ordered list of questions
    const questionsByExam = new Map();
    for (const ex of scopedExams) {
      const list = [];
      const seen = new Set();
      for (const qId of ex.questionIds || []) {
        const q = questionById.get(qId.toString());
        if (q && !seen.has(q._id.toString())) {
          seen.add(q._id.toString());
          list.push(q);
        }
      }
      for (const q of questions) {
        if (q.examId && q.examId.toString() === ex._id.toString() && !seen.has(q._id.toString())) {
          seen.add(q._id.toString());
          list.push(q);
        }
      }
      questionsByExam.set(ex._id.toString(), list);
    }

    const attemptIds = attempts.map((a) => a._id);
    const candidateEmails = [...new Set(attempts.map((a) => a.candidateEmail).filter(Boolean))];

    const [submissions, violations, users] = await Promise.all([
      attemptIds.length > 0
        ? CodingSubmission.find({ attemptId: { $in: attemptIds }, submissionType: "submit" })
            .sort({ createdAt: -1 })
            .lean()
        : [],
      attemptIds.length > 0
        ? ExamViolation.find({ attemptId: { $in: attemptIds } }).sort({ occurredAt: -1 }).lean()
        : [],
      candidateEmails.length > 0
        ? User.find({ email: { $in: candidateEmails } }).select("email name registerId rollNumber batch role").lean()
        : [],
    ]);

    const userByEmail = new Map(users.map((u) => [String(u.email || "").toLowerCase(), u]));

    // Group submissions by attemptId -> questionId
    const subsByAttempt = new Map();
    for (const sub of submissions) {
      const aKey = sub.attemptId.toString();
      if (!subsByAttempt.has(aKey)) subsByAttempt.set(aKey, []);
      subsByAttempt.get(aKey).push(sub);
    }

    // Group violations by attemptId
    const violsByAttempt = new Map();
    for (const v of violations) {
      const aKey = v.attemptId.toString();
      if (!violsByAttempt.has(aKey)) violsByAttempt.set(aKey, []);
      violsByAttempt.get(aKey).push(v);
    }

    // Date filter helpers
    const fromMs = dateFrom ? new Date(dateFrom).getTime() : null;
    const toMs = dateTo ? new Date(dateTo).getTime() + (dateTo.length <= 10 ? 86399999 : 0) : null;
    const searchLower = String(search || "").trim().toLowerCase();
    const minScoreNum = minScore !== "" && minScore !== undefined ? Number(minScore) : null;
    const maxScoreNum = maxScore !== "" && maxScore !== undefined ? Number(maxScore) : null;

    // Build enriched candidate results before filtering, so we can collect filter options and filter cleanly
    const allBatchesSet = new Set();
    for (const ex of allAccessibleExams) {
      (ex.assignedBatches || []).forEach((b) => allBatchesSet.add(b));
    }
    for (const u of users) {
      if (u.batch) allBatchesSet.add(u.batch);
    }

    const enrichedCandidates = attempts.map((att) => {
      const exam = examMap.get(att.examId.toString());
      const poolQs = questionsByExam.get(att.examId.toString()) || [];
      const examQs = scopeQuestionsToAttempt(poolQs, att);
      const user = userByEmail.get(String(att.candidateEmail || "").toLowerCase());
      const attSubs = subsByAttempt.get(att._id.toString()) || [];
      const attViols = violsByAttempt.get(att._id.toString()) || [];

      const maxScore = Number(att.maxScore || exam?.totalMarks || 0);
      const settings = settingsByExam.get(att.examId.toString());
      const aggregationMode = settings?.submissionAggregation || "best";
      const computedScore = aggregateAttemptScore(attSubs, aggregationMode);
      const storedScore = Number(att.totalScore || 0);
      // Protect against historical auto-submit race that recorded 0 despite graded submit records
      const totalScore =
        computedScore > storedScore && (storedScore === 0 || aggregationMode === "best")
          ? computedScore
          : storedScore;
      const percentage = maxScore > 0 ? round2((totalScore / maxScore) * 100) : 0;

      // Per-question pass/fail status & test case counts
      const draftQIds = new Set((att.savedDrafts || []).map((d) => d.questionId.toString()));
      const subQMap = new Map();
      for (const s of attSubs) {
        const qk = s.questionId.toString();
        if (!subQMap.has(qk)) subQMap.set(qk, []);
        subQMap.get(qk).push(s);
      }

      let questionsAttempted = 0;
      let questionsPassed = 0;
      let questionsFailed = 0;
      let totalTestCases = 0;
      let passedTestCases = 0;

      for (const q of examQs) {
        const qk = q._id.toString();
        const qSubs = subQMap.get(qk) || [];
        const hasDraft = draftQIds.has(qk);
        if (qSubs.length > 0 || hasDraft) {
          questionsAttempted++;
        }
        if (qSubs.length > 0) {
          const solved = qSubs.some((s) => s.verdict === "AC");
          if (solved) questionsPassed++;
          else questionsFailed++;
          const chosenSub =
            aggregationMode === "last"
              ? qSubs[0]
              : [...qSubs].sort((a, b) => Number(b.scoreAwarded || 0) - Number(a.scoreAwarded || 0))[0];
          totalTestCases += Number(chosenSub.sampleTotal || 0) + Number(chosenSub.hiddenTotal || 0);
          passedTestCases += Number(chosenSub.samplePassed || 0) + Number(chosenSub.hiddenPassed || 0);
        } else if (hasDraft) {
          questionsFailed++;
        }
      }
      const failedTestCases = Math.max(0, totalTestCases - passedTestCases);

      const candidateBatch = user?.batch || (exam?.assignedBatches || []).join(", ") || "";
      const passedOverall = percentage >= 40 && att.status === "submitted" && !att.isTerminated;
      const isQaTestAttempt =
        isQaStaffEmail(att.candidateEmail, qaEmailSet) ||
        ["admin", "examiner"].includes(String(user?.role || "").toLowerCase());

      return {
        attemptId: att._id,
        examId: att.examId,
        examCode: exam?.examCode || att.examCode,
        examTitle: exam?.title || att.examCode,
        batch: candidateBatch,
        candidateName: att.candidateName || user?.name || "Candidate",
        candidateId: att.registerId || user?.registerId || user?.rollNumber || att._id.toString(),
        candidateEmail: att.candidateEmail,
        registerId: att.registerId || user?.registerId || "",
        totalScore,
        maxScore,
        percentage,
        totalQuestions: examQs.length,
        questionsAttempted,
        questionsPassed,
        questionsFailed,
        totalTestCases,
        passedTestCases,
        failedTestCases,
        lastEvaluatedAt: att.lastEvaluatedAt || null,
        isResultReleased: Boolean(exam.isResultReleased),
        isEmailed: Boolean(att.isEmailed),
        emailedAt: att.emailedAt || null,
        emailError: att.emailError || "",
        isQaTestAttempt,
        completionStatus: att.status,
        submissionMode: att.submissionMode || "none",
        passedOverall,
        violationCount: att.violationCount || attViols.length,
        tabSwitchCount: att.tabSwitchCount || 0,
        fullscreenExitCount: att.fullscreenExitCount || 0,
        flaggedForReview: Boolean(att.flaggedForReview),
        isTerminated: Boolean(att.isTerminated),
        startedAt: att.startedAt,
        submittedAt: att.submittedAt,
      };
    });

    // Apply Requirement 6 filters
    const filteredCandidates = enrichedCandidates.filter((row) => {
      if (batchTrim) {
        const rowBatch = String(row.batch || "").toLowerCase();
        const examObj = examMap.get(row.examId.toString());
        const assignedBatches = (examObj?.assignedBatches || []).map((b) => b.toLowerCase());
        if (!rowBatch.includes(batchTrim) && !assignedBatches.includes(batchTrim)) {
          return false;
        }
      }

      if (searchLower) {
        const hay = `${row.candidateName} ${row.candidateId} ${row.candidateEmail} ${row.registerId}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }

      const refTs = new Date(row.submittedAt || row.startedAt).getTime();
      if (fromMs !== null && !Number.isNaN(fromMs) && refTs < fromMs) return false;
      if (toMs !== null && !Number.isNaN(toMs) && refTs > toMs) return false;

      if (resultStatus && resultStatus !== "all") {
        if (resultStatus === "passed" && !row.passedOverall) return false;
        else if (resultStatus === "failed" && row.passedOverall) return false;
        else if (
          ["in_progress", "submitted", "terminated", "expired"].includes(resultStatus) &&
          row.completionStatus !== resultStatus
        ) {
          return false;
        }
      }

      if (minScoreNum !== null && Number.isFinite(minScoreNum) && row.percentage < minScoreNum) return false;
      if (maxScoreNum !== null && Number.isFinite(maxScoreNum) && row.percentage > maxScoreNum) return false;

      return true;
    });

    const filteredAttemptIds = new Set(filteredCandidates.map((c) => c.attemptId.toString()));

    // Requirement 1: Dashboard KPI stats computed across scoped exams (reacting to examId filter)
    const nowMs = Date.now();
    let activeExams = 0;
    let completedExams = 0;
    for (const ex of scopedExams) {
      const startMs = new Date(ex.startTime).getTime();
      const endMs = new Date(ex.endTime).getTime();
      if (ex.status === "published" && nowMs >= startMs && nowMs <= endMs) {
        activeExams++;
      } else if (ex.status === "archived" || endMs < nowMs) {
        completedExams++;
      }
    }

    const filteredSubmissions = submissions.filter((s) => filteredAttemptIds.has(s.attemptId.toString()));

    const dashboardStats = {
      totalExams: scopedExams.length,
      activeExams,
      completedExams,
      totalCandidates: new Set(filteredCandidates.map((c) => c.candidateEmail)).size,
      candidatesAttempting: filteredCandidates.filter((c) => c.completionStatus === "in_progress").length,
      totalSubmissions: filteredSubmissions.length,
    };

    // Requirement 4: Question Analytics (scoped & filtered)
    const questionStatsMap = new Map();
    for (const ex of scopedExams) {
      const exQs = questionsByExam.get(ex._id.toString()) || [];
      for (const q of exQs) {
        const key = `${ex._id.toString()}_${q._id.toString()}`;
        questionStatsMap.set(key, {
          questionId: q._id,
          title: q.title,
          difficulty: q.difficulty,
          examId: ex._id,
          examCode: ex.examCode,
          examTitle: ex.title,
          maxMarks: Number(q.maxMarks || 0),
          attemptBestByCandidate: new Map(),
          totalSubmissions: 0,
          acceptedSubmissions: 0,
          wrongAnswers: 0,
          compilationErrors: 0,
          otherErrors: 0,
        });
      }
    }

    for (const sub of filteredSubmissions) {
      const key = `${sub.examId.toString()}_${sub.questionId.toString()}`;
      const bucket = questionStatsMap.get(key);
      if (!bucket) continue;

      bucket.totalSubmissions++;
      if (sub.verdict === "AC") bucket.acceptedSubmissions++;
      else if (sub.verdict === "WA") bucket.wrongAnswers++;
      else if (sub.verdict === "CE") bucket.compilationErrors++;
      else if (["RE", "TLE", "MLE", "IE"].includes(sub.verdict)) bucket.otherErrors++;

      const aKey = sub.attemptId.toString();
      const prev = bucket.attemptBestByCandidate.get(aKey) || { bestScore: 0, solvedAC: false };
      bucket.attemptBestByCandidate.set(aKey, {
        bestScore: Math.max(prev.bestScore, Number(sub.scoreAwarded || 0)),
        solvedAC: prev.solvedAC || sub.verdict === "AC",
      });
    }

    const questionAnalytics = Array.from(questionStatsMap.values()).map((b) => {
      const attemptCount = b.attemptBestByCandidate.size;
      let totalBestScore = 0;
      let solvedCount = 0;
      for (const item of b.attemptBestByCandidate.values()) {
        totalBestScore += item.bestScore;
        if (item.solvedAC) solvedCount++;
      }
      return {
        questionId: b.questionId,
        title: b.title,
        difficulty: b.difficulty,
        examId: b.examId,
        examCode: b.examCode,
        examTitle: b.examTitle,
        maxMarks: b.maxMarks,
        totalAttempts: attemptCount,
        totalSubmissions: b.totalSubmissions,
        acceptedSubmissions: b.acceptedSubmissions,
        wrongAnswers: b.wrongAnswers,
        compilationErrors: b.compilationErrors,
        otherErrors: b.otherErrors,
        averageScore: attemptCount > 0 ? round2(totalBestScore / attemptCount) : 0,
        successRate: attemptCount > 0 ? round2((solvedCount / attemptCount) * 100) : 0,
      };
    });

    // Requirement 5: Security Reports
    const filteredViolations = violations.filter((v) => filteredAttemptIds.has(v.attemptId.toString()));
    const secSummary = {
      totalEvents: filteredViolations.length,
      tabSwitches: 0,
      fullscreenExits: 0,
      restrictedShortcuts: 0,
      copyPasteAttempts: 0,
      windowBlurs: 0,
      suspiciousActivities: 0,
    };

    const candSecMap = new Map();
    for (const c of filteredCandidates) {
      candSecMap.set(c.attemptId.toString(), {
        attemptId: c.attemptId,
        candidateName: c.candidateName,
        candidateId: c.candidateId,
        candidateEmail: c.candidateEmail,
        examCode: c.examCode,
        examTitle: c.examTitle,
        totalEvents: 0,
        tabSwitches: 0,
        fullscreenExits: 0,
        restrictedShortcuts: 0,
        copyPasteAttempts: 0,
        windowBlurs: 0,
        suspiciousActivities: 0,
        flaggedForReview: c.flaggedForReview,
        latestEventAt: null,
      });
    }

    const formattedEvents = filteredViolations.map((v) => {
      const exam = examMap.get(v.examId.toString());
      const cEntry = candSecMap.get(v.attemptId.toString());

      if (v.violationType === "TAB_SWITCH") {
        secSummary.tabSwitches++;
        if (cEntry) cEntry.tabSwitches++;
      } else if (v.violationType === "FULLSCREEN_EXIT") {
        secSummary.fullscreenExits++;
        if (cEntry) cEntry.fullscreenExits++;
      } else if (SHORTCUT_TYPES.has(v.violationType)) {
        secSummary.restrictedShortcuts++;
        if (cEntry) cEntry.restrictedShortcuts++;
      } else if (CLIPBOARD_TYPES.has(v.violationType)) {
        secSummary.copyPasteAttempts++;
        if (cEntry) cEntry.copyPasteAttempts++;
      } else if (v.violationType === "WINDOW_BLUR") {
        secSummary.windowBlurs++;
        if (cEntry) cEntry.windowBlurs++;
      } else if (v.violationType === "SUSPICIOUS_ACTIVITY" || v.violationType === "RETURN_TIMEOUT") {
        secSummary.suspiciousActivities++;
        if (cEntry) cEntry.suspiciousActivities++;
      }

      if (cEntry) {
        cEntry.totalEvents++;
        if (!cEntry.latestEventAt || new Date(v.occurredAt) > new Date(cEntry.latestEventAt)) {
          cEntry.latestEventAt = v.occurredAt;
        }
      }

      return {
        _id: v._id,
        attemptId: v.attemptId,
        examId: v.examId,
        examCode: exam?.examCode || "",
        examTitle: exam?.title || "",
        candidateName: cEntry?.candidateName || v.candidateEmail,
        candidateId: cEntry?.candidateId || "",
        candidateEmail: v.candidateEmail,
        violationType: v.violationType,
        details: v.details,
        severity: v.severity,
        occurredAt: v.occurredAt,
        reviewStatus: v.reviewStatus,
      };
    });

    const candidateSecuritySummaries = Array.from(candSecMap.values())
      .filter((c) => c.totalEvents > 0 || c.flaggedForReview)
      .sort((a, b) => b.totalEvents - a.totalEvents);

    return {
      dashboardStats,
      candidateResults: filteredCandidates,
      questionAnalytics,
      securityReport: {
        summary: secSummary,
        candidateSummaries: candidateSecuritySummaries,
        events: formattedEvents,
      },
      filterOptions: {
        exams: allAccessibleExams.map((e) => {
          const st = emailStatsByExam.get(e._id.toString()) || { totalResults: 0, emailedCount: 0 };
          return {
            _id: e._id,
            examCode: e.examCode,
            title: e.title,
            isResultReleased: Boolean(e.isResultReleased),
            resultReleasedAt: e.resultReleasedAt || null,
            totalResults: st.totalResults,
            emailedCount: st.emailedCount,
          };
        }),
        batches: Array.from(allBatchesSet).sort(),
      },
    };
  }

  async getCandidateDetailedReport(attemptId, authUser) {
    const attempt = await CandidateCodingAttempt.findById(attemptId).lean();
    if (!attempt) throw new AppError("Candidate examination attempt not found.", 404);

    const exam = await CodingExam.findById(attempt.examId).lean();
    if (!exam) throw new AppError("Associated coding examination not found.", 404);

    if (authUser.role !== "admin" && exam.createdBy !== authUser.email.toLowerCase().trim()) {
      throw new AppError("Forbidden: you do not have permission to access this candidate report.", 403);
    }

    const [settings, user, submissions, violations] = await Promise.all([
      CodingExamSettings.findOne({ examId: exam._id }).lean(),
      User.findOne({ email: attempt.candidateEmail }).select("name email registerId rollNumber batch").lean(),
      CodingSubmission.find({ attemptId: attempt._id }).sort({ createdAt: -1 }).lean(),
      ExamViolation.find({ attemptId: attempt._id }).sort({ occurredAt: -1 }).lean(),
    ]);

    const referencedQIds = new Set((exam.questionIds || []).map((id) => id.toString()));
    const poolQuestions = await CodingQuestion.find({
      $or: [{ examId: exam._id }, { _id: { $in: Array.from(referencedQIds) } }],
    })
      .sort({ order: 1, createdAt: 1 })
      .lean();
    const questions = scopeQuestionsToAttempt(poolQuestions, attempt);

    const submissionIds = submissions.map((s) => s._id);
    const questionIds = questions.map((q) => q._id);
    const [results, allQuestionTestCases] = await Promise.all([
      submissionIds.length > 0
        ? CodingSubmissionResult.find({ submissionId: { $in: submissionIds } }).lean()
        : [],
      questionIds.length > 0
        ? CodingTestCase.find({ questionId: { $in: questionIds } }).sort({ order: 1, createdAt: 1 }).lean()
        : [],
    ]);

    const testCasesByQuestion = new Map();
    for (const tc of allQuestionTestCases) {
      const qk = tc.questionId.toString();
      if (!testCasesByQuestion.has(qk)) testCasesByQuestion.set(qk, []);
      testCasesByQuestion.get(qk).push(tc);
    }

    const resultsBySub = new Map();
    for (const r of results) {
      const key = r.submissionId.toString();
      if (!resultsBySub.has(key)) resultsBySub.set(key, []);
      resultsBySub.get(key).push(r);
    }

    const aggregationMode = settings?.submissionAggregation || "best";

    let totalTestCases = 0;
    let passedTestCases = 0;

    const questionReports = questions.map((q) => {
      const qIdStr = q._id.toString();
      const qSubmitHistory = submissions.filter(
        (s) => s.questionId.toString() === qIdStr && s.submissionType === "submit"
      );
      const qDraft = (attempt.savedDrafts || []).find((d) => d.questionId.toString() === qIdStr);

      let awardedScore = 0;
      let chosenSub = qSubmitHistory[0] || null;
      if (qSubmitHistory.length > 0) {
        if (aggregationMode === "last") {
          chosenSub = qSubmitHistory[0];
          awardedScore = Number(chosenSub.scoreAwarded || 0);
        } else {
          chosenSub = [...qSubmitHistory].sort(
            (a, b) => Number(b.scoreAwarded || 0) - Number(a.scoreAwarded || 0)
          )[0];
          awardedScore = Number(chosenSub?.scoreAwarded || 0);
        }
      }

      const latestSub = chosenSub;
      const latestResults = latestSub ? resultsBySub.get(latestSub._id.toString()) || [] : [];
      const resByTcId = new Map(latestResults.map((r) => [String(r.testCaseId), r]));
      const qTcs = testCasesByQuestion.get(qIdStr) || [];

      const testCaseBreakdown = qTcs.map((tc, idx) => {
        const res = resByTcId.get(tc._id.toString());
        return {
          caseNumber: idx + 1,
          testCaseId: tc._id,
          visibility: tc.visibility || (tc.isHidden ? "hidden" : "sample"),
          isHidden: Boolean(tc.isHidden || tc.visibility === "hidden"),
          input: tc.input || "",
          expectedOutput: tc.expectedOutput || "",
          actualOutput: res?.actualOutput ?? "",
          errorOutput: res?.errorOutput ?? "",
          status: res?.status || (chosenSub ? chosenSub.verdict : "NOT_RUN"),
          passed: Boolean(res?.passed),
          marksAwarded: Number(res?.marksAwarded || 0),
          maxMarks: Number(res?.maxMarks || 0),
          executionTimeMs: Number(res?.executionTimeMs || 0),
          memoryKb: Number(res?.memoryKb || 0),
        };
      });

      const qPassedCases = chosenSub
        ? Number(chosenSub.samplePassed || 0) + Number(chosenSub.hiddenPassed || 0)
        : 0;
      const qTotalCases =
        qTcs.length > 0
          ? qTcs.length
          : chosenSub
            ? Number(chosenSub.sampleTotal || 0) + Number(chosenSub.hiddenTotal || 0)
            : 0;
      const qFailedCases = Math.max(0, qTotalCases - qPassedCases);
      totalTestCases += qTotalCases;
      passedTestCases += qPassedCases;

      const compilationErrors = qSubmitHistory
        .filter((s) => s.verdict === "CE" && s.compileOutput)
        .map((s) => ({ submissionId: s._id, createdAt: s.createdAt, compileOutput: s.compileOutput }));

      const runtimeErrors = [];
      for (const s of qSubmitHistory) {
        const sResults = resultsBySub.get(s._id.toString()) || [];
        for (const r of sResults) {
          if (["RE", "TLE", "MLE", "IE"].includes(r.status) && r.errorOutput) {
            runtimeErrors.push({
              submissionId: s._id,
              status: r.status,
              errorOutput: r.errorOutput,
              createdAt: s.createdAt,
            });
          }
        }
      }

      const bestVerdict = qSubmitHistory.some((s) => s.verdict === "AC")
        ? "AC"
        : latestSub?.verdict || (qDraft ? "DRAFT_ONLY" : "NOT_ATTEMPTED");

      return {
        questionId: q._id,
        title: q.title,
        difficulty: q.difficulty,
        maxMarks: Number(q.maxMarks || 0),
        awardedScore,
        bestVerdict,
        submissionsCount: qSubmitHistory.length,
        passedCases: qPassedCases,
        failedCases: qFailedCases,
        totalCases: qTotalCases,
        testCaseBreakdown,
        finalSourceCode: latestSub?.sourceCode ?? qDraft?.sourceCode ?? "",
        finalLanguage: latestSub?.language || qDraft?.language || "java",
        executionTimeMs: latestSub?.executionTimeMs ?? 0,
        memoryKb: latestSub?.memoryKb ?? 0,
        compilationErrors,
        runtimeErrors,
        latestTestCaseResults: latestResults,
        submissionHistory: qSubmitHistory.map((s) => ({
          _id: s._id,
          verdict: s.verdict,
          scoreAwarded: s.scoreAwarded,
          maxMarks: s.maxMarks,
          executionTimeMs: s.executionTimeMs,
          memoryKb: s.memoryKb,
          samplePassed: s.samplePassed,
          sampleTotal: s.sampleTotal,
          hiddenPassed: s.hiddenPassed,
          hiddenTotal: s.hiddenTotal,
          compileOutput: s.compileOutput,
          sourceCode: s.sourceCode,
          language: s.language,
          createdAt: s.createdAt,
        })),
      };
    });

    const maxScore = Number(attempt.maxScore || exam.totalMarks || 0);
    const computedScore = aggregateAttemptScore(submissions, aggregationMode);
    const storedScore = Number(attempt.totalScore || 0);
    const totalScore =
      computedScore > storedScore && (storedScore === 0 || aggregationMode === "best")
        ? computedScore
        : storedScore;
    const failedTestCases = Math.max(0, totalTestCases - passedTestCases);

    return {
      candidate: {
        name: attempt.candidateName || user?.name || "Candidate",
        email: attempt.candidateEmail,
        registerId: attempt.registerId || user?.registerId || "",
        rollNumber: user?.rollNumber || "",
        batch: user?.batch || (exam.assignedBatches || []).join(", "),
        environmentInfo: attempt.environmentInfo || {},
      },
      exam: {
        _id: exam._id,
        title: exam.title,
        examCode: exam.examCode,
        durationMinutes: exam.durationMinutes,
        totalMarks: exam.totalMarks,
        scoringMode: settings?.scoringMode || "weighted",
        submissionAggregation: aggregationMode,
        isResultReleased: Boolean(exam.isResultReleased),
        resultReleasedAt: exam.resultReleasedAt || null,
      },
      attempt: {
        _id: attempt._id,
        status: attempt.status,
        submissionMode: attempt.submissionMode || "none",
        startedAt: attempt.startedAt,
        submittedAt: attempt.submittedAt,
        expiresAt: attempt.expiresAt,
        totalScore,
        maxScore,
        percentage: maxScore > 0 ? round2((totalScore / maxScore) * 100) : 0,
        totalTestCases,
        passedTestCases,
        failedTestCases,
        lastEvaluatedAt: attempt.lastEvaluatedAt || null,
        isEmailed: Boolean(attempt.isEmailed),
        emailedAt: attempt.emailedAt || null,
        emailError: attempt.emailError || "",
        violationCount: attempt.violationCount || violations.length,
        flaggedForReview: Boolean(attempt.flaggedForReview),
        flagReason: attempt.flagReason || "",
        isTerminated: Boolean(attempt.isTerminated),
        terminationReason: attempt.terminationReason || "",
      },
      questionReports,
      securityViolations: violations,
    };
  }

  async generateCsvExport(query = {}, authUser) {
    const reportType = String(query.reportType || "candidates");
    const overview = await this.getReportsOverview(query, authUser);

    if (reportType === "questions") {
      const headers = [
        "Exam Code",
        "Exam Title",
        "Question Title",
        "Difficulty",
        "Max Marks",
        "Total Attempts",
        "Total Submissions",
        "Accepted (AC)",
        "Wrong Answer (WA)",
        "Compilation Error (CE)",
        "Average Score",
        "Success Rate (%)",
      ];
      const rows = overview.questionAnalytics.map((q) => [
        q.examCode,
        q.examTitle,
        q.title,
        q.difficulty,
        q.maxMarks,
        q.totalAttempts,
        q.totalSubmissions,
        q.acceptedSubmissions,
        q.wrongAnswers,
        q.compilationErrors,
        q.averageScore,
        q.successRate,
      ]);
      return {
        filename: `coding_question_analytics_${Date.now()}.csv`,
        csv: [headers, ...rows].map((r) => r.map(escapeCsvCell).join(",")).join("\n"),
      };
    }

    if (reportType === "security") {
      const headers = [
        "Timestamp",
        "Exam Code",
        "Candidate Name",
        "Candidate ID",
        "Candidate Email",
        "Event Type",
        "Severity",
        "Review Status",
        "Details",
      ];
      const rows = overview.securityReport.events.map((ev) => [
        new Date(ev.occurredAt).toISOString(),
        ev.examCode,
        ev.candidateName,
        ev.candidateId,
        ev.candidateEmail,
        ev.violationType,
        ev.severity,
        ev.reviewStatus,
        ev.details,
      ]);
      return {
        filename: `coding_security_report_${Date.now()}.csv`,
        csv: [headers, ...rows].map((r) => r.map(escapeCsvCell).join(",")).join("\n"),
      };
    }

    // Default: Candidate Results
    const headers = [
      "Candidate Name",
      "Candidate ID",
      "Email",
      "Batch",
      "Exam Code",
      "Examination Name",
      "Total Score",
      "Max Score",
      "Percentage (%)",
      "Questions Attempted",
      "Questions Passed",
      "Questions Failed",
      "Test Cases Passed",
      "Test Cases Failed",
      "Total Test Cases",
      "Completion Status",
      "Result Released",
      "Mail Sent",
      "Mail Sent At",
      "Last Re-Evaluated At",
      "Security Events",
      "Flagged For Review",
      "Submitted At",
    ];
    const rows = overview.candidateResults.map((c) => [
      c.candidateName,
      c.candidateId,
      c.candidateEmail,
      c.batch,
      c.examCode,
      c.examTitle,
      c.totalScore,
      c.maxScore,
      c.percentage,
      c.questionsAttempted,
      c.questionsPassed,
      c.questionsFailed,
      c.passedTestCases ?? 0,
      c.failedTestCases ?? 0,
      c.totalTestCases ?? 0,
      c.completionStatus,
      c.isResultReleased ? "Yes" : "No",
      c.isEmailed ? "Sent" : "Pending",
      c.emailedAt ? new Date(c.emailedAt).toISOString() : "",
      c.lastEvaluatedAt ? new Date(c.lastEvaluatedAt).toISOString() : "",
      c.violationCount,
      c.flaggedForReview ? "Yes" : "No",
      c.submittedAt ? new Date(c.submittedAt).toISOString() : "",
    ]);

    return {
      filename: `coding_candidate_results_${Date.now()}.csv`,
      csv: [headers, ...rows].map((r) => r.map(escapeCsvCell).join(",")).join("\n"),
    };
  }

  async getLiveExamMonitor(examId, authUser) {
    const { scopedExams } = await this.resolveVisibleExams(authUser, examId);
    const exam = scopedExams[0];
    if (!exam) throw new AppError("Coding examination not found.", 404);

    const [settings, questions, attempts] = await Promise.all([
      CodingExamSettings.findOne({ examId: exam._id }).lean(),
      CodingQuestion.find({
        $or: [{ examId: exam._id }, { _id: { $in: exam.questionIds || [] } }],
      })
        .sort({ order: 1, createdAt: 1 })
        .lean(),
      CandidateCodingAttempt.find({ examId: exam._id }).sort({ lastHeartbeatAt: -1, updatedAt: -1 }).lean(),
    ]);

    const orderedQuestions = [];
    const seenQ = new Set();
    for (const qId of exam.questionIds || []) {
      const found = questions.find((q) => q._id.toString() === qId.toString());
      if (found && !seenQ.has(found._id.toString())) {
        seenQ.add(found._id.toString());
        orderedQuestions.push(found);
      }
    }
    for (const q of questions) {
      if (!seenQ.has(q._id.toString())) {
        seenQ.add(q._id.toString());
        orderedQuestions.push(q);
      }
    }
    const questionIndexById = new Map(
      orderedQuestions.map((q, idx) => [q._id.toString(), { index: idx + 1, title: q.title }])
    );

    const assignedOr = [];
    if (exam.assignedCandidates?.length) {
      assignedOr.push({ email: { $in: exam.assignedCandidates } });
    }
    if (exam.assignedRegisterIds?.length) {
      assignedOr.push(
        { registerId: { $in: exam.assignedRegisterIds } },
        { rollNumber: { $in: exam.assignedRegisterIds } }
      );
    }
    if (exam.assignedBatches?.length) {
      assignedOr.push({ batch: { $in: exam.assignedBatches } });
    }

    const attemptIds = attempts.map((a) => a._id);
    const [submissions, assignedUsers] = await Promise.all([
      attemptIds.length > 0
        ? CodingSubmission.find({ attemptId: { $in: attemptIds }, submissionType: "submit" }).lean()
        : [],
      assignedOr.length > 0
        ? User.find({
            role: "student",
            $or: assignedOr,
          })
            .select("name email registerId rollNumber batch")
            .lean()
            .catch(() => [])
        : Promise.resolve([]),
    ]);

    const solvedByAttempt = new Map();
    const submittedQsByAttempt = new Map();
    for (const sub of submissions) {
      const aKey = sub.attemptId.toString();
      const qKey = sub.questionId.toString();
      if (!submittedQsByAttempt.has(aKey)) submittedQsByAttempt.set(aKey, new Set());
      submittedQsByAttempt.get(aKey).add(qKey);
      if (sub.verdict === "AC") {
        if (!solvedByAttempt.has(aKey)) solvedByAttempt.set(aKey, new Set());
        solvedByAttempt.get(aKey).add(qKey);
      }
    }

    const nowMs = Date.now();
    const attemptByEmail = new Map();
    const attemptByReg = new Map();

    const liveRows = attempts.map((att) => {
      if (att.candidateEmail) attemptByEmail.set(att.candidateEmail.toLowerCase(), att);
      if (att.registerId) attemptByReg.set(att.registerId.toUpperCase(), att);

      const hbTs = att.lastHeartbeatAt ? new Date(att.lastHeartbeatAt).getTime() : new Date(att.updatedAt).getTime();
      const isHeartbeatFresh = nowMs - hbTs < 45000;
      const effectiveDeadlineMs = Math.min(new Date(att.expiresAt).getTime(), new Date(exam.endTime).getTime());
      const remainingSeconds =
        att.status === "in_progress" ? Math.max(0, Math.floor((effectiveDeadlineMs - nowMs) / 1000)) : 0;

      let liveState = "not_started";
      if (att.isTerminated || att.attemptsDisabled || att.status === "terminated") liveState = "terminated";
      else if (att.status === "submitted") liveState = "submitted";
      else if (att.status === "expired" || remainingSeconds === 0) liveState = "expired";
      else if (att.status === "in_progress") liveState = isHeartbeatFresh ? "online_active" : "idle_or_offline";

      const scopedQs = scopeQuestionsToAttempt(orderedQuestions, att);
      const scopedIndexById = new Map(
        scopedQs.map((q, idx) => [q._id.toString(), { index: idx + 1, title: q.title }])
      );
      const qMeta = att.lastActiveQuestionId
        ? scopedIndexById.get(att.lastActiveQuestionId.toString()) ||
          questionIndexById.get(att.lastActiveQuestionId.toString())
        : null;

      const drafts = Array.isArray(att.savedDrafts)
        ? att.savedDrafts.map((d) => {
            const qMeta =
              scopedIndexById.get(d.questionId?.toString()) ||
              questionIndexById.get(d.questionId?.toString());
            return {
              questionId: d.questionId,
              title: qMeta ? `Q${qMeta.index}: ${qMeta.title}` : "Coding Question",
              language: d.language || "java",
              sourceCode: d.sourceCode || "",
              updatedAt: d.updatedAt || null,
            };
          })
        : [];

      return {
        attemptId: att._id,
        candidateName: att.candidateName || "Candidate",
        registerId: att.registerId || "",
        candidateEmail: att.candidateEmail,
        status: att.status,
        liveState,
        currentQuestionLabel: qMeta ? `Q${qMeta.index}: ${qMeta.title}` : scopedQs[0] ? `Q1: ${scopedQs[0].title}` : "—",
        remainingSeconds,
        questionsSolved: solvedByAttempt.get(att._id.toString())?.size || 0,
        questionsSubmitted: submittedQsByAttempt.get(att._id.toString())?.size || 0,
        totalQuestions: scopedQs.length,
        totalScore: Number(att.totalScore || 0),
        maxScore: Number(att.maxScore || exam.totalMarks || 0),
        violationCount: att.violationCount || 0,
        tabSwitchCount: att.tabSwitchCount || 0,
        fullscreenExitCount: att.fullscreenExitCount || 0,
        flaggedForReview: Boolean(att.flaggedForReview),
        submitUnlocked: Boolean(att.submitUnlocked),
        submitUnlockedAt: att.submitUnlockedAt || null,
        draftCount: drafts.filter((d) => d.sourceCode.trim().length > 0).length,
        drafts,
        kioskType: att.environmentInfo?.kioskType || "Browser",
        lastHeartbeatAt: att.lastHeartbeatAt || att.updatedAt,
        lastSavedAt: att.lastSavedAt || null,
        startedAt: att.startedAt,
      };
    });

    // Append assigned candidates who have NOT started yet
    const seenKeys = new Set();
    liveRows.forEach((r) => {
      if (r.candidateEmail) seenKeys.add(r.candidateEmail.toLowerCase());
      if (r.registerId) seenKeys.add(r.registerId.toUpperCase());
    });

    for (const u of assignedUsers) {
      const emailKey = (u.email || "").toLowerCase();
      const regKey = (u.registerId || u.rollNumber || "").toUpperCase();
      if ((emailKey && seenKeys.has(emailKey)) || (regKey && seenKeys.has(regKey))) continue;
      if (emailKey) seenKeys.add(emailKey);
      if (regKey) seenKeys.add(regKey);

      liveRows.push({
        attemptId: null,
        candidateName: u.name || regKey || emailKey,
        registerId: regKey,
        candidateEmail: emailKey,
        status: "not_started",
        liveState: "not_started",
        currentQuestionLabel: "Not started yet",
        remainingSeconds: exam.durationMinutes * 60,
        questionsSolved: 0,
        questionsSubmitted: 0,
        totalQuestions: orderedQuestions.length,
        totalScore: 0,
        maxScore: exam.totalMarks || 0,
        violationCount: 0,
        tabSwitchCount: 0,
        fullscreenExitCount: 0,
        flaggedForReview: false,
        submitUnlocked: false,
        submitUnlockedAt: null,
        draftCount: 0,
        drafts: [],
        kioskType: "—",
        lastHeartbeatAt: null,
        lastSavedAt: null,
        startedAt: null,
      });
    }

    // Keep row order deterministic across 5s polls so live rows never jump when heartbeats arrive
    liveRows.sort((a, b) => {
      const aNotStarted = a.status === "not_started" ? 1 : 0;
      const bNotStarted = b.status === "not_started" ? 1 : 0;
      if (aNotStarted !== bNotStarted) return aNotStarted - bNotStarted;
      const nameCmp = (a.candidateName || a.candidateEmail || "").localeCompare(
        b.candidateName || b.candidateEmail || ""
      );
      if (nameCmp !== 0) return nameCmp;
      const regCmp = (a.registerId || "").localeCompare(b.registerId || "");
      if (regCmp !== 0) return regCmp;
      return (a.candidateEmail || "").localeCompare(b.candidateEmail || "");
    });

    return {
      serverTime: new Date(nowMs).toISOString(),
      exam: {
        _id: exam._id,
        title: exam.title,
        examCode: exam.examCode,
        status: exam.status,
        durationMinutes: exam.durationMinutes,
        startTime: exam.startTime,
        endTime: exam.endTime,
        totalMarks: exam.totalMarks,
        questionCount: orderedQuestions.length,
        assignedCount: Math.max(
          liveRows.length,
          (exam.assignedCandidates?.length || 0) + (exam.assignedRegisterIds?.length || 0)
        ),
        assignedBatches: exam.assignedBatches || [],
        requireAdminSubmitApproval: settings?.requireAdminSubmitApproval !== false,
      },
      summary: {
        totalTracked: liveRows.length,
        activeNowCount: liveRows.filter((r) => r.liveState === "online_active").length,
        idleOrOfflineCount: liveRows.filter((r) => r.liveState === "idle_or_offline").length,
        submittedCount: liveRows.filter((r) => r.liveState === "submitted").length,
        terminatedCount: liveRows.filter((r) => r.liveState === "terminated").length,
        flaggedCount: liveRows.filter((r) => r.flaggedForReview).length,
        notStartedCount: liveRows.filter((r) => r.liveState === "not_started").length,
      },
      candidates: liveRows,
    };
  }
}

module.exports = new CodingReportsService();
