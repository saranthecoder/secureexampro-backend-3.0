const XLSX = require("xlsx");
const AppError = require("../../utils/AppError");
const InterviewTemplate = require("../../models/interview/InterviewTemplate");
const InterviewSession = require("../../models/interview/InterviewSession");
const InterviewReport = require("../../models/interview/InterviewReport");
const InterviewResponse = require("../../models/interview/InterviewResponse");
const InterviewEvaluation = require("../../models/interview/InterviewEvaluation");
const interviewEngineService = require("./interviewEngineService");
const { buildInterviewReportPdfBuffer } = require("./pdfReportBuilder");
const { sendMail, isValidDeliverableEmail } = require("../../config/mail");
const {
  getQaStaffEmailSet,
  isQaStaffEmail,
  buildQaEmailExclusionList,
} = require("../../utils/qaFilter");

const escapeHtml = (value = "") =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const buildInterviewScorecardEmailHtml = (report) => {
  const pct = Number(report.percentage || 0);
  const pa = report.performanceAnalysis || {};
  const qResults = Array.isArray(report.questionWiseResults) ? report.questionWiseResults : [];

  const questionRows = qResults
    .map((q) => {
      const matched = (q.matchedConcepts || []).slice(0, 4).map((c) => escapeHtml(c)).join(", ");
      const missing = (q.missingConcepts || []).slice(0, 4).map((c) => escapeHtml(c)).join(", ");
      return `
        <tr>
          <td style="padding:12px;border-bottom:1px solid #e2e8f0;vertical-align:top;">
            <div style="font-weight:700;color:#0f172a;font-size:13px;">Q${Number(q.order || 0)}. ${escapeHtml(q.title)}</div>
            <div style="color:#64748b;font-size:11px;margin-top:2px;">Topic: ${escapeHtml(q.category || report.interviewCategory || "Technical")}</div>
            ${q.feedbackSummary ? `<div style="margin-top:6px;font-size:12px;color:#334155;">${escapeHtml(q.feedbackSummary)}</div>` : ""}
            ${matched ? `<div style="margin-top:5px;font-size:11px;color:#047857;"><strong>Demonstrated:</strong> ${matched}</div>` : ""}
            ${missing ? `<div style="margin-top:3px;font-size:11px;color:#b45309;"><strong>Review:</strong> ${missing}</div>` : ""}
          </td>
          <td style="padding:12px;border-bottom:1px solid #e2e8f0;text-align:right;vertical-align:top;font-size:13px;font-weight:800;color:#0f172a;white-space:nowrap;">
            ${Number(q.awardedMarks || 0)} / ${Number(q.maxMarks || 10)}
          </td>
        </tr>`;
    })
    .join("");

  const recBg = report.passed ? "#ecfdf5" : "#fffbeb";
  const recColor = report.passed ? "#047857" : "#b45309";
  const recBorder = report.passed ? "#a7f3d0" : "#fde68a";

  return `
  <!DOCTYPE html>
  <html>
    <body style="margin:0;padding:24px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
      <div style="max-width:720px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #cbd5e1;box-shadow:0 8px 24px rgba(15,23,42,0.08);">
        <div style="background:linear-gradient(135deg,#1e1b4b,#312e81);padding:24px 28px;color:#ffffff;">
          <div style="font-size:11px;text-transform:uppercase;letter-spacing:1.4px;color:#c7d2fe;font-weight:700;">Secure Exam Pro • Saru AI Voice Interview Scorecard</div>
          <h1 style="margin:6px 0 4px;font-size:22px;font-weight:800;">${escapeHtml(report.interviewTitle || "AI Technical Interview")}</h1>
          <div style="font-size:13px;color:#e0e7ff;">Interview Code: <strong style="color:#ffffff;">${escapeHtml(report.interviewCode || "")}</strong> • ${escapeHtml(report.interviewCategory || "Technical")}</div>
        </div>

        <div style="padding:24px 28px;">
          <p style="margin:0 0 18px;font-size:14px;color:#334155;">
            Hello <strong>${escapeHtml(report.candidateName || report.candidateEmail)}</strong>${report.registerId ? ` (<span style="font-family:monospace;">${escapeHtml(report.registerId)}</span>)` : ""}, your Saru AI Voice Interview evaluation report is summarized below.
          </p>

          <table style="width:100%;border-collapse:separate;border-spacing:10px 0;margin:0 -10px 20px;">
            <tr>
              <td style="background:#eef2ff;border:1px solid #c7d2fe;border-radius:12px;padding:14px;text-align:center;width:33.3%;">
                <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:#4f46e5;">Score Obtained</div>
                <div style="font-size:22px;font-weight:900;color:#1e1b4b;margin-top:4px;">${Number(report.totalScore || 0)} / ${Number(report.maxScore || 0)}</div>
              </td>
              <td style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:12px;padding:14px;text-align:center;width:33.3%;">
                <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:#475569;">Overall Percentage</div>
                <div style="font-size:22px;font-weight:900;color:#0f172a;margin-top:4px;">${pct.toFixed(1)}%</div>
              </td>
              <td style="background:${recBg};border:1px solid ${recBorder};border-radius:12px;padding:14px;text-align:center;width:33.3%;">
                <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:${recColor};">Recommendation</div>
                <div style="font-size:18px;font-weight:900;color:${recColor};margin-top:6px;">${escapeHtml(report.recommendation || "Evaluated")}</div>
              </td>
            </tr>
          </table>

          <div style="margin-bottom:20px;padding:14px 16px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;font-size:12px;color:#334155;line-height:1.6;">
            <div style="font-size:11px;font-weight:800;text-transform:uppercase;color:#475569;margin-bottom:6px;">5-Axis Competency Snapshot</div>
            Technical Knowledge: <strong>${Number(pa.technicalKnowledge ?? 0)}%</strong> •
            Conceptual Understanding: <strong>${Number(pa.conceptualUnderstanding ?? 0)}%</strong> •
            Completeness: <strong>${Number(pa.answerCompleteness ?? 0)}%</strong> •
            Clarity: <strong>${Number(pa.communicationClarity ?? 0)}%</strong> •
            Problem Solving: <strong>${Number(pa.problemSolvingExplanation ?? 0)}%</strong>
            ${report.overallFeedback ? `<div style="margin-top:8px;padding-top:8px;border-top:1px solid #e2e8f0;">${escapeHtml(report.overallFeedback)}</div>` : ""}
          </div>

          <div style="font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:0.8px;color:#475569;margin-bottom:10px;">Question-Wise Evaluation &amp; Feedback</div>
          <table style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
            <thead>
              <tr style="background:#f8fafc;text-align:left;font-size:11px;text-transform:uppercase;color:#475569;">
                <th style="padding:10px 12px;border-bottom:1px solid #e2e8f0;">Question &amp; Examiner Notes</th>
                <th style="padding:10px 12px;border-bottom:1px solid #e2e8f0;text-align:right;">Marks</th>
              </tr>
            </thead>
            <tbody>
              ${questionRows || `<tr><td colspan="2" style="padding:16px;text-align:center;color:#64748b;font-size:13px;">No evaluated interview questions recorded.</td></tr>`}
            </tbody>
          </table>

          <p style="margin:18px 0 0;font-size:11px;color:#94a3b8;text-align:center;">
            Questions Answered: ${Number(report.questionsAnswered || 0)}/${Number(report.questionsTotal || 0)} • Generated by Secure Exam Pro Saru AI Interview Engine
          </p>
        </div>
      </div>
    </body>
  </html>`;
};

