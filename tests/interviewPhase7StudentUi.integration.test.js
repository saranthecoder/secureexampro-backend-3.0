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
const RUN_ID = `ui7_${Date.now().toString(36)}`;

const EXAMINER = {
  name: "UI7 Examiner",
  email: `ui7_ex_${RUN_ID}@test.local`,
  password: "ExaminerPassword@123",
  role: "examiner",
};

const STUDENT = {
  name: "UI7 Student",
  email: `ui7_st_${RUN_ID}@test.local`,
  registerId: `UI7REG_${RUN_ID}`.toUpperCase(),
  rollNumber: `UI7REG_${RUN_ID}`.toUpperCase(),
  pin: "123456",
  role: "student",
};

describe("Phase 7 — Student Interface Backend Enforcement & Dashboard Enrichment", () => {
  let examinerToken;
  let studentToken;
  let q1Id;
  let q2Id;
  let templateId;
  let sessionId;
  const interviewCode = `UI7_${RUN_ID}`.toUpperCase();
  const tabId = `tab_${RUN_ID}`;

  before(async () => {
    await connectDB();
    await User.create([EXAMINER, STUDENT]);

    const exRes = await fetch(AUTH_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: EXAMINER.email, password: EXAMINER.password }),
    });
    examinerToken = (await exRes.json()).token;

    const stRes = await fetch(AUTH_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ registerId: STUDENT.registerId, pin: STUDENT.pin }),
    });
    studentToken = (await stRes.json()).token;

    const q1 = await fetch(`${BASE_URL}/admin/questions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${examinerToken}` },
      body: JSON.stringify({
        title: `React Hooks ${RUN_ID}`,
        questionDescription: "Explain useEffect cleanup functions in ReactJS.",
        category: "ReactJS",
        difficulty: "Medium",
        maxMarks: 10,
        expectedAnswerDurationSeconds: 90,
        rubric: {
          referenceAnswer: "The cleanup function returned by useEffect runs before unmount or re-execution to cancel timers and listeners.",
          keyConcepts: [{ concept: "Cleanup before unmount", weight: 5, required: true }],
        },
      }),
    });
    q1Id = (await q1.json()).question._id;

    const q2 = await fetch(`${BASE_URL}/admin/questions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${examinerToken}` },
      body: JSON.stringify({
        title: `Closures JS ${RUN_ID}`,
        questionDescription: "What is a lexical closure in JavaScript?",
        category: "JavaScript",
        difficulty: "Easy",
        maxMarks: 10,
        expectedAnswerDurationSeconds: 90,
        rubric: {
          referenceAnswer: "A closure retains access to its outer lexical scope even after the outer function finishes.",
          keyConcepts: [{ concept: "Lexical scope retention", weight: 5, required: true }],
        },
      }),
    });
    q2Id = (await q2.json()).question._id;

    const tpl = await fetch(`${BASE_URL}/admin/templates`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${examinerToken}` },
      body: JSON.stringify({
        title: `Frontend Voice Screen ${RUN_ID}`,
        interviewCode,
        category: "ReactJS",
        totalDurationMinutes: 15,
        numberOfQuestions: 2,
        difficultyLevel: "Medium",
        allowedLanguage: "English",
        allowQuestionSkip: false,
        totalMarks: 20,
        passingMarks: 10,
        questionSequence: [
          { questionId: q1Id, order: 1 },
          { questionId: q2Id, order: 2 },
        ],
      }),
    });
    templateId = (await tpl.json()).template._id;

    await fetch(`${BASE_URL}/admin/templates/${templateId}/assign`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${examinerToken}` },
      body: JSON.stringify({
        assignedCandidates: [STUDENT.email],
        allowedAttempts: 1,
        isEnabled: true,
      }),
    });
  });

  after(async () => {
    if (sessionId) {
      await Promise.all([
        InterviewReport.deleteMany({ sessionId }),
        InterviewEvaluation.deleteMany({ sessionId }),
        InterviewResponse.deleteMany({ sessionId }),
        InterviewSession.deleteMany({ _id: sessionId }),
      ]);
    }
    if (templateId) await InterviewTemplate.deleteMany({ _id: templateId });
    const qIds = [q1Id, q2Id].filter(Boolean);
    if (qIds.length > 0) {
      await InterviewAnswerRubric.deleteMany({ questionId: { $in: qIds } });
      await InterviewQuestion.deleteMany({ _id: { $in: qIds } });
    }
    await User.deleteMany({ email: { $in: [EXAMINER.email, STUDENT.email] } });
    await mongoose.disconnect();
  });

  it("enriches student dashboard interviews with status & reports and enforces allowQuestionSkip=false", async () => {
    // 1. Before starting: completionStatus === "not_started"
    const dashBefore = await fetch(`${BASE_URL}/candidate/interviews`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    assert.equal(dashBefore.status, 200);
    const dashBeforeJson = await dashBefore.json();
    const card1 = dashBeforeJson.interviews.find((i) => i._id === templateId);
    assert.ok(card1);
    assert.equal(card1.completionStatus, "not_started");
    assert.equal(card1.allowQuestionSkip, false);
    assert.equal(card1.availabilityStatus, "available");

    // 2. Start -> in_progress & block skipping while allowQuestionSkip=false
    const startRes = await fetch(`${BASE_URL}/candidate/interviews/${templateId}/start`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${studentToken}`,
        "x-exam-session-id": tabId,
      },
    });
    sessionId = (await startRes.json()).sessionId;

    await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/turn`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${studentToken}`, "x-exam-session-id": tabId },
      body: JSON.stringify({ action: "begin_questions" }),
    });

    const dashDuring = await fetch(`${BASE_URL}/candidate/interviews`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    const duringCard = (await dashDuring.json()).interviews.find((i) => i._id === templateId);
    assert.equal(duringCard.completionStatus, "in_progress");

    const skipTry = await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/responses`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${studentToken}`,
        "x-exam-session-id": tabId,
        "x-idempotency-key": `skip_try_${RUN_ID}`,
      },
      body: JSON.stringify({ transcript: "", allowSkipIfEmpty: true }),
    });
    assert.equal(skipTry.status, 403);

    // 3. Complete both questions -> completionStatus === "completed" + latestReport populated
    await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/responses`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${studentToken}`,
        "x-exam-session-id": tabId,
        "x-idempotency-key": `ui7_q1_${RUN_ID}`,
      },
      body: JSON.stringify({
        transcript: "The cleanup function in useEffect runs before the component unmounts to clear timers and event listeners.",
      }),
    });

    await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/responses`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${studentToken}`,
        "x-exam-session-id": tabId,
        "x-idempotency-key": `ui7_q2_${RUN_ID}`,
      },
      body: JSON.stringify({
        transcript: "A lexical closure lets an inner function retain access to variables in its outer lexical scope even after the outer function returns.",
      }),
    });

    const dashAfter = await fetch(`${BASE_URL}/candidate/interviews`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    const afterCard = (await dashAfter.json()).interviews.find((i) => i._id === templateId);
    assert.equal(afterCard.completionStatus, "completed");
    assert.ok(afterCard.latestReport);
    assert.ok(afterCard.latestReport.totalScore > 0);

    const reportsList = await fetch(`${BASE_URL}/candidate/reports`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    const reportsJson = await reportsList.json();
    const myRep = reportsJson.reports.find((r) => r.sessionId === sessionId);
    assert.ok(myRep);
    assert.equal(myRep.interviewTitle, `Frontend Voice Screen ${RUN_ID}`);
  });
});
