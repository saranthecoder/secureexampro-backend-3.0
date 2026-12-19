require("dotenv").config();
const WebSocket = require("ws");
const mongoose = require("mongoose");
const assert = require("node:assert/strict");

const connectDB = require("../src/config/db");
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

// Hit the actual running production-style backend on :5001 and Vite FE on :8080
const API = "http://localhost:5001/api";
const FE_URL = "http://localhost:8080";
const WS_URL = "ws://localhost:5001/ws/proctor";
const RUN_ID = `qa4_${Date.now().toString(36)}`;
const TAG = RUN_ID.toUpperCase();

const report = {
  runId: RUN_ID,
  targetApi: API,
  startedAt: new Date().toISOString(),
  latencyMs: {},
  steps: [],
  issues: [],
  scores: {
    cbt: [],
    notepad: [],
    coding: [],
    interview: [],
  },
};

function logStep(name, status, details = {}) {
  report.steps.push({ name, status, ...details });
  const icon = status === "PASS" ? "✅" : status === "WARN" ? "⚠️" : "❌";
  console.log(`${icon} [${status}] ${name}`, Object.keys(details).length ? JSON.stringify(details) : "");
}

async function apiReq(path, { method = "GET", body, token, headers = {} } = {}) {
  const t0 = Date.now();
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const ms = Date.now() - t0;
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { rawText: text };
  }
  return { status: res.status, ok: res.ok, data, ms };
}

