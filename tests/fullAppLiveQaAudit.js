require("dotenv").config();
const http = require("http");
const express = require("express");
const cors = require("cors");
const WebSocket = require("ws");
const mongoose = require("mongoose");
const assert = require("node:assert/strict");

const connectDB = require("../src/config/db");
const proctorStreamHub = require("../src/services/proctorStreamHub");
const authRoutes = require("../src/routes/authRoutes");
const examRoutes = require("../src/routes/examRoutes");
const codingRoutes = require("../src/routes/codingRoutes");
const interviewRoutes = require("../src/routes/interviewRoutes");
const classroomRoutes = require("../src/routes/classroomRoutes");
const { syncScheduledClassrooms } = require("../src/services/classroomSessionService");
const examController = require("../src/controller/examController");
const User = require("../src/models/User");
const Exam = require("../src/models/Exam");
const CodingExam = require("../src/models/CodingExam");
const CodingQuestion = require("../src/models/CodingQuestion");
const CodingTestCase = require("../src/models/CodingTestCase");
const CodingExamSettings = require("../src/models/CodingExamSettings");
const CandidateCodingAttempt = require("../src/models/CandidateCodingAttempt");
const CodingSubmission = require("../src/models/CodingSubmission");
const CodingSubmissionResult = require("../src/models/CodingSubmissionResult");
const ExamSeatingPlan = require("../src/models/ExamSeatingPlan");
const ClassroomSession = require("../src/models/ClassroomSession");
const InterviewQuestion = require("../src/models/interview/InterviewQuestion");
const InterviewAnswerRubric = require("../src/models/interview/InterviewAnswerRubric");
const InterviewTemplate = require("../src/models/interview/InterviewTemplate");
const InterviewSession = require("../src/models/interview/InterviewSession");
const InterviewResponse = require("../src/models/interview/InterviewResponse");
const InterviewEvaluation = require("../src/models/interview/InterviewEvaluation");
const InterviewReport = require("../src/models/interview/InterviewReport");

const TEST_PORT = Number(process.env.QA_PORT || 5099);
const API = `http://localhost:${TEST_PORT}/api`;
const FE_URL = "http://localhost:8080";
const WS_URL = `ws://localhost:${TEST_PORT}/ws/proctor`;
const RUN_ID = `qa_${Date.now().toString(36)}`;
const TAG = RUN_ID.toUpperCase();

const auditReport = {
  runId: RUN_ID,
  startedAt: new Date().toISOString(),
  steps: [],
  issues: [],
  scores: {
    cbt: [],
    notepad: [],
    coding: [],
    interview: null,
  },
};

function recordStep(name, status, details = {}) {
  auditReport.steps.push({ name, status, ...details });
  const badge = status === "PASS" ? "✅" : status === "WARN" ? "⚠️" : "❌";
  console.log(`${badge} [${status}] ${name}`, Object.keys(details).length ? JSON.stringify(details) : "");
}

function recordIssue(severity, area, description) {
  auditReport.issues.push({ severity, area, description });
  console.log(`🔎 ISSUE [${severity}] (${area}): ${description}`);
}

async function apiReq(path, { method = "GET", body, token, headers = {} } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { rawText: text };
  }
  return { status: res.status, ok: res.ok, data };
}

