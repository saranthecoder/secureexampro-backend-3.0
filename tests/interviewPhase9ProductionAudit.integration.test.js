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
const RUN_ID = `aud9_${Date.now().toString(36)}`;

const ADMIN_EXAMINER = {
  name: "Audit9 Examiner",
  email: `aud9_ex_${RUN_ID}@test.local`,
  password: "ExaminerPassword@123",
  role: "examiner",
};

function makeStudent(idx) {
  const reg = `AUD9ST${idx}_${RUN_ID}`.toUpperCase();
  return {
    name: `Audit9 Student ${idx}`,
    email: `aud9_st${idx}_${RUN_ID}@test.local`,
    registerId: reg,
    rollNumber: reg,
    pin: "123456",
    role: "student",
  };
}

describe("Phase 9 — AI Voice Interview Complete Integration, Security, Recovery & Concurrency Audit", () => {
  const students = [1, 2, 3, 4, 5].map(makeStudent);
  let examinerToken;
  const studentTokens = [];
  const createdQuestionIds = [];
  let mainTemplateId;
  let expiredTemplateId;
  const metrics = {
    ttsLatenciesMs: [],
    sttLatenciesMs: [],
    evalLatenciesMs: [],
    pdfLatenciesMs: [],
  };

  before(async () => {
    await connectDB();
    await User.create([ADMIN_EXAMINER, ...students]);

    const exRes = await fetch(AUTH_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: ADMIN_EXAMINER.email, password: ADMIN_EXAMINER.password }),
    });
    examinerToken = (await exRes.json()).token;

    for (const st of students) {
      const stRes = await fetch(AUTH_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ registerId: st.registerId, pin: st.pin }),
      });
      studentTokens.push((await stRes.json()).token);
    }

    const qDefs = [
      {
        title: `Java OOP Inheritance ${RUN_ID}`,
        questionDescription: "Explain Inheritance and Method Overriding in Java OOP with example.",
        category: "Object-Oriented Programming",
        maxMarks: 10,
        referenceAnswer:
          "Inheritance allows a subclass to acquire properties and behavior from a superclass using extends. Method overriding lets the child class redefine a superclass method for runtime polymorphism.",
        keyConcepts: [
          { concept: "Subclass Superclass Reuse", weight: 4, required: true },
          { concept: "Method Overriding Runtime", weight: 4, required: true },
          { concept: "Java Extends Keyword", weight: 2, required: false },
        ],
        importantKeywords: ["inheritance", "extends", "subclass", "superclass", "overriding", "polymorphism"],
      },
      {
        title: `Java Collections HashMap ${RUN_ID}`,
        questionDescription: "How does HashMap work internally in Java using hashCode and equals?",
        category: "Java Collections",
        maxMarks: 10,
        referenceAnswer:
          "HashMap computes a bucket index using key hashCode and stores key-value nodes in buckets. When collisions happen, equals checks keys and Java 8 converts long chains into balanced trees.",
        keyConcepts: [
          { concept: "Hashing Bucket Index", weight: 4, required: true },
          { concept: "Collision Equals Handling", weight: 4, required: true },
          { concept: "Balanced Tree Bucket", weight: 2, required: false },
        ],
        importantKeywords: ["hashmap", "hashcode", "equals", "bucket", "collision"],
      },
      {
        title: `Exception Handling Try Catch ${RUN_ID}`,
        questionDescription: "Compare checked and unchecked exceptions in Java Exception Handling.",
        category: "Exception Handling",
        maxMarks: 10,
        referenceAnswer:
          "Checked exceptions are verified at compile time and require try-catch or throws declarations, whereas unchecked RuntimeException subclasses are verified at execution runtime.",
        keyConcepts: [
          { concept: "Compile Time Checked", weight: 5, required: true },
          { concept: "Runtime Unchecked Exception", weight: 5, required: true },
        ],
        importantKeywords: ["checked", "unchecked", "compile time", "runtimeexception", "try", "catch", "throws"],
      },
    ];

    for (const qd of qDefs) {
      const r = await fetch(`${BASE_URL}/admin/questions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${examinerToken}` },
        body: JSON.stringify({
          title: qd.title,
          questionDescription: qd.questionDescription,
          category: qd.category,
          difficulty: "Medium",
          maxMarks: qd.maxMarks,
          expectedAnswerDurationSeconds: 90,
          rubric: {
            referenceAnswer: qd.referenceAnswer,
            keyConcepts: qd.keyConcepts,
            importantKeywords: qd.importantKeywords,
          },
        }),
      });
      assert.equal(r.status, 201);
      createdQuestionIds.push((await r.json()).question._id);
    }

    const tplRes = await fetch(`${BASE_URL}/admin/templates`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${examinerToken}` },
      body: JSON.stringify({
        title: `Audit9 Main Interview ${RUN_ID}`,
        interviewCode: `AUD9M_${RUN_ID}`.toUpperCase(),
        category: "Object-Oriented Programming",
        totalDurationMinutes: 25,
        numberOfQuestions: 3,
        totalMarks: 30,
        passingMarks: 15,
        allowedAttempts: 2,
        isResultReleased: true,
        assignedCandidates: students.map((s) => s.email),
        questionSequence: createdQuestionIds.map((qId, idx) => ({
          questionId: qId,
          order: idx + 1,
          marksOverride: 10,
        })),
      }),
    });
    assert.equal(tplRes.status, 201);
    mainTemplateId = (await tplRes.json()).template._id;

    // Expired deadline template
    const pastDate = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const expRes = await fetch(`${BASE_URL}/admin/templates`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${examinerToken}` },
      body: JSON.stringify({
        title: `Audit9 Expired Interview ${RUN_ID}`,
        interviewCode: `AUD9E_${RUN_ID}`.toUpperCase(),
        category: "Object-Oriented Programming",
        totalDurationMinutes: 15,
        numberOfQuestions: 1,
        totalMarks: 10,
        passingMarks: 5,
        deadline: pastDate,
        assignedCandidates: [students[0].email],
        questionSequence: [{ questionId: createdQuestionIds[0], order: 1, marksOverride: 10 }],
      }),
    });
    assert.equal(expRes.status, 201);
    expiredTemplateId = (await expRes.json()).template._id;
  });

  after(async () => {
    await Promise.all([
      InterviewReport.deleteMany({ templateId: { $in: [mainTemplateId, expiredTemplateId] } }),
      InterviewEvaluation.deleteMany({ templateId: { $in: [mainTemplateId, expiredTemplateId] } }),
      InterviewResponse.deleteMany({ templateId: { $in: [mainTemplateId, expiredTemplateId] } }),
      InterviewSession.deleteMany({ templateId: { $in: [mainTemplateId, expiredTemplateId] } }),
      InterviewTemplate.deleteMany({ _id: { $in: [mainTemplateId, expiredTemplateId] } }),
      InterviewAnswerRubric.deleteMany({ questionId: { $in: createdQuestionIds } }),
      InterviewQuestion.deleteMany({ _id: { $in: createdQuestionIds } }),
      User.deleteMany({ email: { $in: [ADMIN_EXAMINER.email, ...students.map((s) => s.email)] } }),
    ]);
    await mongoose.disconnect();
  });

  it("verifies security isolation, deadline expiry, and mid-interview reconnect recovery without losing saved answers", async () => {
    const tok0 = studentTokens[0];
    const tabId = `recov_tab_${RUN_ID}`;

    // Unauthenticated access rejected
    const unauthRes = await fetch(`${BASE_URL}/candidate/interviews`);
    assert.equal(unauthRes.status, 401);

    // Expired deadline interview cannot start
    const expStart = await fetch(`${BASE_URL}/candidate/interviews/${expiredTemplateId}/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok0}`, "x-exam-session-id": tabId },
      body: JSON.stringify({}),
    });
    assert.equal(expStart.status, 403);

    // Start real interview
    const startRes = await fetch(`${BASE_URL}/candidate/interviews/${mainTemplateId}/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok0}`, "x-exam-session-id": tabId },
      body: JSON.stringify({}),
    });
    assert.equal(startRes.status, 200);
    const startJson = await startRes.json();
    const sessionId = startJson.sessionId;

    // Ensure reference answer / rubric is never exposed in candidate payload
    assert.equal(JSON.stringify(startJson).includes("referenceAnswer"), false);

    // Greeting -> Q1
    await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/turn`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok0}`, "x-exam-session-id": tabId },
      body: JSON.stringify({ action: "begin_questions" }),
    });
    await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/turn`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok0}`, "x-exam-session-id": tabId },
      body: JSON.stringify({ action: "prompt_delivered" }),
    });

    // Submit Q1 answer (with spoofed marks field that must be ignored)
    const sub1 = await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/responses`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok0}`, "x-exam-session-id": tabId },
      body: JSON.stringify({
        transcript:
          "Inheritance enables a child subclass to extend a parent superclass and reuse methods, while method overriding lets the subclass redefine parent methods for runtime polymorphism.",
        awardedMarks: 999,
        idempotencyKey: `aud9_q1_${RUN_ID}`,
        sttSource: "text",
      }),
    });
    assert.equal(sub1.status, 200);
    const s1Json = await sub1.json();
    assert.equal(s1Json.currentQuestionIndex, 1);
    assert.equal(s1Json.answeredCount, 1);

    // Simulate sudden disconnect / browser refresh mid-question 2
    await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/turn`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok0}`, "x-exam-session-id": tabId },
      body: JSON.stringify({ action: "interrupt", reason: "Simulated network drop" }),
    });

    // Reconnect from a refreshed tab -> must recover Q2 with Q1 saved
    const newTabId = `recov_tab2_${RUN_ID}`;
    const resumeRes = await fetch(`${BASE_URL}/candidate/interviews/${mainTemplateId}/start`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${tok0}`,
        "x-exam-session-id": newTabId,
      },
      body: JSON.stringify({ forceTakeover: true }),
    });
    assert.equal(resumeRes.status, 200);
    const resumeJson = await resumeRes.json();
    assert.equal(resumeJson.resumed, true);
    assert.equal(resumeJson.currentQuestionIndex, 1);
    assert.equal(resumeJson.answeredCount, 1);

    // Complete Q2 & Q3 to finalize Student 1 session cleanly before concurrency test
    await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/responses`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok0}`, "x-exam-session-id": newTabId },
      body: JSON.stringify({
        transcript:
          "HashMap computes a bucket index via hashCode, resolves key collisions with equals, and converts dense collision buckets into balanced trees in Java 8.",
        idempotencyKey: `aud9_q2_${RUN_ID}`,
      }),
    });

    await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/turn`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok0}`, "x-exam-session-id": newTabId },
      body: JSON.stringify({ action: "prompt_delivered" }),
    });

    const sub3 = await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/responses`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok0}`, "x-exam-session-id": newTabId },
      body: JSON.stringify({
        transcript:
          "Checked exceptions are checked at compile time using try-catch or throws, while unchecked exceptions extend RuntimeException and happen during execution runtime.",
        idempotencyKey: `aud9_q3_${RUN_ID}`,
      }),
    });
    assert.equal(sub3.status, 200);
    const doneJson = await sub3.json();
    assert.equal(doneJson.conversationState, "COMPLETED");
    assert.ok(doneJson.report.totalScore <= 30, "Client-injected 999 marks must be ignored");
    assert.ok(doneJson.report.totalScore >= 20, "Strong answers should score well");
  });

  it("simulates 5 concurrent students across varied answer quality profiles and measures TTS/STT/Eval/PDF latencies", async () => {
    const candidateTranscriptProfiles = [
      // Student 0 (attempt #2): Alternative valid phrasing + long detail
      [
        "When designing Java types, a derived object class gains existing behavior from its parent blueprint via extends, and redefining a shared function signature dynamically dispatches the specialized child version during execution.",
        "Java's map structure hashes each key to select an array bucket slot, then compares equal keys within that slot to prevent collisions from returning the wrong entry, using tree bins under heavy collision load.",
        "Mandatory compiler-verified exceptions force developers to handle or declare recovery with try-catch blocks prior to execution, unlike unchecked runtime failures extending RuntimeException.",
      ],
      // Student 1: Partial answers
      [
        "Inheritance means using extends from one class to another in Java.",
        "HashMap uses key value pairs in buckets.",
        "Checked exceptions happen at compile time.",
      ],
      // Student 2: Incorrect answers / misconceptions
      [
        "Inheritance copies machine memory randomly and overloading runs at runtime.",
        "HashMap sorts every item alphabetically without hash codes.",
        "Unchecked exceptions are checked by javac before running.",
      ],
      // Student 3: Keyword-spam vs Irrelevant vs Very short
      [
        "inheritance, extends, subclass, superclass, overriding, polymorphism",
        "The weather is sunny and I like playing cricket outdoors on weekends.",
        "Exception.",
      ],
      // Student 4: Strong standard answers
      [
        "Inheritance lets a subclass inherit methods and fields from a superclass with extends, and method overriding overrides parent methods for runtime polymorphism.",
        "HashMap uses hashCode to pick a bucket index, equals to handle collisions in buckets, and switches long bucket chains to balanced trees.",
        "Checked exceptions require compile-time handling via try-catch or throws, while unchecked exceptions inherit from RuntimeException at runtime.",
      ],
    ];

    const runOneStudent = async (idx) => {
      const tok = studentTokens[idx];
      const tabId = `conc_tab_${idx}_${RUN_ID}`;
      const startRes = await fetch(`${BASE_URL}/candidate/interviews/${mainTemplateId}/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}`, "x-exam-session-id": tabId },
        body: JSON.stringify({}),
      });
      assert.equal(startRes.status, 200, `Student ${idx} failed to start`);
      const { sessionId } = await startRes.json();

      // Measure TTS stream generation latency
      const ttsStart = Date.now();
      const ttsRes = await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/tts`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}`, "x-exam-session-id": tabId },
        body: JSON.stringify({}),
      });
      assert.equal(ttsRes.status, 200);
      await ttsRes.arrayBuffer();
      metrics.ttsLatenciesMs.push(Date.now() - ttsStart);

      await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/turn`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}`, "x-exam-session-id": tabId },
        body: JSON.stringify({ action: "begin_questions" }),
      });

      const answers = candidateTranscriptProfiles[idx];
      for (let qIdx = 0; qIdx < answers.length; qIdx += 1) {
        await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/turn`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}`, "x-exam-session-id": tabId },
          body: JSON.stringify({ action: "prompt_delivered" }),
        });

        // Measure STT endpoint processing on Q1
        if (qIdx === 0) {
          const form = new FormData();
          form.append("audio", new Blob(["WEBM_SIMULATED_BYTES"], { type: "audio/webm" }), "resp.webm");
          form.append("clientTranscript", answers[qIdx]);
          const sttStart = Date.now();
          const sttRes = await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/transcribe`, {
            method: "POST",
            headers: { Authorization: `Bearer ${tok}`, "x-exam-session-id": tabId },
            body: form,
          });
          assert.equal(sttRes.status, 200);
          metrics.sttLatenciesMs.push(Date.now() - sttStart);
        }

        const evalStart = Date.now();
        let subRes = await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/responses`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}`, "x-exam-session-id": tabId },
          body: JSON.stringify({
            transcript: answers[qIdx],
            idempotencyKey: `conc_${idx}_${qIdx}_${RUN_ID}`,
            sttSource: "browser_stt",
            audioDurationSeconds: 15,
          }),
        });
        assert.equal(subRes.status, 200);
        let subJson = await subRes.json();

        // If clarification was requested (e.g., 1-word answer by Student 3), send brief clarification follow-up response
        if (subJson.clarificationRequested) {
          await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/turn`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}`, "x-exam-session-id": tabId },
            body: JSON.stringify({ action: "prompt_delivered" }),
          });
          subRes = await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/responses`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}`, "x-exam-session-id": tabId },
            body: JSON.stringify({
              transcript: "Unchecked.",
              idempotencyKey: `conc_clarify_${idx}_${qIdx}_${RUN_ID}`,
              sttSource: "browser_stt",
            }),
          });
          assert.equal(subRes.status, 200);
          subJson = await subRes.json();
        }
        metrics.evalLatenciesMs.push(Date.now() - evalStart);
      }

      const pdfStart = Date.now();
      const pdfRes = await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/report/pdf`, {
        method: "GET",
        headers: { Authorization: `Bearer ${tok}`, "x-exam-session-id": tabId },
      });
      assert.equal(pdfRes.status, 200);
      await pdfRes.arrayBuffer();
      metrics.pdfLatenciesMs.push(Date.now() - pdfStart);

      const repRes = await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/report`, {
        headers: { Authorization: `Bearer ${tok}`, "x-exam-session-id": tabId },
      });
      return (await repRes.json()).report;
    };

    const reports = await Promise.all([0, 1, 2, 3, 4].map(runOneStudent));
    assert.equal(reports.length, 5);
    reports.forEach((r) => {
      assert.equal(r.questionsTotal, 3);
      assert.equal(r.questionsAnswered, 3);
    });

    // Verify evaluation accuracy discrimination across profiles:
    // Student 4 (strong) > Student 1 (partial) > Student 2 (incorrect) & Student 3 (off-topic/spam)
    // Student 0 (alternative valid phrasing) > Student 2 (incorrect)
    assert.ok(reports[4].totalScore > reports[1].totalScore, `Strong (${reports[4].totalScore}) > Partial (${reports[1].totalScore})`);
    assert.ok(reports[0].totalScore > reports[2].totalScore, `Alternative Valid (${reports[0].totalScore}) > Incorrect (${reports[2].totalScore})`);
    assert.ok(reports[4].totalScore > reports[3].totalScore, `Strong (${reports[4].totalScore}) > OffTopic/Spam (${reports[3].totalScore})`);

    const summarize = (arr) => ({
      count: arr.length,
      minMs: Math.min(...arr),
      avgMs: Math.round(arr.reduce((a, b) => a + b, 0) / arr.length),
      maxMs: Math.max(...arr),
    });

    console.log("[Phase 9 Benchmark Metrics]", JSON.stringify({
      tts: summarize(metrics.ttsLatenciesMs),
      stt: summarize(metrics.sttLatenciesMs),
      evalAndAdvance: summarize(metrics.evalLatenciesMs),
      pdfExport: summarize(metrics.pdfLatenciesMs),
      scoresByProfile: reports.map((r, i) => ({ profile: i, score: `${r.totalScore}/${r.maxScore}`, pct: r.percentage })),
    }));
  });

  it("allows admin to list active interview sessions and terminate a live student session immediately", async () => {
    const tok1 = studentTokens[1];
    const tabId = `term_tab_${RUN_ID}`;
    const startRes = await fetch(`${BASE_URL}/candidate/interviews/${mainTemplateId}/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok1}`, "x-exam-session-id": tabId },
      body: JSON.stringify({}),
    });
    assert.equal(startRes.status, 200);
    const { sessionId } = await startRes.json();

    // Admin overview lists this live active session
    const ovBefore = await fetch(`${BASE_URL}/admin/analytics/overview?templateId=${mainTemplateId}`, {
      headers: { Authorization: `Bearer ${examinerToken}` },
    });
    assert.equal(ovBefore.status, 200);
    const ovJson = await ovBefore.json();
    assert.ok(ovJson.activeSessions.some((s) => String(s.sessionId) === String(sessionId)));

    // Admin terminates active session
    const termRes = await fetch(`${BASE_URL}/admin/sessions/${sessionId}/terminate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${examinerToken}` },
      body: JSON.stringify({ reason: "Terminated by proctor check" }),
    });
    assert.equal(termRes.status, 200);
    const termJson = await termRes.json();
    assert.equal(termJson.session.status, "terminated");
    assert.equal(termJson.session.conversationState, "COMPLETED");

    // Candidate heartbeat sees terminated: true and subsequent submit is rejected (403)
    const hbRes = await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/heartbeat`, {
      headers: { Authorization: `Bearer ${tok1}`, "x-exam-session-id": tabId },
    });
    assert.equal(hbRes.status, 200);
    const hbJson = await hbRes.json();
    assert.equal(hbJson.terminated, true);
    assert.equal(hbJson.status, "terminated");

    const blockedSubmit = await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/responses`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok1}`, "x-exam-session-id": tabId },
      body: JSON.stringify({ transcript: "Trying to submit after terminate", idempotencyKey: `blk_${RUN_ID}` }),
    });
    assert.equal(blockedSubmit.status, 403);

    // Examiner/owner can attend their own interview in QA test mode and reset their test session cleanly
    const ownerStart = await fetch(`${BASE_URL}/candidate/interviews/${mainTemplateId}/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${examinerToken}`, "x-exam-session-id": `qa_${RUN_ID}` },
      body: JSON.stringify({}),
    });
    assert.equal(ownerStart.status, 200);
    const ownerReset = await fetch(`${BASE_URL}/admin/templates/${mainTemplateId}/reset-test-attempt`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${examinerToken}` },
      body: JSON.stringify({}),
    });
    assert.equal(ownerReset.status, 200);
    const ownerResetJson = await ownerReset.json();
    assert.equal(ownerResetJson.deletedCount >= 1, true);
  });
});
