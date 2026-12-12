require("dotenv").config();
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const connectDB = require("../src/config/db");
const User = require("../src/models/User");
const InterviewCategory = require("../src/models/interview/InterviewCategory");
const InterviewQuestion = require("../src/models/interview/InterviewQuestion");
const InterviewAnswerRubric = require("../src/models/interview/InterviewAnswerRubric");
const InterviewTemplate = require("../src/models/interview/InterviewTemplate");

const AUTH_BASE_URL = "http://localhost:5001/api/coding/auth/token";
const BASE_URL = "http://localhost:5001/api/interview";
const RUN_ID = `iv_${Date.now().toString(36)}`;

const EXAMINER = {
  name: "Interview Test Examiner",
  email: `iv_ex_${RUN_ID}@test.local`,
  password: "ExaminerPassword@123",
  role: "examiner",
};

const OTHER_EXAMINER = {
  name: "Other Interview Examiner",
  email: `iv_other_${RUN_ID}@test.local`,
  password: "ExaminerPassword@123",
  role: "examiner",
};

const STUDENT = {
  name: "Interview Test Student",
  email: `iv_st_${RUN_ID}@test.local`,
  registerId: `IVREG_${RUN_ID}`.toUpperCase(),
  rollNumber: `IVREG_${RUN_ID}`.toUpperCase(),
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

describe("Phase 2 — AI Interview Question Bank, Rubric & Template Management", () => {
  let examinerToken;
  let otherExaminerToken;
  let studentToken;

  let customCategoryId;
  let question1Id;
  let question2Id;
  let templateId;

  before(async () => {
    await connectDB();
    await User.create([EXAMINER, OTHER_EXAMINER, STUDENT]);

    const exRes = await fetch(AUTH_BASE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: EXAMINER.email, password: EXAMINER.password }),
    });
    examinerToken = (await exRes.json()).token;

    const otherRes = await fetch(AUTH_BASE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: OTHER_EXAMINER.email, password: OTHER_EXAMINER.password }),
    });
    otherExaminerToken = (await otherRes.json()).token;

    const stRes = await fetch(AUTH_BASE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ registerId: STUDENT.registerId, pin: STUDENT.pin }),
    });
    studentToken = (await stRes.json()).token;
  });

  after(async () => {
    if (templateId) await InterviewTemplate.deleteMany({ _id: templateId });
    const qIds = [question1Id, question2Id].filter(Boolean);
    if (qIds.length > 0) {
      await InterviewAnswerRubric.deleteMany({ questionId: { $in: qIds } });
      await InterviewQuestion.deleteMany({ _id: { $in: qIds } });
    }
    if (customCategoryId) await InterviewCategory.deleteMany({ _id: customCategoryId });
    await User.deleteMany({ email: { $in: [EXAMINER.email, OTHER_EXAMINER.email, STUDENT.email] } });
    await mongoose.disconnect();
  });

  it("lists seeded default categories and allows creating a custom category", async () => {
    const listRes = await api("/admin/categories", { token: examinerToken });
    assert.equal(listRes.status, 200);
    const names = listRes.data.categories.map((c) => c.name);
    for (const requiredCat of [
      "Java Fundamentals",
      "Object-Oriented Programming",
      "Spring Boot",
      "ReactJS",
      "SQL and MySQL",
      "HR Interview",
      "Communication Skills",
    ]) {
      assert.ok(names.includes(requiredCat), `Missing default category: ${requiredCat}`);
    }

    const customName = `System Architecture ${RUN_ID}`;
    const createRes = await api("/admin/categories", {
      method: "POST",
      token: examinerToken,
      body: { name: customName, description: "Distributed scalability concepts" },
    });
    assert.equal(createRes.status, 201);
    assert.equal(createRes.data.category.name, customName);
    customCategoryId = createRes.data.category._id;

    // Duplicate category should return 409
    const dupRes = await api("/admin/categories", {
      method: "POST",
      token: examinerToken,
      body: { name: customName },
    });
    assert.equal(dupRes.status, 409);
  });

  it("creates interview questions with semantic answer rubrics and validates criteria weights", async () => {
    // Reject criteria weights that do not sum to 100
    const badWeights = await api("/admin/questions", {
      method: "POST",
      token: examinerToken,
      body: {
        title: "Invalid Weight Question",
        questionDescription: "Explain polymorphism",
        category: "Object-Oriented Programming",
        rubric: {
          referenceAnswer: "Polymorphism allows one interface with multiple implementations.",
          keyConcepts: [{ concept: "Method Overriding", weight: 5, required: true }],
          evaluationCriteria: {
            conceptualCorrectness: { weight: 50 },
            technicalAccuracy: { weight: 50 },
            explanationClarity: { weight: 20 },
            completeness: { weight: 10 },
          },
        },
      },
    });
    assert.equal(badWeights.status, 400);

    // Valid OOP question + semantic rubric
    const q1Res = await api("/admin/questions", {
      method: "POST",
      token: examinerToken,
      body: {
        title: `What is OOP in Java? (${RUN_ID})`,
        questionDescription: "Explain what Object-Oriented Programming is in Java and discuss its four core pillars.",
        category: "Object-Oriented Programming",
        difficulty: "Medium",
        groupTag: "OOP Basics",
        maxMarks: 10,
        expectedAnswerDurationSeconds: 120,
        followUpQuestion: {
          enabled: true,
          prompt: "Can you share a real example comparing interface abstraction with an abstract class?",
          triggerCondition: "on_partial",
        },
        rubric: {
          referenceAnswer:
            "Object-Oriented Programming is a programming paradigm based on objects and classes emphasizing modularity, encapsulation, inheritance, polymorphism, and abstraction.",
          expectedKeywords: ["class", "object", "encapsulation", "inheritance", "polymorphism", "abstraction"],
          keyConcepts: [
            { concept: "Class", description: "Blueprint defining fields and methods", weight: 2, required: true },
            { concept: "Object", description: "Runtime instance of a class", weight: 2, required: true },
            { concept: "Encapsulation", description: "Bundling data with private fields and getters/setters", weight: 3, required: true },
            { concept: "Inheritance", description: "Reusing properties/behaviors via extends", weight: 3, required: false },
            { concept: "Polymorphism", description: "Overloading and overriding behavior", weight: 3, required: true },
            { concept: "Abstraction", description: "Hiding implementation via interfaces/abstract classes", weight: 3, required: true },
          ],
          evaluationCriteria: {
            conceptualCorrectness: { weight: 35, guidance: "Understands class vs object and paradigm principles." },
            technicalAccuracy: { weight: 30, guidance: "Accurate Java terminology for OOP pillars." },
            explanationClarity: { weight: 15, guidance: "Clear logical progression." },
            completeness: { weight: 20, guidance: "Covers the expected pillars with examples." },
          },
          semanticEvaluationNotes: "Grade conceptual depth and clarity; accept valid synonyms or practical analogies.",
        },
      },
    });
    assert.equal(q1Res.status, 201);
    question1Id = q1Res.data.question._id;
    assert.equal(q1Res.data.rubric.keyConcepts.length, 6);

    // Second question
    const q2Res = await api("/admin/questions", {
      method: "POST",
      token: examinerToken,
      body: {
        title: `HashMap Internals (${RUN_ID})`,
        questionDescription: "How does HashMap work internally in Java when hash collisions occur?",
        category: "Java Collections",
        difficulty: "Hard",
        groupTag: "Collections",
        maxMarks: 15,
        expectedAnswerDurationSeconds: 150,
        rubric: {
          referenceAnswer: "HashMap computes bucket index via hashCode, resolves collisions with linked lists / red-black trees after TREEIFY_THRESHOLD, and compares keys with equals().",
          expectedKeywords: ["hashCode", "equals", "bucket", "treeify"],
          keyConcepts: [
            { concept: "hashCode & equals contract", weight: 5, required: true },
            { concept: "Bucket array and collision chaining", weight: 5, required: true },
          ],
        },
      },
    });
    assert.equal(q2Res.status, 201);
    question2Id = q2Res.data.question._id;
  });

  it("supports admin question preview and blocks student/unauthorized examiner access", async () => {
    const previewRes = await api(`/admin/questions/${question1Id}/preview`, { token: examinerToken });
    assert.equal(previewRes.status, 200);
    assert.ok(previewRes.data.preview.spokenQuestionText.includes("Object-Oriented Programming"));
    assert.ok(previewRes.data.preview.referenceAnswer.includes("paradigm based on objects and classes"));
    assert.equal(previewRes.data.preview.keyConcepts.length, 6);
    assert.equal(previewRes.data.preview.maxMarks, 10);

    // Other examiner should get 403
    const forbiddenExRes = await api(`/admin/questions/${question1Id}/preview`, { token: otherExaminerToken });
    assert.equal(forbiddenExRes.status, 403);

    // Student should get 403
    const forbiddenStudentRes = await api(`/admin/questions/${question1Id}/preview`, { token: studentToken });
    assert.equal(forbiddenStudentRes.status, 403);
  });

  it("creates interview template with fixed question sequence, assigns candidates, and hides rubrics from candidates", async () => {
    const interviewCode = `JV_${RUN_ID}`.toUpperCase();
    const now = Date.now();
    const tplRes = await api("/admin/templates", {
      method: "POST",
      token: examinerToken,
      body: {
        title: `Java Core & OOP Technical Interview ${RUN_ID}`,
        interviewCode,
        description: "Voice technical screening for campus hiring",
        category: "Object-Oriented Programming",
        totalDurationMinutes: 25,
        numberOfQuestions: 2,
        difficultyLevel: "Medium",
        allowedLanguage: "English",
        allowedLanguages: ["English"],
        totalMarks: 25,
        passingMarks: 15,
        sequenceMode: "fixed",
        allowFollowUpQuestions: true,
        maxAnswerDurationSeconds: 120,
        instructions: "Speak clearly and structure your answer with practical examples.",
        questionSequence: [
          { questionId: question1Id, order: 1, groupName: "OOP Basics", enableFollowUp: true },
          { questionId: question2Id, order: 2, groupName: "Collections", enableFollowUp: false },
        ],
      },
    });
    assert.equal(tplRes.status, 201);
    templateId = tplRes.data.template._id;
    assert.equal(tplRes.data.template.questionSequence.length, 2);

    // Assign student + batch + availability window + max attempts
    const assignRes = await api(`/admin/templates/${templateId}/assign`, {
      method: "POST",
      token: examinerToken,
      body: {
        assignedCandidates: [STUDENT.email],
        assignedRegisterIds: [STUDENT.registerId],
        assignedBatches: ["CSE-2026"],
        availableFrom: new Date(now - 60000).toISOString(),
        deadline: new Date(now + 3600000).toISOString(),
        allowedAttempts: 2,
        isEnabled: true,
      },
    });
    assert.equal(assignRes.status, 200);
    assert.equal(assignRes.data.template.allowedAttempts, 2);
    assert.ok(assignRes.data.template.assignedCandidates.includes(STUDENT.email));

    // Candidate views assigned interviews & safe prompt view
    const listCandidateRes = await api("/candidate/interviews", { token: studentToken });
    assert.equal(listCandidateRes.status, 200);
    assert.ok(listCandidateRes.data.interviews.some((t) => t._id === templateId));

    const safeDetailRes = await api(`/candidate/interviews/${templateId}`, { token: studentToken });
    assert.equal(safeDetailRes.status, 200);
    assert.equal(safeDetailRes.data.questions.length, 2);

    // Verify ZERO leakage of referenceAnswer, keyConcepts, expectedKeywords, rubric, followUpQuestion
    for (const q of safeDetailRes.data.questions) {
      assert.equal(q.rubric, undefined);
      assert.equal(q.referenceAnswer, undefined);
      assert.equal(q.expectedKeywords, undefined);
      assert.equal(q.keyConcepts, undefined);
      assert.equal(q.evaluationCriteria, undefined);
      assert.equal(q.followUpQuestion, undefined);
      assert.ok(q.questionDescription);
    }

    // Disable interview -> candidate can no longer access it
    const disableRes = await api(`/admin/templates/${templateId}/toggle`, {
      method: "PATCH",
      token: examinerToken,
      body: { isEnabled: false },
    });
    assert.equal(disableRes.status, 200);
    assert.equal(disableRes.data.template.isEnabled, false);

    const disabledCandidateRes = await api(`/candidate/interviews/${templateId}`, { token: studentToken });
    assert.equal(disabledCandidateRes.status, 404);
  });
});
