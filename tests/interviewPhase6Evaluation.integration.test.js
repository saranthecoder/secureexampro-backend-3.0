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
const { computeSemanticRubricEvaluation } = require("../src/services/interview/interviewEvaluationEngine");

const AUTH_URL = "http://localhost:5001/api/coding/auth/token";
const BASE_URL = "http://localhost:5001/api/interview";
const RUN_ID = `eval6_${Date.now().toString(36)}`;

const EXAMINER = {
  name: "Evaluation Examiner",
  email: `ev_ex_${RUN_ID}@test.local`,
  password: "ExaminerPassword@123",
  role: "examiner",
};

const STUDENT = {
  name: "Evaluation Student",
  email: `ev_st_${RUN_ID}@test.local`,
  registerId: `EVREG_${RUN_ID}`.toUpperCase(),
  rollNumber: `EVREG_${RUN_ID}`.toUpperCase(),
  pin: "123456",
  role: "student",
};

describe("Phase 6 — AI Answer Evaluation Engine Integration Tests", () => {
  let examinerToken;
  let studentToken;
  let question1Id;
  let question2Id;
  let templateId;
  let sessionId;
  const interviewCode = `EVAL_${RUN_ID}`.toUpperCase();
  const tabId = `tab_${RUN_ID}`;

  const overloadingRubric = {
    referenceAnswer:
      "Method overloading in Java allows a class to define multiple methods with the same name but different parameter lists, resolved at compile time.",
    expectedKeywords: ["method overloading", "same name", "different parameters", "compile time", "example"],
    keyConcepts: [
      { concept: "Same Method Name Definition", description: "Multiple methods sharing one name inside a class", weight: 2, required: true },
      { concept: "Parameter Differences", description: "Different parameter count, types, or order", weight: 3, required: true },
      { concept: "Compile-time Resolution", description: "Static polymorphism resolved during compilation", weight: 2, required: false },
      { concept: "Valid Practical Example", description: "Example like add(int, int) vs add(double, double)", weight: 3, required: false },
    ],
    evaluationCriteria: {
      conceptualCorrectness: { weight: 30, guidance: "Definition of overloading." },
      technicalAccuracy: { weight: 30, guidance: "Parameter signature rules & compile-time binding." },
      explanationClarity: { weight: 20, guidance: "Structured explanation." },
      completeness: { weight: 20, guidance: "Covers parameter variance and concrete example." },
    },
    rubricVersion: 2,
  };

  const overloadingQuestion = {
    title: "Method Overloading in Java",
    questionDescription: "Explain method overloading in Java with an example.",
  };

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
        title: `Method Overloading ${RUN_ID}`,
        questionDescription: "Explain method overloading in Java with an example.",
        category: "Object-Oriented Programming",
        difficulty: "Medium",
        maxMarks: 10,
        expectedAnswerDurationSeconds: 120,
        rubric: overloadingRubric,
      }),
    });
    question1Id = (await q1.json()).question._id;

    const q2 = await fetch(`${BASE_URL}/admin/questions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${examinerToken}` },
      body: JSON.stringify({
        title: `Inheritance Types ${RUN_ID}`,
        questionDescription: "Explain single and multiple inheritance in Java through classes and interfaces.",
        category: "Object-Oriented Programming",
        difficulty: "Easy",
        maxMarks: 10,
        expectedAnswerDurationSeconds: 90,
        rubric: {
          referenceAnswer:
            "Java supports single inheritance via classes using extends and multiple inheritance of type through interfaces using implements.",
          expectedKeywords: ["extends", "implements", "interface", "single inheritance"],
          keyConcepts: [
            { concept: "Single Class Inheritance", description: "Class extends one superclass", weight: 4, required: true },
            { concept: "Multiple Inheritance via Interfaces", description: "Class implements multiple interfaces", weight: 4, required: true },
          ],
        },
      }),
    });
    question2Id = (await q2.json()).question._id;

    const tpl = await fetch(`${BASE_URL}/admin/templates`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${examinerToken}` },
      body: JSON.stringify({
        title: `Evaluation Verification ${RUN_ID}`,
        interviewCode,
        category: "Object-Oriented Programming",
        totalDurationMinutes: 20,
        numberOfQuestions: 2,
        difficultyLevel: "Medium",
        allowedLanguage: "English",
        totalMarks: 20,
        passingMarks: 12,
        isResultReleased: true,
        questionSequence: [
          { questionId: question1Id, order: 1, enableFollowUp: false },
          { questionId: question2Id, order: 2, enableFollowUp: false },
        ],
      }),
    });
    templateId = (await tpl.json()).template._id;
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
    const qIds = [question1Id, question2Id].filter(Boolean);
    if (qIds.length > 0) {
      await InterviewAnswerRubric.deleteMany({ questionId: { $in: qIds } });
      await InterviewQuestion.deleteMany({ _id: { $in: qIds } });
    }
    await User.deleteMany({ email: { $in: [EXAMINER.email, STUDENT.email] } });
    await mongoose.disconnect();
  });

  it("evaluates correct, partially correct, incorrect, keyword-spam, and alternative valid answers distinctly", () => {
    const allowedConcepts = new Set(overloadingRubric.keyConcepts.map((c) => c.concept));

    // 1. Correct detailed answer
    const correctEval = computeSemanticRubricEvaluation({
      question: overloadingQuestion,
      rubric: overloadingRubric,
      maxMarks: 10,
      transcript:
        "Method overloading in Java means defining multiple methods with the same name in a single class that have different parameter counts, types, or order. It is resolved at compile time. For example, having add(int a, int b) and add(double a, double b).",
    });
    assert.ok(correctEval.awardedMarks >= 7.5, `Expected high marks, got ${correctEval.awardedMarks}`);
    assert.equal(correctEval.incorrectStatements.length, 0);
    assert.equal(correctEval.rubricVersion, 2);

    // 2. Alternative valid answer using completely different wording
    const altValidEval = computeSemanticRubricEvaluation({
      question: overloadingQuestion,
      rubric: overloadingRubric,
      maxMarks: 10,
      transcript:
        "In Java, a programmer can declare several functions sharing an identical identifier inside one type as long as their input argument signatures vary in number or data type. The compiler binds the matching version statically during compilation, for instance suppose print(int x) and print(String s).",
    });
    assert.ok(
      altValidEval.awardedMarks >= 6.8,
      `Alternative phrasing should score strongly, got ${altValidEval.awardedMarks}`
    );
    assert.ok(
      ["correct", "alternative_valid"].includes(altValidEval.technicalCorrectnessStatus),
      `Expected alternative_valid/correct, got ${altValidEval.technicalCorrectnessStatus}`
    );

    // 3. Partially correct answer -> partial marks, constructive feedback, no invented concepts
    const partialEval = computeSemanticRubricEvaluation({
      question: overloadingQuestion,
      rubric: overloadingRubric,
      maxMarks: 10,
      transcript:
        "Method overloading allows writing two functions with the same name inside one class when they accept different parameter lists.",
    });
    assert.ok(partialEval.awardedMarks > 2 && partialEval.awardedMarks < 9.5, `Expected partial score, got ${partialEval.awardedMarks}`);
    for (const mc of partialEval.missingConcepts) {
      assert.ok(allowedConcepts.has(mc), `Engine must never invent concept outside rubric: ${mc}`);
    }
    assert.ok(partialEval.constructiveFeedback.length > 10);

    // 4. Incorrect answer (runtime binding + return type only misconception)
    const incorrectEval = computeSemanticRubricEvaluation({
      question: overloadingQuestion,
      rubric: overloadingRubric,
      maxMarks: 10,
      transcript:
        "Method overloading happens at runtime using dynamic binding and works by only changing the return type while keeping the same parameter list.",
    });
    assert.equal(incorrectEval.technicalCorrectnessStatus, "incorrect");
    assert.ok(incorrectEval.incorrectStatements.length >= 1);
    assert.ok(incorrectEval.awardedMarks < 4.5, `Incorrect answer scored too high: ${incorrectEval.awardedMarks}`);

    // 5. Anti-keyword-stuffing guard
    const keywordDumpEval = computeSemanticRubricEvaluation({
      question: overloadingQuestion,
      rubric: overloadingRubric,
      maxMarks: 10,
      transcript: "method overloading, same name, different parameters, compile time, example",
    });
    assert.equal(keywordDumpEval.technicalCorrectnessStatus, "vague");
    assert.equal(keywordDumpEval.needsHumanReview, true);
    assert.ok(keywordDumpEval.awardedMarks <= 2.5, `Keyword dump scored too high: ${keywordDumpEval.awardedMarks}`);
  });

  it("ignores client-injected marks, maintains sum-consistent totalScore, and lets examiner calibrate flagged score", async () => {
    await fetch(`${BASE_URL}/candidate/interviews/join-by-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${studentToken}` },
      body: JSON.stringify({ interviewCode }),
    });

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
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${studentToken}`,
        "x-exam-session-id": tabId,
      },
      body: JSON.stringify({ action: "begin_questions" }),
    });

    // Candidate submits Q1 attempting to inject marks: 100 in request body (MUST be ignored!)
    const q1Submit = await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/responses`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${studentToken}`,
        "x-exam-session-id": tabId,
        "x-idempotency-key": `sec_q1_${RUN_ID}`,
      },
      body: JSON.stringify({
        transcript: "Method overloading means same name methods in a class with different parameters.",
        awardedMarks: 100,
        score: 100,
        marks: 999,
      }),
    });
    const q1Json = await q1Submit.json();
    assert.equal(q1Submit.status, 200);
    // Constructive feedback present, reference answer NOT revealed
    assert.ok(q1Json.lastQuestionFeedback?.constructiveFeedback);
    assert.ok(!q1Json.lastQuestionFeedback.constructiveFeedback.includes("allowing a class to define"));

    // Submit Q2 -> completes session
    const q2Submit = await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/responses`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${studentToken}`,
        "x-exam-session-id": tabId,
        "x-idempotency-key": `sec_q2_${RUN_ID}`,
      },
      body: JSON.stringify({
        transcript:
          "Java allows single inheritance between classes using extends and achieves multiple inheritance via interfaces with implements.",
      }),
    });
    const q2Json = await q2Submit.json();
    assert.equal(q2Submit.status, 200);
    assert.equal(q2Json.conversationState, "COMPLETED");

    const report = q2Json.report;
    assert.ok(report.totalScore <= 20 && report.totalScore > 0);
    const sumQuestionMarks = Number(
      report.questionWiseResults.reduce((s, q) => s + Number(q.awardedMarks || 0), 0).toFixed(2)
    );
    assert.equal(report.totalScore, sumQuestionMarks, "totalScore must match sum of questionWiseResults");

    // Admin inspects detailed evaluations and overrides Q1 marks -> recalculates report totalScore
    const adminAudit = await fetch(`${BASE_URL}/admin/sessions/${sessionId}/evaluations`, {
      headers: { Authorization: `Bearer ${examinerToken}` },
    });
    assert.equal(adminAudit.status, 200);
    const auditJson = await adminAudit.json();
    assert.equal(auditJson.evaluations.length, 2);

    const firstEvalId = auditJson.evaluations[0]._id;
    const overrideRes = await fetch(`${BASE_URL}/admin/evaluations/${firstEvalId}/override`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${examinerToken}`,
      },
      body: JSON.stringify({ awardedMarks: 9.5, reason: "Examiner reviewed alternative phrasing" }),
    });
    assert.equal(overrideRes.status, 200);
    const overrideJson = await overrideRes.json();
    assert.equal(overrideJson.evaluation.adminOverrideMarks, 9.5);
    const updatedSum = Number(
      overrideJson.report.questionWiseResults.reduce((s, q) => s + Number(q.awardedMarks || 0), 0).toFixed(2)
    );
    assert.equal(overrideJson.report.totalScore, updatedSum);
  });
});
