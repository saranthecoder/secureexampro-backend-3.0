require("dotenv").config();
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const connectDB = require("../src/config/db");
const User = require("../src/models/User");
const Exam = require("../src/models/Exam");
const CodingExam = require("../src/models/CodingExam");
const CodingQuestion = require("../src/models/CodingQuestion");
const CodingExamSettings = require("../src/models/CodingExamSettings");
const CandidateCodingAttempt = require("../src/models/CandidateCodingAttempt");
const ExamSeatingPlan = require("../src/models/ExamSeatingPlan");
const ClassroomSession = require("../src/models/ClassroomSession");

const classroomController = require("../src/controller/classroomController");
const examController = require("../src/controller/examController");
const codingCandidateService = require("../src/services/coding/codingCandidateService");
const { syncScheduledClassrooms } = require("../src/services/classroomSessionService");

const RUN_ID = `cls_${Date.now().toString(36)}`;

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

describe("Live Virtual Classroom End-to-End Orchestration", () => {
  let cbtExam;
  let notepadExam;
  let codingExam;
  let codingQs = [];
  let students = [];
  let classroomCode = "";

  before(async () => {
    await connectDB();

    for (let i = 1; i <= 10; i++) {
      const u = await User.create({
        name: `Classroom Candidate ${i}`,
        email: `cls_stu_${i}_${RUN_ID}@test.local`,
        registerId: `CLS${RUN_ID}_${String(i).padStart(2, "0")}`.toUpperCase(),
        rollNumber: `CLS${RUN_ID}_${String(i).padStart(2, "0")}`.toUpperCase(),
        pin: "123456",
        role: "student",
      });
      students.push(u);
    }

    cbtExam = await Exam.create({
      title: `Classroom CBT ${RUN_ID}`,
      examCode: `CLSCBT_${RUN_ID}`.toUpperCase(),
      duration: 45,
      startTime: new Date(Date.now() - 5 * 60 * 1000),
      endTime: new Date(Date.now() + 60 * 60 * 1000),
      assessmentType: "standard",
      questions: Array.from({ length: 8 }, (_, idx) => ({
        question: `Classroom MCQ ${idx + 1}?`,
        options: { A: "1", B: "2", C: "3", D: "4" },
        correctAnswer: "A",
        marks: 2,
        questionType: "MCQ",
        section: "General",
      })),
      createdBy: "coreadmin@secureexam.com",
    });

    notepadExam = await Exam.create({
      title: `Classroom NotePad ${RUN_ID}`,
      examCode: `CLSNP_${RUN_ID}`.toUpperCase(),
      duration: 60,
      startTime: new Date(Date.now() - 5 * 60 * 1000),
      endTime: new Date(Date.now() + 60 * 60 * 1000),
      assessmentType: "paper_code",
      createdBy: "coreadmin@secureexam.com",
      questionSets: ["Set A", "Set B", "Set C", "Set D"].map((setName) => ({
        setName,
        problems: [
          { title: `${setName} Task 1`, language: "java", marks: 50, problemStatement: "Write Java code" },
        ],
      })),
    });

    codingExam = await CodingExam.create({
      title: `Classroom Coding ${RUN_ID}`,
      examCode: `CLSCOD_${RUN_ID}`.toUpperCase(),
      durationMinutes: 60,
      startTime: new Date(Date.now() - 5 * 60 * 1000),
      endTime: new Date(Date.now() + 60 * 60 * 1000),
      status: "published",
      questionsPerCandidate: 2,
      assignedCandidates: [],
      createdBy: "coreadmin@secureexam.com",
    });
    await CodingExamSettings.create({ examId: codingExam._id });

    for (let q = 1; q <= 5; q++) {
      const cq = await CodingQuestion.create({
        examId: codingExam._id,
        title: `Classroom Coding Q${q}`,
        difficulty: "Medium",
        problemStatement: `Solve Q${q}`,
        maxMarks: 50,
        createdBy: "coreadmin@secureexam.com",
      });
      codingQs.push(cq);
    }
    codingExam.questionIds = codingQs.map((q) => q._id);
    await codingExam.save();
  });

  after(async () => {
    if (classroomCode) {
      await ClassroomSession.deleteMany({ classroomCode });
    }
    await ExamSeatingPlan.deleteMany({
      examCode: { $in: [cbtExam.examCode, notepadExam.examCode, codingExam.examCode] },
    });
    await CandidateCodingAttempt.deleteMany({ examId: codingExam._id });
    await CodingQuestion.deleteMany({ examId: codingExam._id });
    await CodingExamSettings.deleteMany({ examId: codingExam._id });
    await CodingExam.deleteMany({ _id: codingExam._id });
    await Exam.deleteMany({ _id: { $in: [cbtExam._id, notepadExam._id] } });
    await User.deleteMany({ _id: { $in: students.map((s) => s._id) } });
    await mongoose.disconnect();
  });

  it("creates classroom code, admits students, assigns seating, launches CBT & NotePad manually and auto-launches Coding on schedule", async () => {
    const createRes = makeMockRes();
    await classroomController.createClassroom(
      {
        body: {
          title: `Placement Classroom ${RUN_ID}`,
          roomName: "Hall C",
          rows: 2,
          columns: 5,
          neighborMode: "8-way",
          seatingOrderMode: "fisher_yates",
          rounds: [
            { examCode: cbtExam.examCode, examType: "cbt", customSetCount: 4, autoLaunch: false },
            { examCode: notepadExam.examCode, examType: "notepad", customSetCount: 4, autoLaunch: false },
            {
              examCode: codingExam.examCode,
              examType: "coding",
              customSetCount: 4,
              scheduledStartTime: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
              scheduledEndTime: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
              autoLaunch: true,
            },
          ],
        },
      },
      createRes
    );

    assert.equal(createRes.statusCode, 201);
    classroomCode = createRes.body.classroom.classroomCode;
    assert.ok(classroomCode.startsWith("CLS-"));
    assert.equal(createRes.body.classroom.rounds.length, 3);

    // 9 students request entry; admin accepts 8 and rejects 1
    for (let i = 0; i < 9; i++) {
      const joinRes = makeMockRes();
      await classroomController.joinClassroom(
        {
          params: { code: classroomCode },
          body: {
            studentEmail: students[i].email,
            studentName: students[i].name,
            registerId: students[i].registerId,
          },
        },
        joinRes
      );
      assert.equal(joinRes.statusCode, 200);
      assert.equal(joinRes.body.participant.status, "pending");
    }

    const rejectRes = makeMockRes();
    await classroomController.admitOrRejectParticipants(
      {
        params: { code: classroomCode },
        body: { action: "reject", emails: [students[8].email] },
      },
      rejectRes
    );
    assert.equal(rejectRes.statusCode, 200);

    const admitAllRes = makeMockRes();
    await classroomController.admitOrRejectParticipants(
      {
        params: { code: classroomCode },
        body: { action: "admit_all" },
      },
      admitAllRes
    );
    assert.equal(admitAllRes.statusCode, 200);
    const admitted = admitAllRes.body.classroom.participants.filter((p) => p.status === "admitted");
    assert.equal(admitted.length, 8);

    // Assign Classroom Seating Order
    const seatRes = makeMockRes();
    await classroomController.assignSeating(
      {
        params: { code: classroomCode },
        body: { rows: 2, columns: 5, seatingOrderMode: "fisher_yates", reshuffle: true },
      },
      seatRes
    );
    assert.equal(seatRes.statusCode, 200);
    const seatedParticipants = seatRes.body.classroom.participants.filter((p) => p.status === "admitted");
    assert.ok(seatedParticipants.every((p) => Boolean(p.seatLabel)));

    // Launch Round 1 (CBT)
    const r1Res = makeMockRes();
    await classroomController.launchRound(
      { params: { code: classroomCode, roundIndex: "1" } },
      r1Res
    );
    assert.equal(r1Res.statusCode, 200);
    assert.equal(r1Res.body.round.status, "live");
    assert.equal(r1Res.body.round.conflictCount, 0);

    const firstStu = seatedParticipants[0];
    const cbtEnterRes = makeMockRes();
    await examController.getExamByCode(
      { params: { examCode: cbtExam.examCode }, query: { email: firstStu.studentEmail } },
      cbtEnterRes
    );
    assert.equal(cbtEnterRes.statusCode, 200);
    assert.equal(cbtEnterRes.body.seatInfo.seatLabel, firstStu.seatLabel);
    assert.equal(cbtEnterRes.body.seatInfo.assignedSet, "");
    assert.ok(Array.isArray(cbtEnterRes.body.seatInfo.questionOrder) && cbtEnterRes.body.seatInfo.questionOrder.length > 0);

    // Launch Round 2 (NotePad Code) -> keeps exact same classroom seat, allocates fresh NotePad Set!
    const r2Res = makeMockRes();
    await classroomController.launchRound(
      { params: { code: classroomCode, roundIndex: "2" } },
      r2Res
    );
    assert.equal(r2Res.statusCode, 200);
    assert.equal(r2Res.body.round.status, "live");
    assert.equal(r2Res.body.round.conflictCount, 0);

    const npEnterRes = makeMockRes();
    await examController.getExamByCode(
      { params: { examCode: notepadExam.examCode }, query: { email: firstStu.studentEmail } },
      npEnterRes
    );
    assert.equal(npEnterRes.statusCode, 200);
    assert.equal(npEnterRes.body.seatInfo.seatLabel, firstStu.seatLabel);
    assert.ok(["Set A", "Set B", "Set C", "Set D"].includes(npEnterRes.body.seatInfo.assignedSet));

    // Close Round 2 & simulate Round 3 reaching scheduledStartTime for automatic launch!
    const closeR2 = makeMockRes();
    await classroomController.closeRound({ params: { code: classroomCode, roundIndex: "2" } }, closeR2);
    assert.equal(closeR2.statusCode, 200);

    await ClassroomSession.updateOne(
      { classroomCode, "rounds.roundIndex": 3 },
      { $set: { "rounds.$.scheduledStartTime": new Date(Date.now() - 5000) } }
    );
    await syncScheduledClassrooms(classroomCode, examController.syncSeatingSetAllocations);

    const stateAfterAuto = makeMockRes();
    await classroomController.getClassroomState({ params: { code: classroomCode } }, stateAfterAuto);
    assert.equal(stateAfterAuto.statusCode, 200);
    const round3 = stateAfterAuto.body.classroom.rounds.find((r) => r.roundIndex === 3);
    assert.equal(round3.status, "live");
    assert.equal(round3.conflictCount, 0);

    const authUser = {
      id: students[0]._id.toString(),
      email: students[0].email,
      name: students[0].name,
      registerId: students[0].registerId,
      role: "student",
    };
    await codingCandidateService.startExam(codingExam._id.toString(), authUser, {});
    const workspace = await codingCandidateService.getExamQuestions(codingExam._id.toString(), authUser, {});
    const stuSeat = seatedParticipants.find((p) => p.studentEmail === students[0].email);
    assert.equal(workspace.seatInfo.seatLabel, stuSeat.seatLabel);
    assert.equal(workspace.questions.length, 2);
  });
});