class InterviewAnalyticsService {
  async assertReportOrTemplateAccess(templateId, authUser) {
    const template = await InterviewTemplate.findById(templateId).lean();
    if (!template) throw new AppError("Interview template not found.", 404);
    if (authUser.role !== "admin" && template.createdBy !== authUser.email.toLowerCase()) {
      throw new AppError("Forbidden: you can only view analytics for interviews you created.", 403);
    }
    return template;
  }

  async resolveScopedTemplates(filters = {}, authUser) {
    const query = {};
    if (authUser.role !== "admin") {
      query.createdBy = authUser.email.toLowerCase();
    }
    if (filters.templateId) {
      await this.assertReportOrTemplateAccess(filters.templateId, authUser);
      query._id = filters.templateId;
    }
    if (filters.category && filters.category !== "ALL") {
      query.category = filters.category;
    }
    const scopedTemplates = await InterviewTemplate.find(query, {
      title: 1,
      interviewCode: 1,
      category: 1,
      totalDurationMinutes: 1,
      totalMarks: 1,
      passingMarks: 1,
      isResultReleased: 1,
      resultReleasedAt: 1,
      createdBy: 1,
    })
      .sort({ createdAt: -1 })
      .lean();

    // Also fetch all permitted templates (unfiltered by templateId/category) for dropdown selectors
    const allPermittedQuery = authUser.role === "admin" ? {} : { createdBy: authUser.email.toLowerCase() };
    const allPermittedTemplates = await InterviewTemplate.find(allPermittedQuery, {
      title: 1,
      interviewCode: 1,
      category: 1,
      isResultReleased: 1,
      resultReleasedAt: 1,
    })
      .sort({ createdAt: -1 })
      .lean();

    return { scopedTemplates, allPermittedTemplates };
  }

