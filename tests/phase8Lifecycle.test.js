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
const RUN_ID = `p8_${Date.now().toString(36)}`;

const EXAMINER = {
  name: "Phase8 Examiner",
  email: `p8_ex_${RUN_ID}@test.local`,
  password: "ExaminerPassword@123",
  role: "examiner",
};

const STUDENTS = [1, 2].map((idx) => ({
  name: `Phase8 Candidate ${idx}`,
  email: `p8_st${idx}_${RUN_ID}@test.local`,
  registerId: `P8REG${idx}_${RUN_ID}`.toUpperCase(),
  rollNumber: `P8REG${idx}_${RUN_ID}`.toUpperCase(),
  pin: "123456",
  role: "student",
}));

async function api(path, { method = "GET", token = null, sessionId = null, body = null } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (sessionId) headers["x-exam-session-id"] = sessionId;
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    ...(body !== null ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json();
  return { status: res.status, data: json };
}

describe("Phase 8 — Examination Timer, Autosave, Recovery, Session Lock & Auto-Submission", () => {
  let examinerToken;
  const studentTokens = [];
  let examId;
  let q1Id;
  let q2Id;

  before(async () => {
    await connectDB();
    await User.create([EXAMINER, ...STUDENTS]);

    const exRes = await api("/auth/token", {
      method: "POST",
      body: { email: EXAMINER.email, password: EXAMINER.password },
    });
    examinerToken = exRes.data.token;

    for (const st of STUDENTS) {
      const stRes = await api("/auth/token", {
        method: "POST",
        body: { registerId: st.registerId, pin: st.pin },
      });
      studentTokens.push(stRes.data.token);
    }

    const now = Date.now();
    const examRes = await api("/admin/exams", {
      method: "POST",
      token: examinerToken,
      body: {
        title: "Phase 8 Lifecycle Assessment",
        examCode: `P8LC_${RUN_ID}`,
        durationMinutes: 45,
        startTime: new Date(now - 60000).toISOString(),
        endTime: new Date(now + 45 * 60000).toISOString(),
        status: "published",
      },
    });
    assert.equal(examRes.status, 201);
    examId = examRes.data.exam._id;

    const q1Res = await api(`/admin/exams/${examId}/questions`, {
      method: "POST",
      token: examinerToken,
      body: {
        title: "Lifecycle Double Value",
        problemStatement: "Print 2 * n.",
        difficulty: "Easy",
        maxMarks: 10,
        allowedLanguages: ["java"],
      },
    });
    q1Id = q1Res.data.question._id;

    const q2Res = await api(`/admin/exams/${examId}/questions`, {
      method: "POST",
      token: examinerToken,
      body: {
        title: "Lifecycle Triple Value",
        problemStatement: "Print 3 * n.",
        difficulty: "Easy",
        maxMarks: 10,
        allowedLanguages: ["java"],
      },
    });
    q2Id = q2Res.data.question._id;

    await api(`/admin/questions/${q1Id}/test-cases/sample`, {
      method: "POST",
      token: examinerToken,
      body: { input: "5", expectedOutput: "10", weightage: 1 },
    });
    await api(`/admin/questions/${q2Id}/test-cases/sample`, {
      method: "POST",
      token: examinerToken,
      body: { input: "5", expectedOutput: "15", weightage: 1 },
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
      await CodingTestCase.deleteMany({ questionId: { $in: [q1Id, q2Id] } });
      await CodingQuestion.deleteMany({ examId });
      await CodingExamSettings.deleteMany({ examId });
      await CodingExam.deleteMany({ _id: examId });
    }
    await User.deleteMany({
      email: { $in: [EXAMINER.email, ...STUDENTS.map((s) => s.email)] },
    });
    await mongoose.disconnect();
  });

  it("synchronizes server time, enforces concurrent session lock, and restores code + active question on reconnect", async () => {
    const startRes = await api(`/candidate/exams/${examId}/start`, {
      method: "POST",
      token: studentTokens[0],
      sessionId: "tab-alpha",
    });
    assert.equal(startRes.status, 201);
    assert.ok(startRes.data.serverTime);
    assert.equal(startRes.data.remainingSeconds > 2500, true);
    const attemptId = startRes.data.attempt._id;

    // Different concurrent session ID must be rejected with 409
    const concurrentStart = await api(`/candidate/exams/${examId}/start`, {
      method: "POST",
      token: studentTokens[0],
      sessionId: "tab-beta",
    });
    assert.equal(concurrentStart.status, 409);

    // Same session (browser refresh recovery) must succeed
    const refreshStart = await api(`/candidate/exams/${examId}/start`, {
      method: "POST",
      token: studentTokens[0],
      sessionId: "tab-alpha",
    });
    assert.equal(refreshStart.status, 200);
    assert.equal(refreshStart.data.resumed, true);

    // Explicit forceTakeover allows moving to a new tab cleanly
    const takeoverStart = await api(`/candidate/exams/${examId}/start`, {
      method: "POST",
      token: studentTokens[0],
      sessionId: "tab-beta",
      body: { forceTakeover: true },
    });
    assert.equal(takeoverStart.status, 200);

    // Autosave Q1 code and switch active question to Q2
    const save1 = await api(`/candidate/attempts/${attemptId}/save-code`, {
      method: "PUT",
      token: studentTokens[0],
      sessionId: "tab-beta",
      body: {
        questionId: q1Id,
        currentQuestionId: q1Id,
        language: "java",
        sourceCode:
          "import java.util.*; public class Main { public static void main(String[] a){ System.out.println(new Scanner(System.in).nextInt() * 2); } }",
      },
    });
    assert.equal(save1.status, 200);

    const save2 = await api(`/candidate/attempts/${attemptId}/save-code`, {
      method: "PUT",
      token: studentTokens[0],
      sessionId: "tab-beta",
      body: {
        questionId: q2Id,
        currentQuestionId: q2Id,
        language: "java",
        sourceCode: "// working on Q2",
      },
    });
    assert.equal(save2.status, 200);

    // Heartbeat returns server-synced clock + latest progress
    const hbRes = await api(`/candidate/attempts/${attemptId}/heartbeat`, {
      token: studentTokens[0],
      sessionId: "tab-beta",
    });
    assert.equal(hbRes.status, 200);
    assert.equal(hbRes.data.lastActiveQuestionId, q2Id);
    assert.equal(hbRes.data.isLocked, false);

    // Reconnect restores saved drafts + lastActiveQuestionId
    const wsRes = await api(`/candidate/exams/${examId}/questions`, {
      token: studentTokens[0],
      sessionId: "tab-beta",
    });
    assert.equal(wsRes.status, 200);
    assert.equal(wsRes.data.lastActiveQuestionId, q2Id);
    assert.equal(wsRes.data.savedDrafts.length, 2);

    // Idempotent finish handles duplicate finish calls safely
    const fin1 = await api(`/candidate/attempts/${attemptId}/finish`, {
      method: "POST",
      token: studentTokens[0],
      sessionId: "tab-beta",
    });
    assert.equal(fin1.status, 200);
    assert.equal(fin1.data.attempt.status, "submitted");
    assert.equal(fin1.data.alreadySubmitted, false);

    const fin2 = await api(`/candidate/attempts/${attemptId}/finish`, {
      method: "POST",
      token: studentTokens[0],
      sessionId: "tab-beta",
    });
    assert.equal(fin2.status, 200);
    assert.equal(fin2.data.alreadySubmitted, true);
  });

  it("blocks edits/submissions after expiry and auto-evaluates & finalizes saved drafts on time-up", async () => {
    const startRes = await api(`/candidate/exams/${examId}/start`, {
      method: "POST",
      token: studentTokens[1],
      sessionId: "exp-tab",
    });
    assert.equal(startRes.status, 201);
    const attemptId = startRes.data.attempt._id;

    // Candidate autosaves a valid Q1 solution without manually clicking Submit Code
    const saveRes = await api(`/candidate/attempts/${attemptId}/save-code`, {
      method: "PUT",
      token: studentTokens[1],
      sessionId: "exp-tab",
      body: {
        questionId: q1Id,
        currentQuestionId: q1Id,
        language: "java",
        sourceCode:
          "import java.util.*; public class Main { public static void main(String[] a){ System.out.println(new Scanner(System.in).nextInt() * 2); } }",
      },
    });
    assert.equal(saveRes.status, 200);

    // Simulate deadline expiration on server
    await CandidateCodingAttempt.findByIdAndUpdate(attemptId, {
      $set: { expiresAt: new Date(Date.now() - 5000) },
    });

    // Attempting to save or submit after expiry must be rejected (403) and finalize attempt
    const lateSave = await api(`/candidate/attempts/${attemptId}/save-code`, {
      method: "PUT",
      token: studentTokens[1],
      sessionId: "exp-tab",
      body: {
        questionId: q1Id,
        language: "java",
        sourceCode: "// late attempt",
      },
    });
    assert.equal(lateSave.status, 403);

    // Heartbeat confirms server-side auto-submission and evaluated score (10/20)
    const hbAfter = await api(`/candidate/attempts/${attemptId}/heartbeat`, {
      token: studentTokens[1],
      sessionId: "exp-tab",
    });
    assert.equal(hbAfter.status, 200);
    assert.equal(hbAfter.data.status, "submitted");
    assert.equal(hbAfter.data.isLocked, true);
    assert.equal(hbAfter.data.remainingSeconds, 0);
    assert.equal(hbAfter.data.totalScore, 10);

    const updatedAttempt = await CandidateCodingAttempt.findById(attemptId).lean();
    assert.equal(updatedAttempt.submissionMode, "auto_time_up");
    assert.ok(updatedAttempt.submittedAt);
  });
});
