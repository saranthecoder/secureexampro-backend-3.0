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
const { normalizeForNaturalSpeech } = require("../src/services/interview/pronunciationNormalizer");

const AUTH_URL = "http://localhost:5001/api/coding/auth/token";
const BASE_URL = "http://localhost:5001/api/interview";
const RUN_ID = `tts4_${Date.now().toString(36)}`;

const EXAMINER = {
  name: "TTS Examiner",
  email: `tts_ex_${RUN_ID}@test.local`,
  password: "ExaminerPassword@123",
  role: "examiner",
};

const STUDENT = {
  name: "TTS Student",
  email: `tts_st_${RUN_ID}@test.local`,
  registerId: `TTSREG_${RUN_ID}`.toUpperCase(),
  rollNumber: `TTSREG_${RUN_ID}`.toUpperCase(),
  pin: "123456",
  role: "student",
};

describe("Phase 4 — AI Interviewer Natural TTS Audio Generation Tests", () => {
  let examinerToken;
  let studentToken;
  let questionId;
  let templateId;
  let sessionId;
  const interviewCode = `TTS_${RUN_ID}`.toUpperCase();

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

    const qRes = await fetch(`${BASE_URL}/admin/questions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${examinerToken}`,
      },
      body: JSON.stringify({
        title: `JDBC & HashMap ${RUN_ID}`,
        questionDescription: "Explain how JDBC connects Java to MySQL and when you prefer HashMap.",
        category: "JDBC",
        difficulty: "Medium",
        maxMarks: 10,
        expectedAnswerDurationSeconds: 90,
        rubric: {
          referenceAnswer: "JDBC uses DriverManager and PreparedStatement to execute SQL against MySQL.",
          keyConcepts: [{ concept: "PreparedStatement", weight: 5, required: true }],
        },
      }),
    });
    questionId = (await qRes.json()).question._id;

    const tplRes = await fetch(`${BASE_URL}/admin/templates`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${examinerToken}`,
      },
      body: JSON.stringify({
        title: `TTS Voice Verification ${RUN_ID}`,
        interviewCode,
        category: "JDBC",
        totalDurationMinutes: 15,
        numberOfQuestions: 1,
        difficultyLevel: "Medium",
        allowedLanguage: "English (India)",
        totalMarks: 10,
        passingMarks: 5,
        instructions: "Listen carefully to the interviewer.",
        questionSequence: [{ questionId, order: 1 }],
      }),
    });
    templateId = (await tplRes.json()).template._id;
  });

  after(async () => {
    if (sessionId) await InterviewSession.deleteMany({ _id: sessionId });
    if (templateId) await InterviewTemplate.deleteMany({ _id: templateId });
    if (questionId) {
      await InterviewAnswerRubric.deleteMany({ questionId });
      await InterviewQuestion.deleteMany({ _id: questionId });
    }
    await User.deleteMany({ email: { $in: [EXAMINER.email, STUDENT.email] } });
    await mongoose.disconnect();
  });

  it("normalizes Java technical acronyms cleanly for natural speech", () => {
    const out = normalizeForNaturalSpeech("How does JDBC differ from OOP using HashMap and MySQL on JVM?");
    assert.ok(out.includes("J D B C"));
    assert.ok(out.includes("O O P"));
    assert.ok(out.includes("Hash Map"));
    assert.ok(out.includes("My Sequel"));
    assert.ok(out.includes("J V M"));
  });

  it("generates real playable binary TTS audio for admin preview and caches repeat requests", async () => {
    const prompt = `Explain OOP and JDBC connection pooling for Java microservices ${RUN_ID}.`;
    const first = await fetch(`${BASE_URL}/admin/tts/preview`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${examinerToken}`,
      },
      body: JSON.stringify({ text: prompt, accent: "en-IN" }),
    });
    assert.equal(first.status, 200);
    const contentType = first.headers.get("content-type") || "";
    assert.ok(contentType.includes("audio/wav") || contentType.includes("audio/mpeg"));
    const buf1 = Buffer.from(await first.arrayBuffer());
    assert.ok(buf1.length > 4000, `Expected real audio bytes, got ${buf1.length}`);
    if (contentType.includes("audio/wav")) {
      assert.equal(buf1.subarray(0, 4).toString("ascii"), "RIFF");
    }

    // Second call with identical text & accent must hit disk cache
    const second = await fetch(`${BASE_URL}/admin/tts/preview`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${examinerToken}`,
      },
      body: JSON.stringify({ text: prompt, accent: "en-IN" }),
    });
    assert.equal(second.status, 200);
    assert.equal(second.headers.get("x-tts-cached"), "true");
  });

  it("streams real TTS audio for candidate instructions and active interviewer prompt, and blocks arbitrary text", async () => {
    const joinRes = await fetch(`${BASE_URL}/candidate/interviews/join-by-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${studentToken}` },
      body: JSON.stringify({ interviewCode }),
    });
    assert.equal(joinRes.status, 200);

    // Instructions TTS
    const instrTts = await fetch(`${BASE_URL}/candidate/interviews/${templateId}/instructions-tts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${studentToken}` },
      body: JSON.stringify({ accent: "en-IN" }),
    });
    assert.equal(instrTts.status, 200);
    const instrBuf = Buffer.from(await instrTts.arrayBuffer());
    assert.ok(instrBuf.length > 4000);

    // Start session & generate session welcome voice audio
    const startRes = await fetch(`${BASE_URL}/candidate/interviews/${templateId}/start`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${studentToken}`,
        "x-exam-session-id": `tab_${RUN_ID}`,
      },
    });
    const startJson = await startRes.json();
    sessionId = startJson.sessionId;

    const welcomeAudio = await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/tts`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${studentToken}`,
      },
      body: JSON.stringify({ accent: "en-IN" }),
    });
    assert.equal(welcomeAudio.status, 200);
    const welcomeBuf = Buffer.from(await welcomeAudio.arrayBuffer());
    assert.ok(welcomeBuf.length > 4000);

    // Arbitrary unrelated text must be blocked (403)
    const abusedAudio = await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/tts`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${studentToken}`,
      },
      body: JSON.stringify({ text: "Speak some completely unrelated unauthorized prompt." }),
    });
    assert.equal(abusedAudio.status, 403);
  });
});
