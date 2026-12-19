const AppError = require("../../utils/AppError");
const codingExamRepo = require("../../repositories/coding/codingExamRepository");
const codingQuestionRepo = require("../../repositories/coding/codingQuestionRepository");
const codingAttemptRepo = require("../../repositories/coding/codingAttemptRepository");
const violationService = require("./violationService");
const judgeService = require("./judgeService");
const User = require("../../models/User");
const CodingExam = require("../../models/CodingExam");
const CodingQuestion = require("../../models/CodingQuestion");
const CandidateCodingAttempt = require("../../models/CandidateCodingAttempt");
const codingReportsService = require("./codingReportsService");
const { sendMail, isValidDeliverableEmail } = require("../../config/mail");
const { getQaStaffEmailSet, isQaStaffEmail, buildQaEmailExclusionList } = require("../../utils/qaFilter");
const {
  computeSubmissionScore,
  aggregateAttemptScore,
  getVerdictLabel,
} = require("./scoringEngine");
const {
  assertObjectId,
  validateSettingsDTO,
  validateQuestionReadyForExam,
  validateJavaIOCompatibility,
} = require("../../validators/codingValidators");
const { normalizeQuestionTitle } = require("../../utils/codingQuestionDedupe");

const escapeHtml = (value = "") =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const buildCodingScorecardEmailHtml = (report) => {
  const { candidate, exam, attempt, questionReports = [] } = report;
  const pct = Number(attempt.percentage || 0);
  const verdictBadgeColor = (v) => {
    if (v === "AC") return "#047857";
    if (v === "WA") return "#b91c1c";
    if (v === "CE" || v === "RE") return "#c2410c";
    if (v === "TLE" || v === "MLE") return "#7c3aed";
    return "#475569";
  };

  const questionRowsHtml = questionReports
    .map((q, idx) => {
      const caseChips = (q.testCaseBreakdown || [])
        .map((tc) => {
          const passed = Boolean(tc.passed);
          const bg = passed ? "#ecfdf5" : "#fef2f2";
          const border = passed ? "#a7f3d0" : "#fecaca";
          const color = passed ? "#047857" : "#b91c1c";
          const kind = tc.isHidden ? "Hidden" : "Sample";
          return `<span style="display:inline-block;margin:2px 4px 2px 0;padding:3px 7px;border-radius:6px;background:${bg};border:1px solid ${border};color:${color};font-size:11px;font-weight:700;">#${tc.index} ${kind}: ${escapeHtml(tc.status)} (${Number(tc.marksAwarded || 0)}/${Number(tc.maxMarks || 0)}m)</span>`;
        })
        .join("");

      return `
        <tr>
          <td style="padding:12px;border-bottom:1px solid #e2e8f0;vertical-align:top;">
            <div style="font-weight:700;color:#0f172a;font-size:13px;">Q${idx + 1}. ${escapeHtml(q.title)}</div>
            <div style="color:#64748b;font-size:11px;margin-top:2px;">Difficulty: ${escapeHtml(q.difficulty || "Medium")} • Time: ${Number(q.executionTimeMs || 0)}ms</div>
            ${caseChips ? `<div style="margin-top:8px;line-height:1.5;">${caseChips}</div>` : `<div style="margin-top:6px;color:#94a3b8;font-size:11px;">No test case runs recorded.</div>`}
          </td>
          <td style="padding:12px;border-bottom:1px solid #e2e8f0;text-align:center;vertical-align:top;">
            <span style="display:inline-block;padding:3px 8px;border-radius:6px;background:#f8fafc;border:1px solid #cbd5e1;color:${verdictBadgeColor(q.bestVerdict)};font-weight:800;font-size:11px;">${escapeHtml(getVerdictLabel(q.bestVerdict))}</span>
          </td>
          <td style="padding:12px;border-bottom:1px solid #e2e8f0;text-align:center;vertical-align:top;font-size:12px;font-weight:700;color:#334155;">
            ${Number(q.passedCases || 0)} / ${Number(q.totalCases || 0)}
          </td>
          <td style="padding:12px;border-bottom:1px solid #e2e8f0;text-align:right;vertical-align:top;font-size:13px;font-weight:800;color:#0f172a;">
            ${Number(q.awardedScore || 0)} / ${Number(q.maxMarks || 0)}
          </td>
        </tr>`;
    })
    .join("");

  return `
  <!DOCTYPE html>
  <html>
    <body style="margin:0;padding:24px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
      <div style="max-width:720px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #cbd5e1;box-shadow:0 8px 24px rgba(15,23,42,0.08);">
        <div style="background:linear-gradient(135deg,#0f172a,#1e293b);padding:24px 28px;color:#ffffff;">
          <div style="font-size:11px;text-transform:uppercase;letter-spacing:1.4px;color:#93c5fd;font-weight:700;">Secure Exam Pro • Corporate Coding Assessment</div>
          <h1 style="margin:6px 0 4px;font-size:22px;font-weight:800;">${escapeHtml(exam.title)}</h1>
          <div style="font-size:13px;color:#cbd5e1;">Exam Code: <strong style="color:#ffffff;">${escapeHtml(exam.examCode)}</strong></div>
        </div>

        <div style="padding:24px 28px;">
          <p style="margin:0 0 18px;font-size:14px;color:#334155;">
            Hello <strong>${escapeHtml(candidate.name || candidate.email)}</strong>${candidate.registerId ? ` (<span style="font-family:monospace;">${escapeHtml(candidate.registerId)}</span>)` : ""}, your coding assessment scorecard and test-case evaluation report is ready below.
          </p>

          <table style="width:100%;border-collapse:separate;border-spacing:10px 0;margin:0 -10px 22px;">
            <tr>
              <td style="background:#eef2ff;border:1px solid #c7d2fe;border-radius:12px;padding:14px;text-align:center;width:33.3%;">
                <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:#4f46e5;">Total Score</div>
                <div style="font-size:24px;font-weight:900;color:#1e1b4b;margin-top:4px;">${Number(attempt.totalScore || 0)} / ${Number(attempt.maxScore || 0)}</div>
              </td>
              <td style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:12px;padding:14px;text-align:center;width:33.3%;">
                <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:#047857;">Percentage</div>
                <div style="font-size:24px;font-weight:900;color:#064e3b;margin-top:4px;">${pct.toFixed(1)}%</div>
              </td>
              <td style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:12px;padding:14px;text-align:center;width:33.3%;">
                <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:#475569;">Test Cases Passed</div>
                <div style="font-size:24px;font-weight:900;color:#0f172a;margin-top:4px;">${Number(attempt.passedTestCases || 0)} / ${Number(attempt.totalTestCases || 0)}</div>
              </td>
            </tr>
          </table>

          <div style="font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:0.8px;color:#475569;margin-bottom:10px;">Question-Wise Evaluation &amp; Test Case Breakdown</div>
          <table style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
            <thead>
              <tr style="background:#f8fafc;text-align:left;font-size:11px;text-transform:uppercase;color:#475569;">
                <th style="padding:10px 12px;border-bottom:1px solid #e2e8f0;">Question &amp; Test Cases</th>
                <th style="padding:10px 12px;border-bottom:1px solid #e2e8f0;text-align:center;">Verdict</th>
                <th style="padding:10px 12px;border-bottom:1px solid #e2e8f0;text-align:center;">Cases</th>
                <th style="padding:10px 12px;border-bottom:1px solid #e2e8f0;text-align:right;">Marks</th>
              </tr>
            </thead>
            <tbody>
              ${questionRowsHtml || `<tr><td colspan="4" style="padding:16px;text-align:center;color:#64748b;font-size:13px;">No coding questions recorded.</td></tr>`}
            </tbody>
          </table>

          <div style="margin-top:18px;padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;font-size:12px;color:#475569;">
            <strong>Status:</strong> ${escapeHtml(String(attempt.status || "submitted").toUpperCase())}
            ${attempt.submittedAt ? ` • <strong>Submitted:</strong> ${escapeHtml(new Date(attempt.submittedAt).toLocaleString())}` : ""}
            ${attempt.lastEvaluatedAt ? ` • <strong>Evaluated:</strong> ${escapeHtml(new Date(attempt.lastEvaluatedAt).toLocaleString())}` : ""}
          </div>
          <p style="margin:18px 0 0;font-size:11px;color:#94a3b8;text-align:center;">
            Confidential scorecard generated by Secure Exam Pro. Hidden test case inputs remain protected.
          </p>
        </div>
      </div>
    </body>
  </html>`;
};

