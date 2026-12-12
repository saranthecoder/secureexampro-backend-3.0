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
const RUN_ID = `ws_${Date.now().toString(36)}`;

const EXAMINER = {
  name: "Workspace Examiner",
  email: `ws_ex_${RUN_ID}@test.local`,
  password: "ExaminerPassword@123",
  role: "examiner",
};

const STUDENT = {
  name: "Workspace Candidate",
  email: `ws_st_${RUN_ID}@test.local`,
  registerId: `WSREG_${RUN_ID}`.toUpperCase(),
  rollNumber: `WSREG_${RUN_ID}`.toUpperCase(),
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
  const json = await res.json();
  return { status: res.status, data: json };
}

describe("Phase 5 — Corporate Coding Workspace Evaluation & Submission E2E", () => {
  let examinerToken;
  let studentToken;
  let examId;
  let q1Id;
  let q2Id;
  let attemptId;

  before(async () => {
    await connectDB();
    await User.create([EXAMINER, STUDENT]);

    const exRes = await api("/auth/token", {
      method: "POST",
      body: { email: EXAMINER.email, password: EXAMINER.password },
    });
    examinerToken = exRes.data.token;

    const stRes = await api("/auth/token", {
      method: "POST",
      body: { registerId: STUDENT.registerId, pin: STUDENT.pin },
    });
    studentToken = stRes.data.token;

    const now = Date.now();
    const examRes = await api("/admin/exams", {
      method: "POST",
      token: examinerToken,
      body: {
        title: "Corporate Coding Workspace Drive",
        examCode: `WSD_${RUN_ID}`,
        durationMinutes: 90,
        startTime: new Date(now - 60000).toISOString(),
        endTime: new Date(now + 3600000).toISOString(),
        status: "published",
      },
    });
    examId = examRes.data.exam._id;

    // Q1: Sum of two numbers (sample + hidden)
    const q1Res = await api(`/admin/exams/${examId}/questions`, {
      method: "POST",
      token: examinerToken,
      body: {
        title: "Sum Two Integers",
        difficulty: "Easy",
        problemStatement: "Read a and b, print a+b.",
        maxMarks: 60,
        order: 0,
      },
    });
    q1Id = q1Res.data.question._id;

    await api(`/admin/questions/${q1Id}/test-cases`, {
      method: "POST",
      token: examinerToken,
      body: {
        testCases: [
          { input: "2 3", expectedOutput: "5", visibility: "sample", weightage: 20 },
          { input: "100 250", expectedOutput: "350", visibility: "hidden", weightage: 40 },
        ],
      },
    });

    // Q2: String reverse (sample + hidden)
    const q2Res = await api(`/admin/exams/${examId}/questions`, {
      method: "POST",
      token: examinerToken,
      body: {
        title: "Reverse String",
        difficulty: "Medium",
        problemStatement: "Reverse the input word.",
        maxMarks: 40,
        order: 1,
      },
    });
    q2Id = q2Res.data.question._id;

    await api(`/admin/questions/${q2Id}/test-cases`, {
      method: "POST",
      token: examinerToken,
      body: {
        testCases: [
          { input: "abc", expectedOutput: "cba", visibility: "sample", weightage: 20 },
          { input: "java", expectedOutput: "avaj", visibility: "hidden", weightage: 20 },
        ],
      },
    });

    await api(`/admin/exams/${examId}/assign`, {
      method: "POST",
      token: examinerToken,
      body: { candidateEmails: [STUDENT.email] },
    });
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
        CodingTestCase.deleteMany({ examId }),
        CodingQuestion.deleteMany({ examId }),
        CodingExamSettings.deleteMany({ examId }),
        CodingExam.deleteOne({ _id: examId }),
      ]);
    }
    await User.deleteMany({ email: { $in: [EXAMINER.email, STUDENT.email] } });
    await mongoose.disconnect();
  });

  it("loads candidate metadata, evaluates partial & full Java submissions against hidden cases, and computes final exam score", async () => {
    const startRes = await api(`/candidate/exams/${examId}/start`, {
      method: "POST",
      token: studentToken,
    });
    assert.equal(startRes.status, 201);
    attemptId = startRes.data.attempt._id;

    const wsRes = await api(`/candidate/exams/${examId}/questions`, { token: studentToken });
    assert.equal(wsRes.status, 200);
    assert.equal(wsRes.data.candidate.name, STUDENT.name);
    assert.equal(wsRes.data.candidate.registerId, STUDENT.registerId);
    assert.equal(wsRes.data.questions.length, 2);
    assert.equal(wsRes.data.questions[0].sampleTestCases.length, 1);
    assert.equal(wsRes.data.questions[1].sampleTestCases.length, 1);

    // Partial/WA submission on Q1 (hardcoded 5 -> passes sample, fails hidden!)
    const q1Partial = await api(`/candidate/attempts/${attemptId}/submissions`, {
      method: "POST",
      token: studentToken,
      body: {
        questionId: q1Id,
        language: "java",
        submissionType: "submit",
        sourceCode: `public class Main { public static void main(String[] args) { System.out.println(5); } }`,
      },
    });
    assert.equal(q1Partial.status, 201);
    assert.equal(q1Partial.data.submission.verdict, "WA");
    assert.equal(q1Partial.data.submission.samplePassed, 1);
    assert.equal(q1Partial.data.submission.hiddenPassed, 0);
    assert.equal(q1Partial.data.submission.scoreAwarded, 20); // 20/(20+40)*60 = 20

    // Verify hidden test case outputs are redacted
    const hiddenRes = q1Partial.data.results.find((r) => r.isHidden);
    assert.ok(hiddenRes);
    assert.equal(hiddenRes.passed, false);
    assert.equal(hiddenRes.actualOutput, undefined);
    assert.equal(hiddenRes.expectedOutput, undefined);

    // Full AC submission on Q1
    const q1Full = await api(`/candidate/attempts/${attemptId}/submissions`, {
      method: "POST",
      token: studentToken,
      body: {
        questionId: q1Id,
        language: "java",
        submissionType: "submit",
        sourceCode: `import java.util.*; public class Main { public static void main(String[] args) { Scanner sc = new Scanner(System.in); System.out.println(sc.nextInt() + sc.nextInt()); } }`,
      },
    });
    assert.equal(q1Full.status, 201);
    assert.equal(q1Full.data.submission.verdict, "AC");
    assert.equal(q1Full.data.submission.samplePassed, 1);
    assert.equal(q1Full.data.submission.hiddenPassed, 1);
    assert.equal(q1Full.data.submission.scoreAwarded, 60);

    // Full AC submission on Q2
    const q2Full = await api(`/candidate/attempts/${attemptId}/submissions`, {
      method: "POST",
      token: studentToken,
      body: {
        questionId: q2Id,
        language: "java",
        submissionType: "submit",
        sourceCode: `import java.util.*; public class Main { public static void main(String[] args) { Scanner sc = new Scanner(System.in); System.out.println(new StringBuilder(sc.next()).reverse().toString()); } }`,
      },
    });
    assert.equal(q2Full.status, 201);
    assert.equal(q2Full.data.submission.verdict, "AC");
    assert.equal(q2Full.data.submission.scoreAwarded, 40);

    // Check submission history for Q1 has 2 submissions
    const histRes = await api(`/candidate/attempts/${attemptId}/submissions?questionId=${q1Id}`, {
      token: studentToken,
    });
    assert.equal(histRes.status, 200);
    assert.equal(histRes.data.count, 2);

    // Finalize attempt -> totalScore = 60 + 40 = 100
    const finishRes = await api(`/candidate/attempts/${attemptId}/finish`, {
      method: "POST",
      token: studentToken,
    });
    assert.equal(finishRes.status, 200);
    assert.equal(finishRes.data.attempt.status, "submitted");
    assert.equal(finishRes.data.attempt.totalScore, 100);
  });
});
