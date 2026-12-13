require("dotenv").config();
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const connectDB = require("../src/config/db");
const User = require("../src/models/User");
const InterviewQuestion = require("../src/models/interview/InterviewQuestion");
const InterviewAnswerRubric = require("../src/models/interview/InterviewAnswerRubric");
const InterviewTemplate = require("../src/models/interview/InterviewTemplate");
const InterviewSession = require("../src/models/interview/InterviewSession");
const InterviewResponse = require("../src/models/interview/InterviewResponse");
const InterviewEvaluation = require("../src/models/interview/InterviewEvaluation");
const InterviewReport = require("../src/models/interview/InterviewReport");

const AUTH_URL = "http://localhost:5001/api/coding/auth/token";
const BASE_URL = "http://localhost:5001/api/interview";
const RUN_ID = `rep8_${Date.now().toString(36)}`;

const EXAMINER_A = {
  name: "Phase8 Examiner A",
  email: `p8_ex_a_${RUN_ID}@test.local`,
  password: "ExaminerPassword@123",
  role: "examiner",
};

const EXAMINER_B = {
  name: "Phase8 Examiner B",
  email: `p8_ex_b_${RUN_ID}@test.local`,
  password: "ExaminerPassword@123",
  role: "examiner",
};

const STUDENT_A = {
  name: "Phase8 Student A",
  email: `p8_st_a_${RUN_ID}@test.local`,
  registerId: `P8REGA_${RUN_ID}`.toUpperCase(),
  rollNumber: `P8REGA_${RUN_ID}`.toUpperCase(),
  pin: "123456",
  role: "student",
};

const STUDENT_B = {
  name: "Phase8 Student B",
  email: `p8_st_b_${RUN_ID}@test.local`,
  registerId: `P8REGB_${RUN_ID}`.toUpperCase(),
  rollNumber: `P8REGB_${RUN_ID}`.toUpperCase(),
  pin: "123456",
  role: "student",
};