class CodingAdminService {
  async assertExamAccess(examId, authUser) {
    const exam = await codingExamRepo.findById(examId);
    if (!exam) throw new AppError("Coding examination not found.", 404);

    if (authUser.role !== "admin" && exam.createdBy !== authUser.email) {
      throw new AppError("Forbidden: you can only manage examinations you created.", 403);
    }
    return exam;
  }

  async assertQuestionAccess(questionId, authUser) {
    const question = await codingQuestionRepo.findById(questionId);
    if (!question) throw new AppError("Coding question not found.", 404);

    if (question.examId) {
      await this.assertExamAccess(question.examId, authUser);
    } else if (authUser.role !== "admin" && question.createdBy !== authUser.email) {
      throw new AppError("Forbidden: you can only manage questions you created.", 403);
    }
    return question;
  }

  async createExam(dto, authUser) {
    const existing = await codingExamRepo.findByCode(dto.examCode);
    if (existing) {
      throw new AppError(`Exam code '${dto.examCode}' already exists.`, 409);
    }

    const existingTitle = await codingExamRepo.findByTitle(dto.title);
    if (existingTitle) {
      throw new AppError(
        `Exam title '${dto.title}' is already used for exam code '${existingTitle.examCode}'. Please use a unique title for each exam code.`,
        409
      );
    }

    const exam = await codingExamRepo.createExam({
      title: dto.title,
      examCode: dto.examCode,
      description: dto.description,
      durationMinutes: dto.durationMinutes,
      questionsPerCandidate: Number(dto.questionsPerCandidate || 0),
      startTime: dto.startTime,
      endTime: dto.endTime,
      status: dto.status,
      createdBy: authUser.email,
      createdById: authUser.id,
    });

    const settingsInput = dto.settings ? validateSettingsDTO(dto.settings) : {};
    const settings = await codingExamRepo.upsertSettings(exam._id, settingsInput);

    return { exam: exam.toObject(), settings };
  }

