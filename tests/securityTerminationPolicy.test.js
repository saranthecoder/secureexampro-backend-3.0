require("dotenv").config();
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const connectDB = require("../src/config/db");
const User = require("../src/models/User");
const Exam = require("../src/models/Exam");
const CodingExam = require("../src/models/CodingExam");
const CodingExamSettings = require("../src/models/CodingExamSettings");
const CandidateCodingAttempt = require("../src/models/CandidateCodingAttempt");
const ExamViolation = require("../src/models/ExamViolation");
const InterviewTemplate = require("../src/models/interview/InterviewTemplate");
const InterviewSession = require("../src/models/interview/InterviewSession");
const InterviewReport = require("../src/models/interview/InterviewReport");

const violationService = require("../src/services/coding/violationService");
const interviewEngineService = require("../src/services/interview/interviewEngineService");
const examController = require("../src/controller/examController");

const RUN_ID = `sec3x5s_${Date.now().toString(36)}`;

function makeMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

describe("3-Strike & 5-Second Return Grace Termination Policy across CBT, NotePad, Coding & AI Interview", () => {
  let studentUser;
  let codingExam;
  let codingAttempt;
  let cbtExam;
  let notepadExam;
  let interviewTemplate;
  let interviewSession;

  before(async () => {
    await connectDB();

    studentUser = await User.create({
      name: "Security Test Candidate",
      email: `sec_cand_${RUN_ID}@test.local`,
      registerId: `SEC_${RUN_ID}`.toUpperCase(),
      rollNumber: `SEC_${RUN_ID}`.toUpperCase(),
      pin: "123456",
      role: "student",
    });

    codingExam = await CodingExam.create({
      title: `Security Policy Coding ${RUN_ID}`,
      examCode: `SECCOD_${RUN_ID}`.toUpperCase(),
      durationMinutes: 30,
      startTime: new Date(Date.now() - 5 * 60 * 1000),
      endTime: new Date(Date.now() + 60 * 60 * 1000),
      status: "published",
      createdBy: "coreadmin@secureexam.com",
    });

    await CodingExamSettings.create({
      examId: codingExam._id,
    });

    codingAttempt = await CandidateCodingAttempt.create({
      examId: codingExam._id,
      examCode: codingExam.examCode,
      candidateId: studentUser._id,
      candidateEmail: studentUser.email,
      candidateName: studentUser.name,
      status: "in_progress",
      startedAt: new Date(),
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    });

    cbtExam = await Exam.create({
      title: `CBT Security ${RUN_ID}`,
      examCode: `SECCBT_${RUN_ID}`.toUpperCase(),
      duration: 30,
      assessmentType: "standard",
      createdBy: "coreadmin@secureexam.com",
    });

    notepadExam = await Exam.create({
      title: `NotePad Security ${RUN_ID}`,
      examCode: `SECNOT_${RUN_ID}`.toUpperCase(),
      duration: 30,
      assessmentType: "paper_code",
      createdBy: "coreadmin@secureexam.com",
      codingSets: [
        {
          setName: "Set A",
          problems: [
            {
              title: "Sum Two",
              description: "Print sum",
              language: "java",
              maxMarks: 10,
              testCases: [{ input: "1 2", expectedOutput: "3", isHidden: false, marks: 10 }],
            },
          ],
        },
      ],
    });

    interviewTemplate = await InterviewTemplate.create({
      title: `AI Security Interview ${RUN_ID}`,
      interviewCode: `SECIV_${RUN_ID}`.toUpperCase(),
      category: "Java",
      totalDurationMinutes: 5,
      numberOfQuestions: 1,
      status: "published",
      isEnabled: true,
      allowCodeJoin: true,
      createdBy: "coreadmin@secureexam.com",
    });

    interviewSession = await InterviewSession.create({
      templateId: interviewTemplate._id,
      interviewCode: interviewTemplate.interviewCode,
      candidateId: studentUser._id,
      candidateEmail: studentUser.email,
      candidateName: studentUser.name,
      registerId: studentUser.registerId,
      attemptNumber: 1,
      conversationState: "WAITING_FOR_STUDENT",
      status: "active",
      expiresAt: new Date(Date.now() + 5 * 60 * 1000),
    });
  });

  after(async () => {
    const collectionsToDrop = [
      cbtExam?.examCode ? `${cbtExam.examCode}_results` : null,
      notepadExam?.examCode ? `${notepadExam.examCode}_results` : null,
    ].filter(Boolean);
    for (const colName of collectionsToDrop) {
      try {
        await mongoose.connection.dropCollection(colName);
      } catch {}
    }
    if (codingExam?._id) {
      await ExamViolation.deleteMany({ examId: codingExam._id });
      await CodingExamSettings.deleteMany({ examId: codingExam._id });
      await CodingExam.deleteMany({ _id: codingExam._id });
    }
    if (codingAttempt?._id) await CandidateCodingAttempt.deleteMany({ _id: codingAttempt._id });
    if (cbtExam?._id || notepadExam?._id) {
      await Exam.deleteMany({ _id: { $in: [cbtExam?._id, notepadExam?._id].filter(Boolean) } });
    }
    if (interviewSession?._id) {
      await InterviewReport.deleteMany({ sessionId: interviewSession._id });
      await InterviewSession.deleteMany({ _id: interviewSession._id });
    }
    if (interviewTemplate?._id) await InterviewTemplate.deleteMany({ _id: interviewTemplate._id });
    if (studentUser?._id) await User.deleteMany({ _id: studentUser._id });
    await mongoose.disconnect();
  });

  it("CodingExamSettings defaults to disable_attempts + max 3, and 3rd combined strike directly terminates", async () => {
    const defaultSettings = await CodingExamSettings.findOne({ examId: codingExam._id }).lean();
    assert.equal(defaultSettings.thresholdAction, "disable_attempts");
    assert.equal(defaultSettings.autoDisqualifyOnMaxViolations, true);
    assert.equal(defaultSettings.maxTabSwitches, 3);
    assert.equal(defaultSettings.maxFullscreenExits, 3);

    const authUser = { id: studentUser._id.toString(), email: studentUser.email, role: "student" };

    // Strike 1: Fullscreen exit
    const r1 = await violationService.recordCandidateViolation(
      await CandidateCodingAttempt.findById(codingAttempt._id),
      {
        violationType: "FULLSCREEN_EXIT",
        details: "Exited fullscreen #1",
        severity: "high",
      },
      authUser
    );
    assert.equal(r1.isTerminated, false);
    assert.equal(r1.fullscreenExitCount, 1);

    // Strike 2: Tab switch
    const r2 = await violationService.recordCandidateViolation(
      await CandidateCodingAttempt.findById(codingAttempt._id),
      {
        violationType: "TAB_SWITCH",
        details: "Tab switch #2",
        severity: "medium",
      },
      authUser
    );
    assert.equal(r2.isTerminated, false);
    assert.equal(r2.tabSwitchCount, 1);

    // Strike 3 (combined 1 + 2 = 3): Window blur / fullscreen exit -> directly terminates!
    const r3 = await violationService.recordCandidateViolation(
      await CandidateCodingAttempt.findById(codingAttempt._id),
      {
        violationType: "FULLSCREEN_EXIT",
        details: "Exited fullscreen #3",
        severity: "high",
      },
      authUser
    );
    assert.equal(r3.isTerminated, true);
    assert.equal(r3.attemptsDisabled, true);
    assert.equal(r3.status, "terminated");
  });

  it("Coding violationService immediately terminates on RETURN_TIMEOUT (5s expiry)", async () => {
    const secondAttempt = await CandidateCodingAttempt.create({
      examId: codingExam._id,
      examCode: codingExam.examCode,
      candidateId: studentUser._id,
      candidateEmail: `timeout_${studentUser.email}`,
      candidateName: studentUser.name,
      status: "in_progress",
      startedAt: new Date(),
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    });
    try {
      const res = await violationService.recordCandidateViolation(
        secondAttempt,
        {
          violationType: "RETURN_TIMEOUT",
          details: "Failed to return within 5 seconds",
          severity: "high",
        },
        { id: studentUser._id.toString(), email: `timeout_${studentUser.email}`, role: "student" }
      );
      assert.equal(res.isTerminated, true);
      assert.equal(res.attemptsDisabled, true);
      assert.equal(res.status, "terminated");
    } finally {
      await ExamViolation.deleteMany({ attemptId: secondAttempt._id });
      await CandidateCodingAttempt.deleteMany({ _id: secondAttempt._id });
    }
  });

  it("CBT and NotePad Code submitExam persist terminated: true + terminationReason", async () => {
    const cbtRes = makeMockRes();
    await examController.submitExam(
      {
        params: { examCode: cbtExam.examCode },
        body: {
          studentName: studentUser.name,
          studentEmail: studentUser.email,
          answers: [],
          terminated: true,
          tabSwitched: true,
          tabSwitchCount: 3,
          fullScreenExitCount: 0,
          terminationReason: "Did not return to fullscreen within 5 seconds.",
        },
      },
      cbtRes
    );
    assert.equal(cbtRes.statusCode, 200);
    const storedCbt = await mongoose.connection
      .collection(`${cbtExam.examCode}_results`)
      .findOne({ studentEmail: studentUser.email });
    assert.equal(storedCbt.terminated, true);
    assert.equal(storedCbt.terminationReason, "Did not return to fullscreen within 5 seconds.");

    const notepadRes = makeMockRes();
    await examController.submitExam(
      {
        params: { examCode: notepadExam.examCode },
        body: {
          studentName: studentUser.name,
          studentEmail: studentUser.email,
          assignedSet: "Set A",
          codeSubmissions: [{ questionIndex: 0, code: "class Main {}" }],
          terminated: true,
          tabSwitched: true,
          tabSwitchCount: 1,
          fullScreenExitCount: 2,
          terminationReason: "Exceeded 3 fullscreen exits / tab switches.",
        },
      },
      notepadRes
    );
    assert.equal(notepadRes.statusCode, 200);
    const storedNotepad = await mongoose.connection
      .collection(`${notepadExam.examCode}_results`)
      .findOne({ studentEmail: studentUser.email });
    assert.equal(storedNotepad.terminated, true);
    assert.equal(storedNotepad.terminationReason, "Exceeded 3 fullscreen exits / tab switches.");
  });

  it("AI Voice Interview finishSession persists terminated status, terminationReason, and exit/switch counts", async () => {
    const result = await interviewEngineService.finishSession(
      interviewSession._id.toString(),
      { id: studentUser._id.toString(), email: studentUser.email, role: "student" },
      {
        reason: "terminated",
        terminationReason: "Did not return to fullscreen and exam tab within 5 seconds.",
        terminatedBy: "proctoring_guard",
        tabSwitchCount: 1,
        fullScreenExitCount: 1,
      }
    );

    assert.equal(result.status, "terminated");
    assert.equal(result.terminated, true);
    assert.equal(result.terminationReason, "Did not return to fullscreen and exam tab within 5 seconds.");
    assert.equal(result.tabSwitchCount, 1);
    assert.equal(result.fullScreenExitCount, 1);

    const dbSession = await InterviewSession.findById(interviewSession._id).lean();
    assert.equal(dbSession.status, "terminated");
    assert.ok(dbSession.terminatedAt);
    assert.equal(dbSession.terminatedBy, "proctoring_guard");
    assert.equal(dbSession.tabSwitchCount, 1);
    assert.equal(dbSession.fullScreenExitCount, 1);
  });
});
