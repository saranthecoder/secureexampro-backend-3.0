require("dotenv").config();
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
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
const { resolveLanguageCodes, resolveRetainedAudioPath } = require("../src/services/interview/sttService");

const AUTH_URL = "http://localhost:5001/api/coding/auth/token";
const BASE_URL = "http://localhost:5001/api/interview";
const RUN_ID = `stt5_${Date.now().toString(36)}`;

const EXAMINER = {
  name: "STT Examiner",
  email: `stt_ex_${RUN_ID}@test.local`,
  password: "ExaminerPassword@123",
  role: "examiner",
};

const STUDENT = {
  name: "STT Student",
  email: `stt_st_${RUN_ID}@test.local`,
  registerId: `STTREG_${RUN_ID}`.toUpperCase(),
  rollNumber: `STTREG_${RUN_ID}`.toUpperCase(),
  pin: "123456",
  role: "student",
};

function makeMinimalWavBuffer() {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + 800, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(32000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(800, 40);
  return Buffer.concat([header, Buffer.alloc(800)]);
}

describe("Phase 5 — Student Speech-to-Text Upload, Retention & Guard Tests", () => {
  let examinerToken;
  let studentToken;
  let questionId;
  let templateId;
  let sessionId;
  let retainedKeyCreated = "";
  const interviewCode = `STT_${RUN_ID}`.toUpperCase();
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

    const qRes = await fetch(`${BASE_URL}/admin/questions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${examinerToken}` },
      body: JSON.stringify({
        title: `SQL Indexing ${RUN_ID}`,
        questionDescription: "How do database indexes improve SELECT performance in MySQL?",
        category: "SQL and MySQL",
        difficulty: "Medium",
        maxMarks: 10,
        expectedAnswerDurationSeconds: 120,
        rubric: {
          referenceAnswer: "B-Tree indexes speed up lookups at the cost of extra write overhead.",
          keyConcepts: [{ concept: "B-Tree lookup speedup", weight: 5, required: true }],
        },
      }),
    });
    questionId = (await qRes.json()).question._id;

    const tplRes = await fetch(`${BASE_URL}/admin/templates`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${examinerToken}` },
      body: JSON.stringify({
        title: `STT Verification ${RUN_ID}`,
        interviewCode,
        category: "SQL and MySQL",
        totalDurationMinutes: 20,
        numberOfQuestions: 1,
        difficultyLevel: "Medium",
        allowedLanguage: "English (India)",
        silenceTimeoutSeconds: 12,
        audioRetentionPolicy: "delete_after_transcription",
        totalMarks: 10,
        passingMarks: 5,
        questionSequence: [{ questionId, order: 1 }],
      }),
    });
    templateId = (await tplRes.json()).template._id;
  });

  after(async () => {
    if (retainedKeyCreated) {
      try {
        const p = resolveRetainedAudioPath(retainedKeyCreated);
        await fs.promises.unlink(p).catch(() => {});
        await fs.promises.rmdir(path.dirname(p)).catch(() => {});
      } catch {}
    }
    if (sessionId) {
      await Promise.all([
        InterviewReport.deleteMany({ sessionId }),
        InterviewEvaluation.deleteMany({ sessionId }),
        InterviewResponse.deleteMany({ sessionId }),
        InterviewSession.deleteMany({ _id: sessionId }),
      ]);
    }
    if (templateId) await InterviewTemplate.deleteMany({ _id: templateId });
    if (questionId) {
      await InterviewAnswerRubric.deleteMany({ questionId });
      await InterviewQuestion.deleteMany({ _id: questionId });
    }
    await User.deleteMany({ email: { $in: [EXAMINER.email, STUDENT.email] } });
    await mongoose.disconnect();
  });

  it("maps interview languages accurately to STT locale codes", () => {
    assert.deepEqual(resolveLanguageCodes("English (India)"), { iso639: "en", bcp47: "en-IN" });
    assert.deepEqual(resolveLanguageCodes("Hindi"), { iso639: "hi", bcp47: "hi-IN" });
    assert.deepEqual(resolveLanguageCodes("Tamil"), { iso639: "ta", bcp47: "ta-IN" });
  });

  it("blocks transcription while INTERVIEWER_SPEAKING and enforces privacy retention & admin-only audio playback", async () => {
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
    const startJson = await startRes.json();
    sessionId = startJson.sessionId;
    assert.equal(startJson.conversationState, "INTERVIEWER_SPEAKING");

    // 1. Transcription MUST fail with 409 while INTERVIEWER_SPEAKING
    const formBlocked = new FormData();
    formBlocked.append("audio", new Blob([makeMinimalWavBuffer()], { type: "audio/wav" }), "test.wav");
    formBlocked.append("clientTranscript", "accidental echo");
    const blockedRes = await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/transcribe`, {
      method: "POST",
      headers: { Authorization: `Bearer ${studentToken}`, "x-exam-session-id": tabId },
      body: formBlocked,
    });
    assert.equal(blockedRes.status, 409);

    // Move cleanly to Question 1 -> prompt_delivered -> WAITING_FOR_STUDENT
    await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/turn`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${studentToken}`,
        "x-exam-session-id": tabId,
      },
      body: JSON.stringify({ action: "begin_questions" }),
    });
    await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/turn`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${studentToken}`,
        "x-exam-session-id": tabId,
      },
      body: JSON.stringify({ action: "prompt_delivered" }),
    });

    // 2. With delete_after_transcription: succeeds and retains ZERO audio
    const formDiscard = new FormData();
    formDiscard.append("audio", new Blob([makeMinimalWavBuffer()], { type: "audio/wav" }), "ans.wav");
    formDiscard.append("clientTranscript", "Indexes use B-Tree structures to accelerate lookups.");
    const sttRes1 = await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/transcribe`, {
      method: "POST",
      headers: { Authorization: `Bearer ${studentToken}`, "x-exam-session-id": tabId },
      body: formDiscard,
    });
    assert.equal(sttRes1.status, 200);
    const sttJson1 = await sttRes1.json();
    assert.equal(sttJson1.retained, false);
    assert.equal(sttJson1.audioStorageKey, "");
    assert.ok(sttJson1.transcript.includes("B-Tree"));

    // 3. Switch template to retain_for_review -> audio retained & restricted to examiner/admin
    await fetch(`${BASE_URL}/admin/templates/${templateId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${examinerToken}` },
      body: JSON.stringify({ audioRetentionPolicy: "retain_for_review" }),
    });

    const formRetain = new FormData();
    formRetain.append("audio", new Blob([makeMinimalWavBuffer()], { type: "audio/wav" }), "ans2.wav");
    formRetain.append("clientTranscript", "Database B-Tree indexes speed up SELECT queries.");
    const sttRes2 = await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/transcribe`, {
      method: "POST",
      headers: { Authorization: `Bearer ${studentToken}`, "x-exam-session-id": tabId },
      body: formRetain,
    });
    assert.equal(sttRes2.status, 200);
    const sttJson2 = await sttRes2.json();
    assert.equal(sttJson2.retained, true);
    assert.ok(sttJson2.audioStorageKey);
    retainedKeyCreated = sttJson2.audioStorageKey;

    // Submit response with retained audioStorageKey
    const submitRes = await fetch(`${BASE_URL}/candidate/sessions/${sessionId}/responses`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${studentToken}`,
        "x-exam-session-id": tabId,
        "x-idempotency-key": `stt_${RUN_ID}`,
      },
      body: JSON.stringify({
        transcript: sttJson2.transcript,
        audioDurationSeconds: 18,
        audioStorageKey: sttJson2.audioStorageKey,
        audioMimeType: sttJson2.audioMimeType,
        sttSource: sttJson2.sttSource,
        noiseDetected: false,
      }),
    });
    assert.equal(submitRes.status, 200);

    const savedResponse = await InterviewResponse.findOne({ sessionId }).lean();
    assert.ok(savedResponse?.audioStorageKey);

    // Student MUST be denied access to retained audio endpoint (403)
    const studentAudioTry = await fetch(`${BASE_URL}/admin/responses/${savedResponse._id}/audio`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    assert.equal(studentAudioTry.status, 403);

    // Examiner gets full RIFF WAV audio stream (200)
    const adminAudioRes = await fetch(`${BASE_URL}/admin/responses/${savedResponse._id}/audio`, {
      headers: { Authorization: `Bearer ${examinerToken}` },
    });
    assert.equal(adminAudioRes.status, 200);
    const downloadedBuf = Buffer.from(await adminAudioRes.arrayBuffer());
    assert.equal(downloadedBuf.subarray(0, 4).toString("ascii"), "RIFF");
  });
});