  async listExams(authUser) {
    const filter = authUser.role === "admin" ? {} : { createdBy: authUser.email };
    const exams = await codingExamRepo.findAllForAdmin(filter);
    if (!exams || exams.length === 0) return [];

    const qaEmailSet = await getQaStaffEmailSet({
      extraEmails: [authUser?.email, ...exams.map((e) => e.createdBy)],
    });
    const qaExclusionList = buildQaEmailExclusionList(qaEmailSet);
    const examIds = exams.map((e) => e._id);
    const mailRows = await CandidateCodingAttempt.aggregate([
      {
        $match: {
          examId: { $in: examIds },
          candidateEmail: { $nin: qaExclusionList },
        },
      },
      {
        $group: {
          _id: "$examId",
          totalResults: { $sum: 1 },
          emailedCount: { $sum: { $cond: [{ $eq: ["$isEmailed", true] }, 1, 0] } },
        },
      },
    ]);

    const mailMap = new Map(
      mailRows.map((row) => [
        row._id.toString(),
        {
          totalResults: row.totalResults || 0,
          emailedCount: row.emailedCount || 0,
          pendingCount: Math.max(0, (row.totalResults || 0) - (row.emailedCount || 0)),
        },
      ])
    );

    return exams.map((exam) => ({
      ...exam,
      mailStats: mailMap.get(exam._id.toString()) || {
        totalResults: 0,
        emailedCount: 0,
        pendingCount: 0,
      },
    }));
  }

  async getExamDetails(examId, authUser) {
    const exam = await this.assertExamAccess(examId, authUser);
    const [questions, settings] = await Promise.all([
      codingQuestionRepo.findByExamId(exam._id),
      codingExamRepo.getSettings(exam._id),
    ]);

    const questionsWithCases = await Promise.all(
      questions.map(async (q) => {
        const testCases = await codingQuestionRepo.findTestCasesByQuestion(q._id, { includeHidden: true });
        return { ...q, testCases };
      })
    );

    return { exam, settings, questions: questionsWithCases };
  }

  async updateExam(examId, dto, authUser) {
    const existing = await this.assertExamAccess(examId, authUser);

    const nextStart = dto.startTime || existing.startTime;
    const nextEnd = dto.endTime || existing.endTime;
    if (new Date(nextEnd) <= new Date(nextStart)) {
      throw new AppError("endTime must be after startTime.", 400);
    }

    if (dto.title) {
      const existingTitle = await codingExamRepo.findByTitle(dto.title, examId);
      if (existingTitle) {
        throw new AppError(
          `Exam title '${dto.title}' is already used for exam code '${existingTitle.examCode}'. Please use a unique title for each exam code.`,
          409
        );
      }
    }

    return codingExamRepo.updateById(examId, dto);
  }

  async deleteExam(examId, authUser, { force = false } = {}) {
    await this.assertExamAccess(examId, authUser);

    const attemptsCount = await codingAttemptRepo.countAttemptsByExam(examId);
    if (attemptsCount > 0 && !force) {
      throw new AppError(
        `Deletion not permitted: ${attemptsCount} candidate attempt(s) already exist for this examination. Archive it instead.`,
        409
      );
    }

    if (attemptsCount > 0 && force) {
      const CodingSubmission = require("../../models/CodingSubmission");
      const CodingSubmissionResult = require("../../models/CodingSubmissionResult");
      const ExamViolation = require("../../models/ExamViolation");
      const CandidateCodingAttempt = require("../../models/CandidateCodingAttempt");

      const subIds = await CodingSubmission.find({ examId }).distinct("_id");
      if (subIds.length > 0) {
        await CodingSubmissionResult.deleteMany({ submissionId: { $in: subIds } });
      }
      await Promise.all([
        CodingSubmission.deleteMany({ examId }),
        ExamViolation.deleteMany({ examId }),
        CandidateCodingAttempt.deleteMany({ examId }),
      ]);
    }

    await codingQuestionRepo.deleteByExamId(examId);
    const deleted = await codingExamRepo.deleteById(examId);
    return { deletedExamId: deleted._id, examCode: deleted.examCode };
  }