async function runCompleteCandidateAttempt({ token, templateId, tabId, answerQ1, answerQ2 }) {
  const startRes = await fetch(`${BASE_URL}/candidate/interviews/${templateId}/start`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "x-exam-session-id": tabId,
    },
    body: JSON.stringify({}),
  });
  assert.equal(startRes.status, 200);
  const startJson = await startRes.json();
  const sessionId = startJson.sessionId;

  await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/turn`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "x-exam-session-id": tabId,
    },
    body: JSON.stringify({ action: "begin_questions" }),
  });

  await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/turn`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "x-exam-session-id": tabId,
    },
    body: JSON.stringify({ action: "prompt_delivered" }),
  });

  const sub1 = await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/responses`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "x-exam-session-id": tabId,
    },
    body: JSON.stringify({
      transcript: answerQ1,
      idempotencyKey: `k1_${tabId}_${Date.now()}`,
      sttSource: "text",
      audioDurationSeconds: 22,
    }),
  });
  assert.equal(sub1.status, 200);

  await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/turn`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "x-exam-session-id": tabId,
    },
    body: JSON.stringify({ action: "prompt_delivered" }),
  });

  const sub2 = await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/responses`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "x-exam-session-id": tabId,
    },
    body: JSON.stringify({
      transcript: answerQ2,
      idempotencyKey: `k2_${tabId}_${Date.now()}`,
      sttSource: "text",
      audioDurationSeconds: 18,
    }),
  });
  assert.equal(sub2.status, 200);
  const finalJson = await sub2.json();
  assert.equal(finalJson.conversationState, "COMPLETED");
  return sessionId;
}

describe("Phase 8 — Final Student Performance Report & Admin Analytics", () => {
  let exAToken;
  let exBToken;
  let stAToken;
  let stBToken;
  let q1Id;
  let q2Id;
  let templateId;
  let sessionIdA;
  let sessionIdB;
  const interviewCode = `P8_${RUN_ID}`.toUpperCase();

  before(async () => {
    await connectDB();
    await User.create([EXAMINER_A, EXAMINER_B, STUDENT_A, STUDENT_B]);

    const getTok = async (payload) => {
      const r = await fetch(AUTH_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      return (await r.json()).token;
    };

    exAToken = await getTok({ email: EXAMINER_A.email, password: EXAMINER_A.password });
    exBToken = await getTok({ email: EXAMINER_B.email, password: EXAMINER_B.password });
    stAToken = await getTok({ registerId: STUDENT_A.registerId, pin: STUDENT_A.pin });
    stBToken = await getTok({ registerId: STUDENT_B.registerId, pin: STUDENT_B.pin });

    const q1 = await fetch(`${BASE_URL}/admin/questions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${exAToken}` },
      body: JSON.stringify({
        title: `OOP Polymorphism ${RUN_ID}`,
        questionDescription: "Explain compile-time and runtime polymorphism in Java.",
        category: "Object-Oriented Programming",
        difficulty: "Medium",
        maxMarks: 10,
        expectedAnswerDurationSeconds: 90,
        rubric: {
          referenceAnswer:
            "Compile-time polymorphism uses method overloading resolved by compiler signatures. Runtime polymorphism uses method overriding via inheritance and dynamic dispatch.",
          keyConcepts: [
            { concept: "Method Overloading", weight: 4, required: true },
            { concept: "Method Overriding", weight: 4, required: true },
            { concept: "Dynamic Dispatch", weight: 2, required: false },
          ],
          importantKeywords: ["overloading", "overriding", "dynamic dispatch", "inheritance"],
        },
      }),
    });
    q1Id = (await q1.json()).question._id;

    const q2 = await fetch(`${BASE_URL}/admin/questions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${exAToken}` },
      body: JSON.stringify({
        title: `SQL Indexing ${RUN_ID}`,
        questionDescription: "How do database indexes improve SELECT speed and what is the write tradeoff?",
        category: "SQL and MySQL",
        difficulty: "Medium",
        maxMarks: 10,
        expectedAnswerDurationSeconds: 90,
        rubric: {
          referenceAnswer:
            "Indexes use B-Tree structures to speed up SELECT lookups by avoiding full table scans, at the cost of extra disk storage and slower INSERT/UPDATE/DELETE maintenance.",
          keyConcepts: [
            { concept: "B-Tree Lookup", weight: 5, required: true },
            { concept: "Write Overhead Tradeoff", weight: 5, required: true },
          ],
          importantKeywords: ["b-tree", "table scan", "insert", "storage"],
        },
      }),
    });
    q2Id = (await q2.json()).question._id;

    const tplRes = await fetch(`${BASE_URL}/admin/templates`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${exAToken}` },
      body: JSON.stringify({
        title: `Phase8 Technical Interview ${RUN_ID}`,
        interviewCode,
        category: "Object-Oriented Programming",
        totalDurationMinutes: 20,
        numberOfQuestions: 2,
        totalMarks: 20,
        passingMarks: 10,
        allowedAttempts: 1,
        assignedCandidates: [STUDENT_A.email, STUDENT_B.email],
        questionSequence: [
          { questionId: q1Id, order: 1, marksOverride: 10 },
          { questionId: q2Id, order: 2, marksOverride: 10 },
        ],
      }),
    });
    assert.equal(tplRes.status, 201);
    templateId = (await tplRes.json()).template._id;
  });

  after(async () => {
    await Promise.all([
      InterviewReport.deleteMany({ templateId }),
      InterviewEvaluation.deleteMany({ templateId }),
      InterviewResponse.deleteMany({ templateId }),
      InterviewSession.deleteMany({ templateId }),
      InterviewTemplate.deleteMany({ _id: templateId }),
      InterviewAnswerRubric.deleteMany({ questionId: { $in: [q1Id, q2Id] } }),
      InterviewQuestion.deleteMany({ _id: { $in: [q1Id, q2Id] } }),
      User.deleteMany({
        email: { $in: [EXAMINER_A.email, EXAMINER_B.email, STUDENT_A.email, STUDENT_B.email] },
      }),
    ]);
    await mongoose.disconnect();
  });

  it("persists 5-axis report metrics, submitted answers, exports real PDF/CSV/XLSX, enforces RBAC, and compares candidates", async () => {
    // 1. Run strong attempt (Student A) & partial attempt (Student B)
    sessionIdA = await runCompleteCandidateAttempt({
      token: stAToken,
      templateId,
      tabId: `tabA_${RUN_ID}`,
      answerQ1:
        "Compile-time polymorphism in Java is achieved using method overloading where signatures differ. Runtime polymorphism uses method overriding with inheritance and dynamic method dispatch at runtime.",
      answerQ2:
        "A database index builds a B-Tree lookup structure so SELECT avoids full table scans. However, indexes add extra storage and write overhead on INSERT, UPDATE, and DELETE operations.",
    });

    sessionIdB = await runCompleteCandidateAttempt({
      token: stBToken,
      templateId,
      tabId: `tabB_${RUN_ID}`,
      answerQ1: "Polymorphism means a method can behave differently using overloading in Java.",
      answerQ2: "An index makes queries faster.",
    });

    // 2. Verify unreleased gating first, then template release, then persisted Student Report fields
    const preReleaseBlocked = await fetch(`${BASE_URL}/candidate/sessions/${sessionIdA}/report`, {
      headers: { Authorization: `Bearer ${stAToken}`, "x-exam-session-id": `tabA_${RUN_ID}` },
    });
    assert.equal(preReleaseBlocked.status, 403);

    const preReleaseListRes = await fetch(`${BASE_URL}/candidate/reports`, {
      headers: { Authorization: `Bearer ${stAToken}` },
    });
    assert.equal(preReleaseListRes.status, 200);
    const preReleaseListJson = await preReleaseListRes.json();
    const pendingRow = (preReleaseListJson.reports || []).find(
      (r) => String(r.sessionId) === String(sessionIdA)
    );
    assert.ok(pendingRow);
    assert.equal(pendingRow.isReleasedToCandidate, false);
    assert.equal(pendingRow.totalScore, null);

    const tplReleaseRes = await fetch(`${BASE_URL}/admin/templates/${templateId}/release-results`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${exAToken}` },
      body: JSON.stringify({ isResultReleased: true }),
    });
    assert.equal(tplReleaseRes.status, 200);
    const tplReleaseJson = await tplReleaseRes.json();
    assert.equal(tplReleaseJson.isResultReleased, true);

    const stARepRes = await fetch(`${BASE_URL}/candidate/sessions/${sessionIdA}/report`, {
      headers: { Authorization: `Bearer ${stAToken}`, "x-exam-session-id": `tabA_${RUN_ID}` },
    });
    assert.equal(stARepRes.status, 200);
    const { report: repA } = await stARepRes.json();

    assert.equal(repA.interviewTitle, `Phase8 Technical Interview ${RUN_ID}`);
    assert.equal(repA.questionsTotal, 2);
    assert.equal(repA.questionsAnswered, 2);
    assert.ok(repA.performanceAnalysis);
    assert.ok(repA.performanceAnalysis.technicalKnowledge > 0);
    assert.ok(repA.performanceAnalysis.communicationClarity > 0);
    assert.equal(repA.questionWiseResults.length, 2);
    assert.ok(repA.questionWiseResults[0].submittedAnswer.includes("overloading"));
    assert.ok(Array.isArray(repA.strengths));
    assert.ok(Array.isArray(repA.studyRecommendations));

    // 3. Student PDF Export verification (%PDF-1.4 header)
    const stPdfRes = await fetch(`${BASE_URL}/candidate/sessions/${sessionIdA}/report/pdf`, {
      headers: { Authorization: `Bearer ${stAToken}`, "x-exam-session-id": `tabA_${RUN_ID}` },
    });
    assert.equal(stPdfRes.status, 200);
    assert.equal(stPdfRes.headers.get("content-type"), "application/pdf");
    const pdfBytes = Buffer.from(await stPdfRes.arrayBuffer());
    assert.ok(pdfBytes.toString("utf8", 0, 8).startsWith("%PDF-1.4"));

    // 4. Security Isolation Checks: Student B cannot view/download Student A report; Examiner B forbidden
    const crossStRes = await fetch(`${BASE_URL}/candidate/sessions/${sessionIdA}/report`, {
      headers: { Authorization: `Bearer ${stBToken}`, "x-exam-session-id": `tabB_${RUN_ID}` },
    });
    assert.equal(crossStRes.status, 403);

    const crossExRes = await fetch(`${BASE_URL}/admin/reports/${sessionIdA}`, {
      headers: { Authorization: `Bearer ${exBToken}` },
    });
    assert.equal(crossExRes.status, 403);

    // 5. Release Toggle Guard
    const hideRes = await fetch(`${BASE_URL}/admin/reports/${sessionIdA}/release`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${exAToken}` },
      body: JSON.stringify({ isReleasedToCandidate: false }),
    });
    assert.equal(hideRes.status, 200);

    const blockedRes = await fetch(`${BASE_URL}/candidate/sessions/${sessionIdA}/report`, {
      headers: { Authorization: `Bearer ${stAToken}`, "x-exam-session-id": `tabA_${RUN_ID}` },
    });
    assert.equal(blockedRes.status, 403);

    await fetch(`${BASE_URL}/admin/reports/${sessionIdA}/release`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${exAToken}` },
      body: JSON.stringify({ isReleasedToCandidate: true }),
    });

    // 6. Admin Analytics Overview & Scoping
    const ovRes = await fetch(`${BASE_URL}/admin/analytics/overview?templateId=${templateId}`, {
      headers: { Authorization: `Bearer ${exAToken}` },
    });
    assert.equal(ovRes.status, 200);
    const ovJson = await ovRes.json();
    assert.equal(ovJson.summary.totalInterviewsConducted, 2);
    assert.equal(ovJson.summary.completedInterviews, 2);
    assert.equal(ovJson.summary.pendingInterviews, 0);
    assert.equal(ovJson.candidateReports.length, 2);
    assert.ok(ovJson.summary.highestScorePercentage > ovJson.summary.lowestScorePercentage);
    assert.ok(ovJson.topicPerformance.length >= 2);
    assert.equal(ovJson.questionAnalytics.length, 2);

    const tplMeta = (ovJson.templates || []).find((t) => String(t._id) === String(templateId));
    assert.equal(tplMeta?.isResultReleased, true);
    assert.equal(tplMeta?.totalReports, 2);
    assert.equal(tplMeta?.emailedCount, 0);
    assert.equal(ovJson.candidateReports[0].isEmailed, false);

    // Email dispatch cleanly validates deliverable vs synthetic .local test addresses
    const mailRejectRes = await fetch(`${BASE_URL}/admin/reports/${sessionIdA}/send-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${exAToken}` },
    });
    assert.equal(mailRejectRes.status, 400);

    // Examiner B sees 0 templates in overview (strict permission scoping)
    const exBOvRes = await fetch(`${BASE_URL}/admin/analytics/overview`, {
      headers: { Authorization: `Bearer ${exBToken}` },
    });
    assert.equal(exBOvRes.status, 200);
    const exBOvJson = await exBOvRes.json();
    assert.ok(!exBOvJson.candidateReports.some((r) => String(r.templateId) === String(templateId)));

    // 7. Candidate Comparison Matrix
    const cmpRes = await fetch(`${BASE_URL}/admin/analytics/compare?templateId=${templateId}`, {
      headers: { Authorization: `Bearer ${exAToken}` },
    });
    assert.equal(cmpRes.status, 200);
    const cmpJson = await cmpRes.json();
    assert.equal(cmpJson.questionsMeta.length, 2);
    assert.equal(cmpJson.candidates.length, 2);
    assert.ok(cmpJson.candidates[0].percentage >= cmpJson.candidates[1].percentage);

    // 8. Admin CSV & Excel Export
    const csvRes = await fetch(`${BASE_URL}/admin/analytics/export?templateId=${templateId}&format=csv`, {
      headers: { Authorization: `Bearer ${exAToken}` },
    });
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.ok(csvText.includes("Phase8 Student A"));
    assert.ok(csvText.includes("Phase8 Student B"));

    const xlsxRes = await fetch(`${BASE_URL}/admin/analytics/export?templateId=${templateId}&format=xlsx`, {
      headers: { Authorization: `Bearer ${exAToken}` },
    });
    assert.equal(xlsxRes.status, 200);
    const xlsxBuf = Buffer.from(await xlsxRes.arrayBuffer());
    assert.equal(xlsxBuf.toString("utf8", 0, 2), "PK");
  });
});
