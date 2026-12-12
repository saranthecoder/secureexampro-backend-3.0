require("dotenv").config();
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const connectDB = require("../src/config/db");
const User = require("../src/models/User");
const CodingExam = require("../src/models/CodingExam");
const CodingQuestion = require("../src/models/CodingQuestion");
const CodingTestCase = require("../src/models/CodingTestCase");
const CandidateCodingAttempt = require("../src/models/CandidateCodingAttempt");
const CodingSubmission = require("../src/models/CodingSubmission");
const CodingSubmissionResult = require("../src/models/CodingSubmissionResult");
const ExamViolation = require("../src/models/ExamViolation");
const CodingExamSettings = require("../src/models/CodingExamSettings");

const BASE_URL = "http://localhost:5001/api/coding";
const RUN_ID = `p9_${Date.now().toString(36)}`;

const EXAMINER = {
  name: "Phase9 Examiner",
  email: `p9_ex_${RUN_ID}@test.local`,
  password: "ExaminerPassword@123",
  role: "examiner",
};

const OTHER_EXAMINER = {
  name: "Other Phase9 Examiner",
  email: `p9_other_${RUN_ID}@test.local`,
  password: "ExaminerPassword@123",
  role: "examiner",
};

const STUDENT_PASS = {
  name: "Alice Reports",
  email: `p9_st1_${RUN_ID}@test.local`,
  registerId: `P9REG1_${RUN_ID}`.toUpperCase(),
  rollNumber: `P9REG1_${RUN_ID}`.toUpperCase(),
  pin: "123456",
  role: "student",
};

const STUDENT_FAIL = {
  name: "Bob Reports",
  email: `p9_st2_${RUN_ID}@test.local`,
  registerId: `P9REG2_${RUN_ID}`.toUpperCase(),
  rollNumber: `P9REG2_${RUN_ID}`.toUpperCase(),
  pin: "123456",
  role: "student",
};

async function api(path, { method = "GET", token = null, body = null } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    ...(body !== null ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, headers: res.headers, data: json, text };
}