  async createBankQuestion(dto, testCases = [], authUser) {
    // Prevent duplicate LeetCode / manual questions from entering the active Question Bank
    const CodingQuestion = require("../../models/CodingQuestion");
    const orChecks = [];
    if (dto.title && String(dto.title).trim()) {
      const escTitle = String(dto.title).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      orChecks.push({ title: { $regex: new RegExp(`^${escTitle}$`, "i") } });
    }
    if (dto.slug && String(dto.slug).trim()) {
      orChecks.push({ slug: String(dto.slug).trim().toLowerCase() });
    }
    if (dto.sourceUrl && String(dto.sourceUrl).trim()) {
      const m = String(dto.sourceUrl).match(/leetcode\.com\/problems\/([a-z0-9-]+)/i);
      if (m && m[1]) {
        const escSlug = m[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        orChecks.push({ sourceUrl: { $regex: new RegExp(`/problems/${escSlug}(?:[/?#]|$)`, "i") } });
      }
    }
    if (orChecks.length > 0) {
      const duplicate = await CodingQuestion.findOne({
        isBankQuestion: true,
        isArchived: { $ne: true },
        $or: orChecks,
      })
        .select("title")
        .lean();
      if (duplicate) {
        throw new AppError(
          `Duplicate question blocked: "${duplicate.title}" already exists in the Coding Question Bank.`,
          409
        );
      }
    }

    if (testCases.length > 0) {
      const ioIssues = validateJavaIOCompatibility(testCases, dto);
      if (ioIssues.length > 0) {
        throw new AppError("Test case Java compatibility check failed.", 400, ioIssues);
      }
    }

    const question = await codingQuestionRepo.createQuestion({
      ...dto,
      examId: null,
      isBankQuestion: true,
      isArchived: false,
      createdBy: authUser.email,
    });

    let createdCases = [];
    if (testCases.length > 0) {
      createdCases = await codingQuestionRepo.createTestCases(
        testCases.map((tc) => ({ ...tc, questionId: question._id, examId: null }))
      );
    }

    return { question: question.toObject(), testCases: createdCases };
  }

  async listBankQuestions(query, authUser) {
    const createdBy = authUser.role === "admin" ? "" : authUser.email;
    const questions = await codingQuestionRepo.findBankQuestions({
      search: query.search || "",
      difficulty: query.difficulty || "",
      topic: query.topic || "",
      includeArchived: query.includeArchived === "true" || query.includeArchived === "1",
      createdBy,
    });

    const enriched = await Promise.all(
      questions.map(async (q) => {
        const testCases = await codingQuestionRepo.findTestCasesByQuestion(q._id, { includeHidden: true });
        const validation = validateQuestionReadyForExam(q, testCases);
        return {
          ...q,
          sampleCount: testCases.filter((tc) => !tc.isHidden).length,
          hiddenCount: testCases.filter((tc) => tc.isHidden).length,
          totalTestCases: testCases.length,
          validation,
        };
      })
    );

    return enriched;
  }

  async getQuestionDetails(questionId, authUser) {
    const question = await this.assertQuestionAccess(questionId, authUser);
    const testCases = await codingQuestionRepo.findTestCasesByQuestion(question._id, { includeHidden: true });
    const validation = validateQuestionReadyForExam(question, testCases);
    return { question, testCases, validation };
  }

  async setQuestionArchived(questionId, isArchived, authUser) {
    await this.assertQuestionAccess(questionId, authUser);
    return codingQuestionRepo.updateById(questionId, { isArchived: Boolean(isArchived) });
  }

  async deleteQuestion(questionId, authUser) {
    const question = await this.assertQuestionAccess(questionId, authUser);
    const affectedExamIds = await codingExamRepo.removeQuestionRefFromAllExams(question._id);
    if (question.examId && !affectedExamIds.some((id) => id.toString() === question.examId.toString())) {
      affectedExamIds.push(question.examId);
    }

    await codingQuestionRepo.deleteById(question._id);

    for (const eId of affectedExamIds) {
      const totalMarks = await codingQuestionRepo.sumMarksByExam(eId);
      await codingExamRepo.updateById(eId, { totalMarks });
    }

    return { deletedQuestionId: question._id, title: question.title };
  }

  async attachBankQuestionsToExam(examId, questionIds, authUser) {
    const exam = await this.assertExamAccess(examId, authUser);
    const existingQuestions = await codingQuestionRepo.findByExamId(exam._id);
    const existingIdSet = new Set(existingQuestions.map((q) => String(q._id)));
    const existingTitleSet = new Set(
      existingQuestions.map((q) => normalizeQuestionTitle(q.title)).filter(Boolean)
    );

    const allIssues = [];
    const questionsToAttach = [];
    const skippedDuplicates = [];

    for (const qId of questionIds) {
      const question = await this.assertQuestionAccess(qId, authUser);
      const qIdStr = String(question._id);
      const titleKey = normalizeQuestionTitle(question.title);

      if (existingIdSet.has(qIdStr) || (titleKey && existingTitleSet.has(titleKey))) {
        skippedDuplicates.push(question.title || qIdStr);
        continue;
      }

      const testCases = await codingQuestionRepo.findTestCasesByQuestion(qId, { includeHidden: true });
      const check = validateQuestionReadyForExam(question, testCases);
      if (!check.valid) {
        allIssues.push(`${question.title || qId}: ${check.issues.join(" ")}`);
        continue;
      }

      existingIdSet.add(qIdStr);
      if (titleKey) existingTitleSet.add(titleKey);
      questionsToAttach.push(question._id);
    }

    if (allIssues.length > 0) {
      throw new AppError("Question validation failed before exam assignment.", 400, allIssues);
    }

    for (const qId of questionsToAttach) {
      await codingExamRepo.addQuestionRef(exam._id, qId);
    }

    const totalMarks = await codingQuestionRepo.sumMarksByExam(exam._id);
    const updatedExam = await codingExamRepo.updateById(exam._id, { totalMarks });
    return {
      exam: updatedExam,
      attachedCount: questionsToAttach.length,
      skippedDuplicates,
    };
  }

  async addQuestion(examId, dto, authUser) {
    const exam = await this.assertExamAccess(examId, authUser);

    const question = await codingQuestionRepo.createQuestion({
      ...dto,
      examId: exam._id,
      isBankQuestion: true,
      createdBy: authUser.email,
    });

    const totalMarks = await codingQuestionRepo.sumMarksByExam(exam._id);
    await codingExamRepo.addQuestionRef(exam._id, question._id, totalMarks);

    return question.toObject();
  }

  async updateQuestion(questionId, dto, authUser) {
    const existing = await this.assertQuestionAccess(questionId, authUser);
    const updated = await codingQuestionRepo.updateById(questionId, dto);

    if (existing.examId) {
      const totalMarks = await codingQuestionRepo.sumMarksByExam(existing.examId);
      await codingExamRepo.updateById(existing.examId, { totalMarks });
    }

    return updated;
  }

  async addTestCases(questionId, normalizedCases, authUser) {
    const question = await this.assertQuestionAccess(questionId, authUser);

    const ioIssues = validateJavaIOCompatibility(normalizedCases, question);
    if (ioIssues.length > 0) {
      throw new AppError("Test case Java compatibility check failed.", 400, ioIssues);
    }

    const docs = normalizedCases.map((tc) => ({
      ...tc,
      questionId: question._id,
      examId: question.examId || null,
    }));

    return codingQuestionRepo.createTestCases(docs);
  }

  async updateTestCase(testCaseId, dto, authUser) {
    const existing = await codingQuestionRepo.findTestCaseById(testCaseId);
    if (!existing) throw new AppError("Test case not found.", 404);
    const question = await this.assertQuestionAccess(existing.questionId, authUser);

    const ioIssues = validateJavaIOCompatibility([{ ...existing, ...dto }], question);
    if (ioIssues.length > 0) {
      throw new AppError("Test case Java compatibility check failed.", 400, ioIssues);
    }
    return codingQuestionRepo.updateTestCaseById(testCaseId, dto);
  }

  async deleteTestCase(testCaseId, authUser) {
    const existing = await codingQuestionRepo.findTestCaseById(testCaseId);
    if (!existing) throw new AppError("Test case not found.", 404);
    await this.assertQuestionAccess(existing.questionId, authUser);
    return codingQuestionRepo.deleteTestCaseById(testCaseId);
  }

  async getQuestionTestCases(questionId, authUser) {
    await this.assertQuestionAccess(questionId, authUser);
    return codingQuestionRepo.findTestCasesByQuestion(questionId, { includeHidden: true });
  }

  async assignExamination(examId, assignDto, authUser) {
    await this.assertExamAccess(examId, authUser);
    return codingExamRepo.assignTargets(examId, assignDto);
  }

  async configureSettings(examId, settingsDto, authUser) {
    await this.assertExamAccess(examId, authUser);
    return codingExamRepo.upsertSettings(examId, settingsDto);
  }

  async getExamAttempts(examId, authUser) {
    await this.assertExamAccess(examId, authUser);
    return codingAttemptRepo.findAttemptsByExam(examId);
  }

  async getAttemptViolations(attemptId, authUser) {
    const attempt = await codingAttemptRepo.findAttemptById(attemptId);
    if (!attempt) throw new AppError("Attempt not found.", 404);

    await this.assertExamAccess(attempt.examId, authUser);
    return codingAttemptRepo.findViolationsByAttempt(attemptId);
  }

  async getSecurityDashboard(examId, authUser) {
    await this.assertExamAccess(examId, authUser);
    return violationService.getExamSecurityDashboard(examId);
  }

  async reviewViolation(violationId, dto, authUser) {
    return violationService.reviewViolation(
      violationId,
      dto,
      authUser,
      this.assertExamAccess.bind(this)
    );
  }

  async listAssignableStudents() {
    return User.find({ role: "student" })
      .select("name email registerId rollNumber batch")
      .sort({ name: 1, createdAt: -1 })
      .lean();
  }

  async executeProctorAction(attemptId, { action, reason = "" }, authUser) {
    const attempt = await codingAttemptRepo.findAttemptById(attemptId);
    if (!attempt) throw new AppError("Attempt not found.", 404);
    await this.assertExamAccess(attempt.examId, authUser);

    if (
      !["force_submit", "terminate", "clear_flag", "unlock_submit", "lock_submit", "allow_reattempt"].includes(
        action
      )
    ) {
      throw new AppError(
        "action must be force_submit, terminate, clear_flag, unlock_submit, lock_submit, or allow_reattempt.",
        400
      );
    }

    if (action === "allow_reattempt") {
      const deletedCount = await codingAttemptRepo.deleteAttemptsByIds(attempt.examId, [attempt._id]);
      return {
        _id: attempt._id,
        examId: attempt.examId,
        candidateEmail: attempt.candidateEmail,
        reattemptGranted: true,
        deletedCount,
      };
    }

    if (action === "unlock_submit") {
      return codingAttemptRepo.updateAttemptById(attemptId, {
        submitUnlocked: true,
        submitUnlockedAt: new Date(),
        submitUnlockedBy: authUser?.email || "admin",
      });
    }

    if (action === "lock_submit") {
      return codingAttemptRepo.updateAttemptById(attemptId, {
        submitUnlocked: false,
        submitUnlockedAt: null,
        submitUnlockedBy: "",
      });
    }

    if (action === "clear_flag") {
      return codingAttemptRepo.updateAttemptById(attemptId, {
        flaggedForReview: false,
        flagReason: reason || "Cleared from live monitor by administrator",
      });
    }

    if (action === "terminate") {
      return codingAttemptRepo.updateAttemptById(attemptId, {
        isTerminated: true,
        attemptsDisabled: true,
        status: "terminated",
        terminationReason: reason || "Terminated by live administrator/proctor",
        submittedAt: new Date(),
      });
    }

    // force_submit: finalize with evaluated submissions right now
    const [submissions, settings] = await Promise.all([
      codingAttemptRepo.findSubmissionsByAttempt(attemptId),
      codingExamRepo.getSettings(attempt.examId),
    ]);
    const totalScore = aggregateAttemptScore(submissions, settings?.submissionAggregation || "best");
    return codingAttemptRepo.updateAttemptById(attemptId, {
      status: "submitted",
      submittedAt: new Date(),
      submissionMode: "auto_violation",
      totalScore,
    });
  }

  async bulkUpdateSubmitAccess(examId, { attemptIds = [], action = "unlock_submit" }, authUser) {
    await this.assertExamAccess(examId, authUser);

    if (!["unlock_submit", "lock_submit"].includes(action)) {
      throw new AppError("action must be unlock_submit or lock_submit.", 400);
    }

    if (!Array.isArray(attemptIds) || attemptIds.length === 0) {
      throw new AppError("Select at least one active student attempt.", 400);
    }

    attemptIds.forEach((id) => assertObjectId(id, "attemptId"));
    const uniqueIds = [...new Set(attemptIds.map((id) => String(id)))];

    const unlocked = action === "unlock_submit";
    const modifiedCount = await codingAttemptRepo.bulkUpdateAttemptsForExam(examId, uniqueIds, {
      submitUnlocked: unlocked,
      submitUnlockedAt: unlocked ? new Date() : null,
      submitUnlockedBy: unlocked ? (authUser?.email || "admin") : "",
    });

    return {
      modifiedCount,
      requestedCount: uniqueIds.length,
      submitUnlocked: unlocked,
    };
  }

  async bulkAllowReattempt({ attemptIds = [] }, authUser) {
    if (!Array.isArray(attemptIds) || attemptIds.length === 0) {
      throw new AppError("Select at least one student attempt to allow reattempt.", 400);
    }
    attemptIds.forEach((id) => assertObjectId(id, "attemptId"));
    const uniqueIds = [...new Set(attemptIds.map((id) => String(id)))];

    const attempts = await codingAttemptRepo.findAttemptsByIds(uniqueIds);
    if (attempts.length === 0) {
      return { deletedCount: 0, requestedCount: uniqueIds.length };
    }

    const uniqueExamIds = [...new Set(attempts.map((a) => String(a.examId)))];
    for (const eId of uniqueExamIds) {
      await this.assertExamAccess(eId, authUser);
    }

    const deletedCount = await codingAttemptRepo.deleteAttemptCascade(attempts.map((a) => a._id));
    return {
      deletedCount,
      requestedCount: uniqueIds.length,
    };
  }

  async resetTestAttempt(examId, authUser) {
    await this.assertExamAccess(examId, authUser);
    const deletedCount = await codingAttemptRepo.deleteAttemptsForCandidate(examId, authUser?.email);
    return {
      examId,
      candidateEmail: authUser?.email || "",
      deletedCount,
    };
  }

  /**
   * Re-evaluate a candidate's coding attempt from Admin Panel across ALL sample and hidden test cases.
   * Resolves submitted code, newer saved drafts, or latest non-template runs, runs Judge0 / sandbox,
   * rebuilds per-test-case results, and updates authoritative attempt totalScore.
   */
  async evaluateAttemptByAdmin(attemptId, _options = {}, authUser) {
    assertObjectId(attemptId, "attemptId");
    const attempt = await codingAttemptRepo.findAttemptById(attemptId);
    if (!attempt) throw new AppError("Candidate coding attempt not found.", 404);

    const exam = await this.assertExamAccess(attempt.examId, authUser);
    const [settings, allSubs] = await Promise.all([
      codingExamRepo.getSettings(exam._id),
      codingAttemptRepo.findSubmissionsByAttempt(attempt._id),
    ]);

    const referencedQIds = new Set((exam.questionIds || []).map((id) => id.toString()));
    const poolQuestions = await CodingQuestion.find({
      $or: [{ examId: exam._id }, { _id: { $in: Array.from(referencedQIds) } }],
    })
      .sort({ order: 1, createdAt: 1 })
      .lean();

    const assignedIds = Array.isArray(attempt.assignedQuestionIds) ? attempt.assignedQuestionIds : [];
    const qMap = new Map(poolQuestions.map((q) => [q._id.toString(), q]));
    const assignedQuestions =
      assignedIds.length > 0
        ? assignedIds.map((id) => qMap.get(id.toString())).filter(Boolean)
        : poolQuestions;
    const questions = assignedQuestions.length > 0 ? assignedQuestions : poolQuestions;

    const aggregationMode = settings?.submissionAggregation || "best";
    const scoringMode = settings?.scoringMode || "weighted";
    const evalMemo = new Map();
    const questionSummaries = [];

    for (const question of questions) {
      const qIdStr = question._id.toString();
      const questionMaxMarks = Number(question.maxMarks || 0);
      const allTestCases = await codingQuestionRepo.findTestCasesByQuestion(question._id, {
        includeHidden: true,
      });
      const sampleTotal = allTestCases.filter((tc) => !tc.isHidden && tc.visibility !== "hidden").length;
      const hiddenTotal = allTestCases.filter((tc) => tc.isHidden || tc.visibility === "hidden").length;

      const qSubmits = allSubs.filter(
        (s) => s.questionId.toString() === qIdStr && s.submissionType === "submit"
      );
      const qRuns = allSubs.filter(
        (s) => s.questionId.toString() === qIdStr && s.submissionType === "run"
      );
      const qDraft = (attempt.savedDrafts || []).find((d) => d.questionId.toString() === qIdStr);

      const evaluateCodeCached = async (language, sourceCode) => {
        const memoKey = `${qIdStr}::${language}::${String(sourceCode || "").trim()}`;
        if (evalMemo.has(memoKey)) return evalMemo.get(memoKey);

        let evalResult;
        if (!sourceCode || !String(sourceCode).trim()) {
          evalResult = {
            verdict: "WA",
            compileOutput: "Empty source code",
            executionTimeMs: 0,
            memoryKb: 0,
            results: allTestCases.map((tc) => ({
              testCaseId: tc._id,
              isHidden: Boolean(tc.isHidden || tc.visibility === "hidden"),
              status: "FAILED",
              passed: false,
              actualOutput: "",
              errorOutput: "Empty source code",
              executionTimeMs: 0,
              memoryKb: 0,
              weightage: Number(tc.weightage ?? 10),
            })),
          };
        } else if (allTestCases.length === 0) {
          evalResult = {
            verdict: "AC",
            compileOutput: "",
            executionTimeMs: 0,
            memoryKb: 0,
            results: [],
          };
        } else {
          evalResult = await judgeService.evaluateTestCases({
            language,
            sourceCode,
            testCases: allTestCases,
            timeLimitMs: question.timeLimitMs || 3000,
            memoryLimitMb: question.memoryLimitMb || 256,
            comparisonConfig: settings?.outputComparison || {},
            leetcodeMeta: question.leetcodeMeta || null,
          });
        }

        const { scoreAwarded, caseMarks, perCaseMax } = computeSubmissionScore({
          caseResults: evalResult.results,
          questionMaxMarks,
          scoringMode,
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

        const payload = {
          verdict: evalResult.verdict,
          compileOutput: evalResult.compileOutput || "",
          executionTimeMs: evalResult.executionTimeMs || 0,
          memoryKb: evalResult.memoryKb || 0,
          samplePassed,
          sampleTotal,
          hiddenPassed,
          hiddenTotal,
          scoreAwarded,
          maxMarks: questionMaxMarks,
          resultRows,
        };
        evalMemo.set(memoKey, payload);
        return payload;
      };

      // Check if savedDraft has non-template code newer than latest submit (or when no submits exist)
      const starter = question.starterTemplates?.[qDraft?.language || "java"] || "";
      const draftCodeTrim = String(qDraft?.sourceCode || "").trim();
      const draftHasWork = Boolean(draftCodeTrim) && draftCodeTrim !== starter.trim();
      const latestSubTs = qSubmits.length > 0 ? new Date(qSubmits[0].createdAt).getTime() : 0;
      const draftTs = qDraft?.updatedAt ? new Date(qDraft.updatedAt).getTime() : 0;

      // Deduplicate submits to evaluate; if "last", evaluate latest; if "best", evaluate up to 3 most recent unique submits
      const subsToRegrade = [];
      if (qSubmits.length > 0) {
        if (aggregationMode === "last") {
          subsToRegrade.push(qSubmits[0]);
        } else {
          const seenCode = new Set();
          for (const sub of qSubmits) {
            const norm = `${sub.language}::${String(sub.sourceCode || "").trim()}`;
            if (!seenCode.has(norm) && seenCode.size < 3) {
              seenCode.add(norm);
            }
            if (seenCode.has(norm)) {
              subsToRegrade.push(sub);
            }
          }
        }
      }

      for (const sub of subsToRegrade) {
        const evaluated = await evaluateCodeCached(sub.language || "java", sub.sourceCode || "");
        await codingAttemptRepo.replaceSubmissionResults(
          sub._id,
          evaluated.resultRows.map((row) => ({ ...row, submissionId: sub._id }))
        );
        await codingAttemptRepo.updateSubmissionById(sub._id, {
          verdict: evaluated.verdict,
          compileOutput: evaluated.compileOutput,
          executionTimeMs: evaluated.executionTimeMs,
          memoryKb: evaluated.memoryKb,
          samplePassed: evaluated.samplePassed,
          sampleTotal: evaluated.sampleTotal,
          hiddenPassed: evaluated.hiddenPassed,
          hiddenTotal: evaluated.hiddenTotal,
          scoreAwarded: evaluated.scoreAwarded,
          maxMarks: questionMaxMarks,
        });
      }

      // If candidate had edited code later than last submit (or never hit submit but had draft/run code), grade it cleanly too
      let fallbackDraftOrRun = null;
      if (draftHasWork && (qSubmits.length === 0 || draftTs > latestSubTs + 2000)) {
        fallbackDraftOrRun = {
          language: qDraft.language || "java",
          sourceCode: qDraft.sourceCode,
        };
      } else if (qSubmits.length === 0 && !draftHasWork && qRuns.length > 0) {
        const latestRun = qRuns[0];
        const runStarter = question.starterTemplates?.[latestRun.language || "java"] || "";
        if (latestRun.sourceCode?.trim() && latestRun.sourceCode.trim() !== runStarter.trim()) {
          fallbackDraftOrRun = {
            language: latestRun.language || "java",
            sourceCode: latestRun.sourceCode,
          };
        }
      }

      if (fallbackDraftOrRun) {
        const evaluated = await evaluateCodeCached(
          fallbackDraftOrRun.language,
          fallbackDraftOrRun.sourceCode
        );
        const createdSub = await codingAttemptRepo.createSubmission({
          attemptId: attempt._id,
          examId: exam._id,
          questionId: question._id,
          candidateId: attempt.candidateId || null,
          candidateEmail: attempt.candidateEmail,
          submissionType: "submit",
          language: fallbackDraftOrRun.language,
          sourceCode: fallbackDraftOrRun.sourceCode,
          verdict: evaluated.verdict,
          compileOutput: evaluated.compileOutput,
          executionTimeMs: evaluated.executionTimeMs,
          memoryKb: evaluated.memoryKb,
          samplePassed: evaluated.samplePassed,
          sampleTotal: evaluated.sampleTotal,
          hiddenPassed: evaluated.hiddenPassed,
          hiddenTotal: evaluated.hiddenTotal,
          scoreAwarded: evaluated.scoreAwarded,
          maxMarks: questionMaxMarks,
        });
        await codingAttemptRepo.createSubmissionResults(
          evaluated.resultRows.map((row) => ({ ...row, submissionId: createdSub._id }))
        );
      }
    }

    // Recompute attempt totals cleanly from fresh DB submissions
    const refreshedSubs = await codingAttemptRepo.findSubmissionsByAttempt(attempt._id);
    const totalScore = aggregateAttemptScore(refreshedSubs, aggregationMode);
    const scopedMaxMarks = questions.reduce((sum, q) => sum + Number(q.maxMarks || 0), 0);
    const maxScore = Number(attempt.maxScore || scopedMaxMarks || exam.totalMarks || 0);
    const lastEvaluatedAt = new Date();

    const updatedAttempt = await codingAttemptRepo.updateAttemptById(attempt._id, {
      totalScore,
      maxScore,
      lastEvaluatedAt,
      lastEvaluatedBy: authUser?.email || "admin",
    });

    let totalTestCases = 0;
    let passedTestCases = 0;
    let questionsPassed = 0;
    let questionsAttempted = 0;

    for (const question of questions) {
      const qIdStr = question._id.toString();
      const qSubs = refreshedSubs.filter(
        (s) => s.questionId.toString() === qIdStr && s.submissionType === "submit"
      );
      if (qSubs.length > 0) {
        questionsAttempted++;
        const chosen =
          aggregationMode === "last"
            ? qSubs[0]
            : [...qSubs].sort((a, b) => Number(b.scoreAwarded || 0) - Number(a.scoreAwarded || 0))[0];
        const tcTotal = Number(chosen.sampleTotal || 0) + Number(chosen.hiddenTotal || 0);
        const tcPassed = Number(chosen.samplePassed || 0) + Number(chosen.hiddenPassed || 0);
        totalTestCases += tcTotal;
        passedTestCases += tcPassed;
        if (qSubs.some((s) => s.verdict === "AC")) questionsPassed++;
        questionSummaries.push({
          questionId: question._id,
          title: question.title,
          verdict: chosen.verdict,
          scoreAwarded: chosen.scoreAwarded,
          maxMarks: Number(question.maxMarks || 0),
          passedCases: tcPassed,
          totalCases: tcTotal,
        });
      } else {
        questionSummaries.push({
          questionId: question._id,
          title: question.title,
          verdict: "NOT_ATTEMPTED",
          scoreAwarded: 0,
          maxMarks: Number(question.maxMarks || 0),
          passedCases: 0,
          totalCases: 0,
        });
      }
    }

    const failedTestCases = Math.max(0, totalTestCases - passedTestCases);
    const percentage = maxScore > 0 ? Number(((totalScore / maxScore) * 100).toFixed(2)) : 0;

    return {
      attempt: updatedAttempt,
      summary: {
        attemptId: attempt._id,
        candidateName: attempt.candidateName || attempt.candidateEmail,
        candidateEmail: attempt.candidateEmail,
        registerId: attempt.registerId || "",
        examCode: exam.examCode,
        totalScore,
        maxScore,
        percentage,
        totalTestCases,
        passedTestCases,
        failedTestCases,
        questionsAttempted,
        questionsPassed,
        questionsFailed: Math.max(0, questionsAttempted - questionsPassed),
        lastEvaluatedAt,
        questionSummaries,
      },
      verdictLabel: getVerdictLabel,
    };
  }

  async toggleExamResultRelease(examId, isResultReleasedInput, authUser) {
    const exam = await this.assertExamAccess(examId, authUser);
    const nextReleased =
      typeof isResultReleasedInput === "boolean"
        ? isResultReleasedInput
        : !Boolean(exam.isResultReleased);

    const updated = await CodingExam.findByIdAndUpdate(
      exam._id,
      {
        $set: {
          isResultReleased: nextReleased,
          resultReleasedAt: nextReleased ? new Date() : null,
        },
      },
      { new: true }
    ).lean();

    return {
      examId: updated._id,
      examCode: updated.examCode,
      title: updated.title,
      isResultReleased: Boolean(updated.isResultReleased),
      resultReleasedAt: updated.resultReleasedAt || null,
    };
  }

  async sendCandidateReportEmail(attemptId, authUser) {
    const report = await codingReportsService.getCandidateDetailedReport(attemptId, authUser);
    const recipient = String(report.candidate?.email || "").trim().toLowerCase();
    const qaEmailSet = await getQaStaffEmailSet({ extraEmails: [authUser?.email] });

    if (isQaStaffEmail(recipient, qaEmailSet)) {
      throw new AppError(
        `Admin/Examiner test attempts (${recipient}) are excluded from candidate score emails.`,
        400
      );
    }

    if (!recipient || !isValidDeliverableEmail(recipient)) {
      await CandidateCodingAttempt.findByIdAndUpdate(attemptId, {
        $set: { emailError: "Candidate email address is missing or non-deliverable." },
      });
      throw new AppError("Candidate does not have a valid deliverable email address.", 400);
    }

    const html = buildCodingScorecardEmailHtml(report);
    const subject = `Coding Assessment Scorecard: ${report.exam.title} (${report.exam.examCode})`;
    const textLines = [
      `Secure Exam Pro - Coding Assessment Scorecard`,
      `Exam: ${report.exam.title} (${report.exam.examCode})`,
      `Candidate: ${report.candidate.name} (${recipient})`,
      `Score: ${report.attempt.totalScore} / ${report.attempt.maxScore} (${report.attempt.percentage}%)`,
      `Test Cases Passed: ${report.attempt.passedTestCases} / ${report.attempt.totalTestCases}`,
      "",
      ...(report.questionReports || []).map(
        (q, i) =>
          `Q${i + 1} ${q.title}: ${getVerdictLabel(q.bestVerdict)} | ${q.awardedScore}/${q.maxMarks} marks | Cases ${q.passedCases}/${q.totalCases}`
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
      await CandidateCodingAttempt.findByIdAndUpdate(attemptId, {
        $set: { isEmailed: true, emailedAt, emailError: "" },
      });

      return {
        attemptId,
        recipient,
        isEmailed: true,
        emailedAt,
        examCode: report.exam.examCode,
        totalScore: report.attempt.totalScore,
        maxScore: report.attempt.maxScore,
      };
    } catch (err) {
      const msg = err?.message || "Failed to deliver coding scorecard email.";
      await CandidateCodingAttempt.findByIdAndUpdate(attemptId, {
        $set: { emailError: msg },
      });
      throw new AppError(msg, 502);
    }
  }
}

module.exports = new CodingAdminService();
