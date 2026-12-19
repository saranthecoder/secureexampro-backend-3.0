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

const {
  fisherYatesShuffle,
  generateSeatingPlanPayload,
  auditSeatingConflicts,
} = require("../src/services/seatingAllocationService");
const seatingController = require("../src/controller/seatingController");
const examController = require("../src/controller/examController");
const codingCandidateService = require("../src/services/coding/codingCandidateService");

const RUN_ID = `seat_${Date.now().toString(36)}`;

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

describe("Classroom Seating Arrangement & Fisher-Yates Anti-Adjacent Allocation", () => {
  let cbtExam;
  let notepadExam;
  let codingExam;
  let codingQuestions = [];
  let students = [];

  before(async () => {
    await connectDB();

    for (let i = 1; i <= 20; i++) {
      const s = await User.create({
        name: `Seating Student ${i}`,
        email: `seat_s${i}_${RUN_ID}@test.local`,
        registerId: `SEAT${RUN_ID}_${String(i).padStart(2, "0")}`.toUpperCase(),
        rollNumber: `SEAT${RUN_ID}_${String(i).padStart(2, "0")}`.toUpperCase(),
        pin: "123456",
        role: "student",
      });
      students.push(s);
    }

    const cbtQuestions = Array.from({ length: 10 }, (_, idx) => ({
      question: `CBT Question ${idx + 1}?`,
      options: { A: "A1", B: "B1", C: "C1", D: "D1" },
      correctAnswer: "A",
      marks: 2,
      questionType: "MCQ",
      section: "Core",
    }));

    cbtExam = await Exam.create({
      title: `Seating CBT ${RUN_ID}`,
      examCode: `SEATCBT_${RUN_ID}`.toUpperCase(),
      duration: 45,
      startTime: new Date(Date.now() - 5 * 60 * 1000),
      endTime: new Date(Date.now() + 60 * 60 * 1000),
      assessmentType: "standard",
      questions: cbtQuestions,
      createdBy: "coreadmin@secureexam.com",
    });

    notepadExam = await Exam.create({
      title: `Seating NotePad ${RUN_ID}`,
      examCode: `SEATNP_${RUN_ID}`.toUpperCase(),
      duration: 60,
      startTime: new Date(Date.now() - 5 * 60 * 1000),
      endTime: new Date(Date.now() + 60 * 60 * 1000),
      assessmentType: "paper_code",
      createdBy: "coreadmin@secureexam.com",
      questionSets: ["Set A", "Set B", "Set C", "Set D"].map((setName) => ({
        setName,
        problems: [
          { title: `${setName} P1`, language: "java", marks: 25, problemStatement: "Solve P1" },
          { title: `${setName} P2`, language: "java", marks: 25, problemStatement: "Solve P2" },
        ],
      })),
    });

    codingExam = await CodingExam.create({
      title: `Seating Coding ${RUN_ID}`,
      examCode: `SEATCOD_${RUN_ID}`.toUpperCase(),
      durationMinutes: 45,
      startTime: new Date(Date.now() - 5 * 60 * 1000),
      endTime: new Date(Date.now() + 60 * 60 * 1000),
      status: "published",
      questionsPerCandidate: 2,
      assignedCandidates: students.map((s) => s.email),
      createdBy: "coreadmin@secureexam.com",
    });
    await CodingExamSettings.create({ examId: codingExam._id });

    for (let q = 1; q <= 6; q++) {
      const cq = await CodingQuestion.create({
        examId: codingExam._id,
        title: `Coding Pool Q${q}`,
        difficulty: "Medium",
        problemStatement: `Solve coding problem ${q}`,
        maxMarks: 50,
        createdBy: "coreadmin@secureexam.com",
      });
      codingQuestions.push(cq);
    }
    codingExam.questionIds = codingQuestions.map((q) => q._id);
    await codingExam.save();
  });

  after(async () => {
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

  it("Fisher-Yates produces O(n) exact permutation with deterministic seed and distinct seat sequences", () => {
    const items = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    const p1 = fisherYatesShuffle(items, "hall_a_r1_c1");
    const p1Repeat = fisherYatesShuffle(items, "hall_a_r1_c1");
    const p2 = fisherYatesShuffle(items, "hall_a_r1_c2");

    assert.deepEqual(p1, p1Repeat);
    assert.deepEqual([...p1].sort((a, b) => a - b), items);
    assert.notDeepEqual(p1, p2);
  });

  it("allocates 8-neighbor conflict-free Sets A-D for NotePad Code and pushes seatInfo + assignedSet on getExamByCode", async () => {
    const payload = generateSeatingPlanPayload({
      examCode: notepadExam.examCode,
      examTitle: notepadExam.title,
      examType: "notepad",
      roomName: "Lab 1",
      rows: 4,
      columns: 5,
      neighborMode: "8-way",
      seatingOrderMode: "fisher_yates",
      students,
      availableSets: ["Set A", "Set B", "Set C", "Set D"],
      questionCount: 2,
    });

    assert.equal(payload.occupiedCount, 20);
    assert.equal(payload.conflictCount, 0);

    const savedPlan = await ExamSeatingPlan.create(payload);
    const firstSeat = savedPlan.seats.find((s) => Boolean(s.studentEmail));
    assert.ok(firstSeat);

    const res = makeMockRes();
    await examController.getExamByCode(
      {
        params: { examCode: notepadExam.examCode },
        query: { email: firstSeat.studentEmail },
      },
      res
    );
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.seatInfo.seatLabel, firstSeat.seatLabel);
    assert.equal(res.body.seatInfo.assignedSet, firstSeat.assignedSet);
  });

  it("allocates 8-neighbor conflict-free Fisher-Yates question orders for CBT and returns exact seat question sequence", async () => {
    const genRes = makeMockRes();
    await seatingController.generateSeatingPlan(
      {
        params: { examCode: cbtExam.examCode },
        body: {
          roomName: "Main Hall",
          rows: 4,
          columns: 5,
          neighborMode: "8-way",
          seatingOrderMode: "fisher_yates",
          students: students.map((s) => ({
            name: s.name,
            email: s.email,
            registerId: s.registerId,
          })),
        },
      },
      genRes
    );

    assert.equal(genRes.statusCode, 200);
    assert.equal(genRes.body.plan.conflictCount, 0);
    assert.equal(genRes.body.plan.occupiedCount, 20);

    const seatedCand = genRes.body.plan.seats.find((s) => Boolean(s.studentEmail));
    const examRes = makeMockRes();
    await examController.getExamByCode(
      {
        params: { examCode: cbtExam.examCode },
        query: { email: seatedCand.studentEmail },
      },
      examRes
    );

    assert.equal(examRes.statusCode, 200);
    assert.equal(examRes.body.seatInfo.seatLabel, seatedCand.seatLabel);
    const expectedFirstQuestion = cbtExam.questions[seatedCand.questionOrder[0]].question;
    assert.equal(examRes.body.questions[0].question, expectedFirstQuestion);
  });

  it("allocates Coding LeetCode seat questions without adjacent Q1 collisions and serves them on startExam", async () => {
    const genRes = makeMockRes();
    await seatingController.generateSeatingPlan(
      {
        params: { examCode: codingExam.examCode },
        body: {
          roomName: "Coding Lab",
          rows: 4,
          columns: 5,
          neighborMode: "8-way",
          seatingOrderMode: "register_id",
          blockedSeats: [{ row: 2, col: 3 }],
          students: students.slice(0, 19).map((s) => ({
            name: s.name,
            email: s.email,
            registerId: s.registerId,
          })),
        },
      },
      genRes
    );

    assert.equal(genRes.statusCode, 200);
    assert.equal(genRes.body.plan.totalDesks, 19);
    assert.equal(genRes.body.plan.occupiedCount, 19);
    assert.equal(genRes.body.plan.conflictCount, 0);

    const seated = genRes.body.plan.seats.find((s) => !s.blocked && s.studentEmail);
    const studentObj = students.find((s) => s.email === seated.studentEmail);
    const authUser = {
      id: studentObj._id.toString(),
      email: studentObj.email,
      name: studentObj.name,
      registerId: studentObj.registerId,
      role: "student",
    };

    await codingCandidateService.startExam(codingExam._id.toString(), authUser, {});
    const workspace = await codingCandidateService.getExamQuestions(codingExam._id.toString(), authUser, {});

    assert.equal(workspace.seatInfo.seatLabel, seated.seatLabel);
    assert.deepEqual(
      workspace.questions.map((q) => q._id.toString()),
      seated.assignedQuestionIds
    );
  });

  it("supports latest-joined catalog order, custom headCount/sets preview-then-save, and auto-allocation on student entry", async () => {
    const catRes = makeMockRes();
    await seatingController.getSeatingCatalog({}, catRes);
    assert.equal(catRes.statusCode, 200);
    assert.equal(catRes.body.success, true);
    assert.ok(Array.isArray(catRes.body.students) && catRes.body.students.length >= 20);
    assert.ok("createdAt" in catRes.body.students[0]);

    // Preview custom 4x3 classroom with custom headCount=10, customSetCount=4, custom labels & Qs/student=5 on CBT
    const previewRes = makeMockRes();
    await seatingController.previewSeatingPlan(
      {
        params: { examCode: cbtExam.examCode },
        body: {
          roomName: "Custom Hall B",
          rows: 3,
          columns: 4,
          headCount: 10,
          customSetCount: 4,
          customSetLabels: ["Alpha", "Beta", "Gamma", "Delta"],
          customQuestionsPerStudent: 5,
          neighborMode: "8-way",
          seatingOrderMode: "fisher_yates",
          students: students.map((s) => ({
            name: s.name,
            email: s.email,
            registerId: s.registerId,
          })),
        },
      },
      previewRes
    );

    assert.equal(previewRes.statusCode, 200);
    assert.equal(previewRes.body.isPreview, true);
    assert.equal(previewRes.body.plan.status, "draft");
    assert.equal(previewRes.body.plan.occupiedCount, 10);
    assert.equal(previewRes.body.plan.customSetCount, 4);
    assert.deepEqual(previewRes.body.plan.customSetLabels, ["Alpha", "Beta", "Gamma", "Delta"]);
    assert.equal(previewRes.body.plan.conflictCount, 0);

    // Save the previewed classroom order
    const saveRes = makeMockRes();
    await seatingController.saveSeatingPlan(
      {
        params: { examCode: cbtExam.examCode },
        body: previewRes.body.plan,
      },
      saveRes
    );
    assert.equal(saveRes.statusCode, 200);
    assert.equal(saveRes.body.plan.status, "saved");
    assert.equal(saveRes.body.plan.occupiedCount, 10);

    const targetSeat = saveRes.body.plan.seats.find((s) => Boolean(s.studentEmail) && s.seatLabel);
    assert.ok(["Alpha", "Beta", "Gamma", "Delta"].includes(targetSeat.assignedSet));
    assert.equal(targetSeat.questionOrder.length, 5);

    const enterRes = makeMockRes();
    await examController.getExamByCode(
      {
        params: { examCode: cbtExam.examCode },
        query: { email: targetSeat.studentEmail },
      },
      enterRes
    );
    assert.equal(enterRes.statusCode, 200);
    assert.equal(enterRes.body.seatInfo.roomName, "Custom Hall B");
    assert.equal(enterRes.body.seatInfo.assignedSet, targetSeat.assignedSet);
    assert.equal(enterRes.body.questions.length, 5);

    // NotePad Code with 4 custom virtual sets (mapped on top of 4 sets) + checkStudentStatus auto-allocation
    const npSaveRes = makeMockRes();
    await seatingController.saveSeatingPlan(
      {
        params: { examCode: notepadExam.examCode },
        body: {
          roomName: "Custom Lab 2",
          rows: 3,
          columns: 4,
          headCount: 12,
          customSetCount: 4,
          customSetLabels: ["Paper-1", "Paper-2", "Paper-3", "Paper-4"],
          neighborMode: "8-way",
          seatingOrderMode: "fisher_yates",
          students: students.slice(0, 12).map((s) => ({
            name: s.name,
            email: s.email,
            registerId: s.registerId,
          })),
        },
      },
      npSaveRes
    );
    assert.equal(npSaveRes.statusCode, 200);
    assert.equal(npSaveRes.body.plan.status, "saved");
    assert.equal(npSaveRes.body.plan.occupiedCount, 12);
    assert.equal(npSaveRes.body.plan.conflictCount, 0);

    const npSeat = npSaveRes.body.plan.seats.find((s) => Boolean(s.studentEmail));
    const statusRes = makeMockRes();
    await examController.checkStudentStatus(
      {
        params: { examCode: notepadExam.examCode, email: npSeat.studentEmail },
      },
      statusRes
    );
    assert.equal(statusRes.statusCode, 200);
    assert.equal(statusRes.body.assignedSet, npSeat.assignedSet);

    const npEnterRes = makeMockRes();
    await examController.getExamByCode(
      {
        params: { examCode: notepadExam.examCode },
        query: { email: npSeat.studentEmail },
      },
      npEnterRes
    );
    assert.equal(npEnterRes.statusCode, 200);
    assert.equal(npEnterRes.body.seatInfo.assignedSet, npSeat.assignedSet);
    assert.ok(
      npEnterRes.body.questionSets.some((qs) => qs.setName === npSeat.assignedSet),
      "Virtual custom set should be present in sanitized questionSets"
    );
  });
});
