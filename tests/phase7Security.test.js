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
const RUN_ID = `p7_${Date.now().toString(36)}`;

const EXAMINER = {
  name: "Phase7 Examiner",
  email: `p7_ex_${RUN_ID}@test.local`,
  password: "ExaminerPassword@123",
  role: "examiner",
};

const OTHER_EXAMINER = {
  name: "Other Examiner",
  email: `p7_other_${RUN_ID}@test.local`,
  password: "ExaminerPassword@123",
  role: "examiner",
};

const STUDENTS = [1, 2, 3, 4].map((idx) => ({
  name: `Phase7 Candidate ${idx}`,
  email: `p7_st${idx}_${RUN_ID}@test.local`,
  registerId: `P7REG${idx}_${RUN_ID}`.toUpperCase(),
  rollNumber: `P7REG${idx}_${RUN_ID}`.toUpperCase(),
  pin: "123456",
  role: "student",
}));

async function api(path, { method = "GET", token = null, body = null } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    ...(body !== null ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json();
  return { status: res.status, data: json };
}

describe("Phase 7 — Corporate Examination Security System & Audit Dashboard", () => {
  let examinerToken;
  let otherExaminerToken;
  const studentTokens = [];
  let examId;
  let qId;

  before(async () => {
    await connectDB();
    await User.create([EXAMINER, OTHER_EXAMINER, ...STUDENTS]);

    const exRes = await api("/auth/token", {
      method: "POST",
      body: { email: EXAMINER.email, password: EXAMINER.password },
    });
    assert.equal(exRes.status, 200);
    examinerToken = exRes.data.token;

    const otherRes = await api("/auth/token", {
      method: "POST",
      body: { email: OTHER_EXAMINER.email, password: OTHER_EXAMINER.password },
    });
    assert.equal(otherRes.status, 200);
    otherExaminerToken = otherRes.data.token;

    for (const st of STUDENTS) {
      const stRes = await api("/auth/token", {
        method: "POST",
        body: { registerId: st.registerId, pin: st.pin },
      });
      assert.equal(stRes.status, 200);
      studentTokens.push(stRes.data.token);
    }

    const now = Date.now();
    const examRes = await api("/admin/exams", {
      method: "POST",
      token: examinerToken,
      body: {
        title: "Phase 7 Security Assessment",
        examCode: `P7SEC_${RUN_ID}`,
        durationMinutes: 60,
        startTime: new Date(now - 60000).toISOString(),
        endTime: new Date(now + 60 * 60000).toISOString(),
        status: "published",
      },
    });
    assert.equal(examRes.status, 201);
    examId = examRes.data.exam._id;

    const qRes = await api(`/admin/exams/${examId}/questions`, {
      method: "POST",
      token: examinerToken,
      body: {
        title: "Security Check Echo",
        problemStatement: "Read an integer and print it.",
        difficulty: "Easy",
        maxMarks: 10,
        allowedLanguages: ["java"],
      },
    });
    assert.equal(qRes.status, 201);
    qId = qRes.data.question._id;

    await api(`/admin/questions/${qId}/test-cases/sample`, {
      method: "POST",
      token: examinerToken,
      body: { input: "7", expectedOutput: "7", weightage: 1 },
    });

    await api(`/admin/exams/${examId}/assign`, {
      method: "POST",
      token: examinerToken,
      body: { registerIds: STUDENTS.map((s) => s.registerId) },
    });
  });

  after(async () => {
    if (examId) {
      const subIds = await CodingSubmission.find({ examId }).distinct("_id");
      if (subIds.length) await CodingSubmissionResult.deleteMany({ submissionId: { $in: subIds } });
      await CodingSubmission.deleteMany({ examId });
      await ExamViolation.deleteMany({ examId });
      await CandidateCodingAttempt.deleteMany({ examId });
      await CodingTestCase.deleteMany({ questionId: qId });
      await CodingQuestion.deleteMany({ examId });
      await CodingExamSettings.deleteMany({ examId });
      await CodingExam.deleteMany({ _id: examId });
    }
    await User.deleteMany({
      email: { $in: [EXAMINER.email, OTHER_EXAMINER.email, ...STUDENTS.map((s) => s.email)] },
    });
    await mongoose.disconnect();
  });

  it("configures granular Phase 7 security settings and rejects invalid threshold actions", async () => {
    const badCfg = await api(`/admin/exams/${examId}/settings`, {
      method: "PUT",
      token: examinerToken,
      body: { thresholdAction: "invalid_action" },
    });
    assert.equal(badCfg.status, 400);

    const cfgRes = await api(`/admin/exams/${examId}/settings`, {
      method: "PUT",
      token: examinerToken,
      body: {
        enableFullscreen: true,
        requireFullscreenBeforeStart: true,
        enableTabSwitchDetection: true,
        maxTabSwitches: 2,
        maxFullscreenExits: 2,
        violationThreshold: 3,
        thresholdAction: "flag_review",
        enableDevToolsMonitoring: true,
        clipboardRestrictions: {
          disableCopyQuestion: true,
          disablePasteExternal: true,
          disableCutCode: true,
          logRestrictedAttempts: true,
        },
        keyboardRestrictions: {
          enabled: true,
          blockCopyShortcut: true,
          blockPasteShortcut: true,
          blockCutShortcut: true,
          blockSelectAll: true,
          blockInspectShortcuts: true,
          blockSavePrint: true,
        },
        kioskMode: {
          allowSafeExamBrowser: true,
          requireManagedKiosk: false,
        },
      },
    });
    assert.equal(cfgRes.status, 200);
    assert.equal(cfgRes.data.settings.thresholdAction, "flag_review");
    assert.equal(cfgRes.data.settings.keyboardRestrictions.blockInspectShortcuts, true);
    assert.equal(cfgRes.data.settings.clipboardRestrictions.disablePasteExternal, true);
  });

  it("records all Phase 7 violation types and flags for review without locking candidate when thresholdAction='flag_review'", async () => {
    const startRes = await api(`/candidate/exams/${examId}/start`, {
      method: "POST",
      token: studentTokens[0],
    });
    assert.equal(startRes.status, 201);
    const attemptId = startRes.data.attempt._id;

    const events = [
      { violationType: "COPY_ATTEMPT", details: "Copy blocked", severity: "low" },
      { violationType: "PASTE_ATTEMPT", details: "Paste blocked", severity: "low" },
      { violationType: "RESTRICTED_SHORTCUT", details: "Cmd+S blocked", severity: "low" },
      { violationType: "WINDOW_BLUR", details: "Focus lost", severity: "low" },
      { violationType: "SUSPICIOUS_ACTIVITY", details: "Viewport geometry changed", severity: "high" },
      { violationType: "FULLSCREEN_EXIT", details: "Exited fullscreen #1", severity: "high" },
      { violationType: "TAB_SWITCH", details: "Tab switch #2 reached limit", severity: "medium" },
    ];

    let lastRes;
    for (const ev of events) {
      lastRes = await api(`/candidate/attempts/${attemptId}/violations`, {
        method: "POST",
        token: studentTokens[0],
        body: {
          ...ev,
          clientTimestamp: new Date().toISOString(),
          environment: {
            isFullscreen: false,
            visibilityState: "visible",
            isKioskBrowser: true,
            kioskType: "Safe Exam Browser",
            userAgent: "SEB/3.5",
          },
        },
      });
      assert.equal(lastRes.status, 201);
      assert.equal(lastRes.data.recorded, true);
    }

    assert.equal(lastRes.data.flaggedForReview, true);
    assert.equal(lastRes.data.actionTaken, "flag_review");
    assert.equal(lastRes.data.isTerminated, false);

    // Candidate can still save code while flagged for review
    const saveRes = await api(`/candidate/attempts/${attemptId}/save-code`, {
      method: "PUT",
      token: studentTokens[0],
      body: {
        questionId: qId,
        language: "java",
        sourceCode: "import java.util.*; public class Main { public static void main(String[] a){ System.out.println(new Scanner(System.in).nextInt()); } }",
      },
    });
    assert.equal(saveRes.status, 200);
  });

  it("enforces thresholdAction='warn' without locking or terminating", async () => {
    await api(`/admin/exams/${examId}/settings`, {
      method: "PUT",
      token: examinerToken,
      body: { maxTabSwitches: 1, violationThreshold: 2, thresholdAction: "warn" },
    });

    const startRes = await api(`/candidate/exams/${examId}/start`, {
      method: "POST",
      token: studentTokens[1],
    });
    const attemptId = startRes.data.attempt._id;

    const warnRes = await api(`/candidate/attempts/${attemptId}/violations`, {
      method: "POST",
      token: studentTokens[1],
      body: { violationType: "TAB_SWITCH", details: "Accidental Alt+Tab", severity: "medium" },
    });
    assert.equal(warnRes.status, 201);
    assert.equal(warnRes.data.actionTaken, "warn");
    assert.equal(warnRes.data.isTerminated, false);
    assert.equal(warnRes.data.attemptsDisabled, false);
  });

  it("enforces thresholdAction='disable_attempts' and blocks further code submissions", async () => {
    await api(`/admin/exams/${examId}/settings`, {
      method: "PUT",
      token: examinerToken,
      body: { maxFullscreenExits: 1, thresholdAction: "disable_attempts" },
    });

    const startRes = await api(`/candidate/exams/${examId}/start`, {
      method: "POST",
      token: studentTokens[2],
    });
    const attemptId = startRes.data.attempt._id;

    const disableRes = await api(`/candidate/attempts/${attemptId}/violations`, {
      method: "POST",
      token: studentTokens[2],
      body: { violationType: "FULLSCREEN_EXIT", details: "Left fullscreen", severity: "high" },
    });
    assert.equal(disableRes.status, 201);
    assert.equal(disableRes.data.actionTaken, "disable_attempts");
    assert.equal(disableRes.data.attemptsDisabled, true);
    assert.equal(disableRes.data.isTerminated, true);

    const blockedSubmit = await api(`/candidate/attempts/${attemptId}/submissions`, {
      method: "POST",
      token: studentTokens[2],
      body: {
        questionId: qId,
        language: "java",
        sourceCode: "public class Main { public static void main(String[] a) {} }",
        submissionType: "submit",
      },
    });
    assert.equal(blockedSubmit.status, 403);
  });

  it("enforces thresholdAction='auto_submit', computes final score, and supports admin dashboard + event review", async () => {
    await api(`/admin/exams/${examId}/settings`, {
      method: "PUT",
      token: examinerToken,
      body: { maxTabSwitches: 1, thresholdAction: "auto_submit" },
    });

    const startRes = await api(`/candidate/exams/${examId}/start`, {
      method: "POST",
      token: studentTokens[3],
    });
    const attemptId = startRes.data.attempt._id;

    // Submit passing Java solution first
    const subRes = await api(`/candidate/attempts/${attemptId}/submissions`, {
      method: "POST",
      token: studentTokens[3],
      body: {
        questionId: qId,
        language: "java",
        sourceCode:
          "import java.util.*; public class Main { public static void main(String[] a){ System.out.println(new Scanner(System.in).nextInt()); } }",
        submissionType: "submit",
      },
    });
    assert.equal(subRes.status, 201);
    assert.equal(subRes.data.submission.scoreAwarded, 10);

    // Breach threshold -> should auto_submit with score preserved (10)
    const autoSubRes = await api(`/candidate/attempts/${attemptId}/violations`, {
      method: "POST",
      token: studentTokens[3],
      body: { violationType: "TAB_SWITCH", details: "Tab switch", severity: "medium" },
    });
    assert.equal(autoSubRes.status, 201);
    assert.equal(autoSubRes.data.actionTaken, "auto_submit");
    assert.equal(autoSubRes.data.autoSubmitted, true);
    assert.equal(autoSubRes.data.status, "submitted");

    // Admin Security Dashboard check
    const dashRes = await api(`/admin/exams/${examId}/security`, { token: examinerToken });
    assert.equal(dashRes.status, 200);
    assert.equal(dashRes.data.summary.totalAttempts, 4);
    assert.equal(dashRes.data.summary.kioskCount >= 1, true);
    assert.equal(dashRes.data.events.length >= 10, true);

    // Other examiner cannot inspect another examiner's dashboard or review their violations
    const unauthDash = await api(`/admin/exams/${examId}/security`, { token: otherExaminerToken });
    assert.equal(unauthDash.status, 403);

    // Review single event on candidate 4 -> mark "cleared" (accidental focus loss)
    const c4Event = dashRes.data.events.find((e) => e.attemptId === attemptId);
    assert.ok(c4Event);

    const revRes = await api(`/admin/violations/${c4Event._id}/review`, {
      method: "PATCH",
      token: examinerToken,
      body: { reviewStatus: "cleared", reviewNotes: "Accidental notification popup" },
    });
    assert.equal(revRes.status, 200);
    assert.equal(revRes.data.violation.reviewStatus, "cleared");
    assert.equal(revRes.data.violation.reviewNotes, "Accidental notification popup");
  });
});
