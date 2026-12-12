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
const RUN_ID = Date.now().toString(36);

const EXAMINER = {
  name: "Random Pool Examiner",
  email: `rp_examiner_${RUN_ID}@test.local`,
  password: "ExaminerPassword@123",
  role: "examiner",
};

const STUDENT_ONE = {
  name: "Random Student One",
  email: `rp_s1_${RUN_ID}@test.local`,
  registerId: `RP_S1_${RUN_ID}`.toUpperCase(),
  rollNumber: `RP_S1_${RUN_ID}`.toUpperCase(),
  pin: "123456",
  role: "student",
};

const STUDENT_TWO = {
  name: "Random Student Two",
  email: `rp_s2_${RUN_ID}@test.local`,
  registerId: `RP_S2_${RUN_ID}`.toUpperCase(),
  rollNumber: `RP_S2_${RUN_ID}`.toUpperCase(),
  pin: "654321",
  role: "student",
};

async function api(path, { method = "GET", token = null, body = null, headers = {} } = {}) {
  const finalHeaders = { "Content-Type": "application/json", ...headers };
  if (token) finalHeaders.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: finalHeaders,
    ...(body !== null ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json();
  return { status: res.status, data: json };
}

describe("Corporate Coding Module — Randomized Question Pool Selection Tests", () => {
  let examinerToken;
  let s1Token;
  let s2Token;
  let examId;
  let examCode;
  const createdQuestionIds = [];
  let s1AttemptId;
  let s1AssignedIds = [];
  let s1UnassignedId;

  before(async () => {
    await connectDB();
    await User.create([EXAMINER, STUDENT_ONE, STUDENT_TWO]);

    const exAuth = await api("/auth/token", {
      method: "POST",
      body: { email: EXAMINER.email, password: EXAMINER.password },
    });
    assert.equal(exAuth.status, 200);
    examinerToken = exAuth.data.token;

    const s1Auth = await api("/auth/token", {
      method: "POST",
      body: { registerId: STUDENT_ONE.registerId, pin: STUDENT_ONE.pin },
    });
    assert.equal(s1Auth.status, 200);
    s1Token = s1Auth.data.token;

    const s2Auth = await api("/auth/token", {
      method: "POST",
      body: { registerId: STUDENT_TWO.registerId, pin: STUDENT_TWO.pin },
    });
    assert.equal(s2Auth.status, 200);
    s2Token = s2Auth.data.token;
  });

  after(async () => {
    if (examId) {
      const subs = await CodingSubmission.find({ examId }, { _id: 1 }).lean();
      const subIds = subs.map((s) => s._id);
      await Promise.all([
        CodingSubmissionResult.deleteMany({ submissionId: { $in: subIds } }),
        CodingSubmission.deleteMany({ examId }),
        ExamViolation.deleteMany({ examId }),
        CandidateCodingAttempt.deleteMany({ examId }),
        CodingExamSettings.deleteMany({ examId }),
        CodingExam.deleteMany({ _id: examId }),
      ]);
    }
    if (createdQuestionIds.length > 0) {
      await CodingTestCase.deleteMany({ questionId: { $in: createdQuestionIds } });
      await CodingQuestion.deleteMany({ _id: { $in: createdQuestionIds } });
    }
    await User.deleteMany({
      email: { $in: [EXAMINER.email, STUDENT_ONE.email, STUDENT_TWO.email] },
    });
    await mongoose.disconnect();
  });

  it("creates exam with 4-question pool and configures 2 random questions per student", async () => {
    const now = Date.now();
    examCode = `RND_${RUN_ID}`.toUpperCase();
    const examRes = await api("/admin/exams", {
      method: "POST",
      token: examinerToken,
      body: {
        title: `Random Pool Assessment ${RUN_ID}`,
        examCode,
        durationMinutes: 60,
        questionsPerCandidate: 2,
        startTime: new Date(now - 60_000).toISOString(),
        endTime: new Date(now + 3600_000).toISOString(),
        status: "published",
      },
    });
    assert.equal(examRes.status, 201);
    assert.equal(examRes.data.exam.questionsPerCandidate, 2);
    examId = examRes.data.exam._id;

    // Create 4 bank questions (10 marks each -> pool 40 marks, candidate draw 20 marks)
    for (let i = 1; i <= 4; i++) {
      const qRes = await api("/admin/questions", {
        method: "POST",
        token: examinerToken,
        body: {
          title: `Pool Problem ${i} (${RUN_ID})`,
          difficulty: i <= 2 ? "Easy" : "Medium",
          problemStatement: `Echo integer input plus ${i}`,
          maxMarks: 10,
          testCases: [
            { input: "5", expectedOutput: String(5), visibility: "sample", isHidden: false, weightage: 5 },
            { input: "10", expectedOutput: String(10), visibility: "hidden", isHidden: true, weightage: 5 },
          ],
        },
      });
      assert.equal(qRes.status, 201);
      createdQuestionIds.push(qRes.data.question._id);
    }

    const attachRes = await api(`/admin/exams/${examId}/questions/attach`, {
      method: "POST",
      token: examinerToken,
      body: { questionIds: createdQuestionIds },
    });
    assert.equal(attachRes.status, 200);
    assert.equal(attachRes.data.exam.questionIds.length, 4);
    assert.equal(attachRes.data.exam.totalMarks, 40);

    // Also verify update endpoint works for changing questionsPerCandidate
    const updateRes = await api(`/admin/exams/${examId}`, {
      method: "PUT",
      token: examinerToken,
      body: { questionsPerCandidate: 2 },
    });
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.data.exam.questionsPerCandidate, 2);
  });

  it("serves exactly 2 randomly drawn questions per candidate, persists across reloads, and scopes scoring/reports", async () => {
    // Student 1 joins by code -> sees effective questionCount = 2
    const join1 = await api("/candidate/exams/join-by-code", {
      method: "POST",
      token: s1Token,
      body: { examCode },
    });
    assert.equal(join1.status, 200);
    assert.equal(join1.data.exam.questionCount, 2);
    assert.equal(join1.data.exam.questionsPerCandidate, 2);

    const start1 = await api(`/candidate/exams/${examId}/start`, {
      method: "POST",
      token: s1Token,
      headers: { "x-exam-session-id": "s1-tab-1" },
      body: {},
    });
    assert.ok([200, 201].includes(start1.status));
    s1AttemptId = start1.data.attempt._id;
    assert.equal(start1.data.attempt.assignedQuestionIds.length, 2);
    assert.equal(start1.data.attempt.maxScore, 20);

    // Fetch candidate questions -> strictly 2 questions and totalMarks = 20
    const q1Res = await api(`/candidate/exams/${examId}/questions`, {
      token: s1Token,
      headers: { "x-exam-session-id": "s1-tab-1" },
    });
    assert.equal(q1Res.status, 200);
    assert.equal(q1Res.data.questions.length, 2);
    assert.equal(q1Res.data.exam.totalMarks, 20);
    assert.equal(q1Res.data.exam.poolQuestionCount, 4);

    s1AssignedIds = q1Res.data.questions.map((q) => q._id);
    assert.equal(new Set(s1AssignedIds).size, 2);
    s1UnassignedId = createdQuestionIds.find((id) => !s1AssignedIds.includes(id));
    assert.ok(s1UnassignedId);

    // Reload / resume returns identical question list & order
    const q1Reload = await api(`/candidate/exams/${examId}/questions`, {
      token: s1Token,
      headers: { "x-exam-session-id": "s1-tab-1" },
    });
    assert.equal(q1Reload.status, 200);
    assert.deepEqual(
      q1Reload.data.questions.map((q) => q._id),
      s1AssignedIds
    );

    // Student 1 cannot save draft or submit to an unassigned question from the pool
    const tamperedSave = await api(`/candidate/attempts/${s1AttemptId}/save-code`, {
      method: "PUT",
      token: s1Token,
      headers: { "x-exam-session-id": "s1-tab-1" },
      body: {
        questionId: s1UnassignedId,
        language: "java",
        sourceCode: "public class Main { public static void main(String[] a) {} }",
      },
    });
    assert.equal(tamperedSave.status, 400);

    // Student 2 also joins & gets 2 random questions
    await api("/candidate/exams/join-by-code", {
      method: "POST",
      token: s2Token,
      body: { examCode },
    });
    const start2 = await api(`/candidate/exams/${examId}/start`, {
      method: "POST",
      token: s2Token,
      headers: { "x-exam-session-id": "s2-tab-1" },
      body: {},
    });
    assert.ok([200, 201].includes(start2.status));
    assert.equal(start2.data.attempt.assignedQuestionIds.length, 2);
    assert.equal(start2.data.attempt.maxScore, 20);

    // Reports overview & detailed report show 2 questions and maxScore 20 for Student 1
    const overview = await api(`/admin/reports/overview?examId=${examId}`, {
      token: examinerToken,
    });
    assert.equal(overview.status, 200);
    const s1Row = overview.data.candidateResults.find((r) => r.candidateEmail === STUDENT_ONE.email);
    assert.ok(s1Row);
    assert.equal(s1Row.totalQuestions, 2);
    assert.equal(s1Row.maxScore, 20);

    const detail = await api(`/admin/reports/attempts/${s1AttemptId}`, {
      token: examinerToken,
    });
    assert.equal(detail.status, 200);
    assert.equal(detail.data.questionReports.length, 2);
    assert.equal(detail.data.attempt.maxScore, 20);
    assert.deepEqual(
      detail.data.questionReports.map((qr) => qr.questionId),
      s1AssignedIds
    );
  });
});