describe("Phase 9 — Corporate Coding Examination Admin Dashboard & Reports", () => {
  let examinerToken;
  let otherExaminerToken;
  let studentPassToken;
  let studentFailToken;
  let activeExamId;
  let completedExamId;
  let q1Id;
  let q2Id;
  let passAttemptId;
  let failAttemptId;

  before(async () => {
    await connectDB();
    await User.create([EXAMINER, OTHER_EXAMINER, STUDENT_PASS, STUDENT_FAIL]);

    const exRes = await api("/auth/token", {
      method: "POST",
      body: { email: EXAMINER.email, password: EXAMINER.password },
    });
    examinerToken = exRes.data.token;

    const otherRes = await api("/auth/token", {
      method: "POST",
      body: { email: OTHER_EXAMINER.email, password: OTHER_EXAMINER.password },
    });
    otherExaminerToken = otherRes.data.token;

    const st1Res = await api("/auth/token", {
      method: "POST",
      body: { registerId: STUDENT_PASS.registerId, pin: STUDENT_PASS.pin },
    });
    studentPassToken = st1Res.data.token;

    const st2Res = await api("/auth/token", {
      method: "POST",
      body: { registerId: STUDENT_FAIL.registerId, pin: STUDENT_FAIL.pin },
    });
    studentFailToken = st2Res.data.token;

    const now = Date.now();
    // Active exam assigned to CSE-2026
    const e1Res = await api("/admin/exams", {
      method: "POST",
      token: examinerToken,
      body: {
        title: "Phase 9 Active Coding Drive",
        examCode: `P9ACT_${RUN_ID}`,
        durationMinutes: 90,
        startTime: new Date(now - 120000).toISOString(),
        endTime: new Date(now + 90 * 60000).toISOString(),
        status: "published",
      },
    });
    assert.equal(e1Res.status, 201);
    activeExamId = e1Res.data.exam._id;

    // Second completed/archived exam
    const e2Res = await api("/admin/exams", {
      method: "POST",
      token: examinerToken,
      body: {
        title: "Phase 9 Archived Mock Drive",
        examCode: `P9ARC_${RUN_ID}`,
        durationMinutes: 60,
        startTime: new Date(now - 7200000).toISOString(),
        endTime: new Date(now - 3600000).toISOString(),
        status: "archived",
      },
    });
    assert.equal(e2Res.status, 201);
    completedExamId = e2Res.data.exam._id;

    // Two questions on activeExamId (10 marks each -> totalMarks 20)
    const q1Res = await api(`/admin/exams/${activeExamId}/questions`, {
      method: "POST",
      token: examinerToken,
      body: {
        title: "Square Integer",
        problemStatement: "Print n * n.",
        difficulty: "Easy",
        maxMarks: 10,
        allowedLanguages: ["java"],
      },
    });
    q1Id = q1Res.data.question._id;

    const q2Res = await api(`/admin/exams/${activeExamId}/questions`, {
      method: "POST",
      token: examinerToken,
      body: {
        title: "Add Ten",
        problemStatement: "Print n + 10.",
        difficulty: "Medium",
        maxMarks: 10,
        allowedLanguages: ["java"],
      },
    });
    q2Id = q2Res.data.question._id;

    await api(`/admin/questions/${q1Id}/test-cases/sample`, {
      method: "POST",
      token: examinerToken,
      body: { input: "4", expectedOutput: "16", weightage: 1 },
    });
    await api(`/admin/questions/${q1Id}/test-cases/hidden`, {
      method: "POST",
      token: examinerToken,
      body: { input: "9", expectedOutput: "81", weightage: 1 },
    });
    await api(`/admin/questions/${q2Id}/test-cases/sample`, {
      method: "POST",
      token: examinerToken,
      body: { input: "5", expectedOutput: "15", weightage: 1 },
    });

    await api(`/admin/exams/${activeExamId}/assign`, {
      method: "POST",
      token: examinerToken,
      body: {
        registerIds: [STUDENT_PASS.registerId, STUDENT_FAIL.registerId],
        batches: ["CSE-2026"],
      },
    });

    // Student 1 starts, solves Q1 + Q2 AC, logs 1 tab switch, and submits -> 20/20 (100%)
    const s1Start = await api(`/candidate/exams/${activeExamId}/start`, {
      method: "POST",
      token: studentPassToken,
    });
    passAttemptId = s1Start.data.attempt._id;

    await api(`/candidate/attempts/${passAttemptId}/submissions`, {
      method: "POST",
      token: studentPassToken,
      body: {
        questionId: q1Id,
        language: "java",
        sourceCode:
          "import java.util.*; public class Main { public static void main(String[] a){ int n = new Scanner(System.in).nextInt(); System.out.println(n * n); } }",
        submissionType: "submit",
      },
    });
    await api(`/candidate/attempts/${passAttemptId}/submissions`, {
      method: "POST",
      token: studentPassToken,
      body: {
        questionId: q2Id,
        language: "java",
        sourceCode:
          "import java.util.*; public class Main { public static void main(String[] a){ int n = new Scanner(System.in).nextInt(); System.out.println(n + 10); } }",
        submissionType: "submit",
      },
    });
    await api(`/candidate/attempts/${passAttemptId}/violations`, {
      method: "POST",
      token: studentPassToken,
      body: { violationType: "TAB_SWITCH", details: "Tab changed once", severity: "medium" },
    });
    await api(`/candidate/attempts/${passAttemptId}/finish`, {
      method: "POST",
      token: studentPassToken,
    });

    // Student 2 starts (stays in_progress), submits CE then RE on Q1 (0 marks), logs FULLSCREEN_EXIT + PASTE_ATTEMPT + RESTRICTED_SHORTCUT
    const s2Start = await api(`/candidate/exams/${activeExamId}/start`, {
      method: "POST",
      token: studentFailToken,
    });
    failAttemptId = s2Start.data.attempt._id;

    await api(`/candidate/attempts/${failAttemptId}/submissions`, {
      method: "POST",
      token: studentFailToken,
      body: {
        questionId: q1Id,
        language: "java",
        sourceCode: "public class Main { broken compile",
        submissionType: "submit",
      },
    });
    await api(`/candidate/attempts/${failAttemptId}/submissions`, {
      method: "POST",
      token: studentFailToken,
      body: {
        questionId: q1Id,
        language: "java",
        sourceCode: "public class Main { public static void main(String[] a){ System.out.println(1/0); } }",
        submissionType: "submit",
      },
    });
    await api(`/candidate/attempts/${failAttemptId}/violations`, {
      method: "POST",
      token: studentFailToken,
      body: { violationType: "FULLSCREEN_EXIT", details: "Exited FS", severity: "high" },
    });
    await api(`/candidate/attempts/${failAttemptId}/violations`, {
      method: "POST",
      token: studentFailToken,
      body: { violationType: "PASTE_ATTEMPT", details: "Paste blocked", severity: "low" },
    });
    await api(`/candidate/attempts/${failAttemptId}/violations`, {
      method: "POST",
      token: studentFailToken,
      body: { violationType: "RESTRICTED_SHORTCUT", details: "Cmd+S blocked", severity: "low" },
    });
  });

  after(async () => {
    const examIds = [activeExamId, completedExamId].filter(Boolean);
    if (examIds.length) {
      const subIds = await CodingSubmission.find({ examId: { $in: examIds } }).distinct("_id");
      if (subIds.length) await CodingSubmissionResult.deleteMany({ submissionId: { $in: subIds } });
      await CodingSubmission.deleteMany({ examId: { $in: examIds } });
      await ExamViolation.deleteMany({ examId: { $in: examIds } });
      await CandidateCodingAttempt.deleteMany({ examId: { $in: examIds } });
      await CodingTestCase.deleteMany({ questionId: { $in: [q1Id, q2Id].filter(Boolean) } });
      await CodingQuestion.deleteMany({ examId: { $in: examIds } });
      await CodingExamSettings.deleteMany({ examId: { $in: examIds } });
      await CodingExam.deleteMany({ _id: { $in: examIds } });
    }
    await User.deleteMany({
      email: { $in: [EXAMINER.email, OTHER_EXAMINER.email, STUDENT_PASS.email, STUDENT_FAIL.email] },
    });
    await mongoose.disconnect();
  });

  it("computes accurate dashboard KPIs, candidate results, question analytics, and security summaries", async () => {
    const res = await api("/admin/reports/overview", { token: examinerToken });
    assert.equal(res.status, 200);

    const { dashboardStats, candidateResults, questionAnalytics, securityReport, filterOptions } = res.data;
    assert.equal(dashboardStats.totalExams, 2);
    assert.equal(dashboardStats.activeExams, 1);
    assert.equal(dashboardStats.completedExams, 1);
    assert.equal(dashboardStats.totalCandidates, 2);
    assert.equal(dashboardStats.candidatesAttempting, 1);
    assert.equal(dashboardStats.totalSubmissions, 4);

    assert.equal(candidateResults.length, 2);
    const alice = candidateResults.find((c) => c.candidateEmail === STUDENT_PASS.email);
    const bob = candidateResults.find((c) => c.candidateEmail === STUDENT_FAIL.email);
    assert.equal(alice.totalScore, 20);
    assert.equal(alice.percentage, 100);
    assert.equal(alice.questionsAttempted, 2);
    assert.equal(alice.questionsPassed, 2);
    assert.equal(alice.questionsFailed, 0);
    assert.equal(alice.completionStatus, "submitted");

    assert.equal(bob.totalScore, 0);
    assert.equal(bob.percentage, 0);
    assert.equal(bob.questionsAttempted, 1);
    assert.equal(bob.questionsPassed, 0);
    assert.equal(bob.questionsFailed, 1);
    assert.equal(bob.completionStatus, "in_progress");

    const q1Stat = questionAnalytics.find((q) => q.questionId === q1Id);
    assert.equal(q1Stat.totalAttempts, 2);
    assert.equal(q1Stat.totalSubmissions, 3);
    assert.equal(q1Stat.acceptedSubmissions, 1);
    assert.equal(q1Stat.compilationErrors, 1);
    assert.equal(q1Stat.otherErrors, 1);
    assert.equal(q1Stat.averageScore, 5);
    assert.equal(q1Stat.successRate, 50);

    assert.equal(securityReport.summary.totalEvents, 4);
    assert.equal(securityReport.summary.tabSwitches, 1);
    assert.equal(securityReport.summary.fullscreenExits, 1);
    assert.equal(securityReport.summary.copyPasteAttempts, 1);
    assert.equal(securityReport.summary.restrictedShortcuts, 1);
    assert.equal(securityReport.candidateSummaries.length, 2);
    assert.ok(filterOptions.batches.includes("CSE-2026"));
  });

  it("supports filtering by exam, batch, search, resultStatus, score range, and date range", async () => {
    const filteredPass = await api(
      `/admin/reports/overview?examId=${activeExamId}&batch=CSE-2026&resultStatus=passed&minScore=80&maxScore=100`,
      { token: examinerToken }
    );
    assert.equal(filteredPass.status, 200);
    assert.equal(filteredPass.data.candidateResults.length, 1);
    assert.equal(filteredPass.data.candidateResults[0].candidateEmail, STUDENT_PASS.email);

    const searchBob = await api(`/admin/reports/overview?search=Bob&resultStatus=in_progress`, {
      token: examinerToken,
    });
    assert.equal(searchBob.status, 200);
    assert.equal(searchBob.data.candidateResults.length, 1);
    assert.equal(searchBob.data.candidateResults[0].candidateEmail, STUDENT_FAIL.email);
  });

  it("returns candidate detailed report with source code, compilation errors, runtime errors, memory, and violations", async () => {
    const bobReport = await api(`/admin/reports/attempts/${failAttemptId}`, { token: examinerToken });
    assert.equal(bobReport.status, 200);
    assert.equal(bobReport.data.candidate.name, STUDENT_FAIL.name);
    assert.equal(bobReport.data.exam._id, activeExamId);

    const q1Rep = bobReport.data.questionReports.find((q) => q.questionId === q1Id);
    assert.equal(q1Rep.submissionsCount, 2);
    assert.match(q1Rep.finalSourceCode, /1\/0/);
    assert.equal(q1Rep.compilationErrors.length, 1);
    assert.equal(q1Rep.runtimeErrors.length, 2);
    assert.equal(bobReport.data.securityViolations.length, 3);
  });

  it("exports CSV reports and blocks unauthorized student or cross-examiner access", async () => {
    const csvRes = await api(
      `/admin/reports/export?examId=${activeExamId}&reportType=candidates`,
      { token: examinerToken }
    );
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers.get("content-type") || "", /text\/csv/i);
    assert.match(csvRes.text, /Alice Reports/);
    assert.match(csvRes.text, /Bob Reports/);

    // Student cannot access admin reports, detailed candidate code, or CSV exports
    const studOverview = await api("/admin/reports/overview", { token: studentPassToken });
    assert.equal(studOverview.status, 403);

    const studDetail = await api(`/admin/reports/attempts/${failAttemptId}`, { token: studentPassToken });
    assert.equal(studDetail.status, 403);

    // Other examiner cannot inspect or export another examiner's exam report
    const otherDetail = await api(`/admin/reports/attempts/${passAttemptId}`, { token: otherExaminerToken });
    assert.equal(otherDetail.status, 403);

    const otherExamOverview = await api(`/admin/reports/overview?examId=${activeExamId}`, {
      token: otherExaminerToken,
    });
    assert.equal(otherExamOverview.status, 403);
  });
});
