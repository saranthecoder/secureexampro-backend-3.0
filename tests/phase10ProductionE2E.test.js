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

const BASE_URL = "http://localhost:5001";
const CODING_API = `${BASE_URL}/api/coding`;
const RUN_ID = `p10_${Date.now().toString(36)}`;

const ADMIN = {
  name: "Phase10 Coordinator",
  email: `p10_admin_${RUN_ID}@test.local`,
  password: "AdminPassword@123",
  role: "admin",
};

const CANDIDATES = Array.from({ length: 6 }, (_, i) => ({
  name: `Phase10 Candidate ${i + 1}`,
  email: `p10_c${i + 1}_${RUN_ID}@test.local`,
  registerId: `P10REG${i + 1}_${RUN_ID}`.toUpperCase(),
  rollNumber: `P10REG${i + 1}_${RUN_ID}`.toUpperCase(),
  pin: "123456",
  role: "student",
}));

async function api(url, { method = "GET", token = null, sessionId = null, body = null } = {}) {
  const start = performance.now();
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (sessionId) headers["x-exam-session-id"] = sessionId;
  const res = await fetch(url, {
    method,
    headers,
    ...(body !== null ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return {
    status: res.status,
    headers: res.headers,
    data: json,
    text,
    elapsedMs: Math.round(performance.now() - start),
  };
}

describe("Phase 10 — Complete E2E Workflow, Sandbox Security & Concurrent Performance Verification", () => {
  let adminToken;
  const candidateTokens = [];
  let examId;
  let codeExamId;
  let q1Id;
  let q2Id;

  before(async () => {
    await connectDB();
    await User.create([ADMIN, ...CANDIDATES]);

    const admRes = await api(`${CODING_API}/auth/token`, {
      method: "POST",
      body: { email: ADMIN.email, password: ADMIN.password },
    });
    assert.equal(admRes.status, 200);
    adminToken = admRes.data.token;

    for (const c of CANDIDATES) {
      const cRes = await api(`${CODING_API}/auth/token`, {
        method: "POST",
        body: { registerId: c.registerId, pin: c.pin },
      });
      assert.equal(cRes.status, 200);
      candidateTokens.push(cRes.data.token);
    }
  });

  after(async () => {
    const allExamIds = [examId, codeExamId].filter(Boolean);
    if (allExamIds.length) {
      const subIds = await CodingSubmission.find({ examId: { $in: allExamIds } }).distinct("_id");
      if (subIds.length) await CodingSubmissionResult.deleteMany({ submissionId: { $in: subIds } });
      await CodingSubmission.deleteMany({ examId: { $in: allExamIds } });
      await ExamViolation.deleteMany({ examId: { $in: allExamIds } });
      await CandidateCodingAttempt.deleteMany({ examId: { $in: allExamIds } });
      await CodingTestCase.deleteMany({ questionId: { $in: [q1Id, q2Id].filter(Boolean) } });
      await CodingQuestion.deleteMany({ examId: { $in: allExamIds } });
      await CodingExamSettings.deleteMany({ examId: { $in: allExamIds } });
      await CodingExam.deleteMany({ _id: { $in: allExamIds } });
    }
    await User.deleteMany({
      email: { $in: [ADMIN.email, ...CANDIDATES.map((c) => c.email)] },
    });
    await mongoose.disconnect();
  });

  it("verifies core non-coding Secure Exam Pro endpoint (/api/exam/all?summary=1) remains healthy", async () => {
    const coreRes = await api(`${BASE_URL}/api/exam/all?summary=1`);
    assert.equal(coreRes.status, 200);
    assert.equal(coreRes.data.success, true);
    assert.equal(Array.isArray(coreRes.data.exams), true);
  });

  it("verifies Java execution sandbox strips sensitive host environment variables", async () => {
    const envProbeCode = `public class Main {
  public static void main(String[] args) {
    System.out.println("MONGO=" + (System.getenv("MONGO_URI") != null));
    System.out.println("JWT=" + (System.getenv("JWT_SECRET") != null));
  }
}`;
    const runRes = await api(`${CODING_API}/admin/run`, {
      method: "POST",
      token: adminToken,
      body: { language: "java", sourceCode: envProbeCode, stdin: "" },
    });
    assert.equal(runRes.status, 200);
    assert.equal(runRes.data.result.verdict, "OK");
    assert.match(runRes.data.result.stdout, /MONGO=false/);
    assert.match(runRes.data.result.stdout, /JWT=false/);
  });

  it("executes full 14-step corporate workflow + 6-candidate concurrent execution performance check", async () => {
    // 1. Admin creates examination
    const now = Date.now();
    const examRes = await api(`${CODING_API}/admin/exams`, {
      method: "POST",
      token: adminToken,
      body: {
        title: "Phase 10 Enterprise Production Assessment",
        examCode: `P10PROD_${RUN_ID}`,
        durationMinutes: 60,
        startTime: new Date(now - 60000).toISOString(),
        endTime: new Date(now + 60 * 60000).toISOString(),
        status: "published",
      },
    });
    assert.equal(examRes.status, 201);
    examId = examRes.data.exam._id;

    // Configure evaluation & security rules
    const cfgRes = await api(`${CODING_API}/admin/exams/${examId}/settings`, {
      method: "PUT",
      token: adminToken,
      body: {
        scoringMode: "partial_equal",
        submissionAggregation: "best",
        maxSubmissionsPerQuestion: 5,
        outputComparison: { mode: "standard" },
        thresholdAction: "flag_review",
        violationThreshold: 4,
      },
    });
    assert.equal(cfgRes.status, 200);

    // 2. Admin adds coding questions
    const q1Res = await api(`${CODING_API}/admin/exams/${examId}/questions`, {
      method: "POST",
      token: adminToken,
      body: {
        title: "Array Element Sum",
        problemStatement: "Read N followed by N integers; output their sum.",
        difficulty: "Easy",
        maxMarks: 10,
        timeLimitMs: 1500,
        allowedLanguages: ["java"],
      },
    });
    assert.equal(q1Res.status, 201);
    q1Id = q1Res.data.question._id;

    const q2Res = await api(`${CODING_API}/admin/exams/${examId}/questions`, {
      method: "POST",
      token: adminToken,
      body: {
        title: "Reverse Text",
        problemStatement: "Read a token and print its reverse.",
        difficulty: "Easy",
        maxMarks: 10,
        timeLimitMs: 1500,
        allowedLanguages: ["java"],
      },
    });
    assert.equal(q2Res.status, 201);
    q2Id = q2Res.data.question._id;

    // 3. Admin configures sample + hidden test cases (including large input case)
    const largeArr = Array.from({ length: 500 }, (_, i) => i + 1).join(" ");
    const largeSum = String((500 * 501) / 2);

    await api(`${CODING_API}/admin/questions/${q1Id}/test-cases/sample`, {
      method: "POST",
      token: adminToken,
      body: {
        testCases: [
          { input: "3\n1 2 3", expectedOutput: "6", weightage: 1 },
          { input: "4\n10 20 30 40", expectedOutput: "100", weightage: 1 },
        ],
      },
    });
    await api(`${CODING_API}/admin/questions/${q1Id}/test-cases/hidden`, {
      method: "POST",
      token: adminToken,
      body: {
        testCases: [
          { input: "2\n-5 5", expectedOutput: "0", weightage: 1 },
          { input: `500\n${largeArr}`, expectedOutput: largeSum, weightage: 1 },
        ],
      },
    });
    await api(`${CODING_API}/admin/questions/${q2Id}/test-cases/sample`, {
      method: "POST",
      token: adminToken,
      body: { input: "hello", expectedOutput: "olleh", weightage: 1 },
    });

    // 4. Admin assigns batch/candidates
    const assignRes = await api(`${CODING_API}/admin/exams/${examId}/assign`, {
      method: "POST",
      token: adminToken,
      body: {
        registerIds: CANDIDATES.map((c) => c.registerId),
        batches: ["PROD-BATCH-A"],
      },
    });
    assert.equal(assignRes.status, 200);

    // 5-6. All 6 candidates start exam concurrently
    const starts = await Promise.all(
      candidateTokens.map((tok, i) =>
        api(`${CODING_API}/candidate/exams/${examId}/start`, {
          method: "POST",
          token: tok,
          sessionId: `p10-sess-${i}`,
        })
      )
    );
    starts.forEach((s) => {
      assert.equal(s.status, 201);
      assert.ok(s.data.serverTime);
      assert.equal(s.elapsedMs < 5000, true);
    });
    const attemptIds = starts.map((s) => s.data.attempt._id);

    // 7. Candidate 0 loads questions & verifies hidden test cases are NOT exposed
    const qLoad = await api(`${CODING_API}/candidate/exams/${examId}/questions`, {
      token: candidateTokens[0],
      sessionId: "p10-sess-0",
    });
    assert.equal(qLoad.status, 200);
    const loadedQ1 = qLoad.data.questions.find((q) => q._id === q1Id);
    assert.equal(loadedQ1.sampleTestCases.length, 2);
    assert.equal(loadedQ1.sampleTestCases.some((tc) => tc.expectedOutput === largeSum), false);

    // 8-9. Candidate 0 runs code via compiler
    const q1Solution = `import java.util.*;
public class Main {
  public static void main(String[] args) {
    Scanner sc = new Scanner(System.in);
    int n = sc.nextInt();
    long sum = 0;
    for (int i = 0; i < n; i++) sum += sc.nextLong();
    System.out.println(sum);
  }
}`;
    const q2Solution = `import java.util.*;
public class Main {
  public static void main(String[] args) {
    Scanner sc = new Scanner(System.in);
    String s = sc.next();
    System.out.println(new StringBuilder(s).reverse().toString());
  }
}`;

    const runCheck = await api(`${CODING_API}/candidate/attempts/${attemptIds[0]}/run`, {
      method: "POST",
      token: candidateTokens[0],
      body: { questionId: q1Id, language: "java", sourceCode: q1Solution, stdin: "3\n1 2 3" },
    });
    assert.equal(runCheck.status, 200);
    assert.equal(runCheck.data.result.stdout.trim(), "6");

    // 9b. Verify submit is blocked until Admin inspects student & activates Submit access
    const blockedBeforeUnlock = await api(`${CODING_API}/candidate/attempts/${attemptIds[0]}/submissions`, {
      method: "POST",
      token: candidateTokens[0],
      body: { questionId: q1Id, language: "java", sourceCode: q1Solution, submissionType: "submit" },
    });
    assert.equal(blockedBeforeUnlock.status, 403);

    // Admin activates Submit access in bulk for all 6 selected candidates
    const bulkUnlock = await api(`${CODING_API}/admin/exams/${examId}/bulk-submit-access`, {
      method: "POST",
      token: adminToken,
      body: { attemptIds, action: "unlock_submit" },
    });
    assert.equal(bulkUnlock.status, 200);
    assert.equal(bulkUnlock.data.modifiedCount, 6);
    assert.equal(bulkUnlock.data.submitUnlocked, true);

    // 10-11. Performance & Concurrency: all 6 candidates submit Q1 in parallel!
    // Candidates 0..4 submit valid solution; Candidate 5 submits syntax error (CE)
    const concurrentSubmits = await Promise.all(
      attemptIds.map((attId, idx) =>
        api(`${CODING_API}/candidate/attempts/${attId}/submissions`, {
          method: "POST",
          token: candidateTokens[idx],
          body: {
            questionId: q1Id,
            language: "java",
            sourceCode: idx === 5 ? "public class Main { invalid" : q1Solution,
            submissionType: "submit",
          },
        })
      )
    );

    concurrentSubmits.forEach((res) => {
      assert.equal(res.status, 201);
      // Candidates see only "Submitted" status without marks or test-case pass/fail scores
      assert.equal(res.data.scoresHidden, true);
      assert.equal(res.data.submission.verdict, "SAVED");
      assert.equal(res.data.submission.scoreAwarded, null);
      assert.deepEqual(res.data.results, []);
    });

    // 11b. Verify submission retry idempotency: retrying Q2 with same clientSubmissionId returns same submission without duplicating
    const retryKey = `retry_${RUN_ID}_q2`;
    const firstSubmit = await api(`${CODING_API}/candidate/attempts/${attemptIds[1]}/submissions`, {
      method: "POST",
      token: candidateTokens[1],
      body: {
        questionId: q2Id,
        language: "java",
        sourceCode: q2Solution,
        submissionType: "submit",
        clientSubmissionId: retryKey,
      },
    });
    assert.equal(firstSubmit.status, 201);
    const secondRetry = await api(`${CODING_API}/candidate/attempts/${attemptIds[1]}/submissions`, {
      method: "POST",
      token: candidateTokens[1],
      body: {
        questionId: q2Id,
        language: "java",
        sourceCode: q2Solution,
        submissionType: "submit",
        clientSubmissionId: retryKey,
      },
    });
    assert.equal(secondRetry.status, 200);
    assert.equal(secondRetry.data.duplicateRetry, true);
    assert.equal(secondRetry.data.submission._id, firstSubmit.data.submission._id);

    // Candidate 0 also solves Q2 and records a security event, then finishes exam (12-13)
    const q2Sub = await api(`${CODING_API}/candidate/attempts/${attemptIds[0]}/submissions`, {
      method: "POST",
      token: candidateTokens[0],
      body: { questionId: q2Id, language: "java", sourceCode: q2Solution, submissionType: "submit" },
    });
    assert.equal(q2Sub.status, 201);
    assert.equal(q2Sub.data.submission.verdict, "SAVED");

    await api(`${CODING_API}/candidate/attempts/${attemptIds[0]}/violations`, {
      method: "POST",
      token: candidateTokens[0],
      body: { violationType: "TAB_SWITCH", details: "Tab changed briefly", severity: "medium" },
    });

    const finRes = await api(`${CODING_API}/candidate/attempts/${attemptIds[0]}/finish`, {
      method: "POST",
      token: candidateTokens[0],
      sessionId: "p10-sess-0",
    });
    assert.equal(finRes.status, 200);
    assert.equal(finRes.data.attempt.status, "submitted");
    assert.equal(finRes.data.scoresHidden, true);
    assert.equal(finRes.data.attempt.totalScore, null);

    // 14. Admin re-runs candidate code against all test cases & inspects detailed report + CSV export
    const evalRes = await api(`${CODING_API}/admin/attempts/${attemptIds[0]}/evaluate`, {
      method: "POST",
      token: adminToken,
      body: {},
    });
    assert.equal(evalRes.status, 200);
    assert.equal(evalRes.data.summary.totalScore, 20);
    assert.equal(evalRes.data.summary.passedTestCases, 5);
    assert.equal(evalRes.data.summary.totalTestCases, 5);

    const overview = await api(`${CODING_API}/admin/reports/overview?examId=${examId}`, {
      token: adminToken,
    });
    assert.equal(overview.status, 200);
    assert.equal(overview.data.dashboardStats.totalCandidates, 6);
    assert.equal(overview.data.dashboardStats.totalSubmissions, 8);
    const cand0Row = overview.data.candidateResults.find((c) => c.attemptId === attemptIds[0]);
    assert.equal(cand0Row.passedTestCases, 5);
    assert.equal(cand0Row.failedTestCases, 0);

    const detail = await api(`${CODING_API}/admin/reports/attempts/${attemptIds[0]}`, {
      token: adminToken,
    });
    assert.equal(detail.status, 200);
    assert.equal(detail.data.attempt.totalScore, 20);
    assert.equal(detail.data.attempt.percentage, 100);
    assert.equal(detail.data.attempt.passedTestCases, 5);
    assert.equal(detail.data.questionReports[0].testCaseBreakdown.length, 4);
    assert.equal(detail.data.securityViolations.length, 1);

    const csv = await api(`${CODING_API}/admin/reports/export?examId=${examId}&reportType=candidates`, {
      token: adminToken,
    });
    assert.equal(csv.status, 200);
    assert.match(csv.text, /Phase10 Candidate 1/);
    assert.match(csv.text, /Test Cases Passed/);

    // 15. Verify Live Exam Monitor, Assignable Student Directory, and Proctor Actions
    const studDir = await api(`${CODING_API}/admin/students`, { token: adminToken });
    assert.equal(studDir.status, 200);
    assert.equal(Array.isArray(studDir.data.students), true);

    // Ensure an active candidate heartbeat is fresh even under heavy parallel DB test runs
    const hbRes = await api(`${CODING_API}/candidate/attempts/${attemptIds[1]}/heartbeat`, {
      token: candidateTokens[1],
    });
    assert.equal(hbRes.status, 200);

    const liveMon = await api(`${CODING_API}/admin/exams/${examId}/live-monitor`, {
      token: adminToken,
    });
    assert.equal(liveMon.status, 200);
    assert.equal(liveMon.data.summary.totalTracked, 6);
    assert.equal(liveMon.data.summary.submittedCount, 1);
    assert.equal(liveMon.data.summary.activeNowCount >= 1, true);

    // Proctor forces submit for Candidate 2 (index 1) live
    const forceRes = await api(`${CODING_API}/admin/attempts/${attemptIds[1]}/proctor-action`, {
      method: "POST",
      token: adminToken,
      body: { action: "force_submit" },
    });
    assert.equal(forceRes.status, 200);
    assert.equal(forceRes.data.attempt.status, "submitted");
    assert.equal(forceRes.data.attempt.totalScore, 20);

    // 16. Admin grants single reattempt for Candidate 2 and bulk reattempt for Candidates 3 & 4
    const reattemptSingle = await api(`${CODING_API}/admin/attempts/${attemptIds[1]}/proctor-action`, {
      method: "POST",
      token: adminToken,
      body: { action: "allow_reattempt" },
    });
    assert.equal(reattemptSingle.status, 200);
    assert.equal(reattemptSingle.data.attempt.reattemptGranted, true);

    const cand2Restart = await api(`${CODING_API}/candidate/exams/${examId}/start`, {
      method: "POST",
      token: candidateTokens[1],
      sessionId: "p10-reattempt-1",
    });
    assert.equal(cand2Restart.status, 201);
    assert.equal(cand2Restart.data.attempt.status, "in_progress");
    assert.notEqual(cand2Restart.data.attempt._id, attemptIds[1]);

    const bulkReattempt = await api(`${CODING_API}/admin/attempts/bulk-reattempt`, {
      method: "POST",
      token: adminToken,
      body: { attemptIds: [attemptIds[2], attemptIds[3]] },
    });
    assert.equal(bulkReattempt.status, 200);
    assert.equal(bulkReattempt.data.deletedCount, 2);

    // 17. Coding Score Release Gate -> Student Portal Reports + Mail Validation
    const beforeReleaseRep = await api(
      `${BASE_URL}/api/exam/student-reports/${encodeURIComponent(CANDIDATES[0].email)}`,
      { token: candidateTokens[0] }
    );
    assert.equal(beforeReleaseRep.status, 200);
    const unreleasedEntry = (beforeReleaseRep.data.reports || []).find(
      (r) => String(r.examId) === String(examId)
    );
    assert.ok(unreleasedEntry);
    assert.equal(unreleasedEntry.isResultReleased, false);
    assert.equal(unreleasedEntry.score, null);

    const releaseRes = await api(`${CODING_API}/admin/exams/${examId}/release-results`, {
      method: "POST",
      token: adminToken,
      body: { isResultReleased: true },
    });
    assert.equal(releaseRes.status, 200);
    assert.equal(releaseRes.data.isResultReleased, true);

    const afterReleaseRep = await api(
      `${BASE_URL}/api/exam/student-reports/${encodeURIComponent(CANDIDATES[0].email)}`,
      { token: candidateTokens[0] }
    );
    assert.equal(afterReleaseRep.status, 200);
    const releasedEntry = (afterReleaseRep.data.reports || []).find(
      (r) => String(r.examId) === String(examId)
    );
    assert.ok(releasedEntry);
    assert.equal(releasedEntry.isResultReleased, true);
    assert.equal(releasedEntry.assessmentType, "online_coding");
    assert.equal(releasedEntry.score, 20);
    assert.ok(Array.isArray(releasedEntry.questionAnalysis) && releasedEntry.questionAnalysis.length >= 1);

    const overviewAfterRelease = await api(`${CODING_API}/admin/reports/overview?examId=${examId}`, {
      token: adminToken,
    });
    assert.equal(overviewAfterRelease.status, 200);
    const examOption = (overviewAfterRelease.data.filterOptions?.exams || []).find(
      (e) => String(e._id) === String(examId)
    );
    assert.equal(examOption?.isResultReleased, true);
    const candRow0 = (overviewAfterRelease.data.candidateResults || []).find(
      (c) => String(c.attemptId) === String(attemptIds[0])
    );
    assert.equal(candRow0?.isEmailed, false);

    // Non-deliverable .local candidate address cleanly returns 400 validation error
    const mailRejectRes = await api(`${CODING_API}/admin/attempts/${attemptIds[0]}/send-email`, {
      method: "POST",
      token: adminToken,
    });
    assert.equal(mailRejectRes.status, 400);
  });

  it("imports LeetCode images & class Solution Java template (Same Tree) and executes LeetCode Solution code directly", async () => {
    const imp = await api(`${CODING_API}/admin/questions/import-leetcode`, {
      method: "POST",
      token: adminToken,
      body: { url: "https://leetcode.com/problems/same-tree/description/" },
    });
    assert.equal(imp.status, 200);
    const d = imp.data.imported;
    assert.equal(d.title, "Same Tree");
    assert.match(d.starterTemplates?.java || "", /class Solution/);
    assert.match(d.starterTemplates?.java || "", /isSameTree\(TreeNode p, TreeNode q\)/);
    assert.equal(d.leetcodeMeta?.methodName, "isSameTree");
    assert.equal(d.examples.filter((ex) => ex.imageUrl && ex.imageUrl.includes("assets.leetcode.com")).length, 3);
    assert.equal(d.sampleTestCases.length, 3);

    // Execute exact LeetCode class Solution Java implementation with TreeNode inputs
    const sameTreeSolution = `class Solution {
    public boolean isSameTree(TreeNode p, TreeNode q) {
        if (p == null && q == null) return true;
        if (p == null || q == null || p.val != q.val) return false;
        return isSameTree(p.left, q.left) && isSameTree(p.right, q.right);
    }
}`;
    const runTrue = await api(`${CODING_API}/admin/run`, {
      method: "POST",
      token: adminToken,
      body: {
        language: "java",
        sourceCode: sameTreeSolution,
        stdin: "[1,2,3]\n[1,2,3]",
        leetcodeMeta: d.leetcodeMeta,
      },
    });
    assert.equal(runTrue.status, 200);
    assert.equal(runTrue.data.result.verdict, "OK");
    assert.equal(runTrue.data.result.stdout.trim(), "true");

    const runFalse = await api(`${CODING_API}/admin/run`, {
      method: "POST",
      token: adminToken,
      body: {
        language: "java",
        sourceCode: sameTreeSolution,
        stdin: "p = [1,2], q = [1,null,2]",
        leetcodeMeta: d.leetcodeMeta,
      },
    });
    assert.equal(runFalse.status, 200);
    assert.equal(runFalse.data.result.verdict, "OK");
    assert.equal(runFalse.data.result.stdout.trim(), "false");
  });

  it("allows students to join coding exam by code and isolates Live Monitor to joined/attending students only", async () => {
    const now = Date.now();
    const joinCode = `CODE_${RUN_ID}`.toUpperCase();
    const cExRes = await api(`${CODING_API}/admin/exams`, {
      method: "POST",
      token: adminToken,
      body: {
        title: "Open Code Join Coding Test",
        examCode: joinCode,
        durationMinutes: 60,
        startTime: new Date(now - 60_000).toISOString(),
        endTime: new Date(now + 60 * 60_000).toISOString(),
        status: "published",
      },
    });
    assert.equal(cExRes.status, 201);
    codeExamId = cExRes.data.exam._id;

    // 1. Before any student joins, Live Monitor MUST show 0 students (not every student in DB)
    const emptyMon = await api(`${CODING_API}/admin/exams/${codeExamId}/live-monitor`, {
      token: adminToken,
    });
    assert.equal(emptyMon.status, 200);
    assert.equal(emptyMon.data.summary.totalTracked, 0);
    assert.equal(emptyMon.data.candidates.length, 0);

    // 2. Invalid code returns 404
    const badJoin = await api(`${CODING_API}/candidate/exams/join-by-code`, {
      method: "POST",
      token: candidateTokens[0],
      body: { examCode: "DOESNOTEXIST999" },
    });
    assert.equal(badJoin.status, 404);

    // 3. Student joins via Exam Code -> start attempt -> appears ONLY for that student in Live Monitor
    const okJoin = await api(`${CODING_API}/candidate/exams/join-by-code`, {
      method: "POST",
      token: candidateTokens[0],
      body: { examCode: joinCode },
    });
    assert.equal(okJoin.status, 200);
    assert.equal(okJoin.data.exam.examCode, joinCode);

    // Verify browser CORS preflight allows session & idempotency headers
    const preflight = await fetch(`${CODING_API}/candidate/exams/${codeExamId}/start`, {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:8080",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "authorization,x-exam-session-id,x-idempotency-key",
      },
    });
    assert.equal([200, 204].includes(preflight.status), true);
    const allowedHeaders = (preflight.headers.get("access-control-allow-headers") || "").toLowerCase();
    assert.equal(allowedHeaders.includes("x-exam-session-id"), true);
    assert.equal(allowedHeaders.includes("x-idempotency-key"), true);

    const startRes = await api(`${CODING_API}/candidate/exams/${codeExamId}/start`, {
      method: "POST",
      token: candidateTokens[0],
    });
    assert.equal([200, 201].includes(startRes.status), true);

    const afterMon = await api(`${CODING_API}/admin/exams/${codeExamId}/live-monitor`, {
      token: adminToken,
    });
    assert.equal(afterMon.status, 200);
    assert.equal(afterMon.data.summary.totalTracked, 1);
    assert.equal(afterMon.data.candidates.length, 1);
    assert.equal(afterMon.data.candidates[0].candidateEmail, CANDIDATES[0].email);

    // 4. Reject duplicate exam title across different exam codes (409)
    const dupTitleRes = await api(`${CODING_API}/admin/exams`, {
      method: "POST",
      token: adminToken,
      body: {
        title: "open code join coding test",
        examCode: `DUP_${RUN_ID}`.toUpperCase(),
        durationMinutes: 60,
        startTime: new Date(now - 60_000).toISOString(),
        endTime: new Date(now + 60 * 60_000).toISOString(),
      },
    });
    assert.equal(dupTitleRes.status, 409);

    // 5. Delete bank question and force-delete exam
    const delQRes = await api(`${CODING_API}/admin/questions`, {
      method: "POST",
      token: adminToken,
      body: {
        title: `Temp Delete Q ${RUN_ID}`,
        difficulty: "Easy",
        problemStatement: "Print 1",
        maxMarks: 10,
      },
    });
    assert.equal(delQRes.status, 201);
    const delQId = delQRes.data.question._id;
    const delOkQ = await api(`${CODING_API}/admin/questions/${delQId}`, {
      method: "DELETE",
      token: adminToken,
    });
    assert.equal(delOkQ.status, 200);

    // Verify admin can test-attend their own exam and reset their test attempt
    const adminJoinTest = await api(`${CODING_API}/candidate/exams/join-by-code`, {
      method: "POST",
      token: adminToken,
      body: { examCode: joinCode },
    });
    assert.equal(adminJoinTest.status, 200);
    const adminStartTest = await api(`${CODING_API}/candidate/exams/${codeExamId}/start`, {
      method: "POST",
      token: adminToken,
    });
    assert.equal([200, 201].includes(adminStartTest.status), true);
    const adminResetRes = await api(`${CODING_API}/admin/exams/${codeExamId}/reset-test-attempt`, {
      method: "POST",
      token: adminToken,
    });
    assert.equal(adminResetRes.status, 200);
    assert.equal(adminResetRes.data.deletedCount >= 1, true);

    const forceDelExam = await api(`${CODING_API}/admin/exams/${codeExamId}?force=true`, {
      method: "DELETE",
      token: adminToken,
    });
    assert.equal(forceDelExam.status, 200);
    codeExamId = null;
  });
});