  async getAnalyticsOverview(filters = {}, authUser) {
    const { scopedTemplates, allPermittedTemplates } = await this.resolveScopedTemplates(filters, authUser);
    const templateIds = scopedTemplates.map((t) => t._id);
    const tMap = new Map(scopedTemplates.map((t) => [t._id.toString(), t]));

    if (templateIds.length === 0) {
      return {
        summary: {
          totalInterviewsConducted: 0,
          completedInterviews: 0,
          pendingInterviews: 0,
          averageScorePercentage: 0,
          highestScorePercentage: 0,
          lowestScorePercentage: 0,
          passRatePercentage: 0,
          totalReportsGenerated: 0,
        },
        activeSessions: [],
        topicPerformance: [],
        questionAnalytics: [],
        candidateReports: [],
        templates: allPermittedTemplates,
        categories: Array.from(new Set(allPermittedTemplates.map((t) => t.category))).sort(),
      };
    }

    const sessionQuery = { templateId: { $in: templateIds } };
    const reportQuery = { templateId: { $in: templateIds } };

    if (filters.dateFrom || filters.dateTo) {
      const dateRange = {};
      if (filters.dateFrom) dateRange.$gte = new Date(filters.dateFrom);
      if (filters.dateTo) {
        const end = new Date(filters.dateTo);
        end.setHours(23, 59, 59, 999);
        dateRange.$lte = end;
      }
      sessionQuery.startedAt = dateRange;
      reportQuery.generatedAt = dateRange;
    }

    const permittedTemplateIds = allPermittedTemplates.map((t) => t._id);
    const qaEmailSet = await getQaStaffEmailSet({
      extraEmails: [authUser?.email, ...scopedTemplates.map((t) => t.createdBy)],
    });
    const qaExclusionList = buildQaEmailExclusionList(qaEmailSet);

    const [sessions, reportsRaw, emailStatsRows] = await Promise.all([
      InterviewSession.find(sessionQuery, {
        status: 1,
        templateId: 1,
        interviewCode: 1,
        candidateEmail: 1,
        candidateName: 1,
        registerId: 1,
        conversationState: 1,
        currentQuestionIndex: 1,
        preloadedQuestions: 1,
        startedAt: 1,
        expiresAt: 1,
        lastActivityAt: 1,
      })
        .sort({ lastActivityAt: -1 })
        .lean(),
      InterviewReport.find(reportQuery).sort({ generatedAt: -1 }).lean(),
      permittedTemplateIds.length > 0
        ? InterviewReport.aggregate([
            { $match: { templateId: { $in: permittedTemplateIds }, candidateEmail: { $nin: qaExclusionList } } },
            {
              $group: {
                _id: "$templateId",
                totalReports: { $sum: 1 },
                emailedCount: { $sum: { $cond: [{ $eq: ["$isEmailed", true] }, 1, 0] } },
              },
            },
          ])
        : [],
    ]);
    const emailStatsByTemplate = new Map(
      emailStatsRows.map((row) => [
        row._id.toString(),
        { totalReports: row.totalReports || 0, emailedCount: row.emailedCount || 0 },
      ])
    );

    const searchLower = String(filters.search || "").trim().toLowerCase();
    const statusFilter = String(filters.status || "all").toLowerCase();

    const completedSessionsCount = sessions.filter((s) =>
      ["completed", "auto_submitted", "terminated"].includes(s.status)
    ).length;
    const activeSessionsRaw = sessions.filter((s) =>
      ["active", "paused", "interrupted"].includes(s.status)
    );
    const pendingSessionsCount = activeSessionsRaw.length;
    const nowMs = Date.now();
    const activeSessions = activeSessionsRaw
      .map((s) => {
        const tpl = tMap.get(s.templateId.toString());
        return {
          sessionId: s._id,
          templateId: s.templateId,
          interviewTitle: tpl?.title || "AI Technical Interview",
          interviewCode: s.interviewCode || tpl?.interviewCode || "",
          candidateName: s.candidateName || "Candidate",
          candidateEmail: s.candidateEmail,
          registerId: s.registerId || "",
          status: s.status,
          conversationState: s.conversationState,
          currentQuestionNumber: Math.min((s.currentQuestionIndex || 0) + 1, (s.preloadedQuestions || []).length || 1),
          totalQuestions: (s.preloadedQuestions || []).length,
          remainingSeconds: s.expiresAt ? Math.max(0, Math.floor((new Date(s.expiresAt).getTime() - nowMs) / 1000)) : 0,
          startedAt: s.startedAt,
          lastActivityAt: s.lastActivityAt,
        };
      })
      .filter((s) => {
        if (!searchLower) return true;
        return (
          s.candidateName.toLowerCase().includes(searchLower) ||
          s.candidateEmail.toLowerCase().includes(searchLower) ||
          s.registerId.toLowerCase().includes(searchLower) ||
          s.interviewTitle.toLowerCase().includes(searchLower) ||
          s.interviewCode.toLowerCase().includes(searchLower)
        );
      });

    const candidateReports = [];
    for (const r of reportsRaw) {
      const tpl = tMap.get(r.templateId.toString());
      const enriched = {
        ...r,
        interviewTitle: r.interviewTitle || tpl?.title || "AI Technical Interview",
        interviewCategory: r.interviewCategory || tpl?.category || "Technical",
        interviewCode: r.interviewCode || tpl?.interviewCode || "",
        isEmailed: Boolean(r.isEmailed),
        emailedAt: r.emailedAt || null,
        emailError: r.emailError || "",
        isQaTestAttempt: isQaStaffEmail(r.candidateEmail, qaEmailSet),
      };

      if (statusFilter === "passed" && !enriched.passed) continue;
      if (statusFilter === "needs_improvement" && enriched.passed) continue;
      if (statusFilter === "unreleased" && enriched.isReleasedToCandidate !== false) continue;

      if (searchLower) {
        const hit =
          (enriched.candidateName || "").toLowerCase().includes(searchLower) ||
          (enriched.candidateEmail || "").toLowerCase().includes(searchLower) ||
          (enriched.registerId || "").toLowerCase().includes(searchLower) ||
          (enriched.interviewTitle || "").toLowerCase().includes(searchLower) ||
          (enriched.interviewCode || "").toLowerCase().includes(searchLower);
        if (!hit) continue;
      }

      candidateReports.push(enriched);
    }

    // KPI aggregations from matched candidate reports
    const percentages = candidateReports.map((r) => Number(r.percentage || 0));
    const avgScore =
      percentages.length > 0
        ? Number((percentages.reduce((sum, p) => sum + p, 0) / percentages.length).toFixed(1))
        : 0;
    const highestScore = percentages.length > 0 ? Number(Math.max(...percentages).toFixed(1)) : 0;
    const lowestScore = percentages.length > 0 ? Number(Math.min(...percentages).toFixed(1)) : 0;
    const passedCount = candidateReports.filter((r) => r.passed).length;
    const passRate =
      candidateReports.length > 0
        ? Number(((passedCount / candidateReports.length) * 100).toFixed(1))
        : 0;

    // Topic-wise aggregation from report.categoryBreakdown (fallback to template category if empty)
    const topicBucket = new Map();
    const questionBucket = new Map();

    for (const r of candidateReports) {
      const breakdowns =
        (r.categoryBreakdown || []).length > 0
          ? r.categoryBreakdown
          : [{ category: r.interviewCategory || "Technical", score: r.totalScore, maxScore: r.maxScore }];

      for (const cb of breakdowns) {
        if (!topicBucket.has(cb.category)) {
          topicBucket.set(cb.category, {
            category: cb.category,
            totalScore: 0,
            maxScore: 0,
            attemptsCount: 0,
          });
        }
        const tb = topicBucket.get(cb.category);
        tb.totalScore += Number(cb.score || 0);
        tb.maxScore += Number(cb.maxScore || 0);
        tb.attemptsCount += 1;
      }

      for (const qr of r.questionWiseResults || []) {
        const qKey = qr.questionId ? qr.questionId.toString() : qr.title;
        if (!questionBucket.has(qKey)) {
          questionBucket.set(qKey, {
            questionId: qKey,
            title: qr.title,
            category: qr.category || r.interviewCategory || "Technical",
            attempts: 0,
            totalAwarded: 0,
            totalMax: 0,
            needsReviewCount: 0,
          });
        }
        const qb = questionBucket.get(qKey);
        qb.attempts += 1;
        qb.totalAwarded += Number(qr.awardedMarks || 0);
        qb.totalMax += Number(qr.maxMarks || 10);
        if (qr.needsHumanReview) qb.needsReviewCount += 1;
      }
    }

    const topicPerformance = Array.from(topicBucket.values())
      .map((t) => ({
        category: t.category,
        totalScore: Number(t.totalScore.toFixed(2)),
        maxScore: Number(t.maxScore.toFixed(2)),
        attemptsCount: t.attemptsCount,
        averagePercentage: t.maxScore > 0 ? Number(((t.totalScore / t.maxScore) * 100).toFixed(1)) : 0,
      }))
      .sort((a, b) => b.averagePercentage - a.averagePercentage);

    const questionAnalytics = Array.from(questionBucket.values())
      .map((q) => ({
        questionId: q.questionId,
        title: q.title,
        category: q.category,
        attempts: q.attempts,
        averageMarks: q.attempts > 0 ? Number((q.totalAwarded / q.attempts).toFixed(2)) : 0,
        maxMarks: q.attempts > 0 ? Number((q.totalMax / q.attempts).toFixed(1)) : 10,
        averagePercentage: q.totalMax > 0 ? Number(((q.totalAwarded / q.totalMax) * 100).toFixed(1)) : 0,
        needsReviewCount: q.needsReviewCount,
      }))
      .sort((a, b) => a.averagePercentage - b.averagePercentage);

    return {
      summary: {
        totalInterviewsConducted: sessions.length,
        completedInterviews: completedSessionsCount,
        pendingInterviews: pendingSessionsCount,
        averageScorePercentage: avgScore,
        highestScorePercentage: highestScore,
        lowestScorePercentage: lowestScore,
        passRatePercentage: passRate,
        totalReportsGenerated: candidateReports.length,
      },
      activeSessions,
      topicPerformance,
      questionAnalytics,
      candidateReports,
      templates: allPermittedTemplates.map((t) => {
        const st = emailStatsByTemplate.get(t._id.toString()) || { totalReports: 0, emailedCount: 0 };
        return {
          ...t,
          isResultReleased: Boolean(t.isResultReleased),
          resultReleasedAt: t.resultReleasedAt || null,
          totalReports: st.totalReports,
          emailedCount: st.emailedCount,
        };
      }),
      categories: Array.from(new Set(allPermittedTemplates.map((t) => t.category))).sort(),
    };
  }