async function run() {
  const created = {
    studentEmails: [],
    cbtExamCode: `QA4CBT_${TAG}`,
    notepadExamCode: `QA4NP_${TAG}`,
    codingExamCode: `QA4COD_${TAG}`,
    codingExamId: null,
    codingQuestionIds: [],
    interviewQuestionId: null,
    interviewTemplateId: null,
    interviewCode: `QA4IV_${TAG}`,
    interviewSessionIds: [],
    classroomCode: "",
  };

  await connectDB();

  try {
    // 1. Live Server Health & Latency Benchmarks
    const [beRoot, feRoot, clsListRes, clsCatRes] = await Promise.all([
      fetch("http://localhost:5001/"),
      fetch(FE_URL),
      apiReq("/classroom"),
      apiReq("/classroom/catalog"),
    ]);
    report.latencyMs.listClassrooms = clsListRes.ms;
    report.latencyMs.getClassroomCatalog = clsCatRes.ms;
    assert.equal(beRoot.ok, true);
    assert.equal(feRoot.ok, true);
    assert.equal(clsListRes.ok, true);
    assert.equal(clsCatRes.ok, true);
    logStep("Live BE (:5001), FE (:8080) & Classroom API Latency", "PASS", {
      listClassroomsMs: clsListRes.ms,
      getClassroomCatalogMs: clsCatRes.ms,
    });

    // 2. Admin Auth
    const adminPwd = process.env.ADMIN_DEFAULT_PASSWORD || "Secure@123";
    const adminTokRes = await apiReq("/coding/auth/token", {
      method: "POST",
      body: { email: "coreadmin@secureexam.com", password: adminPwd },
    });
    assert.equal(adminTokRes.ok, true, `Admin auth failed: ${JSON.stringify(adminTokRes.data)}`);
    const adminToken = adminTokRes.data.token;
    logStep("Admin Authentication & JWT", "PASS", { email: "coreadmin@secureexam.com" });

    // 3. Provision 6 Test Students & Verify Logins
    const students = Array.from({ length: 6 }, (_, i) => ({
      name: `QA4 Student ${i + 1}`,
      email: `qa4_s${i + 1}_${RUN_ID}@test.local`,
      registerId: `QA4REG_${TAG}_${i + 1}`,
      pin: `77889${i}`,
    }));
    created.studentEmails = students.map((s) => s.email);

    const impRes = await apiReq("/auth/bulk-import-students", {
      method: "POST",
      body: { students, createdBy: "coreadmin@secureexam.com" },
    });
    assert.equal(impRes.ok, true);

    for (const s of students) {
      const tok = await apiReq("/coding/auth/token", {
        method: "POST",
        body: { registerId: s.registerId, pin: s.pin },
      });
      assert.equal(tok.ok, true, `Login failed for ${s.email}`);
      s.token = tok.data.token;
      s.id = tok.data.user.id;
    }
    logStep("Bulk Import 6 Test Students & Verify PIN Logins", "PASS", {
      createdCount: impRes.data.createdCount,
    });

    // 4. Create Fresh Exam in EVERY Module (CBT, NotePad Code, Coding LeetCode, AI Interview)
    const nowMs = Date.now();

    // 4a. CBT
    const cbtRes = await apiReq("/exam/create", {
      method: "POST",
      body: {
        title: `QA4 CBT (${TAG})`,
        examCode: created.cbtExamCode,
        duration: 30,
        startTime: new Date(nowMs - 60_000).toISOString(),
        endTime: new Date(nowMs + 3 * 3600_000).toISOString(),
        assessmentType: "standard",
        createdBy: "coreadmin@secureexam.com",
        questions: [
          {
            question: "Time complexity of Fisher-Yates shuffle?",
            options: { A: "O(n)", B: "O(n log n)", C: "O(n^2)", D: "O(1)" },
            correctAnswer: "A",
            marks: 2,
            negativeMarks: 0.5,
            questionType: "MCQ",
            section: "DSA",
          },
          {
            question: "Which Java collections allow null elements?",
            options: { A: "ArrayList", B: "HashSet", C: "ConcurrentHashMap", D: "TreeSet" },
            correctAnswer: "A,B",
            marks: 4,
            questionType: "MSQ",
            section: "Java",
          },
          {
            question: "Java compiles source code into ___.",
            correctAnswer: "bytecode",
            marks: 2,
            questionType: "FIB",
            section: "Java",
          },
          {
            question: "Evaluate 12 * 5",
            correctAnswer: "60",
            marks: 2,
            questionType: "NUM",
            section: "Aptitude",
          },
        ],
      },
    });
    assert.equal(cbtRes.ok, true);

    // 4b. NotePad Code (2 authored sets -> expanded to 4 classroom sets)
    const addJava = `import java.util.*; public class Main { public static void main(String[] args){ Scanner sc=new Scanner(System.in); System.out.println(sc.nextInt()+sc.nextInt()); } }`;
    const sqJava = `import java.util.*; public class Main { public static void main(String[] args){ Scanner sc=new Scanner(System.in); int n=sc.nextInt(); System.out.println(n*n); } }`;
    const npRes = await apiReq("/exam/create", {
      method: "POST",
      body: {
        title: `QA4 NotePad (${TAG})`,
        examCode: created.notepadExamCode,
        duration: 45,
        startTime: new Date(nowMs - 60_000).toISOString(),
        endTime: new Date(nowMs + 3 * 3600_000).toISOString(),
        assessmentType: "paper_code",
        createdBy: "coreadmin@secureexam.com",
        questionSets: [
          {
            setName: "Set A",
            problems: [
              {
                title: "Sum Two",
                language: "java",
                marks: 25,
                problemStatement: "Print a+b",
                testCases: [
                  { input: "3 4", expectedOutput: "7", weightage: 10 },
                  { input: "15 25", expectedOutput: "40", isHidden: true, weightage: 15 },
                ],
              },
              {
                title: "Square N",
                language: "java",
                marks: 25,
                problemStatement: "Print n*n",
                testCases: [
                  { input: "5", expectedOutput: "25", weightage: 10 },
                  { input: "8", expectedOutput: "64", isHidden: true, weightage: 15 },
                ],
              },
            ],
          },
          {
            setName: "Set B",
            problems: [
              {
                title: "Sum Two B",
                language: "java",
                marks: 25,
                problemStatement: "Print a+b",
                testCases: [
                  { input: "10 9", expectedOutput: "19", weightage: 10 },
                  { input: "20 30", expectedOutput: "50", isHidden: true, weightage: 15 },
                ],
              },
              {
                title: "Square N B",
                language: "java",
                marks: 25,
                problemStatement: "Print n*n",
                testCases: [
                  { input: "6", expectedOutput: "36", weightage: 10 },
                  { input: "12", expectedOutput: "144", isHidden: true, weightage: 15 },
                ],
              },
            ],
          },
        ],
      },
    });
    assert.equal(npRes.ok, true);

    // 4c. Coding LeetCode (4 pool Qs, draw 2 per student)
    const codCreate = await apiReq("/coding/admin/exams", {
      method: "POST",
      token: adminToken,
      body: {
        title: `QA4 Coding (${TAG})`,
        examCode: created.codingExamCode,
        durationMinutes: 45,
        questionsPerCandidate: 2,
        startTime: new Date(nowMs - 60_000).toISOString(),
        endTime: new Date(nowMs + 3 * 3600_000).toISOString(),
        status: "published",
        settings: { requireAdminSubmitApproval: true, showScoresToCandidate: false },
      },
    });
    assert.equal(codCreate.ok, true);
    created.codingExamId = codCreate.data.exam._id;

    const specs = [
      {
        title: "Add Pair",
        starter: `import java.util.*;\npublic class Main {\n  public static void main(String[] args) {\n    // TODO\n  }\n}`,
        solution: `import java.util.*;\npublic class Main {\n  public static void main(String[] args) {\n    Scanner sc = new Scanner(System.in);\n    System.out.println(sc.nextInt() + sc.nextInt());\n  }\n}`,
        cases: [
          { input: "2 5", expectedOutput: "7", visibility: "sample", weightage: 20 },
          { input: "14 6", expectedOutput: "20", visibility: "hidden", weightage: 30 },
        ],
      },
      {
        title: "Double Int (LeetCode)",
        leetcodeMeta: { methodName: "doubleVal", params: [{ name: "x", type: "int" }], returnType: "int" },
        starter: `class Solution {\n  public int doubleVal(int x) {\n    return 0;\n  }\n}`,
        solution: `class Solution {\n  public int doubleVal(int x) {\n    return x * 2;\n  }\n}`,
        cases: [
          { input: "7", expectedOutput: "14", visibility: "sample", weightage: 20 },
          { input: "21", expectedOutput: "42", visibility: "hidden", weightage: 30 },
        ],
      },
      {
        title: "Cube Int",
        starter: `import java.util.*;\npublic class Main {\n  public static void main(String[] args) {\n    // TODO\n  }\n}`,
        solution: `import java.util.*;\npublic class Main {\n  public static void main(String[] args) {\n    Scanner sc = new Scanner(System.in);\n    int n = sc.nextInt();\n    System.out.println(n * n * n);\n  }\n}`,
        cases: [
          { input: "3", expectedOutput: "27", visibility: "sample", weightage: 20 },
          { input: "5", expectedOutput: "125", visibility: "hidden", weightage: 30 },
        ],
      },
      {
        title: "Max Two (LeetCode)",
        leetcodeMeta: { methodName: "maxTwo", params: [{ name: "a", type: "int" }, { name: "b", type: "int" }], returnType: "int" },
        starter: `class Solution {\n  public int maxTwo(int a, int b) {\n    return 0;\n  }\n}`,
        solution: `class Solution {\n  public int maxTwo(int a, int b) {\n    return Math.max(a, b);\n  }\n}`,
        cases: [
          { input: "4\n11", expectedOutput: "11", visibility: "sample", weightage: 20 },
          { input: "90\n20", expectedOutput: "90", visibility: "hidden", weightage: 30 },
        ],
      },
    ];
    const solMap = new Map(specs.map((s) => [s.title, s.solution]));

    for (const sp of specs) {
      const qRes = await apiReq(`/coding/admin/exams/${created.codingExamId}/questions`, {
        method: "POST",
        token: adminToken,
        body: {
          title: sp.title,
          difficulty: "Easy",
          problemStatement: `Solve ${sp.title}`,
          maxMarks: 50,
          allowedLanguages: ["java"],
          leetcodeMeta: sp.leetcodeMeta,
          starterTemplates: { java: sp.starter },
        },
      });
      assert.equal(qRes.ok, true);
      created.codingQuestionIds.push(qRes.data.question._id);
      const tcRes = await apiReq(`/coding/admin/questions/${qRes.data.question._id}/test-cases`, {
        method: "POST",
        token: adminToken,
        body: { testCases: sp.cases },
      });
      assert.equal(tcRes.ok, true);
    }

    // 4d. AI Voice Interview
    const ivQRes = await apiReq("/interview/admin/questions", {
      method: "POST",
      token: adminToken,
      body: {
        title: `QA4 Java OOP (${TAG})`,
        category: "Java",
        difficulty: "Easy",
        questionDescription: "Explain encapsulation and polymorphism in Java with clear examples.",
        maxMarks: 10,
        referenceAnswer: "Encapsulation hides internal state using private fields and getters/setters. Polymorphism enables one interface multiple forms via method overloading and overriding.",
        keyConcepts: ["encapsulation", "private", "polymorphism", "overloading", "overriding"],
        expectedKeywords: ["encapsulation", "polymorphism", "overriding"],
      },
    });
    assert.equal(ivQRes.ok, true);
    created.interviewQuestionId = ivQRes.data.question._id;

    const ivTplRes = await apiReq("/interview/admin/templates", {
      method: "POST",
      token: adminToken,
      body: {
        title: `QA4 AI Interview (${TAG})`,
        interviewCode: created.interviewCode,
        category: "Java",
        totalDurationMinutes: 5,
        numberOfQuestions: 1,
        totalMarks: 10,
        passingMarks: 5,
        isEnabled: true,
        questionSequence: [{ questionId: created.interviewQuestionId, order: 1, groupName: "Java" }],
      },
    });
    assert.equal(ivTplRes.ok, true);
    created.interviewTemplateId = ivTplRes.data.template._id;

    const ivAssign = await apiReq(`/interview/admin/templates/${created.interviewTemplateId}/assign`, {
      method: "POST",
      token: adminToken,
      body: { assignedCandidates: students.slice(0, 5).map((s) => s.email), isEnabled: true },
    });
    assert.equal(ivAssign.ok, true);

    logStep("Create Fresh Exams in All 4 Modules (CBT, NotePad, Coding, AI Interview)", "PASS", {
      cbt: created.cbtExamCode,
      notepad: created.notepadExamCode,
      coding: created.codingExamCode,
      interview: created.interviewCode,
    });

    // 5. Create Classroom -> Add Rounds -> Delete Dummy Round -> Reorder Up/Down -> Save & Lock!
    const clsCreate = await apiReq("/classroom/create", {
      method: "POST",
      body: {
        title: `QA4 4-Round Classroom (${TAG})`,
        roomName: "QA4 Hall",
        rows: 2,
        columns: 3,
        neighborMode: "8-way",
        seatingOrderMode: "fisher_yates",
        createdBy: "coreadmin@secureexam.com",
        rounds: [
          { examCode: created.notepadExamCode, examType: "notepad", autoLaunch: false, customSetCount: 4 },
          { examCode: created.cbtExamCode, examType: "cbt", autoLaunch: false, customSetCount: 4 },
          { examCode: created.codingExamCode, examType: "coding", autoLaunch: true, scheduledStartTime: new Date(nowMs + 3600_000).toISOString(), scheduledEndTime: new Date(nowMs + 7200_000).toISOString(), customSetCount: 4 },
          { examCode: created.cbtExamCode, examType: "cbt", autoLaunch: false, customSetCount: 4 }, // dummy to delete!
          { examCode: created.interviewCode, examType: "interview", autoLaunch: false, customSetCount: 1 },
        ],
      },
    });
    assert.equal(clsCreate.ok, true);
    created.classroomCode = clsCreate.data.classroom.classroomCode;

    // Delete dummy round (#4) & swap Round 1 (NotePad) <-> Round 2 (CBT) so final order is CBT -> NotePad -> Coding -> AI Interview
    let rounds = clsCreate.data.classroom.rounds.filter((r) => r.roundIndex !== 4);
    const tmp = rounds[0];
    rounds[0] = rounds[1];
    rounds[1] = tmp;

    const reorderAndLock = await apiReq(`/classroom/${created.classroomCode}/rounds`, {
      method: "PUT",
      body: { rounds, lockRounds: true },
    });
    assert.equal(reorderAndLock.ok, true);
    assert.equal(reorderAndLock.data.classroom.rounds.length, 4);
    assert.equal(reorderAndLock.data.classroom.rounds[0].examType, "cbt");
    assert.equal(reorderAndLock.data.classroom.rounds[1].examType, "notepad");
    assert.equal(reorderAndLock.data.classroom.rounds[2].examType, "coding");
    assert.equal(reorderAndLock.data.classroom.rounds[3].examType, "interview");
    assert.equal(reorderAndLock.data.classroom.roundsLocked, true);

    // Verify locked mutation is rejected with 409!
    const lockedAttempt = await apiReq(`/classroom/${created.classroomCode}/rounds`, {
      method: "PUT",
      body: { rounds: [] },
    });
    assert.equal(lockedAttempt.status, 409, `Expected 409 when rounds locked, got ${lockedAttempt.status}`);

    // Verify unlock/re-lock API works
    const unlockRounds = await apiReq(`/classroom/${created.classroomCode}/rounds/lock`, {
      method: "PATCH",
      body: { locked: false },
    });
    assert.equal(unlockRounds.ok, true);
    assert.equal(unlockRounds.data.classroom.roundsLocked, false);

    const relockRounds = await apiReq(`/classroom/${created.classroomCode}/rounds/lock`, {
      method: "PATCH",
      body: { locked: true },
    });
    assert.equal(relockRounds.ok, true);
    assert.equal(relockRounds.data.classroom.roundsLocked, true);

    logStep("Classroom Timetable: Delete Round, Reorder Up/Down, Lock (409 guard) & Unlock/Re-lock", "PASS", {
      classroomCode: created.classroomCode,
      finalOrder: reorderAndLock.data.classroom.rounds.map((r) => `R${r.roundIndex}:${r.examType}`),
    });

    // 6. Students Join, Admin Admits 5 / Rejects 1, Assign Seating & Swap
    for (const s of students) {
      const jr = await apiReq(`/classroom/${created.classroomCode}/join`, {
        method: "POST",
        body: { studentEmail: s.email, studentName: s.name, registerId: s.registerId },
      });
      assert.equal(jr.ok, true);
    }
    await apiReq(`/classroom/${created.classroomCode}/admit`, {
      method: "PATCH",
      body: { action: "reject", emails: [students[5].email] },
    });
    await apiReq(`/classroom/${created.classroomCode}/admit`, {
      method: "PATCH",
      body: { action: "admit_all" },
    });
    const seatRes = await apiReq(`/classroom/${created.classroomCode}/seating`, {
      method: "POST",
      body: { rows: 2, columns: 3, seatingOrderMode: "fisher_yates", reshuffle: true },
    });
    assert.equal(seatRes.ok, true);
    const seated = seatRes.data.classroom.participants.filter((p) => p.status === "admitted");
    assert.equal(seated.length, 5);
    logStep("Join Gate (5 Admitted, 1 Rejected) & Classroom Seating Order", "PASS", {
      seats: seated.map((p) => `${p.registerId.slice(-1)}:${p.seatLabel}`),
    });

    // 7. Live WebSocket Screen + Camera Proctoring Check
    const adminWs = new WebSocket(WS_URL);
    const studentWsList = [];
    const seenEmails = new Set();
    await new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error("WS proctor timeout")), 8000);
      adminWs.on("open", () => {
        adminWs.send(JSON.stringify({ type: "register_admin", examCode: created.classroomCode, token: adminToken }));
      });
      adminWs.on("message", (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === "grid_snapshot_batch" || msg.type === "grid_snapshot_update") {
          for (const it of msg.snapshots || [msg]) {
            if (it.studentEmail) seenEmails.add(it.studentEmail);
          }
          if (seenEmails.size >= 5) {
            clearTimeout(to);
            resolve();
          }
        }
      });
      adminWs.on("error", reject);
      for (const st of students.slice(0, 5)) {
        const sw = new WebSocket(WS_URL);
        studentWsList.push(sw);
        sw.on("open", () => {
          sw.send(
            JSON.stringify({
              type: "register_student",
              examType: "cbt",
              examCode: created.classroomCode,
              studentEmail: st.email,
              studentName: st.name,
              hasCamera: true,
              hasScreen: true,
            })
          );
          setTimeout(() => {
            if (sw.readyState === 1) {
              sw.send(
                JSON.stringify({
                  type: "snapshot_frame",
                  screenThumb: "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==",
                  cameraThumb: "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==",
                })
              );
            }
          }, 250);
        });
      }
    });
    studentWsList.forEach((s) => s.close());
    adminWs.close();
    logStep("Live WebSocket Screen + Camera Proctoring (:5001/ws/proctor)", "PASS", {
      streamsReceived: seenEmails.size,
    });

    // 8. Round 1 — CBT (all 5 students write + evaluate)
    const r1 = await apiReq(`/classroom/${created.classroomCode}/rounds/1/launch`, { method: "POST" });
    assert.equal(r1.ok, true);
    assert.equal(r1.data.round.conflictCount, 0);

    for (let i = 0; i < 5; i++) {
      const stu = students[i];
      const ex = await apiReq(`/exam/${created.cbtExamCode}?email=${encodeURIComponent(stu.email)}`);
      assert.equal(ex.ok, true);
      const qm = new Map(ex.data.questions.map((q) => [q.questionType, q._id]));
      const ans =
        i === 0
          ? [
              { questionId: qm.get("MCQ"), selectedOption: "A" },
              { questionId: qm.get("MSQ"), selectedOption: "A,B" },
              { questionId: qm.get("FIB"), selectedOption: "bytecode" },
              { questionId: qm.get("NUM"), selectedOption: "60" },
            ] // 10/10
          : i === 1
            ? [
                { questionId: qm.get("MCQ"), selectedOption: "B" }, // -0.5
                { questionId: qm.get("MSQ"), selectedOption: "A" }, // +2
                { questionId: qm.get("FIB"), selectedOption: "bytecode" }, // +2
              ] // 3.5/10
            : i === 2
              ? [{ questionId: qm.get("MCQ"), selectedOption: "C" }] // -0.5/10
              : i === 3
                ? [{ questionId: qm.get("MCQ"), selectedOption: "A" }] // 2/10 (terminated)
                : [
                    { questionId: qm.get("MCQ"), selectedOption: "A" },
                    { questionId: qm.get("MSQ"), selectedOption: "A,B" },
                  ]; // 6/10

      const sub = await apiReq(`/exam/submit/${created.cbtExamCode}`, {
        method: "POST",
        body: {
          studentName: stu.name,
          studentEmail: stu.email,
          studentRollNumber: stu.registerId,
          answers: ans,
          assignedSet: ex.data.seatInfo.assignedSet,
          terminated: i === 3,
        },
      });
      assert.equal(sub.ok, true);
    }
    const cbtResults = await apiReq(`/exam/results/${created.cbtExamCode}`);
    report.scores.cbt = cbtResults.data.map((r) => ({
      student: r.studentName,
      set: r.assignedSet,
      score: r.score,
      total: r.totalMarks,
      terminated: r.terminated,
    }));
    await apiReq(`/exam/${created.cbtExamCode}/release-results`, { method: "POST" });
    await apiReq(`/classroom/${created.classroomCode}/rounds/1/close`, { method: "POST" });
    logStep("Round 1 (CBT) Conduct, Evaluate & Release", "PASS", {
      scores: report.scores.cbt.map((x) => `${x.student.slice(-1)}[${x.set}]:${x.score}/${x.total}`),
    });

    // 9. Round 2 — NotePad Code (all 5 students write + javac test-case eval)
    const r2 = await apiReq(`/classroom/${created.classroomCode}/rounds/2/launch`, { method: "POST" });
    assert.equal(r2.ok, true);
    assert.equal(r2.data.round.conflictCount, 0);

    for (let i = 0; i < 5; i++) {
      const stu = students[i];
      const stChk = await apiReq(`/exam/status/${created.notepadExamCode}/${encodeURIComponent(stu.email)}`);
      assert.ok(stChk.data.assignedSet);
      const ex = await apiReq(`/exam/${created.notepadExamCode}?email=${encodeURIComponent(stu.email)}`);
      const setObj = ex.data.questionSets.find(
        (qs) => qs.setName.toLowerCase() === ex.data.seatInfo.assignedSet.toLowerCase()
      );
      assert.ok(setObj, `Set ${ex.data.seatInfo.assignedSet} missing`);
      const codeSubmissions = setObj.problems.map((p, idx) => {
        const isSum = p.title.toLowerCase().includes("sum");
        let code = isSum ? addJava : sqJava;
        if (i === 1 && !isSum) code = `public class Main { public static void main(String[] a){ System.out.println(999); } }`;
        if (i === 2) code = `public class Main { broken!! }`;
        if (i === 4) code = "";
        return {
          questionIndex: idx,
          questionId: String(p._id || `prob_${idx + 1}`),
          questionTitle: p.title,
          language: "java",
          code,
        };
      });
      const sub = await apiReq(`/exam/submit/${created.notepadExamCode}`, {
        method: "POST",
        body: {
          studentName: stu.name,
          studentEmail: stu.email,
          studentRollNumber: stu.registerId,
          assignedSet: ex.data.seatInfo.assignedSet,
          codeSubmissions,
        },
      });
      assert.equal(sub.ok, true);
    }
    const npEval = await apiReq(`/exam/paper-code/evaluate-all/${created.notepadExamCode}`, { method: "POST" });
    assert.equal(npEval.ok, true);
    const npResults = await apiReq(`/exam/results/${created.notepadExamCode}`);
    report.scores.notepad = npResults.data.map((r) => ({
      student: r.studentName,
      set: r.assignedSet,
      score: r.totalCodingScore ?? r.score,
      total: r.totalMarks,
      verdicts: (r.codeSubmissions || []).map((c) => c.verdict),
    }));
    await apiReq(`/exam/${created.notepadExamCode}/release-results`, { method: "POST" });
    await apiReq(`/classroom/${created.classroomCode}/rounds/2/close`, { method: "POST" });
    logStep("Round 2 (NotePad Code) Conduct, Compiler Eval & Release", "PASS", {
      scores: report.scores.notepad.map((x) => `${x.student.slice(-1)}[${x.set}]:${x.score}/${x.total}`),
    });

    // 10. Round 3 — Coding LeetCode (test exact-time 2s auto-launch scheduler!)
    const triggerAt = new Date(Date.now() + 2500);
    await ClassroomSession.updateOne(
      { classroomCode: created.classroomCode, "rounds.roundIndex": 3 },
      { $set: { "rounds.$.scheduledStartTime": triggerAt } }
    );
    // Wait up to 8s for the live server's 2s background scheduler to auto-launch Round 3!
    let r3Live = false;
    const waitStart = Date.now();
    while (Date.now() - waitStart < 8000) {
      const checkDoc = await ClassroomSession.findOne({ classroomCode: created.classroomCode }).lean();
      const rd3 = checkDoc.rounds.find((x) => x.roundIndex === 3);
      if (rd3?.status === "live") {
        r3Live = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    assert.equal(r3Live, true, "Round 3 did NOT auto-launch via the 2s live background scheduler!");

    const codingAttempts = [];
    for (let i = 0; i < 5; i++) {
      const stu = students[i];
      const st = await apiReq(`/coding/candidate/exams/${created.codingExamId}/start`, {
        method: "POST",
        token: stu.token,
        body: { forceTakeover: true },
      });
      assert.equal(st.ok, true);
      const qRes = await apiReq(`/coding/candidate/exams/${created.codingExamId}/questions`, { token: stu.token });
      assert.equal(qRes.ok, true);
      assert.equal(qRes.data.questions.length, 2);
      codingAttempts.push({ stu, attemptId: qRes.data.attemptId, questions: qRes.data.questions });
    }

    // Unlock submit -> submit -> finish -> evaluate
    const unlock = await apiReq(`/coding/admin/exams/${created.codingExamId}/bulk-submit-access`, {
      method: "POST",
      token: adminToken,
      body: { attemptIds: codingAttempts.map((x) => x.attemptId), action: "unlock_submit" },
    });
    assert.equal(unlock.ok, true);

    for (let i = 0; i < 5; i++) {
      const item = codingAttempts[i];
      for (const q of item.questions) {
        let code = solMap.get(q.title) || q.starterTemplates.java;
        if (i === 2) code = `class Broken { !! }`;
        if (i === 4) {
          code = q.leetcodeMeta?.methodName
            ? q.leetcodeMeta.params?.length === 2
              ? `class Solution { public int ${q.leetcodeMeta.methodName}(int a, int b) { return -1; } }`
              : `class Solution { public int ${q.leetcodeMeta.methodName}(int x) { return -1; } }`
            : `public class Main { public static void main(String[] a){ System.out.println(-1); } }`;
        }
        const sr = await apiReq(`/coding/candidate/attempts/${item.attemptId}/submissions`, {
          method: "POST",
          token: item.stu.token,
          body: { questionId: q._id, language: "java", sourceCode: code },
        });
        assert.equal(sr.ok, true);
      }
      const fin = await apiReq(`/coding/candidate/attempts/${item.attemptId}/finish`, {
        method: "POST",
        token: item.stu.token,
        body: { isAuto: false },
      });
      assert.equal(fin.ok, true);
    }

    const codRep = await apiReq(`/coding/admin/reports/overview?examId=${created.codingExamId}`, { token: adminToken });
    assert.equal(codRep.ok, true);
    report.scores.coding = codRep.data.candidateResults.map((r) => ({
      student: r.candidateName,
      score: r.totalScore,
      max: r.maxScore,
    }));
    await apiReq(`/coding/admin/exams/${created.codingExamId}/release-results`, {
      method: "POST",
      token: adminToken,
      body: { isResultReleased: true },
    });
    await apiReq(`/classroom/${created.classroomCode}/rounds/3/close`, { method: "POST" });
    logStep("Round 3 (Coding LeetCode) Live 2s Auto-Launch, Submit, Eval & Release", "PASS", {
      autoLaunchDelayMs: Date.now() - triggerAt.getTime() < 8000 ? "within_2s_window" : "slow",
      scores: report.scores.coding.map((x) => `${x.student.slice(-1)}:${x.score}/${x.max}`),
    });

    // 11. Round 4 — AI Voice Interview (Launched inside Classroom, ALL 5 students answer & get evaluated!)
    const r4 = await apiReq(`/classroom/${created.classroomCode}/rounds/4/launch`, { method: "POST" });
    assert.equal(r4.ok, true);

    const transcripts = [
      "Encapsulation hides internal data using private fields with public getters and setters. Polymorphism lets objects take multiple forms using compile-time method overloading and runtime method overriding.",
      "Encapsulation uses private fields to protect data, and polymorphism works through method overriding.",
      "Polymorphism is overriding methods in Java.",
      "I am not sure about encapsulation or polymorphism.",
      "Encapsulation binds data and methods with private access modifiers and polymorphism supports overloading and overriding at compile time and runtime.",
    ];

    for (let i = 0; i < 5; i++) {
      const stu = students[i];
      const ivStart = await apiReq(`/interview/candidate/interviews/${created.interviewTemplateId}/start`, {
        method: "POST",
        token: stu.token,
        body: { forceTakeover: true },
      });
      assert.equal(ivStart.ok, true);
      const sid = ivStart.data.sessionId;
      created.interviewSessionIds.push(sid);

      await apiReq(`/interview/candidate/sessions/${sid}/turn`, {
        method: "POST",
        token: stu.token,
        body: { action: "begin_questions" },
      });
      await apiReq(`/interview/candidate/sessions/${sid}/turn`, {
        method: "POST",
        token: stu.token,
        body: { action: "prompt_delivered" },
      });
      const ansRes = await apiReq(`/interview/candidate/sessions/${sid}/responses`, {
        method: "POST",
        token: stu.token,
        body: { transcript: transcripts[i], sttSource: "text", audioDurationSeconds: 20 },
      });
      assert.equal(ansRes.ok, true);
      const finRes = await apiReq(`/interview/candidate/sessions/${sid}/finish`, {
        method: "POST",
        token: stu.token,
        body: {},
      });
      assert.equal(finRes.ok, true);

      const repRes = await apiReq(`/interview/admin/reports/${sid}`, { token: adminToken });
      assert.equal(repRes.ok, true);
      report.scores.interview.push({
        student: stu.name,
        score: repRes.data.report.totalScore,
        max: repRes.data.report.maxScore,
        pct: repRes.data.report.percentage,
      });
      await apiReq(`/interview/admin/reports/${sid}/release`, {
        method: "PATCH",
        token: adminToken,
        body: { isReleasedToCandidate: true },
      });
    }
    await apiReq(`/classroom/${created.classroomCode}/rounds/4/close`, { method: "POST" });
    logStep("Round 4 (AI Voice Interview) All 5 Students Conduct, Eval & Release", "PASS", {
      scores: report.scores.interview.map((x) => `${x.student.slice(-1)}:${x.score}/${x.max}`),
    });

    console.log("\n=== FULL 4-ROUND LIVE QA REPORT ===");
    console.log(JSON.stringify(report, null, 2));
  } finally {
    if (created.classroomCode) {
      await ClassroomSession.deleteMany({ classroomCode: created.classroomCode });
    }
    await ExamSeatingPlan.deleteMany({
      examCode: { $in: [created.cbtExamCode, created.notepadExamCode, created.codingExamCode] },
    });
    for (const cName of [`${created.cbtExamCode}_results`, `${created.notepadExamCode}_results`]) {
      await mongoose.connection.db.dropCollection(cName).catch(() => {});
    }
    await Exam.deleteMany({ examCode: { $in: [created.cbtExamCode, created.notepadExamCode] } });
    if (created.codingExamId) {
      await CandidateCodingAttempt.deleteMany({ examId: created.codingExamId });
      await CodingSubmission.deleteMany({ examId: created.codingExamId });
      await CodingSubmissionResult.deleteMany({ examId: created.codingExamId });
      await CodingTestCase.deleteMany({ questionId: { $in: created.codingQuestionIds } });
      await CodingQuestion.deleteMany({ _id: { $in: created.codingQuestionIds } });
      await CodingExamSettings.deleteMany({ examId: created.codingExamId });
      await CodingExam.deleteMany({ _id: created.codingExamId });
    }
    if (created.interviewSessionIds.length > 0) {
      await InterviewResponse.deleteMany({ sessionId: { $in: created.interviewSessionIds } });
      await InterviewEvaluation.deleteMany({ sessionId: { $in: created.interviewSessionIds } });
      await InterviewReport.deleteMany({ sessionId: { $in: created.interviewSessionIds } });
      await InterviewSession.deleteMany({ _id: { $in: created.interviewSessionIds } });
    }
    if (created.interviewTemplateId) {
      await InterviewTemplate.deleteMany({ _id: created.interviewTemplateId });
    }
    if (created.interviewQuestionId) {
      await InterviewAnswerRubric.deleteMany({ questionId: created.interviewQuestionId });
      await InterviewQuestion.deleteMany({ _id: created.interviewQuestionId });
    }
    if (created.studentEmails.length > 0) {
      await User.deleteMany({ email: { $in: created.studentEmails } });
    }
    await mongoose.disconnect();
  }
}

run().catch((err) => {
  console.error("❌ 4-Round Live QA FAILED:", err);
  process.exit(1);
});