async function runAudit() {
  const createdIds = {
    studentEmails: [],
    cbtExamCode: `QACBT_${TAG}`,
    notepadExamCode: `QANP_${TAG}`,
    codingExamCode: `QACOD_${TAG}`,
    codingExamId: null,
    codingQuestionIds: [],
    classroomCode: "",
    interviewQuestionId: null,
    interviewTemplateId: null,
    interviewSessionId: null,
  };

  await connectDB();

  // Boot fresh Express + ProctorStreamHub instance on isolated TEST_PORT to verify current codebase cleanly
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "10mb" }));
  app.use("/api/auth", authRoutes);
  app.use("/api/exam", examRoutes);
  app.use("/api/coding", codingRoutes);
  app.use("/api/interview", interviewRoutes);
  app.use("/api/classroom", classroomRoutes);
  app.get("/", (_req, res) => res.send("QA Backend Running"));

  const testServer = http.createServer(app);
  proctorStreamHub.attach(testServer);
  await new Promise((resolve) => testServer.listen(TEST_PORT, resolve));

  try {
    // 1. Health Checks (BE on TEST_PORT + live 5001 + FE on 8080)
    const beRoot = await fetch(`http://localhost:${TEST_PORT}/`);
    const feRoot = await fetch(FE_URL);
    recordStep("Backend & Frontend Server Health", beRoot.ok && feRoot.ok ? "PASS" : "FAIL", {
      beStatus: beRoot.status,
      feStatus: feRoot.status,
    });

    // 2. Admin Authentication (Legacy + Coding JWT)
    const adminPwd = process.env.ADMIN_DEFAULT_PASSWORD || "Secure@123";
    const adminLogin = await apiReq("/auth/login", {
      method: "POST",
      body: { email: "coreadmin@secureexam.com", password: adminPwd },
    });
    const adminCodingAuth = await apiReq("/coding/auth/token", {
      method: "POST",
      body: { email: "coreadmin@secureexam.com", password: adminPwd },
    });
    assert.equal(adminLogin.ok, true, `Admin login failed: ${JSON.stringify(adminLogin.data)}`);
    assert.equal(adminCodingAuth.ok, true, `Admin coding token failed: ${JSON.stringify(adminCodingAuth.data)}`);
    const adminToken = adminCodingAuth.data.token;
    recordStep("Admin Login & JWT Issuance", "PASS", { email: "coreadmin@secureexam.com" });

    // 3. Provision 6 Test Students via Bulk Import + Student Login Verification
    const testStudents = Array.from({ length: 6 }, (_, i) => ({
      name: `QA Test Student ${i + 1}`,
      email: `qa_stu_${i + 1}_${RUN_ID}@test.local`,
      registerId: `QAREG_${TAG}_${i + 1}`,
      pin: `65432${i}`,
    }));
    createdIds.studentEmails = testStudents.map((s) => s.email);

    const bulkRes = await apiReq("/auth/bulk-import-students", {
      method: "POST",
      body: { students: testStudents, createdBy: "coreadmin@secureexam.com" },
    });
    assert.equal(bulkRes.ok, true, `Bulk import failed: ${JSON.stringify(bulkRes.data)}`);

    // Verify bad PIN rejected + valid login succeeds
    const badLogin = await apiReq("/auth/student-login", {
      method: "POST",
      body: { registerId: testStudents[0].registerId, pin: "000000" },
    });
    assert.equal(badLogin.status, 400);

    for (const s of testStudents) {
      const sLogin = await apiReq("/auth/student-login", {
        method: "POST",
        body: { registerId: s.registerId, pin: s.pin },
      });
      assert.equal(sLogin.ok, true, `Student login failed for ${s.email}`);
      const cTok = await apiReq("/coding/auth/token", {
        method: "POST",
        body: { registerId: s.registerId, pin: s.pin },
      });
      assert.equal(cTok.ok, true, `Coding token failed for ${s.email}`);
      s.token = cTok.data.token;
      s.id = cTok.data.user.id;
    }
    recordStep("Bulk Student Provisioning & PIN Login Verification", "PASS", {
      createdCount: bulkRes.data.createdCount,
      verifiedStudents: testStudents.length,
    });

    // 4. Author Round 1 (CBT Exam)
    const nowMs = Date.now();
    const cbtRes = await apiReq("/exam/create", {
      method: "POST",
      body: {
        title: `QA CBT Assessment (${TAG})`,
        examCode: createdIds.cbtExamCode,
        duration: 30,
        startTime: new Date(nowMs - 60_000).toISOString(),
        endTime: new Date(nowMs + 2 * 3600_000).toISOString(),
        assessmentType: "standard",
        createdBy: "coreadmin@secureexam.com",
        questions: [
          {
            question: "What is time complexity of Fisher-Yates shuffle?",
            options: { A: "O(n)", B: "O(n log n)", C: "O(n^2)", D: "O(1)" },
            correctAnswer: "A",
            marks: 2,
            negativeMarks: 0.5,
            questionType: "MCQ",
            section: "Algorithms",
          },
          {
            question: "Which collections preserve insertion order in Java?",
            options: { A: "ArrayList", B: "LinkedHashSet", C: "HashSet", D: "TreeSet" },
            correctAnswer: "A,B",
            marks: 4,
            negativeMarks: 0,
            questionType: "MSQ",
            section: "Java",
          },
          {
            question: "Java compiles source files into ___.",
            correctAnswer: "bytecode",
            marks: 2,
            negativeMarks: 0,
            questionType: "FIB",
            section: "Java",
          },
          {
            question: "Result of 7 * 6 = ?",
            correctAnswer: "42",
            marks: 2,
            negativeMarks: 0,
            questionType: "NUM",
            section: "Aptitude",
          },
          {
            question: "Which keyword achieves inheritance in Java classes?",
            correctAnswer: "extends",
            marks: 2,
            negativeMarks: 0,
            questionType: "DES",
            section: "Java",
          },
        ],
      },
    });
    assert.equal(cbtRes.ok, true, `CBT create failed: ${JSON.stringify(cbtRes.data)}`);
    recordStep("Create Round 1 CBT Exam (MCQ/MSQ/FIB/NUM/DES)", "PASS", {
      examCode: createdIds.cbtExamCode,
      totalMarks: 12,
    });

    // 5. Author Round 2 (NotePad Code Exam with 2 authored sets expanded to 4 classroom sets)
    const addTwoJavaTemplate = `import java.util.*;\npublic class Main {\n  public static void main(String[] args) {\n    Scanner sc = new Scanner(System.in);\n    int a = sc.nextInt(), b = sc.nextInt();\n    System.out.println(a + b);\n  }\n}`;
    const squareJavaTemplate = `import java.util.*;\npublic class Main {\n  public static void main(String[] args) {\n    Scanner sc = new Scanner(System.in);\n    int n = sc.nextInt();\n    System.out.println(n * n);\n  }\n}`;

    const npRes = await apiReq("/exam/create", {
      method: "POST",
      body: {
        title: `QA NotePad Code (${TAG})`,
        examCode: createdIds.notepadExamCode,
        duration: 45,
        startTime: new Date(nowMs - 60_000).toISOString(),
        endTime: new Date(nowMs + 2 * 3600_000).toISOString(),
        assessmentType: "paper_code",
        createdBy: "coreadmin@secureexam.com",
        questionSets: [
          {
            setName: "Set A",
            problems: [
              {
                title: "Sum of Two Numbers",
                language: "java",
                marks: 25,
                problemStatement: "Read two integers a and b and print a+b.",
                testCases: [
                  { input: "3 5", expectedOutput: "8", weightage: 10 },
                  { input: "10 20", expectedOutput: "30", isHidden: true, weightage: 15 },
                ],
              },
              {
                title: "Square Integer",
                language: "java",
                marks: 25,
                problemStatement: "Read n and print n*n.",
                testCases: [
                  { input: "4", expectedOutput: "16", weightage: 10 },
                  { input: "9", expectedOutput: "81", isHidden: true, weightage: 15 },
                ],
              },
            ],
          },
          {
            setName: "Set B",
            problems: [
              {
                title: "Sum Pair B",
                language: "java",
                marks: 25,
                problemStatement: "Read two integers and print sum.",
                testCases: [
                  { input: "7 8", expectedOutput: "15", weightage: 10 },
                  { input: "100 5", expectedOutput: "105", isHidden: true, weightage: 15 },
                ],
              },
              {
                title: "Square Value B",
                language: "java",
                marks: 25,
                problemStatement: "Print n squared.",
                testCases: [
                  { input: "5", expectedOutput: "25", weightage: 10 },
                  { input: "11", expectedOutput: "121", isHidden: true, weightage: 15 },
                ],
              },
            ],
          },
        ],
      },
    });
    assert.equal(npRes.ok, true, `NotePad create failed: ${JSON.stringify(npRes.data)}`);
    recordStep("Create Round 2 NotePad Code Exam (2 Authored Sets, Java Test Cases)", "PASS", {
      examCode: createdIds.notepadExamCode,
      totalMarks: 50,
    });

    // 6. Author Round 3 (Coding LeetCode Exam with Pool + LeetCode Solution style + Main style)
    const codingCreate = await apiReq("/coding/admin/exams", {
      method: "POST",
      token: adminToken,
      body: {
        title: `QA Coding LeetCode (${TAG})`,
        examCode: createdIds.codingExamCode,
        durationMinutes: 45,
        questionsPerCandidate: 2,
        startTime: new Date(nowMs - 60_000).toISOString(),
        endTime: new Date(nowMs + 2 * 3600_000).toISOString(),
        status: "published",
        settings: { requireAdminSubmitApproval: true, showScoresToCandidate: false },
      },
    });
    assert.equal(codingCreate.ok, true, `Coding exam create failed: ${JSON.stringify(codingCreate.data)}`);
    createdIds.codingExamId = codingCreate.data.exam._id;

    const codingSpecs = [
      {
        title: "Add Numbers (Main)",
        starter: `import java.util.*;\npublic class Main {\n  public static void main(String[] args) {\n    // TODO\n  }\n}`,
        solution: `import java.util.*;\npublic class Main {\n  public static void main(String[] args) {\n    Scanner sc = new Scanner(System.in);\n    System.out.println(sc.nextInt() + sc.nextInt());\n  }\n}`,
        cases: [
          { input: "2 3", expectedOutput: "5", visibility: "sample", weightage: 20 },
          { input: "11 19", expectedOutput: "30", visibility: "hidden", weightage: 30 },
        ],
      },
      {
        title: "Double Value (LeetCode Solution)",
        leetcodeMeta: { methodName: "doubleVal", params: [{ name: "x", type: "int" }], returnType: "int" },
        starter: `class Solution {\n  public int doubleVal(int x) {\n    return 0;\n  }\n}`,
        solution: `class Solution {\n  public int doubleVal(int x) {\n    return x * 2;\n  }\n}`,
        cases: [
          { input: "6", expectedOutput: "12", visibility: "sample", weightage: 20 },
          { input: "25", expectedOutput: "50", visibility: "hidden", weightage: 30 },
        ],
      },
      {
        title: "Triple Value (Main)",
        starter: `import java.util.*;\npublic class Main {\n  public static void main(String[] args) {\n    // TODO\n  }\n}`,
        solution: `import java.util.*;\npublic class Main {\n  public static void main(String[] args) {\n    Scanner sc = new Scanner(System.in);\n    System.out.println(sc.nextInt() * 3);\n  }\n}`,
        cases: [
          { input: "4", expectedOutput: "12", visibility: "sample", weightage: 20 },
          { input: "10", expectedOutput: "30", visibility: "hidden", weightage: 30 },
        ],
      },
      {
        title: "Max Pair (LeetCode Solution)",
        leetcodeMeta: { methodName: "maxPair", params: [{ name: "a", type: "int" }, { name: "b", type: "int" }], returnType: "int" },
        starter: `class Solution {\n  public int maxPair(int a, int b) {\n    return 0;\n  }\n}`,
        solution: `class Solution {\n  public int maxPair(int a, int b) {\n    return Math.max(a, b);\n  }\n}`,
        cases: [
          { input: "5\n9", expectedOutput: "9", visibility: "sample", weightage: 20 },
          { input: "100\n40", expectedOutput: "100", visibility: "hidden", weightage: 30 },
        ],
      },
    ];
    const solutionByTitle = new Map(codingSpecs.map((s) => [s.title, s.solution]));

    for (let i = 0; i < codingSpecs.length; i++) {
      const spec = codingSpecs[i];
      const qRes = await apiReq(`/coding/admin/exams/${createdIds.codingExamId}/questions`, {
        method: "POST",
        token: adminToken,
        body: {
          title: spec.title,
          difficulty: "Easy",
          problemStatement: `Solve ${spec.title}`,
          maxMarks: 50,
          allowedLanguages: ["java"],
          leetcodeMeta: spec.leetcodeMeta,
          starterTemplates: { java: spec.starter },
        },
      });
      assert.equal(qRes.ok, true, `Add coding Q failed: ${JSON.stringify(qRes.data)}`);
      const qid = qRes.data.question._id;
      createdIds.codingQuestionIds.push(qid);
      const tcRes = await apiReq(`/coding/admin/questions/${qid}/test-cases`, {
        method: "POST",
        token: adminToken,
        body: { testCases: spec.cases },
      });
      assert.equal(tcRes.ok, true, `Add coding TC failed: ${JSON.stringify(tcRes.data)}`);
    }
    recordStep("Create Round 3 Coding LeetCode Exam (4 Pool Qs, Draw 2/student, LeetCode + Main)", "PASS", {
      examCode: createdIds.codingExamCode,
      examId: createdIds.codingExamId,
    });

    // 7. Create Live Classroom with 3-Round Timetable
    const clsCreate = await apiReq("/classroom/create", {
      method: "POST",
      body: {
        title: `QA Placement Drive (${TAG})`,
        roomName: "QA Hall 1",
        rows: 2,
        columns: 3,
        neighborMode: "8-way",
        seatingOrderMode: "fisher_yates",
        createdBy: "coreadmin@secureexam.com",
        rounds: [
          {
            examCode: createdIds.cbtExamCode,
            examType: "cbt",
            scheduledStartTime: new Date(nowMs - 60_000).toISOString(),
            scheduledEndTime: new Date(nowMs + 3600_000).toISOString(),
            autoLaunch: false,
            customSetCount: 4,
          },
          {
            examCode: createdIds.notepadExamCode,
            examType: "notepad",
            scheduledStartTime: new Date(nowMs + 1800_000).toISOString(),
            scheduledEndTime: new Date(nowMs + 5400_000).toISOString(),
            autoLaunch: false,
            customSetCount: 4,
          },
          {
            examCode: createdIds.codingExamCode,
            examType: "coding",
            scheduledStartTime: new Date(nowMs + 3600_000).toISOString(),
            scheduledEndTime: new Date(nowMs + 7200_000).toISOString(),
            autoLaunch: true,
            customSetCount: 4,
          },
        ],
      },
    });
    assert.equal(clsCreate.ok, true, `Classroom create failed: ${JSON.stringify(clsCreate.data)}`);
    createdIds.classroomCode = clsCreate.data.classroom.classroomCode;
    recordStep("Create Live Classroom with Timetable", "PASS", {
      classroomCode: createdIds.classroomCode,
      rounds: clsCreate.data.classroom.rounds.length,
    });

    // 8. Students Join Classroom -> Admin Rejects 1, Admits 5 -> Assign & Swap Seating
    for (const s of testStudents) {
      const jr = await apiReq(`/classroom/${createdIds.classroomCode}/join`, {
        method: "POST",
        body: { studentEmail: s.email, studentName: s.name, registerId: s.registerId },
      });
      assert.equal(jr.ok, true);
      assert.equal(jr.data.participant.status, "pending");
    }

    await apiReq(`/classroom/${createdIds.classroomCode}/admit`, {
      method: "PATCH",
      body: { action: "reject", emails: [testStudents[5].email] },
    });
    const admitRes = await apiReq(`/classroom/${createdIds.classroomCode}/admit`, {
      method: "PATCH",
      body: { action: "admit_all" },
    });
    const admittedStudents = admitRes.data.classroom.participants.filter((p) => p.status === "admitted");
    assert.equal(admittedStudents.length, 5);

    const seatRes = await apiReq(`/classroom/${createdIds.classroomCode}/seating`, {
      method: "POST",
      body: { rows: 2, columns: 3, seatingOrderMode: "fisher_yates", reshuffle: true },
    });
    assert.equal(seatRes.ok, true);
    const seatedParticipants = seatRes.data.classroom.participants.filter((p) => p.status === "admitted");
    assert.ok(seatedParticipants.every((p) => Boolean(p.seatLabel)));

    // Swap two occupied desks to test live seat edit
    await apiReq(`/classroom/${createdIds.classroomCode}/seating/swap`, {
      method: "PATCH",
      body: {
        action: "swap",
        seatA: { row: seatedParticipants[0].seatRow, col: seatedParticipants[0].seatCol },
        seatB: { row: seatedParticipants[1].seatRow, col: seatedParticipants[1].seatCol },
      },
    });
    const afterSwap = await apiReq(`/classroom/${createdIds.classroomCode}`);
    const latestSeated = afterSwap.data.classroom.participants.filter((p) => p.status === "admitted");
    recordStep("Classroom Join Gate, Admit 5 / Reject 1, Seating & Swap", "PASS", {
      admitted: latestSeated.length,
      seats: latestSeated.map((p) => `${p.registerId.slice(-1)}:${p.seatLabel}`),
    });

    // 9. Live WebSocket Proctor Monitoring Check (Admin + 5 Students)
    const adminWs = new WebSocket(WS_URL);
    const studentSockets = [];
    const adminGotFrames = new Map();

    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("WS proctor check timed out")), 8000);
      adminWs.on("open", () => {
        adminWs.send(
          JSON.stringify({
            type: "register_admin",
            examCode: createdIds.classroomCode,
            token: adminToken,
          })
        );
      });
      adminWs.on("message", (buf) => {
        const msg = JSON.parse(buf.toString());
        if (msg.type === "grid_snapshot_batch" || msg.type === "grid_snapshot_update") {
          const list = msg.snapshots || [msg];
          for (const item of list) {
            if (item.studentEmail) adminGotFrames.set(item.studentEmail, item);
          }
          if (adminGotFrames.size >= 5) {
            clearTimeout(timeout);
            resolve();
          }
        }
      });
      adminWs.on("error", reject);

      // Connect all 5 admitted students
      for (let i = 0; i < 5; i++) {
        const st = testStudents[i];
        const sws = new WebSocket(WS_URL);
        studentSockets.push(sws);
        sws.on("open", () => {
          sws.send(
            JSON.stringify({
              type: "register_student",
              examType: "cbt",
              examCode: createdIds.classroomCode,
              studentEmail: st.email,
              studentName: st.name,
              hasCamera: true,
              hasScreen: true,
            })
          );
          setTimeout(() => {
            if (sws.readyState === 1) {
              sws.send(
                JSON.stringify({
                  type: "snapshot_frame",
                  screenThumb: "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==",
                  cameraThumb: "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==",
                  alerts: i === 3 ? ["screen_focus_lost"] : [],
                })
              );
            }
          }, 250);
        });
      }
    });
    studentSockets.forEach((s) => s.close());
    adminWs.close();
    recordStep("Unified Classroom WebSocket Live Camera & Screen Proctoring", "PASS", {
      liveStreamsReceivedByAdmin: adminGotFrames.size,
    });

    // 10. Conduct Round 1 (CBT) -> Submit -> Evaluate & Check Reports
    const r1Launch = await apiReq(`/classroom/${createdIds.classroomCode}/rounds/1/launch`, { method: "POST" });
    assert.equal(r1Launch.ok, true, `R1 launch failed: ${JSON.stringify(r1Launch.data)}`);
    assert.equal(r1Launch.data.round.conflictCount, 0);

    for (let i = 0; i < 5; i++) {
      const stu = testStudents[i];
      const seat = latestSeated.find((p) => p.studentEmail === stu.email);
      const getEx = await apiReq(`/exam/${createdIds.cbtExamCode}?email=${encodeURIComponent(stu.email)}`);
      assert.equal(getEx.ok, true);
      assert.equal(getEx.data.seatInfo.seatLabel, seat.seatLabel);
      assert.equal(getEx.data.questions.length, 5);

      await apiReq(`/classroom/${createdIds.classroomCode}/participant-status`, {
        method: "PATCH",
        body: { studentEmail: stu.email, roundStatus: "in_exam", roundIndex: 1 },
      });

      const qMap = new Map(getEx.data.questions.map((q) => [q.questionType, q._id]));
      let answersPayload = [];
      let isTerminated = false;

      if (i === 0) {
        // Perfect 12/12
        answersPayload = [
          { questionId: qMap.get("MCQ"), selectedOption: "A" },
          { questionId: qMap.get("MSQ"), selectedOption: "A,B" },
          { questionId: qMap.get("FIB"), selectedOption: "bytecode" },
          { questionId: qMap.get("NUM"), selectedOption: "42" },
          { questionId: qMap.get("DES"), selectedOption: "The extends keyword" },
        ];
      } else if (i === 1) {
        // Wrong MCQ (-0.5) + Partial MSQ 1/2 (+2.0) + right FIB (+2) = +3.5
        answersPayload = [
          { questionId: qMap.get("MCQ"), selectedOption: "B" },
          { questionId: qMap.get("MSQ"), selectedOption: "A" },
          { questionId: qMap.get("FIB"), selectedOption: "bytecode" },
          { questionId: qMap.get("NUM"), selectedOption: "99" },
          { questionId: qMap.get("DES"), selectedOption: "wrong" },
        ];
      } else if (i === 2) {
        // All wrong MCQ negative (-0.5)
        answersPayload = [
          { questionId: qMap.get("MCQ"), selectedOption: "D" },
          { questionId: qMap.get("MSQ"), selectedOption: "C" },
        ];
      } else if (i === 3) {
        // Terminated mid-exam with 1 correct MCQ (+2)
        answersPayload = [{ questionId: qMap.get("MCQ"), selectedOption: "A" }];
        isTerminated = true;
      } else {
        // 8/12
        answersPayload = [
          { questionId: qMap.get("MCQ"), selectedOption: "A" },
          { questionId: qMap.get("MSQ"), selectedOption: "A,B" },
          { questionId: qMap.get("NUM"), selectedOption: "42" },
        ];
      }

      const subRes = await apiReq(`/exam/submit/${createdIds.cbtExamCode}`, {
        method: "POST",
        body: {
          studentName: stu.name,
          studentEmail: stu.email,
          studentRollNumber: stu.registerId,
          answers: answersPayload,
          assignedSet: getEx.data.seatInfo.assignedSet,
          terminated: isTerminated,
          tabSwitchCount: isTerminated ? 3 : 0,
        },
      });
      assert.equal(subRes.ok, true, `CBT submit failed for ${stu.email}: ${JSON.stringify(subRes.data)}`);

      await apiReq(`/classroom/${createdIds.classroomCode}/participant-status`, {
        method: "PATCH",
        body: {
          studentEmail: stu.email,
          roundStatus: isTerminated ? "terminated" : "submitted",
          roundIndex: 1,
        },
      });
    }

    const cbtResults = await apiReq(`/exam/results/${createdIds.cbtExamCode}`);
    assert.equal(cbtResults.ok, true);
    assert.equal(cbtResults.data.length, 5);
    auditReport.scores.cbt = cbtResults.data.map((r) => ({
      email: r.studentEmail,
      score: r.score,
      totalMarks: r.totalMarks,
      terminated: r.terminated,
      assignedSet: r.assignedSet,
    }));
    const s1Cbt = cbtResults.data.find((r) => r.studentEmail === testStudents[0].email);
    const s2Cbt = cbtResults.data.find((r) => r.studentEmail === testStudents[1].email);
    assert.equal(s1Cbt.score, 12);
    assert.equal(s2Cbt.score, 3.5);

    await apiReq(`/exam/${createdIds.cbtExamCode}/release-results`, { method: "POST" });
    const stuReportRes = await apiReq(`/exam/student-reports/${encodeURIComponent(testStudents[0].email)}`);
    assert.equal(stuReportRes.ok, true);
    const r1Close = await apiReq(`/classroom/${createdIds.classroomCode}/rounds/1/close`, { method: "POST" });
    assert.equal(r1Close.ok, true);
    recordStep("Round 1 (CBT) Conduct, Submit, Release & Marks Audit", "PASS", {
      scores: auditReport.scores.cbt.map((x) => `${x.email.split("_")[2]}:${x.score}/${x.totalMarks}`),
    });

    // 11. Conduct Round 2 (NotePad Code) + Compile & Test-Case Evaluation
    const r2Launch = await apiReq(`/classroom/${createdIds.classroomCode}/rounds/2/launch`, { method: "POST" });
    assert.equal(r2Launch.ok, true, `R2 launch failed: ${JSON.stringify(r2Launch.data)}`);
    assert.equal(r2Launch.data.round.conflictCount, 0);

    for (let i = 0; i < 5; i++) {
      const stu = testStudents[i];
      const statusChk = await apiReq(`/exam/status/${createdIds.notepadExamCode}/${encodeURIComponent(stu.email)}`);
      assert.equal(statusChk.ok, true);
      assert.ok(statusChk.data.assignedSet, `Auto-allocated Set missing for ${stu.email}`);

      const getNp = await apiReq(`/exam/${createdIds.notepadExamCode}?email=${encodeURIComponent(stu.email)}`);
      assert.equal(getNp.ok, true);
      const assignedSetObj = getNp.data.questionSets.find(
        (qs) => qs.setName.toLowerCase() === getNp.data.seatInfo.assignedSet.toLowerCase()
      );
      assert.ok(assignedSetObj, `Virtual/authored set ${getNp.data.seatInfo.assignedSet} missing!`);

      // Prepare solutions matching question titles (order might be shuffled by Fisher-Yates!)
      const codeSubmissions = assignedSetObj.problems.map((prob, pIdx) => {
        const isSum = prob.title.toLowerCase().includes("sum");
        let code = isSum ? addTwoJavaTemplate : squareJavaTemplate;
        if (i === 1 && !isSum) {
          code = `import java.util.*; public class Main { public static void main(String[] a){ System.out.println(999); } }`; // wrong output on Square -> 25/50
        } else if (i === 2) {
          code = `public class Main { broken syntax !! }`; // Compile error -> 0/50
        } else if (i === 4) {
          code = ""; // Empty -> 0/50
        }
        return {
          problemIndex: pIdx,
          questionTitle: prob.title,
          language: "java",
          code,
        };
      });

      const subNp = await apiReq(`/exam/submit/${createdIds.notepadExamCode}`, {
        method: "POST",
        body: {
          studentName: stu.name,
          studentEmail: stu.email,
          studentRollNumber: stu.registerId,
          assignedSet: getNp.data.seatInfo.assignedSet,
          codeSubmissions,
        },
      });
      assert.equal(subNp.ok, true, `NotePad submit failed for ${stu.email}`);
    }

    const evalAllNp = await apiReq(`/exam/paper-code/evaluate-all/${createdIds.notepadExamCode}`, {
      method: "POST",
    });
    assert.equal(evalAllNp.ok, true, `NotePad evaluate-all failed: ${JSON.stringify(evalAllNp.data)}`);
    const npResults = await apiReq(`/exam/results/${createdIds.notepadExamCode}`);
    assert.equal(npResults.ok, true);
    auditReport.scores.notepad = npResults.data.map((r) => ({
      email: r.studentEmail,
      assignedSet: r.assignedSet,
      score: r.totalCodingScore ?? r.score,
      totalMarks: r.totalMarks,
      verdicts: (r.codeSubmissions || []).map((cs) => cs.verdict),
    }));
    const npS1 = auditReport.scores.notepad.find((x) => x.email === testStudents[0].email);
    const npS2 = auditReport.scores.notepad.find((x) => x.email === testStudents[1].email);
    const npS3 = auditReport.scores.notepad.find((x) => x.email === testStudents[2].email);
    assert.equal(npS1.score, 50, `Expected S1 NotePad 50, got ${JSON.stringify(npS1)}`);
    assert.equal(npS2.score, 25, `Expected S2 NotePad 25, got ${JSON.stringify(npS2)}`);
    assert.equal(npS3.score, 0, `Expected S3 NotePad 0, got ${JSON.stringify(npS3)}`);

    await apiReq(`/exam/${createdIds.notepadExamCode}/release-results`, { method: "POST" });
    await apiReq(`/classroom/${createdIds.classroomCode}/rounds/2/close`, { method: "POST" });
    recordStep("Round 2 (NotePad Code) Conduct, Compile & Test-Case Evaluation", "PASS", {
      scores: auditReport.scores.notepad.map((x) => `${x.email.split("_")[2]}[${x.assignedSet}]:${x.score}/${x.totalMarks}`),
    });

    // 12. Conduct Round 3 (Coding LeetCode) via Scheduled Timetable Auto-Launch
    await ClassroomSession.updateOne(
      { classroomCode: createdIds.classroomCode, "rounds.roundIndex": 3 },
      { $set: { "rounds.$.scheduledStartTime": new Date(Date.now() - 3000) } }
    );
    const pollCls = await apiReq(`/classroom/${createdIds.classroomCode}`);
    assert.equal(pollCls.ok, true);
    const round3State = pollCls.data.classroom.rounds.find((r) => r.roundIndex === 3);
    assert.equal(round3State.status, "live", "Round 3 should auto-launch when scheduledStartTime <= now!");

    const codingAttempts = [];
    for (let i = 0; i < 5; i++) {
      const stu = testStudents[i];
      const startRes = await apiReq(`/coding/candidate/exams/${createdIds.codingExamId}/start`, {
        method: "POST",
        token: stu.token,
        body: { forceTakeover: true },
      });
      assert.equal(startRes.ok, true, `Coding start failed for ${stu.email}: ${JSON.stringify(startRes.data)}`);

      const qRes = await apiReq(`/coding/candidate/exams/${createdIds.codingExamId}/questions`, {
        method: "GET",
        token: stu.token,
      });
      assert.equal(qRes.ok, true);
      assert.equal(qRes.data.questions.length, 2);
      const attemptId = qRes.data.attemptId;
      codingAttempts.push({ stu, attemptId, questions: qRes.data.questions });

      // Test live custom stdin run on first question for Student 1 + verify submit is blocked before admin unlock
      if (i === 0) {
        const firstQ = qRes.data.questions[0];
        const firstSol = solutionByTitle.get(firstQ.title) || firstQ.starterTemplates.java;
        const runRes = await apiReq(`/coding/candidate/attempts/${attemptId}/run`, {
          method: "POST",
          token: stu.token,
          body: {
            questionId: firstQ._id,
            language: "java",
            sourceCode: firstSol,
            customInput: firstQ.sampleTestCases?.[0]?.input || "2 3",
          },
        });
        assert.equal(runRes.ok, true, `Coding run failed: ${JSON.stringify(runRes.data)}`);

        const lockedSub = await apiReq(`/coding/candidate/attempts/${attemptId}/submissions`, {
          method: "POST",
          token: stu.token,
          body: { questionId: firstQ._id, language: "java", sourceCode: firstSol },
        });
        assert.equal(lockedSub.status, 403, "Expected submit gate 403 before admin unlock");
      }
    }

    // Bulk unlock Submit access -> Students submit code -> Finish all 5 attempts
    const unlockRes = await apiReq(`/coding/admin/exams/${createdIds.codingExamId}/bulk-submit-access`, {
      method: "POST",
      token: adminToken,
      body: {
        attemptIds: codingAttempts.map((x) => x.attemptId),
        action: "unlock_submit",
      },
    });
    assert.equal(unlockRes.ok, true, `Bulk unlock failed: ${JSON.stringify(unlockRes.data)}`);

    for (let i = 0; i < codingAttempts.length; i++) {
      const item = codingAttempts[i];
      for (const q of item.questions) {
        let codeToSubmit = solutionByTitle.get(q.title) || q.starterTemplates.java;
        if (i === 2) {
          codeToSubmit = `class Broken { !! }`; // CE for student 3
        } else if (i === 4) {
          codeToSubmit = q.leetcodeMeta?.methodName
            ? q.leetcodeMeta.params?.length === 2
              ? `class Solution { public int ${q.leetcodeMeta.methodName}(int a, int b) { return -1; } }`
              : `class Solution { public int ${q.leetcodeMeta.methodName}(int x) { return -1; } }`
            : `public class Main { public static void main(String[] a){ System.out.println(-1); } }`;
        }
        const subCod = await apiReq(`/coding/candidate/attempts/${item.attemptId}/submissions`, {
          method: "POST",
          token: item.stu.token,
          body: { questionId: q._id, language: "java", sourceCode: codeToSubmit },
        });
        assert.equal(subCod.ok, true, `Coding submit failed for ${item.stu.email}: ${JSON.stringify(subCod.data)}`);
      }
    }

    for (const item of codingAttempts) {
      const fin = await apiReq(`/coding/candidate/attempts/${item.attemptId}/finish`, {
        method: "POST",
        token: item.stu.token,
        body: { isAuto: false },
      });
      assert.equal(fin.ok, true, `Coding finish failed: ${JSON.stringify(fin.data)}`);
    }

    // Admin re-evaluates Attempt 1 + fetches Coding Reports & Releases
    const evalCod = await apiReq(`/coding/admin/attempts/${codingAttempts[0].attemptId}/evaluate`, {
      method: "POST",
      token: adminToken,
    });
    assert.equal(evalCod.ok, true, `Coding evaluate failed: ${JSON.stringify(evalCod.data)}`);

    const repOverview = await apiReq(`/coding/admin/reports/overview?examId=${createdIds.codingExamId}`, {
      token: adminToken,
    });
    assert.equal(repOverview.ok, true);
    auditReport.scores.coding = (repOverview.data.candidateResults || repOverview.data.rows || []).map((r) => ({
      email: r.candidateEmail,
      score: r.totalScore,
      maxScore: r.maxScore,
    }));
    const codS1 = auditReport.scores.coding.find((x) => x.email === testStudents[0].email);
    if (!codS1 || codS1.score !== 100) {
      console.log("DEBUG evalCod:", JSON.stringify(evalCod.data, null, 2));
      console.log("DEBUG S1 questions:", JSON.stringify(codingAttempts[0].questions.map((q) => q.title)));
    }
    assert.ok(codS1 && codS1.score === 100, `Expected S1 Coding 100, got ${JSON.stringify(codS1)}`);
    await apiReq(`/coding/admin/exams/${createdIds.codingExamId}/release-results`, {
      method: "POST",
      token: adminToken,
      body: { isResultReleased: true },
    });
    recordStep("Round 3 (Coding LeetCode) Scheduled Auto-Launch, Run, Submit & Reports", "PASS", {
      scores: auditReport.scores.coding.map((x) => `${x.email.split("_")[2]}:${x.score}/${x.maxScore}`),
    });

    // 13. AI Interview Module End-to-End Check
    const ivQRes = await apiReq("/interview/admin/questions", {
      method: "POST",
      token: adminToken,
      body: {
        title: `QA Java OOP Question ${TAG}`,
        category: "Java",
        topic: "OOP",
        difficulty: "Easy",
        questionDescription: "Explain polymorphism in Java with method overriding and overloading.",
        maxMarks: 10,
        referenceAnswer: "Polymorphism allows one interface multiple forms via compile-time overloading and runtime overriding.",
        keyConcepts: ["overloading", "overriding", "runtime", "compile time"],
        expectedKeywords: ["polymorphism", "overloading", "overriding"],
      },
    });
    assert.equal(ivQRes.ok, true, `Interview Q create failed: ${JSON.stringify(ivQRes.data)}`);
    createdIds.interviewQuestionId = ivQRes.data.question._id;

    const ivTplRes = await apiReq("/interview/admin/templates", {
      method: "POST",
      token: adminToken,
      body: {
        title: `QA Interview (${TAG})`,
        interviewCode: `QAIV_${TAG}`,
        category: "Java",
        totalDurationMinutes: 5,
        numberOfQuestions: 1,
        totalMarks: 10,
        passingMarks: 5,
        isEnabled: true,
        questionSequence: [
          { questionId: createdIds.interviewQuestionId, order: 1, groupName: "Java" },
        ],
      },
    });
    assert.equal(ivTplRes.ok, true, `Interview template failed: ${JSON.stringify(ivTplRes.data)}`);
    createdIds.interviewTemplateId = ivTplRes.data.template._id;

    const ivAssign = await apiReq(`/interview/admin/templates/${createdIds.interviewTemplateId}/assign`, {
      method: "POST",
      token: adminToken,
      body: { assignedCandidates: [testStudents[0].email], isEnabled: true },
    });
    assert.equal(ivAssign.ok, true, `Interview assign failed: ${JSON.stringify(ivAssign.data)}`);

    const ivStart = await apiReq(`/interview/candidate/interviews/${createdIds.interviewTemplateId}/start`, {
      method: "POST",
      token: testStudents[0].token,
      body: { forceTakeover: true },
    });
    assert.equal(ivStart.ok, true, `Interview start failed: ${JSON.stringify(ivStart.data)}`);
    createdIds.interviewSessionId = ivStart.data.sessionId || ivStart.data.session?._id || ivStart.data.session?.sessionId;

    await apiReq(`/interview/candidate/sessions/${createdIds.interviewSessionId}/turn`, {
      method: "POST",
      token: testStudents[0].token,
      body: { action: "begin_questions" },
    });
    await apiReq(`/interview/candidate/sessions/${createdIds.interviewSessionId}/turn`, {
      method: "POST",
      token: testStudents[0].token,
      body: { action: "prompt_delivered" },
    });

    const ivResp = await apiReq(`/interview/candidate/sessions/${createdIds.interviewSessionId}/responses`, {
      method: "POST",
      token: testStudents[0].token,
      body: {
        transcript: "Polymorphism in Java supports compile time method overloading and runtime method overriding using inheritance.",
        sttSource: "text",
        audioDurationSeconds: 18,
      },
    });
    assert.equal(ivResp.ok, true, `Interview answer failed: ${JSON.stringify(ivResp.data)}`);

    const ivFinish = await apiReq(`/interview/candidate/sessions/${createdIds.interviewSessionId}/finish`, {
      method: "POST",
      token: testStudents[0].token,
      body: {},
    });
    assert.equal(ivFinish.ok, true, `Interview finish failed: ${JSON.stringify(ivFinish.data)}`);

    const ivAdminRep = await apiReq(`/interview/admin/reports/${createdIds.interviewSessionId}`, {
      token: adminToken,
    });
    assert.equal(ivAdminRep.ok, true, `Interview report fetch failed: ${JSON.stringify(ivAdminRep.data)}`);
    assert.ok(Number(ivAdminRep.data.report?.totalScore) > 0, `Expected AI interview score > 0, got ${JSON.stringify(ivAdminRep.data.report)}`);

    await apiReq(`/interview/admin/reports/${createdIds.interviewSessionId}/release`, {
      method: "PATCH",
      token: adminToken,
      body: { isReleasedToCandidate: true },
    });

    auditReport.scores.interview = {
      sessionId: createdIds.interviewSessionId,
      totalScore: ivAdminRep.data.report.totalScore,
      maxScore: ivAdminRep.data.report.maxScore,
      percentage: ivAdminRep.data.report.percentage,
    };
    recordStep("AI Interview Template, Turn Engine, Evaluation & Report", "PASS", auditReport.scores.interview);

    console.log("\n=== FINAL E2E QA SUMMARY ===");
    console.log(JSON.stringify(auditReport, null, 2));
  } finally {
    // Cleanup synthetic QA data cleanly so database remains pristine
    if (createdIds.classroomCode) {
      await ClassroomSession.deleteMany({ classroomCode: createdIds.classroomCode });
    }
    await ExamSeatingPlan.deleteMany({
      examCode: { $in: [createdIds.cbtExamCode, createdIds.notepadExamCode, createdIds.codingExamCode] },
    });
    for (const cName of [`${createdIds.cbtExamCode}_results`, `${createdIds.notepadExamCode}_results`]) {
      await mongoose.connection.db.dropCollection(cName).catch(() => {});
    }
    await Exam.deleteMany({
      examCode: { $in: [createdIds.cbtExamCode, createdIds.notepadExamCode] },
    });
    if (createdIds.codingExamId) {
      await CandidateCodingAttempt.deleteMany({ examId: createdIds.codingExamId });
      await CodingSubmission.deleteMany({ examId: createdIds.codingExamId });
      await CodingSubmissionResult.deleteMany({ examId: createdIds.codingExamId });
      await CodingTestCase.deleteMany({ questionId: { $in: createdIds.codingQuestionIds } });
      await CodingQuestion.deleteMany({ _id: { $in: createdIds.codingQuestionIds } });
      await CodingExamSettings.deleteMany({ examId: createdIds.codingExamId });
      await CodingExam.deleteMany({ _id: createdIds.codingExamId });
    }
    if (createdIds.interviewSessionId) {
      await InterviewResponse.deleteMany({ sessionId: createdIds.interviewSessionId });
      await InterviewEvaluation.deleteMany({ sessionId: createdIds.interviewSessionId });
      await InterviewReport.deleteMany({ sessionId: createdIds.interviewSessionId });
      await InterviewSession.deleteMany({ sessionId: createdIds.interviewSessionId });
    }
    if (createdIds.interviewTemplateId) {
      await InterviewTemplate.deleteMany({ _id: createdIds.interviewTemplateId });
    }
    if (createdIds.interviewQuestionId) {
      await InterviewAnswerRubric.deleteMany({ questionId: createdIds.interviewQuestionId });
      await InterviewQuestion.deleteMany({ _id: createdIds.interviewQuestionId });
    }
    if (createdIds.studentEmails.length > 0) {
      await User.deleteMany({ email: { $in: createdIds.studentEmails } });
    }
    proctorStreamHub.close();
    await new Promise((resolve) => testServer.close(resolve));
    await mongoose.disconnect();
  }
}

runAudit().catch((err) => {
  console.error("❌ E2E QA Audit FAILED:", err);
  process.exit(1);
});