  async compareCandidates({ templateId = "", sessionIds = [], category = "" }, authUser) {
    const { scopedTemplates } = await this.resolveScopedTemplates({ templateId, category }, authUser);
    const allowedTemplateIds = scopedTemplates.map((t) => t._id);
    if (allowedTemplateIds.length === 0) {
      return { template: null, questionsMeta: [], candidates: [] };
    }

    const query = { templateId: { $in: allowedTemplateIds } };
    if (Array.isArray(sessionIds) && sessionIds.length > 0) {
      query.sessionId = { $in: sessionIds };
    }

    const reports = await InterviewReport.find(query).sort({ percentage: -1, generatedAt: -1 }).limit(20).lean();
    const tMap = new Map(scopedTemplates.map((t) => [t._id.toString(), t]));

    // Build consistent unified question columns from the selected reports
    const qColMap = new Map();
    for (const rep of reports) {
      for (const qr of rep.questionWiseResults || []) {
        const key = `${qr.order}::${qr.title}`;
        if (!qColMap.has(key)) {
          qColMap.set(key, {
            order: qr.order,
            questionId: qr.questionId?.toString() || key,
            title: qr.title,
            category: qr.category || rep.interviewCategory || "Technical",
            maxMarks: qr.maxMarks || 10,
          });
        }
      }
    }

    const questionsMeta = Array.from(qColMap.values()).sort((a, b) => a.order - b.order);

    const candidates = reports.map((rep) => {
      const tpl = tMap.get(rep.templateId.toString());
      const pa = rep.performanceAnalysis || {};
      const technicalScore = Number(pa.technicalKnowledge ?? rep.percentage ?? 0);

      const questionScores = questionsMeta.map((qm) => {
        const match = (rep.questionWiseResults || []).find(
          (q) => q.questionId?.toString() === qm.questionId || (q.order === qm.order && q.title === qm.title)
        );
        return {
          order: qm.order,
          title: qm.title,
          awardedMarks: match ? match.awardedMarks : null,
          maxMarks: match ? match.maxMarks : qm.maxMarks,
          percentage:
            match && match.maxMarks > 0 ? Number(((match.awardedMarks / match.maxMarks) * 100).toFixed(1)) : null,
        };
      });

      return {
        sessionId: rep.sessionId,
        reportId: rep._id,
        templateId: rep.templateId,
        interviewTitle: rep.interviewTitle || tpl?.title || "AI Technical Interview",
        interviewCategory: rep.interviewCategory || tpl?.category || "Technical",
        candidateName: rep.candidateName,
        candidateEmail: rep.candidateEmail,
        registerId: rep.registerId,
        totalScore: rep.totalScore,
        maxScore: rep.maxScore,
        percentage: rep.percentage,
        passed: rep.passed,
        recommendation: rep.recommendation,
        technicalScore,
        performanceAnalysis: {
          technicalKnowledge: pa.technicalKnowledge ?? 0,
          conceptualUnderstanding: pa.conceptualUnderstanding ?? 0,
          answerCompleteness: pa.answerCompleteness ?? 0,
          communicationClarity: pa.communicationClarity ?? 0,
          problemSolvingExplanation: pa.problemSolvingExplanation ?? 0,
        },
        questionScores,
        generatedAt: rep.generatedAt,
      };
    });

    return {
      template: templateId ? tMap.get(templateId.toString()) || null : null,
      questionsMeta,
      candidates,
    };
  }

