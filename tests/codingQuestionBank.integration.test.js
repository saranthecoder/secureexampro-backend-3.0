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
const RUN_ID = `qb_${Date.now().toString(36)}`;

const EXAMINER = {
  name: "Question Bank Examiner",
  email: `qb_ex_${RUN_ID}@test.local`,
  password: "ExaminerPassword@123",
  role: "examiner",
};

const STUDENT = {
  name: "Question Bank Student",
  email: `qb_st_${RUN_ID}@test.local`,
  registerId: `QBREG_${RUN_ID}`.toUpperCase(),
  rollNumber: `QBREG_${RUN_ID}`.toUpperCase(),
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

describe("Phase 4 — LeetCode-Style Coding Question Management Tests", () => {
  let examinerToken;
  let studentToken;
  let bankQuestionId;
  let invalidQuestionId;
  let exam1Id;
  let exam2Id;
  let visibleCaseId;

  const createdExamIds = [];
  const createdQuestionIds = [];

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
  });

  after(async () => {
    if (createdExamIds.length > 0) {
      const subs = await CodingSubmission.find({ examId: { $in: createdExamIds } }, { _id: 1 }).lean();
      const subIds = subs.map((s) => s._id);
      await Promise.all([
        CodingSubmissionResult.deleteMany({ submissionId: { $in: subIds } }),
        CodingSubmission.deleteMany({ examId: { $in: createdExamIds } }),
        ExamViolation.deleteMany({ examId: { $in: createdExamIds } }),
        CandidateCodingAttempt.deleteMany({ examId: { $in: createdExamIds } }),
        CodingExamSettings.deleteMany({ examId: { $in: createdExamIds } }),
        CodingExam.deleteMany({ _id: { $in: createdExamIds } }),
      ]);
    }
    if (createdQuestionIds.length > 0) {
      await Promise.all([
        CodingTestCase.deleteMany({ questionId: { $in: createdQuestionIds } }),
        CodingQuestion.deleteMany({ _id: { $in: createdQuestionIds } }),
      ]);
    }
    await User.deleteMany({ email: { $in: [EXAMINER.email, STUDENT.email] } });
    await mongoose.disconnect();
  });

  it("imports public LeetCode metadata from URL and rejects invalid URLs", async () => {
    const badUrl = await api("/admin/questions/import-leetcode", {
      method: "POST",
      token: examinerToken,
      body: { url: "https://evil.example.com/problems/two-sum" },
    });
    assert.equal(badUrl.status, 400);

    const impRes = await api("/admin/questions/import-leetcode", {
      method: "POST",
      token: examinerToken,
      body: { url: "https://leetcode.com/problems/two-sum/" },
    });
    assert.equal(impRes.status, 200);
    assert.equal(impRes.data.imported.title, "Two Sum");
    assert.equal(impRes.data.imported.difficulty, "Easy");
    assert.ok(Array.isArray(impRes.data.imported.examples) && impRes.data.imported.examples.length >= 1);
    assert.ok(Array.isArray(impRes.data.imported.sampleTestCases) && impRes.data.imported.sampleTestCases.length >= 1);
  });

  it("creates standalone bank questions with sample, visible, and hidden test cases", async () => {
    const createRes = await api("/admin/questions", {
      method: "POST",
      token: examinerToken,
      body: {
        title: `Array Rotation ${RUN_ID}`,
        difficulty: "Medium",
        topicTags: ["Arrays", `Tag_${RUN_ID}`],
        problemStatement: "Rotate an array to the right by k steps.",
        inputFormat: "n k followed by n integers",
        outputFormat: "Rotated array",
        constraints: "1 <= n <= 10^5",
        examples: [{ input: "5 2\n1 2 3 4 5", output: "4 5 1 2 3", explanation: "Right rotate by 2" }],
        maxMarks: 100,
        timeLimitMs: 2000,
        memoryLimitMb: 256,
        testCases: [
          { input: "5 2\n1 2 3 4 5", expectedOutput: "4 5 1 2 3", visibility: "sample", weightage: 20 },
          { input: "3 1\n10 20 30", expectedOutput: "30 10 20", visibility: "visible", weightage: 30 },
          { input: "4 4\n1 2 3 4", expectedOutput: "1 2 3 4", visibility: "hidden", weightage: 50 },
        ],
      },
    });
    assert.equal(createRes.status, 201);
    bankQuestionId = createRes.data.question._id;
    createdQuestionIds.push(bankQuestionId);
    assert.equal(createRes.data.testCases.length, 3);

    const visibleTc = createRes.data.testCases.find((tc) => tc.visibility === "visible");
    assert.ok(visibleTc);
    visibleCaseId = visibleTc._id;

    // Update visible test case
    const updTc = await api(`/admin/test-cases/${visibleCaseId}`, {
      method: "PUT",
      token: examinerToken,
      body: { input: "3 1\n10 20 30", expectedOutput: "30 10 20", visibility: "visible", weightage: 35 },
    });
    assert.equal(updTc.status, 200);
    assert.equal(updTc.data.testCase.weightage, 35);
  });

  it("supports search, difficulty/topic filtering, editing, and archiving in Question Bank", async () => {
    const searchRes = await api(`/admin/questions?search=${encodeURIComponent(RUN_ID)}&difficulty=Medium&topic=${encodeURIComponent(`Tag_${RUN_ID}`)}`, {
      token: examinerToken,
    });
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.data.count, 1);
    assert.equal(searchRes.data.questions[0].sampleCount, 2);
    assert.equal(searchRes.data.questions[0].hiddenCount, 1);
    assert.equal(searchRes.data.questions[0].validation.valid, true);

    // Archive and verify excluded from default active listing
    const archRes = await api(`/admin/questions/${bankQuestionId}/archive`, {
      method: "PATCH",
      token: examinerToken,
      body: { isArchived: true },
    });
    assert.equal(archRes.status, 200);
    assert.equal(archRes.data.question.isArchived, true);

    const activeOnly = await api(`/admin/questions?search=${encodeURIComponent(RUN_ID)}`, {
      token: examinerToken,
    });
    assert.equal(activeOnly.data.count, 0);

    // Restore for exam assignment
    const restoreRes = await api(`/admin/questions/${bankQuestionId}/archive`, {
      method: "PATCH",
      token: examinerToken,
      body: { isArchived: false },
    });
    assert.equal(restoreRes.status, 200);
    assert.equal(restoreRes.data.question.isArchived, false);
  });

  it("validates questions before exam assignment and rejects incomplete or Java-incompatible cases", async () => {
    // Question with 0 test cases
    const badQ = await api("/admin/questions", {
      method: "POST",
      token: examinerToken,
      body: {
        title: `No Cases ${RUN_ID}`,
        difficulty: "Easy",
        problemStatement: "Missing test cases",
        maxMarks: 50,
      },
    });
    assert.equal(badQ.status, 201);
    invalidQuestionId = badQ.data.question._id;
    createdQuestionIds.push(invalidQuestionId);

    // Reject unflattened LeetCode variable assignment syntax in test case
    const badCase = await api(`/admin/questions/${invalidQuestionId}/test-cases`, {
      method: "POST",
      token: examinerToken,
      body: { input: "nums = [2, 7, 11, 15], target = 9", expectedOutput: "0 1", visibility: "sample" },
    });
    assert.equal(badCase.status, 400);

    const now = Date.now();
    const e1 = await api("/admin/exams", {
      method: "POST",
      token: examinerToken,
      body: {
        title: "Bank Reuse Exam 1",
        examCode: `BANK1_${RUN_ID}`,
        durationMinutes: 60,
        startTime: new Date(now - 60000).toISOString(),
        endTime: new Date(now + 3600000).toISOString(),
        status: "published",
      },
    });
    exam1Id = e1.data.exam._id;
    createdExamIds.push(exam1Id);

    // Attaching invalid question must fail validation
    const failAttach = await api(`/admin/exams/${exam1Id}/questions/attach`, {
      method: "POST",
      token: examinerToken,
      body: { questionIds: [invalidQuestionId] },
    });
    assert.equal(failAttach.status, 400);
  });

  it("reuses validated bank question across multiple exams and hides hidden test cases from candidates", async () => {
    const now = Date.now();
    const e2 = await api("/admin/exams", {
      method: "POST",
      token: examinerToken,
      body: {
        title: "Bank Reuse Exam 2",
        examCode: `BANK2_${RUN_ID}`,
        durationMinutes: 60,
        startTime: new Date(now - 60000).toISOString(),
        endTime: new Date(now + 3600000).toISOString(),
        status: "published",
      },
    });
    exam2Id = e2.data.exam._id;
    createdExamIds.push(exam2Id);

    const attach1 = await api(`/admin/exams/${exam1Id}/questions/attach`, {
      method: "POST",
      token: examinerToken,
      body: { questionIds: [bankQuestionId] },
    });
    assert.equal(attach1.status, 200);
    assert.equal(attach1.data.exam.totalMarks, 100);

    const attach2 = await api(`/admin/exams/${exam2Id}/questions/attach`, {
      method: "POST",
      token: examinerToken,
      body: { questionIds: [bankQuestionId] },
    });
    assert.equal(attach2.status, 200);
    assert.equal(attach2.data.exam.totalMarks, 100);

    await api(`/admin/exams/${exam2Id}/assign`, {
      method: "POST",
      token: examinerToken,
      body: { candidateEmails: [STUDENT.email] },
    });

    await api(`/candidate/exams/${exam2Id}/start`, {
      method: "POST",
      token: studentToken,
    });

    const candQs = await api(`/candidate/exams/${exam2Id}/questions`, {
      token: studentToken,
    });
    assert.equal(candQs.status, 200);
    assert.equal(candQs.data.questions.length, 1);
    // Must contain only sample + visible (2 cases), never the hidden test case!
    assert.equal(candQs.data.questions[0].sampleTestCases.length, 2);
    assert.equal(
      candQs.data.questions[0].sampleTestCases.some((tc) => tc.expectedOutput === "1 2 3 4"),
      false
    );
  });
});
