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

const { normalizeOutput, compareOutputs } = require("../src/services/coding/outputComparator");
const {
  getVerdictLabel,
  computeSubmissionScore,
  aggregateAttemptScore,
} = require("../src/services/coding/scoringEngine");

const BASE_URL = "http://localhost:5001/api/coding";
const RUN_ID = `p6_${Date.now().toString(36)}`;

const EXAMINER = {
  name: "Phase6 Examiner",
  email: `p6_ex_${RUN_ID}@test.local`,
  password: "ExaminerPassword@123",
  role: "examiner",
};

const STUDENT = {
  name: "Phase6 Candidate",
  email: `p6_st_${RUN_ID}@test.local`,
  registerId: `P6REG_${RUN_ID}`.toUpperCase(),
  rollNumber: `P6REG_${RUN_ID}`.toUpperCase(),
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

describe("Phase 6 — Unit Tests: Output Comparator & Scoring Engine", () => {
  it("normalizes CRLF, trailing spaces, and trailing newlines in standard mode without hiding real diffs", () => {
    assert.equal(compareOutputs("10 20   \r\n30\t\r\n\r\n", "10 20\n30\n", { mode: "standard" }), true);
    assert.equal(compareOutputs("10  20\n30", "10 20\n30", { mode: "standard" }), false);
    assert.equal(compareOutputs("Hello\nWorld", "hello\nworld", { mode: "standard" }), false);
    assert.equal(compareOutputs("", "0", { mode: "standard" }), false);
    assert.equal(compareOutputs("   \n\n", "0", { mode: "standard" }), false);
  });

  it("enforces byte-exact matching in strict mode and supports ignore_whitespace & case_insensitive", () => {
    assert.equal(compareOutputs("42 ", "42", { mode: "strict", normalizeCarriageReturn: false }), false);
    assert.equal(compareOutputs("42\n", "42", { mode: "strict" }), false);
    assert.equal(compareOutputs("42\n", "42\n", { mode: "strict" }), true);

    assert.equal(compareOutputs("  10   20\n\n30  ", "10 20 30", { mode: "ignore_whitespace" }), true);
    assert.equal(compareOutputs("YES\n", "yes", { mode: "case_insensitive" }), true);
    assert.equal(normalizeOutput("A\r\nB\rC", { mode: "strict", normalizeCarriageReturn: true }), "A\nB\nC");
  });

  it("computes partial_equal, weighted, and all_or_nothing scores accurately with zero marks for failed cases", () => {
    // 10 marks, 8/10 passed -> 8/10 in partial_equal
    const tenCases = Array.from({ length: 10 }, (_, idx) => ({
      passed: idx < 8,
      weightage: 1,
    }));
    const partial = computeSubmissionScore({
      caseResults: tenCases,
      questionMaxMarks: 10,
      scoringMode: "partial_equal",
      isSubmit: true,
    });
    assert.equal(partial.scoreAwarded, 8);
    assert.equal(partial.caseMarks[0], 1);
    assert.equal(partial.caseMarks[8], 0);
    assert.equal(partial.caseMarks[9], 0);

    // Weighted test cases
    const weighted = computeSubmissionScore({
      caseResults: [
        { passed: true, weightage: 1 },
        { passed: false, weightage: 3 },
        { passed: true, weightage: 6 },
      ],
      questionMaxMarks: 20,
      scoringMode: "weighted",
      isSubmit: true,
    });
    assert.equal(weighted.scoreAwarded, 14);
    assert.deepEqual(weighted.caseMarks, [2, 0, 12]);

    // All or nothing
    const aonFail = computeSubmissionScore({
      caseResults: [
        { passed: true, weightage: 1 },
        { passed: false, weightage: 1 },
      ],
      questionMaxMarks: 10,
      scoringMode: "all_or_nothing",
      isSubmit: true,
    });
    assert.equal(aonFail.scoreAwarded, 0);
    assert.deepEqual(aonFail.caseMarks, [0, 0]);

    assert.equal(getVerdictLabel("IE"), "Internal Error");
    assert.equal(getVerdictLabel("TLE"), "Time Limit Exceeded");
  });

  it("aggregates attempt scores across best vs last submission modes", () => {
    const subs = [
      { questionId: "q1", submissionType: "submit", scoreAwarded: 4, createdAt: "2026-01-01T10:00:00Z" },
      { questionId: "q1", submissionType: "submit", scoreAwarded: 10, createdAt: "2026-01-01T10:05:00Z" },
      { questionId: "q1", submissionType: "submit", scoreAwarded: 6, createdAt: "2026-01-01T10:10:00Z" },
      { questionId: "q2", submissionType: "run", scoreAwarded: 99, createdAt: "2026-01-01T10:12:00Z" },
      { questionId: "q2", submissionType: "submit", scoreAwarded: 5, createdAt: "2026-01-01T10:15:00Z" },
    ];
    assert.equal(aggregateAttemptScore(subs, "best"), 15);
    assert.equal(aggregateAttemptScore(subs, "last"), 11);
  });
});

describe("Phase 6 — Integration Tests: Evaluation Workflow, Verdicts, Hidden Protection & Scoring Rules", () => {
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
    assert.equal(exRes.status, 200);
    examinerToken = exRes.data.token;

    const stRes = await api("/auth/token", {
      method: "POST",
      body: { registerId: STUDENT.registerId, pin: STUDENT.pin },
    });
    assert.equal(stRes.status, 200);
    studentToken = stRes.data.token;

    const now = Date.now();
    const examRes = await api("/admin/exams", {
      method: "POST",
      token: examinerToken,
      body: {
        title: "Phase 6 Evaluation Drive",
        examCode: `P6D_${RUN_ID}`,
        durationMinutes: 60,
        startTime: new Date(now - 60000).toISOString(),
        endTime: new Date(now + 60 * 60000).toISOString(),
        status: "published",
      },
    });
    assert.equal(examRes.status, 201);
    examId = examRes.data.exam._id;

    // Configure Phase 6 settings: partial_equal, best submission, limit 3 per question
    const cfgRes = await api(`/admin/exams/${examId}/settings`, {
      method: "PUT",
      token: examinerToken,
      body: {
        scoringMode: "partial_equal",
        submissionAggregation: "best",
        maxSubmissionsPerQuestion: 3,
        outputComparison: {
          mode: "standard",
          ignoreTrailingSpaces: true,
          ignoreTrailingNewlines: true,
          normalizeCarriageReturn: true,
        },
      },
    });
    assert.equal(cfgRes.status, 200);
    assert.equal(cfgRes.data.settings.scoringMode, "partial_equal");
    assert.equal(cfgRes.data.settings.maxSubmissionsPerQuestion, 3);

    // Question 1: Sum of Two Integers (10 marks, 5 test cases -> 2 marks each in partial_equal)
    const q1Res = await api(`/admin/exams/${examId}/questions`, {
      method: "POST",
      token: examinerToken,
      body: {
        title: "Sum Two Integers",
        problemStatement: "Read two integers a and b and output a + b.",
        difficulty: "Easy",
        maxMarks: 10,
        timeLimitMs: 1200,
        memoryLimitMb: 256,
        allowedLanguages: ["java"],
      },
    });
    assert.equal(q1Res.status, 201);
    q1Id = q1Res.data.question._id;

    const tcSampleRes = await api(`/admin/questions/${q1Id}/test-cases/sample`, {
      method: "POST",
      token: examinerToken,
      body: {
        testCases: [
          { input: "2 3", expectedOutput: "5", weightage: 1 },
          { input: "10 20", expectedOutput: "30", weightage: 1 },
        ],
      },
    });
    assert.equal(tcSampleRes.status, 201);

    const tcHiddenRes = await api(`/admin/questions/${q1Id}/test-cases/hidden`, {
      method: "POST",
      token: examinerToken,
      body: {
        testCases: [
          { input: "0 0", expectedOutput: "0", weightage: 1 },
          { input: "100 200", expectedOutput: "300", weightage: 1 },
          { input: "1000 -5", expectedOutput: "995", weightage: 1 },
        ],
      },
    });
    assert.equal(tcHiddenRes.status, 201);

    // Question 2 for RE / TLE / strict comparison tests
    const q2Res = await api(`/admin/exams/${examId}/questions`, {
      method: "POST",
      token: examinerToken,
      body: {
        title: "Strict Greeting",
        problemStatement: "Print exact greeting without trailing noise.",
        difficulty: "Easy",
        maxMarks: 10,
        timeLimitMs: 500,
        memoryLimitMb: 256,
        allowedLanguages: ["java"],
      },
    });
    assert.equal(q2Res.status, 201);
    q2Id = q2Res.data.question._id;

    await api(`/admin/questions/${q2Id}/test-cases/sample`, {
      method: "POST",
      token: examinerToken,
      body: { input: "1", expectedOutput: "OK", weightage: 1 },
    });

    const assignRes = await api(`/admin/exams/${examId}/assign`, {
      method: "POST",
      token: examinerToken,
      body: { registerIds: [STUDENT.registerId] },
    });
    assert.equal(assignRes.status, 200);

    const startRes = await api(`/candidate/exams/${examId}/start`, {
      method: "POST",
      token: studentToken,
    });
    assert.equal(startRes.status, 201);
    attemptId = startRes.data.attempt._id;
  });

  after(async () => {
    const exams = await CodingExam.find({ examCode: `P6D_${RUN_ID}` }).select("_id");
    const examIds = exams.map((e) => e._id);
    if (examIds.length) {
      const qs = await CodingQuestion.find({ examId: { $in: examIds } }).select("_id");
      const qIds = qs.map((q) => q._id);
      const attempts = await CandidateCodingAttempt.find({ examId: { $in: examIds } }).select("_id");
      const attemptIds = attempts.map((a) => a._id);
      await CodingSubmissionResult.deleteMany({ attemptId: { $in: attemptIds } });
      await CodingSubmission.deleteMany({ attemptId: { $in: attemptIds } });
      await ExamViolation.deleteMany({ attemptId: { $in: attemptIds } });
      await CandidateCodingAttempt.deleteMany({ _id: { $in: attemptIds } });
      await CodingTestCase.deleteMany({ questionId: { $in: qIds } });
      await CodingQuestion.deleteMany({ _id: { $in: qIds } });
      await CodingExamSettings.deleteMany({ examId: { $in: examIds } });
      await CodingExam.deleteMany({ _id: { $in: examIds } });
    }
    await User.deleteMany({ email: { $in: [EXAMINER.email, STUDENT.email] } });
    await mongoose.disconnect();
  });

  it("evaluates partial solution (4/5 cases -> 8/10 marks), redacts hidden I/O, and ignores client score spoofing", async () => {
    // Fails when a == 1000 (the 3rd hidden test case), passes first 4 cases
    const partialCode = `import java.util.*;
public class Main {
  public static void main(String[] args) {
    Scanner sc = new Scanner(System.in);
    int a = sc.nextInt();
    int b = sc.nextInt();
    if (a == 1000) {
      System.out.println(0);
    } else {
      System.out.println((a + b) + "   \\r");
    }
  }
}`;
    const subRes = await api(`/candidate/attempts/${attemptId}/submissions`, {
      method: "POST",
      token: studentToken,
      body: {
        questionId: q1Id,
        language: "java",
        sourceCode: partialCode,
        submissionType: "submit",
        // Spoofed fields that backend must ignore
        scoreAwarded: 9999,
        verdict: "AC",
        samplePassed: 2,
        hiddenPassed: 3,
      },
    });
    assert.equal(subRes.status, 201);
    assert.equal(subRes.data.submission.verdict, "WA");
    assert.equal(subRes.data.submission.scoreAwarded, 8);
    assert.equal(subRes.data.submission.samplePassed, 2);
    assert.equal(subRes.data.submission.sampleTotal, 2);
    assert.equal(subRes.data.submission.hiddenPassed, 2);
    assert.equal(subRes.data.submission.hiddenTotal, 3);

    assert.equal(subRes.data.summary.verdict, "WA");
    assert.equal(subRes.data.summary.totalTestCases, 5);
    assert.equal(subRes.data.summary.passedTestCases, 4);
    assert.equal(subRes.data.summary.failedTestCases, 1);
    assert.equal(subRes.data.summary.scoreAwarded, 8);
    assert.equal(subRes.data.summary.maxMarks, 10);

    const hiddenResults = subRes.data.results.filter((r) => r.isHidden);
    assert.equal(hiddenResults.length, 3);
    for (const hr of hiddenResults) {
      assert.equal(hr.input, undefined);
      assert.equal(hr.expectedOutput, undefined);
      assert.equal(hr.actualOutput, undefined);
      assert.equal(hr.errorOutput, undefined);
    }
  });

  it("evaluates full AC solution, preserves submission history, and awards full marks", async () => {
    const acCode = `import java.util.*;
public class Main {
  public static void main(String[] args) {
    Scanner sc = new Scanner(System.in);
    System.out.println(sc.nextInt() + sc.nextInt());
  }
}`;
    const subRes = await api(`/candidate/attempts/${attemptId}/submissions`, {
      method: "POST",
      token: studentToken,
      body: { questionId: q1Id, language: "java", sourceCode: acCode, submissionType: "submit" },
    });
    assert.equal(subRes.status, 201);
    assert.equal(subRes.data.submission.verdict, "AC");
    assert.equal(subRes.data.submission.scoreAwarded, 10);
    assert.equal(subRes.data.summary.passedTestCases, 5);
    assert.equal(subRes.data.summary.failedTestCases, 0);

    const histRes = await api(`/candidate/attempts/${attemptId}/submissions?questionId=${q1Id}`, {
      token: studentToken,
    });
    assert.equal(histRes.status, 200);
    assert.equal(histRes.data.submissions.length, 2);
  });

  it("handles Compilation Error (CE) and enforces maxSubmissionsPerQuestion limit", async () => {
    // 3rd submission (CE)
    const ceRes = await api(`/candidate/attempts/${attemptId}/submissions`, {
      method: "POST",
      token: studentToken,
      body: {
        questionId: q1Id,
        language: "java",
        sourceCode: "public class Main { broken syntax }",
        submissionType: "submit",
      },
    });
    assert.equal(ceRes.status, 201);
    assert.equal(ceRes.data.submission.verdict, "CE");
    assert.equal(ceRes.data.submission.scoreAwarded, 0);

    // 4th submission must be blocked (limit is 3)
    const limitRes = await api(`/candidate/attempts/${attemptId}/submissions`, {
      method: "POST",
      token: studentToken,
      body: {
        questionId: q1Id,
        language: "java",
        sourceCode: "public class Main { public static void main(String[] a) {} }",
        submissionType: "submit",
      },
    });
    assert.equal(limitRes.status, 403);
    assert.match(limitRes.data.message, /Submission limit reached/i);
  });

  it("detects Runtime Error (RE) and Time Limit Exceeded (TLE) and respects strict output comparison", async () => {
    // 1. Runtime Error on Q2
    const reRes = await api(`/candidate/attempts/${attemptId}/submissions`, {
      method: "POST",
      token: studentToken,
      body: {
        questionId: q2Id,
        language: "java",
        sourceCode: `public class Main {
  public static void main(String[] args) {
    int x = 1 / 0;
    System.out.println("OK");
  }
}`,
        submissionType: "submit",
      },
    });
    assert.equal(reRes.status, 201);
    assert.equal(reRes.data.submission.verdict, "RE");
    assert.equal(reRes.data.submission.scoreAwarded, 0);

    // 2. TLE on Q2 (timeLimitMs = 500)
    const tleRes = await api(`/candidate/attempts/${attemptId}/submissions`, {
      method: "POST",
      token: studentToken,
      body: {
        questionId: q2Id,
        language: "java",
        sourceCode: `public class Main {
  public static void main(String[] args) {
    while (true) {}
  }
}`,
        submissionType: "submit",
      },
    });
    assert.equal(tleRes.status, 201);
    assert.equal(tleRes.data.submission.verdict, "TLE");
    assert.equal(tleRes.data.submission.scoreAwarded, 0);

    // 3. Switch to strict comparison mode: "OK\n" vs expected "OK" should fail with WA
    const strictCfg = await api(`/admin/exams/${examId}/settings`, {
      method: "PUT",
      token: examinerToken,
      body: {
        outputComparison: { mode: "strict", normalizeCarriageReturn: true },
        maxSubmissionsPerQuestion: 5,
      },
    });
    assert.equal(strictCfg.status, 200);

    const strictWaRes = await api(`/candidate/attempts/${attemptId}/submissions`, {
      method: "POST",
      token: studentToken,
      body: {
        questionId: q2Id,
        language: "java",
        sourceCode: `public class Main {
  public static void main(String[] args) {
    System.out.println("OK");
  }
}`,
        submissionType: "submit",
      },
    });
    assert.equal(strictWaRes.status, 201);
    assert.equal(strictWaRes.data.submission.verdict, "WA");

    // Print exact "OK" without trailing newline -> AC in strict mode
    const strictAcRes = await api(`/candidate/attempts/${attemptId}/submissions`, {
      method: "POST",
      token: studentToken,
      body: {
        questionId: q2Id,
        language: "java",
        sourceCode: `public class Main {
  public static void main(String[] args) {
    System.out.print("OK");
  }
}`,
        submissionType: "submit",
      },
    });
    assert.equal(strictAcRes.status, 201);
    assert.equal(strictAcRes.data.submission.verdict, "AC");
    assert.equal(strictAcRes.data.submission.scoreAwarded, 10);
  });

  it("finalizes attempt using configured submissionAggregation (best vs last)", async () => {
    // Switch to "last" aggregation: Q1's last submission was CE (0), Q2's last submission was AC (10) -> totalScore = 10
    await api(`/admin/exams/${examId}/settings`, {
      method: "PUT",
      token: examinerToken,
      body: { submissionAggregation: "last" },
    });

    const finishRes = await api(`/candidate/attempts/${attemptId}/finish`, {
      method: "POST",
      token: studentToken,
    });
    assert.equal(finishRes.status, 200);
    assert.equal(finishRes.data.attempt.status, "submitted");
    assert.equal(finishRes.data.attempt.totalScore, 10);
  });
});