  async getDetailedReportForAdmin(sessionId, authUser) {
    const session = await InterviewSession.findById(sessionId).lean();
    if (!session) throw new AppError("Interview session not found.", 404);
    const template = await this.assertReportOrTemplateAccess(session.templateId, authUser);

    const [report, responses, evaluations] = await Promise.all([
      InterviewReport.findOne({ sessionId }).lean(),
      InterviewResponse.find({ sessionId }).sort({ questionOrder: 1, submittedAt: 1 }).lean(),
      InterviewEvaluation.find({ sessionId }).sort({ evaluatedAt: 1 }).lean(),
    ]);

    if (!report) throw new AppError("Interview report not found for this session.", 404);

    return {
      report: {
        ...report,
        interviewTitle: report.interviewTitle || template.title,
        interviewCategory: report.interviewCategory || template.category,
        interviewCode: report.interviewCode || template.interviewCode,
        isEmailed: Boolean(report.isEmailed),
        emailedAt: report.emailedAt || null,
        emailError: report.emailError || "",
      },
      session: {
        _id: session._id,
        status: session.status,
        conversationState: session.conversationState,
        startedAt: session.startedAt,
        completedAt: session.completedAt,
        conversationTurns: session.conversationTurns || [],
      },
      responses: responses.map((r) => ({
        ...r,
        hasRetainedAudio: Boolean(r.audioStorageKey),
        audioUrl: r.audioStorageKey ? `/interview/admin/responses/${r._id}/audio` : null,
      })),
      evaluations,
    };
  }

