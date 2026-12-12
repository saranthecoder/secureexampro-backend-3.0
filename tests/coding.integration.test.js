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
  name: "Test Examiner",
  email: `examiner_${RUN_ID}@test.local`,
  password: "ExaminerPassword@123",
  role: "examiner",
};

const STUDENT_ASSIGNED = {
  name: "Assigned Student",
  email: `student_a_${RUN_ID}@test.local`,
  registerId: `REG_A_${RUN_ID}`.toUpperCase(),
  rollNumber: `REG_A_${RUN_ID}`.toUpperCase(),
  pin: "123456",
  role: "student",
};

const STUDENT_UNASSIGNED = {
  name: "Unassigned Student",
  email: `student_b_${RUN_ID}@test.local`,
  registerId: `REG_B_${RUN_ID}`.toUpperCase(),
  rollNumber: `REG_B_${RUN_ID}`.toUpperCase(),
  pin: "654321",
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

describe("Corporate Coding Module — Phase 2 Backend Integration Tests", () => {
  let examinerToken;
  let studentAToken;
  let studentBToken;
  let examId;
  let draftExamId;
  let futureExamId;
  let questionId;
  let attemptId;
  let submissionId;

  const createdExamIds = [];

  before(async () => {
    await connectDB();
    await User.create([EXAMINER, STUDENT_ASSIGNED, STUDENT_UNASSIGNED]);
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
        CodingTestCase.deleteMany({ examId: { $in: createdExamIds } }),
        CodingQuestion.deleteMany({ examId: { $in: createdExamIds } }),
        CodingExamSettings.deleteMany({ examId: { $in: createdExamIds } }),
        CodingExam.deleteMany({ _id: { $in: createdExamIds } }),
      ]);
    }
    await User.deleteMany({
      email: { $in: [EXAMINER.email, STUDENT_ASSIGNED.email, STUDENT_UNASSIGNED.email] },
    });
    await mongoose.disconnect();
  });

  it("issues JWT tokens for examiner and students and rejects invalid credentials", async () => {
    const badRes = await api("/auth/token", {
      method: "POST",
      body: { email: EXAMINER.email, password: "wrong-password" },
    });
    assert.equal(badRes.status, 401);

    const exRes = await api("/auth/token", {
      method: "POST",
      body: { email: EXAMINER.email, password: EXAMINER.password },
    });
    assert.equal(exRes.status, 200);
    assert.ok(exRes.data.token);
    examinerToken = exRes.data.token;

    const stARes = await api("/auth/token", {
      method: "POST",
      body: { registerId: STUDENT_ASSIGNED.registerId, pin: STUDENT_ASSIGNED.pin },
    });
    assert.equal(stARes.status, 200);
    studentAToken = stARes.data.token;

    const stBRes = await api("/auth/token", {
      method: "POST",
      body: { registerId: STUDENT_UNASSIGNED.registerId, pin: STUDENT_UNASSIGNED.pin },
    });
    assert.equal(stBRes.status, 200);
    studentBToken = stBRes.data.token;
  });

  it("enforces authentication and role-based authorization", async () => {
    const unauth = await api("/admin/exams");
    assert.equal(unauth.status, 401);

    const forbidden = await api("/admin/exams", { token: studentAToken });
    assert.equal(forbidden.status, 403);
  });

  it("validates create exam requests and creates + updates coding exam", async () => {
    const badExam = await api("/admin/exams", {
      method: "POST",
      token: examinerToken,
      body: { title: "", examCode: "!", durationMinutes: 0 },
    });
    assert.equal(badExam.status, 400);

    const now = Date.now();
    const createRes = await api("/admin/exams", {
      method: "POST",
      token: examinerToken,
      body: {
        title: "Java Backend Assessment",
        examCode: `JAVA_${RUN_ID}`,
        description: "Corporate Java Coding Drive",
        durationMinutes: 90,
        startTime: new Date(now - 5 * 60 * 1000).toISOString(),
        endTime: new Date(now + 60 * 60 * 1000).toISOString(),
        status: "draft",
      },
    });
    assert.equal(createRes.status, 201);
    assert.equal(createRes.data.exam.examCode, `JAVA_${RUN_ID}`.toUpperCase());
    examId = createRes.data.exam._id;
    createdExamIds.push(examId);

    const updateRes = await api(`/admin/exams/${examId}`, {
      method: "PUT",
      token: examinerToken,
      body: { status: "published", description: "Updated Corporate Java Drive" },
    });
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.data.exam.status, "published");
  });

  it("adds and updates coding questions and attaches sample & hidden test cases", async () => {
    const qRes = await api(`/admin/exams/${examId}/questions`, {
      method: "POST",
      token: examinerToken,
      body: {
        title: "Two Sum Target",
        difficulty: "Easy",
        topicTags: ["Arrays", "HashMap"],
        problemStatement: "Find indices of two numbers that add up to target.",
        constraints: "2 <= n <= 10^5",
        timeLimitMs: 2000,
        memoryLimitMb: 256,
        maxMarks: 50,
      },
    });
    assert.equal(qRes.status, 201);
    questionId = qRes.data.question._id;

    const qUpd = await api(`/admin/questions/${questionId}`, {
      method: "PUT",
      token: examinerToken,
      body: { maxMarks: 100 },
    });
    assert.equal(qUpd.status, 200);
    assert.equal(qUpd.data.question.maxMarks, 100);

    const sampleRes = await api(`/admin/questions/${questionId}/test-cases/sample`, {
      method: "POST",
      token: examinerToken,
      body: {
        testCases: [
          { input: "4 9\n2 7 11 15", expectedOutput: "0 1", explanation: "2 + 7 = 9", weightage: 20 },
        ],
      },
    });
    assert.equal(sampleRes.status, 201);
    assert.equal(sampleRes.data.testCases[0].isHidden, false);

    const hiddenRes = await api(`/admin/questions/${questionId}/test-cases/hidden`, {
      method: "POST",
      token: examinerToken,
      body: {
        testCases: [
          { input: "3 6\n3 2 4", expectedOutput: "1 2", weightage: 40 },
          { input: "2 6\n3 3", expectedOutput: "0 1", weightage: 40 },
        ],
      },
    });
    assert.equal(hiddenRes.status, 201);
    assert.equal(hiddenRes.data.count, 2);
    assert.equal(hiddenRes.data.testCases[0].isHidden, true);

    const settingsRes = await api(`/admin/exams/${examId}/settings`, {
      method: "PUT",
      token: examinerToken,
      body: {
        allowedLanguages: ["java", "python"],
        defaultLanguage: "java",
        enableFullscreen: true,
        maxTabSwitches: 3,
      },
    });
    assert.equal(settingsRes.status, 200);
    assert.deepEqual(settingsRes.data.settings.allowedLanguages, ["java", "python"]);

    const assignRes = await api(`/admin/exams/${examId}/assign`, {
      method: "POST",
      token: examinerToken,
      body: { candidateEmails: [STUDENT_ASSIGNED.email] },
    });
    assert.equal(assignRes.status, 200);
  });

  it("blocks unassigned candidates and validates exam start/end time windows", async () => {
    const bExams = await api("/candidate/exams", { token: studentBToken });
    assert.equal(bExams.status, 200);
    assert.equal(bExams.data.exams.some((e) => e._id === examId), false);

    const bStart = await api(`/candidate/exams/${examId}/start`, {
      method: "POST",
      token: studentBToken,
    });
    assert.equal(bStart.status, 403);

    // Create a future exam assigned to Student A and verify start is blocked
    const now = Date.now();
    const fRes = await api("/admin/exams", {
      method: "POST",
      token: examinerToken,
      body: {
        title: "Future Coding Exam",
        examCode: `FUT_${RUN_ID}`,
        durationMinutes: 60,
        startTime: new Date(now + 30 * 60 * 1000).toISOString(),
        endTime: new Date(now + 90 * 60 * 1000).toISOString(),
        status: "published",
      },
    });
    futureExamId = fRes.data.exam._id;
    createdExamIds.push(futureExamId);

    await api(`/admin/exams/${futureExamId}/assign`, {
      method: "POST",
      token: examinerToken,
      body: { candidateEmails: [STUDENT_ASSIGNED.email] },
    });

    const fStart = await api(`/candidate/exams/${futureExamId}/start`, {
      method: "POST",
      token: studentAToken,
    });
    assert.equal(fStart.status, 403);
  });

  it("handles candidate lifecycle, protects hidden test cases, logs violations, and prevents post-submit edits", async () => {
    const aExams = await api("/candidate/exams", { token: studentAToken });
    assert.equal(aExams.status, 200);
    assert.equal(aExams.data.exams.some((e) => e._id === examId), true);

    const startRes = await api(`/candidate/exams/${examId}/start`, {
      method: "POST",
      token: studentAToken,
    });
    assert.equal(startRes.status, 201);
    attemptId = startRes.data.attempt._id;

    // Candidate retrieves questions: MUST only see sample test cases
    const qRes = await api(`/candidate/exams/${examId}/questions`, { token: studentAToken });
    assert.equal(qRes.status, 200);
    assert.equal(qRes.data.questions.length, 1);
    assert.equal(qRes.data.questions[0].sampleTestCases.length, 1);
    assert.equal(qRes.data.questions[0].sampleTestCases[0].expectedOutput, "0 1");

    // Save source code (reject disallowed language first)
    const badLang = await api(`/candidate/attempts/${attemptId}/save-code`, {
      method: "PUT",
      token: studentAToken,
      body: { questionId, language: "cpp", sourceCode: "int main(){}" },
    });
    assert.equal(badLang.status, 400);

    const saveRes = await api(`/candidate/attempts/${attemptId}/save-code`, {
      method: "PUT",
      token: studentAToken,
      body: {
        questionId,
        language: "java",
        sourceCode: "public class Main { public static void main(String[] args) {} }",
      },
    });
    assert.equal(saveRes.status, 200);

    // Create submission and verify hidden results are redacted for candidates
    const subRes = await api(`/candidate/attempts/${attemptId}/submissions`, {
      method: "POST",
      token: studentAToken,
      body: {
        questionId,
        language: "java",
        submissionType: "submit",
        sourceCode: "public class Main { public static void main(String[] args) { System.out.println(\"0 1\"); } }",
      },
    });
    assert.equal(subRes.status, 201);
    submissionId = subRes.data.submission._id;

    const prevSubs = await api(`/candidate/attempts/${attemptId}/submissions?questionId=${questionId}`, {
      token: studentAToken,
    });
    assert.equal(prevSubs.status, 200);
    assert.equal(prevSubs.data.count, 1);

    const candResults = await api(`/candidate/submissions/${submissionId}/results`, {
      token: studentAToken,
    });
    assert.equal(candResults.status, 200);
    assert.equal(candResults.data.results.length, 3);
    const hiddenRows = candResults.data.results.filter((r) => r.isHidden);
    assert.equal(hiddenRows.length, 2);
    assert.equal(hiddenRows[0].actualOutput, undefined);
    assert.equal(hiddenRows[0].errorOutput, undefined);

    // Log a security violation
    const violRes = await api(`/candidate/attempts/${attemptId}/violations`, {
      method: "POST",
      token: studentAToken,
      body: { violationType: "TAB_SWITCH", details: "Window switched", severity: "medium" },
    });
    assert.equal(violRes.status, 201);
    assert.equal(violRes.data.violationCount, 1);

    const adminViols = await api(`/admin/attempts/${attemptId}/violations`, { token: examinerToken });
    assert.equal(adminViols.status, 200);
    assert.equal(adminViols.data.count, 1);

    // Deleting an exam with attempts must be denied (409)
    const delConflict = await api(`/admin/exams/${examId}`, {
      method: "DELETE",
      token: examinerToken,
    });
    assert.equal(delConflict.status, 409);

    // Finish attempt and verify result/code modification is locked
    const finishRes = await api(`/candidate/attempts/${attemptId}/finish`, {
      method: "POST",
      token: studentAToken,
    });
    assert.equal(finishRes.status, 200);
    assert.equal(finishRes.data.attempt.status, "submitted");

    const postSubmitSave = await api(`/candidate/attempts/${attemptId}/save-code`, {
      method: "PUT",
      token: studentAToken,
      body: { questionId, language: "java", sourceCode: "// tampered" },
    });
    assert.equal(postSubmitSave.status, 403);
  });

  it("permits deleting an unused draft coding exam", async () => {
    const now = Date.now();
    const dRes = await api("/admin/exams", {
      method: "POST",
      token: examinerToken,
      body: {
        title: "Disposable Draft",
        examCode: `DRF_${RUN_ID}`,
        durationMinutes: 30,
        startTime: new Date(now + 10000).toISOString(),
        endTime: new Date(now + 600000).toISOString(),
      },
    });
    assert.equal(dRes.status, 201);
    draftExamId = dRes.data.exam._id;
    createdExamIds.push(draftExamId);

    const delOk = await api(`/admin/exams/${draftExamId}`, {
      method: "DELETE",
      token: examinerToken,
    });
    assert.equal(delOk.status, 200);
  });
});
