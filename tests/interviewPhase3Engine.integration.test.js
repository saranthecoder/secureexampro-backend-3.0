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
const RUN_ID = `iv3_${Date.now().toString(36)}`;

const EXAMINER = {
  name: "Engine Examiner",
  email: `eng_ex_${RUN_ID}@test.local`,
  password: "ExaminerPassword@123",
  role: "examiner",
};

const STUDENT = {
  name: "Saran Candidate",
  email: `eng_st_${RUN_ID}@test.local`,
  registerId: `ENGREG_${RUN_ID}`.toUpperCase(),
  rollNumber: `ENGREG_${RUN_ID}`.toUpperCase(),
  pin: "123456",
  role: "student",
};

async function api(path, { method = "GET", token = null, body = null, headers = {} } = {}) {
  const reqHeaders = { "Content-Type": "application/json", ...headers };
  if (token) reqHeaders.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: reqHeaders,
    ...(body !== null ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json();
  return { status: res.status, data: json };
}

describe("Phase 3 — AI Interviewer Conversation Engine Integration Tests", () => {
  let examinerToken;
  let studentToken;
  let q1Id;
  let q2Id;
  let templateId;
  let sessionId;
  const interviewCode = `ENG_${RUN_ID}`.toUpperCase();
  const tabSessionId = `tab_${RUN_ID}`;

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

    const q1 = await api("/admin/questions", {
      method: "POST",
      token: examinerToken,
      body: {
        title: `OOP Principles ${RUN_ID}`,
        questionDescription: "Can you explain the four main principles of Object-Oriented Programming?",
        category: "Object-Oriented Programming",
        difficulty: "Medium",
        maxMarks: 10,
        expectedAnswerDurationSeconds: 120,
        followUpQuestion: {
          enabled: true,
          prompt: "How does polymorphism differ between method overloading and method overriding?",
          triggerCondition: "always",
        },
        rubric: {
          referenceAnswer:
            "OOP is organized around objects and classes with four principles: encapsulation, inheritance, polymorphism, and abstraction.",
          expectedKeywords: ["encapsulation", "inheritance", "polymorphism", "abstraction"],
          keyConcepts: [
            { concept: "Encapsulation", description: "Data hiding with private fields", weight: 3, required: true },
            { concept: "Inheritance", description: "Reusing superclass attributes and methods", weight: 3, required: true },
            { concept: "Polymorphism", description: "Multiple forms via overloading and overriding", weight: 3, required: true },
            { concept: "Abstraction", description: "Exposing essential interfaces while hiding details", weight: 3, required: true },
          ],
        },
      },
    });
    q1Id = q1.data.question._id;

    const q2 = await api("/admin/questions", {
      method: "POST",
      token: examinerToken,
      body: {
        title: `Java Exception Hierarchy ${RUN_ID}`,
        questionDescription: "Explain the difference between checked and unchecked exceptions in Java.",
        category: "Exception Handling",
        difficulty: "Easy",
        maxMarks: 10,
        expectedAnswerDurationSeconds: 90,
        followUpQuestion: { enabled: false, prompt: "" },
        rubric: {
          referenceAnswer:
            "Checked exceptions are verified at compile time and must be handled or declared, while unchecked exceptions extend RuntimeException and occur at runtime.",
          expectedKeywords: ["checked", "unchecked", "RuntimeException", "compile time"],
          keyConcepts: [
            { concept: "Compile-time checking", description: "Checked exceptions verified by javac", weight: 4, required: true },
            { concept: "RuntimeException", description: "Base class for unchecked exceptions", weight: 4, required: true },
          ],
        },
      },
    });
    q2Id = q2.data.question._id;

    const tpl = await api("/admin/templates", {
      method: "POST",
      token: examinerToken,
      body: {
        title: `Java Engine Verification ${RUN_ID}`,
        interviewCode,
        description: "End-to-end conversation state verification",
        category: "Object-Oriented Programming",
        totalDurationMinutes: 20,
        numberOfQuestions: 2,
        difficultyLevel: "Medium",
        allowedLanguage: "English",
        totalMarks: 20,
        passingMarks: 10,
        sequenceMode: "fixed",
        allowFollowUpQuestions: true,
        isResultReleased: true,
        maxAnswerDurationSeconds: 120,
        instructions: "Answer clearly after each prompt.",
        questionSequence: [
          { questionId: q1Id, order: 1, enableFollowUp: true },
          { questionId: q2Id, order: 2, enableFollowUp: false },
        ],
      },
    });
    templateId = tpl.data.template._id;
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

  it("executes full 11-state interview lifecycle, guards STUDENT_SPEAKING, handles idempotency & recovery, and builds report", async () => {
    // 1. Join by code & read instructions (NOT_STARTED)
    const joinRes = await api("/candidate/interviews/join-by-code", {
      method: "POST",
      token: studentToken,
      body: { interviewCode },
    });
    assert.equal(joinRes.status, 200);
    assert.equal(joinRes.data.conversationState, "NOT_STARTED");
    assert.equal(joinRes.data.eligible, true);

    // 2. Start interview -> INITIALIZING -> INTERVIEWER_SPEAKING (greeting)
    const startRes = await api(`/candidate/interviews/${templateId}/start`, {
      method: "POST",
      token: studentToken,
      headers: { "x-exam-session-id": tabSessionId },
    });
    assert.equal(startRes.status, 200);
    sessionId = startRes.data.sessionId;
    assert.equal(startRes.data.conversationState, "INTERVIEWER_SPEAKING");
    assert.equal(startRes.data.currentSubTurn, "greeting");
    assert.ok(startRes.data.lastInterviewerMessage.text.includes("Welcome to your"));

    // 3. Begin Question 1
    const q1Prompt = await api(`/candidate/sessions/${sessionId}/turn`, {
      method: "POST",
      token: studentToken,
      headers: { "x-exam-session-id": tabSessionId },
      body: { action: "begin_questions" },
    });
    assert.equal(q1Prompt.status, 200);
    assert.equal(q1Prompt.data.currentQuestionIndex, 0);
    assert.equal(q1Prompt.data.currentSubTurn, "main_question");
    assert.ok(q1Prompt.data.lastInterviewerMessage.text.includes("four main principles"));

    // 4. Question delivered -> WAITING_FOR_STUDENT -> Silence nudge -> STUDENT_SPEAKING
    const waitRes = await api(`/candidate/sessions/${sessionId}/turn`, {
      method: "POST",
      token: studentToken,
      headers: { "x-exam-session-id": tabSessionId },
      body: { action: "prompt_delivered" },
    });
    assert.equal(waitRes.data.conversationState, "WAITING_FOR_STUDENT");

    const nudgeRes = await api(`/candidate/sessions/${sessionId}/turn`, {
      method: "POST",
      token: studentToken,
      headers: { "x-exam-session-id": tabSessionId },
      body: { action: "nudge_silence" },
    });
    assert.equal(nudgeRes.data.lastInterviewerMessage.text, "Take your time. You can start when you are ready.");

    const speakRes = await api(`/candidate/sessions/${sessionId}/turn`, {
      method: "POST",
      token: studentToken,
      headers: { "x-exam-session-id": tabSessionId },
      body: { action: "start_speaking" },
    });
    assert.equal(speakRes.data.conversationState, "STUDENT_SPEAKING");

    // 5. Attempting to advance while STUDENT_SPEAKING MUST fail with 409
    const blockedAdvance = await api(`/candidate/sessions/${sessionId}/turn`, {
      method: "POST",
      token: studentToken,
      headers: { "x-exam-session-id": tabSessionId },
      body: { action: "advance_attempt_guard" },
    });
    assert.equal(blockedAdvance.status, 409);

    // 6. Too brief/unclear response triggers clarification on SAME question
    const unclearRes = await api(`/candidate/sessions/${sessionId}/responses`, {
      method: "POST",
      token: studentToken,
      headers: { "x-exam-session-id": tabSessionId, "x-idempotency-key": `clar_${RUN_ID}` },
      body: { transcript: "objects", sttSource: "text" },
    });
    assert.equal(unclearRes.status, 200);
    assert.equal(unclearRes.data.clarificationRequested, true);
    assert.equal(unclearRes.data.currentQuestionIndex, 0);
    assert.equal(unclearRes.data.lastInterviewerMessage.text, "Could you please explain that a little more?");

    // 7. Submit real Q1 answer -> triggers ONLY configured template follow-up prompt
    const idemKeyQ1 = `q1_${RUN_ID}`;
    const ans1Res = await api(`/candidate/sessions/${sessionId}/responses`, {
      method: "POST",
      token: studentToken,
      headers: { "x-exam-session-id": tabSessionId, "x-idempotency-key": idemKeyQ1 },
      body: {
        transcript:
          "Object-Oriented Programming uses classes and objects and relies on four pillars: encapsulation for hiding internal data with private fields, inheritance for reusing parent behaviors, polymorphism for overloading and overriding methods, and abstraction to expose clean interfaces.",
        audioDurationSeconds: 32,
        sttSource: "text",
      },
    });
    assert.equal(ans1Res.status, 200);
    assert.equal(ans1Res.data.followUpTriggered, true);
    assert.equal(ans1Res.data.currentQuestionIndex, 0);
    assert.equal(ans1Res.data.currentSubTurn, "follow_up");
    assert.ok(ans1Res.data.lastInterviewerMessage.text.includes("method overloading and method overriding"));

    // Duplicate retry with same idempotencyKey MUST deduplicate safely
    const dupRetryRes = await api(`/candidate/sessions/${sessionId}/responses`, {
      method: "POST",
      token: studentToken,
      headers: { "x-exam-session-id": tabSessionId, "x-idempotency-key": idemKeyQ1 },
      body: { transcript: "duplicate retry payload", sttSource: "text" },
    });
    assert.equal(dupRetryRes.status, 200);
    assert.equal(dupRetryRes.data.deduplicated, true);
    assert.equal(dupRetryRes.data.currentSubTurn, "follow_up");

    // 8. Simulate network interrupt & browser refresh recovery
    const interruptRes = await api(`/candidate/sessions/${sessionId}/turn`, {
      method: "POST",
      token: studentToken,
      headers: { "x-exam-session-id": tabSessionId },
      body: { action: "interrupt", reason: "Simulated network drop" },
    });
    assert.equal(interruptRes.data.conversationState, "INTERRUPTED");

    const recoverRes = await api(`/candidate/interviews/${templateId}/start`, {
      method: "POST",
      token: studentToken,
      headers: { "x-exam-session-id": tabSessionId },
    });
    assert.equal(recoverRes.status, 200);
    assert.equal(recoverRes.data.resumed, true);
    assert.equal(recoverRes.data.conversationState, "WAITING_FOR_STUDENT");
    assert.equal(recoverRes.data.currentQuestionIndex, 0);
    assert.equal(recoverRes.data.currentSubTurn, "follow_up");

    // 9. Answer follow-up -> automatically transitions to Question 2
    const fuAnsRes = await api(`/candidate/sessions/${sessionId}/responses`, {
      method: "POST",
      token: studentToken,
      headers: { "x-exam-session-id": tabSessionId, "x-idempotency-key": `fu1_${RUN_ID}` },
      body: {
        transcript:
          "Method overloading happens at compile time with different parameters in the same class, whereas method overriding happens at runtime when a subclass provides a specific implementation.",
        sttSource: "text",
      },
    });
    assert.equal(fuAnsRes.status, 200);
    assert.equal(fuAnsRes.data.currentQuestionIndex, 1);
    assert.equal(fuAnsRes.data.currentSubTurn, "main_question");
    assert.equal(fuAnsRes.data.conversationState, "INTERVIEWER_SPEAKING");

    // 10. Answer final Question 2 -> completes interview & generates final report
    const ans2Res = await api(`/candidate/sessions/${sessionId}/responses`, {
      method: "POST",
      token: studentToken,
      headers: { "x-exam-session-id": tabSessionId, "x-idempotency-key": `q2_${RUN_ID}` },
      body: {
        transcript:
          "Checked exceptions are enforced by the Java compiler at compile time so you must declare or catch them, whereas unchecked exceptions extend RuntimeException and are not checked at compile time.",
        sttSource: "text",
      },
    });
    assert.equal(ans2Res.status, 200);
    assert.equal(ans2Res.data.conversationState, "COMPLETED");
    assert.ok(ans2Res.data.report);
    assert.equal(ans2Res.data.report.questionsTotal, 2);
    assert.equal(ans2Res.data.report.questionsAnswered, 2);
    assert.ok(ans2Res.data.report.totalScore > 10);
    assert.equal(ans2Res.data.report.passed, true);
  });
});