  async setReportReleaseStatus(sessionId, isReleasedToCandidate, authUser) {
    const session = await InterviewSession.findById(sessionId).lean();
    if (!session) throw new AppError("Interview session not found.", 404);
    await this.assertReportOrTemplateAccess(session.templateId, authUser);

    const updated = await InterviewReport.findOneAndUpdate(
      { sessionId },
      { $set: { isReleasedToCandidate: Boolean(isReleasedToCandidate) } },
      { new: true }
    ).lean();
    if (!updated) throw new AppError("Interview report not found.", 404);
    return updated;
  }

  async buildPdfForSession(sessionId, authUser) {
    let report = null;
    const session = await InterviewSession.findById(sessionId).lean();
    if (!session) throw new AppError("Interview session not found.", 404);

    if (authUser.role === "student") {
      if (session.candidateEmail.toLowerCase() !== authUser.email.toLowerCase()) {
        throw new AppError("Forbidden: you can only download your own interview report.", 403);
      }
      report = await InterviewReport.findOne({ sessionId }).lean();
      if (!report) throw new AppError("Interview report has not been generated yet.", 404);
      if (report.isReleasedToCandidate === false) {
        throw new AppError("This report is restricted by your administrator.", 403);
      }
    } else {
      await this.assertReportOrTemplateAccess(session.templateId, authUser);
      report = await InterviewReport.findOne({ sessionId }).lean();
      if (!report) throw new AppError("Interview report has not been generated yet.", 404);
    }

    if (!report.interviewTitle) {
      const tpl = await InterviewTemplate.findById(report.templateId).lean();
      report = {
        ...report,
        interviewTitle: tpl?.title || "AI Technical Interview",
        interviewCategory: tpl?.category || "Technical",
        interviewCode: tpl?.interviewCode || session.interviewCode || "",
      };
    }

    const pdfBuffer = buildInterviewReportPdfBuffer(report);
    const safeTitle = String(report.interviewCode || report.interviewTitle || "interview")
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .slice(0, 40);
    const safeCandidate = String(report.registerId || report.candidateName || "candidate")
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .slice(0, 30);

    return {
      pdfBuffer,
      fileName: `Interview_Report_${safeTitle}_${safeCandidate}.pdf`,
    };
  }

  async terminateSessionByAdmin(sessionId, reason = "", authUser) {
    const session = await InterviewSession.findById(sessionId);
    if (!session) throw new AppError("Interview session not found.", 404);
    const template = await this.assertReportOrTemplateAccess(session.templateId, authUser);

    if (session.conversationState === "COMPLETED") {
      throw new AppError("Interview session is already completed or terminated.", 409);
    }

    session.terminatedBy = authUser.email;
    session.terminationReason = String(reason || "").trim() || "Terminated by administrator from Analysis & Monitor";
    session.terminatedAt = new Date();
    const finalized = await interviewEngineService.finalizeSessionDocument(session, template, "terminated");
    const report = await InterviewReport.findOne({ sessionId: finalized._id }).lean();

    return {
      session: finalized.toObject(),
      report,
    };
  }

  async exportAnalyticsWorkbook(filters = {}, format = "xlsx", authUser) {
    const overview = await this.getAnalyticsOverview(filters, authUser);
    const rows = overview.candidateReports.map((r) => ({
      "Candidate Name": r.candidateName || "",
      "Candidate ID": r.registerId || "",
      "Candidate Email": r.candidateEmail || "",
      "Interview Title": r.interviewTitle || "",
      "Interview Code": r.interviewCode || "",
      Category: r.interviewCategory || "",
      "Interview Date": new Date(r.interviewDate || r.generatedAt).toISOString(),
      "Duration (Sec)": r.totalDurationSeconds || 0,
      "Questions Completed": `${r.questionsAnswered}/${r.questionsTotal}`,
      "Marks Obtained": r.totalScore,
      "Max Marks": r.maxScore,
      "Percentage (%)": r.percentage,
      "Pass Status": r.passed ? "Passed" : "Needs Improvement",
      Recommendation: r.recommendation || "",
      "Technical Knowledge (%)": r.performanceAnalysis?.technicalKnowledge ?? 0,
      "Conceptual Understanding (%)": r.performanceAnalysis?.conceptualUnderstanding ?? 0,
      "Answer Completeness (%)": r.performanceAnalysis?.answerCompleteness ?? 0,
      "Communication Clarity (%)": r.performanceAnalysis?.communicationClarity ?? 0,
      "Problem-Solving (%)": r.performanceAnalysis?.problemSolvingExplanation ?? 0,
      "Released To Student": r.isReleasedToCandidate !== false ? "Yes" : "Hidden",
      "Mail Sent": r.isEmailed ? "Sent" : "Pending",
      "Mail Sent At": r.emailedAt ? new Date(r.emailedAt).toISOString() : "",
    }));

    const topicRows = overview.topicPerformance.map((t) => ({
      Topic: t.category,
      "Average (%)": t.averagePercentage,
      "Total Score": t.totalScore,
      "Total Max Score": t.maxScore,
      Evaluations: t.attemptsCount,
    }));

    const wb = XLSX.utils.book_new();
    const candidateSheet = XLSX.utils.json_to_sheet(
      rows.length > 0
        ? rows
        : [
            {
              "Candidate Name": "No matching reports",
            },
          ]
    );

    if (String(format).toLowerCase() === "csv") {
      const csv = XLSX.utils.sheet_to_csv(candidateSheet);
      return {
        buffer: Buffer.from(csv, "utf8"),
        mimeType: "text/csv;charset=utf-8",
        fileName: `ai_interview_analytics_${new Date().toISOString().slice(0, 10)}.csv`,
      };
    }

    XLSX.utils.book_append_sheet(wb, candidateSheet, "Candidate Reports");
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(topicRows.length > 0 ? topicRows : [{ Topic: "No data" }]),
      "Topic Performance"
    );
    const xlsxBuffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
    return {
      buffer: xlsxBuffer,
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      fileName: `ai_interview_analytics_${new Date().toISOString().slice(0, 10)}.xlsx`,
    };
  }

  async toggleTemplateResultRelease(templateId, isResultReleasedInput, authUser) {
    const template = await this.assertReportOrTemplateAccess(templateId, authUser);
    const nextReleased =
      typeof isResultReleasedInput === "boolean"
        ? isResultReleasedInput
        : !Boolean(template.isResultReleased);

    const [updated] = await Promise.all([
      InterviewTemplate.findByIdAndUpdate(
        template._id,
        {
          $set: {
            isResultReleased: nextReleased,
            resultReleasedAt: nextReleased ? new Date() : null,
          },
        },
        { new: true }
      ).lean(),
      InterviewReport.updateMany(
        { templateId: template._id },
        { $set: { isReleasedToCandidate: nextReleased } }
      ),
    ]);

    return {
      templateId: updated._id,
      interviewCode: updated.interviewCode,
      title: updated.title,
      isResultReleased: Boolean(updated.isResultReleased),
      resultReleasedAt: updated.resultReleasedAt || null,
    };
  }

  async sendCandidateReportEmail(sessionId, authUser) {
    const { report } = await this.getDetailedReportForAdmin(sessionId, authUser);
    const recipient = String(report.candidateEmail || "").trim().toLowerCase();
    const qaEmailSet = await getQaStaffEmailSet({ extraEmails: [authUser?.email] });

    if (isQaStaffEmail(recipient, qaEmailSet)) {
      throw new AppError(
        `Admin/Examiner test attempts (${recipient}) are excluded from candidate score emails.`,
        400
      );
    }

    if (!recipient || !isValidDeliverableEmail(recipient)) {
      await InterviewReport.findOneAndUpdate(
        { sessionId },
        { $set: { emailError: "Candidate email address is missing or non-deliverable." } }
      );
      throw new AppError("Candidate does not have a valid deliverable email address.", 400);
    }

    const html = buildInterviewScorecardEmailHtml(report);
    const subject = `AI Interview Scorecard: ${report.interviewTitle} (${report.interviewCode})`;
    const textLines = [
      `Secure Exam Pro - Saru AI Voice Interview Scorecard`,
      `Interview: ${report.interviewTitle} (${report.interviewCode})`,
      `Candidate: ${report.candidateName || recipient} (${recipient})`,
      `Score: ${report.totalScore} / ${report.maxScore} (${report.percentage}%)`,
      `Recommendation: ${report.recommendation}`,
      "",
      ...(report.questionWiseResults || []).map(
        (q) => `Q${q.order} ${q.title}: ${q.awardedMarks}/${q.maxMarks} — ${q.feedbackSummary || ""}`
      ),
    ];

    try {
      await sendMail({
        to: recipient,
        subject,
        html,
        text: textLines.join("\n"),
      });

      const emailedAt = new Date();
      await InterviewReport.findOneAndUpdate(
        { sessionId },
        { $set: { isEmailed: true, emailedAt, emailError: "" } }
      );

      return {
        sessionId,
        recipient,
        isEmailed: true,
        emailedAt,
        interviewCode: report.interviewCode,
        totalScore: report.totalScore,
        maxScore: report.maxScore,
        percentage: report.percentage,
      };
    } catch (err) {
      const msg = err?.message || "Failed to send AI interview scorecard email.";
      await InterviewReport.findOneAndUpdate(
        { sessionId },
        { $set: { emailError: msg } }
      );
      throw new AppError(msg, 502);
    }
  }
}

module.exports = new InterviewAnalyticsService();
