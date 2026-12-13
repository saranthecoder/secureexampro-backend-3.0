const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

const http = require("http");
const mongoose = require("mongoose");
const express = require("express");

const Exam = require("../src/models/Exam");
const examRoutes = require("../src/routes/examRoutes");

const app = express();
app.use(express.json({ limit: "2mb" }));
app.use("/api/exam", examRoutes);

let server;
let baseUrl = "";

const UNIQUE_SUFFIX = Date.now().toString(36).toUpperCase().slice(-5);
const TEST_CODE = `PPCODE_${UNIQUE_SUFFIX}`;
const STUDENT_EMAIL = `paper.student.${UNIQUE_SUFFIX.toLowerCase()}@gmail.com`;
const ADMIN_QA_EMAIL = "coreadmin@secureexam.com";

async function apiJson(method, route, body) {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

test.before(async () => {
  if (!process.env.MONGO_URI) throw new Error("MONGO_URI is required");
  await mongoose.connect(process.env.MONGO_URI);
  await new Promise((resolve) => {
    server = http.createServer(app);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}/api`;
      resolve();
    });
  });
});

test.after(async () => {
  await Exam.deleteMany({ examCode: TEST_CODE }).catch(() => {});
  try {
    await mongoose.connection.db.dropCollection(`${TEST_CODE}_results`);
  } catch {}
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await mongoose.disconnect();
});

test("Paper Code Notepad Workflow — Set Allocation, Draft Sync, Submit, Compiler Eval, Release & QA Exclusion", async () => {
  // 1. Admin creates Paper Code exam with Set A & Set B coding problems + open & hidden test cases
  const now = Date.now();
  const createRes = await apiJson("POST", "/exam/create", {
    title: `Paper Notepad E2E ${UNIQUE_SUFFIX}`,
    examCode: TEST_CODE,
    duration: 45,
    startTime: new Date(now - 60_000).toISOString(),
    endTime: new Date(now + 3_600_000).toISOString(),
    createdBy: "coreadmin@secureexam.com",
    assessmentType: "paper_code",
    questionSets: [
      {
        setName: "Set A",
        marks: 100,
        problems: [
          {
            title: "Sum of Two Integers",
            language: "java",
            marks: 50,
            problemStatement: "Read two integers a and b and print a + b.",
            sampleInputOutput: "Input: 3 4\nOutput: 7",
            testCases: [
              { input: "3 4", expectedOutput: "7", isHidden: false, weightage: 25 },
              { input: "15 25", expectedOutput: "40", isHidden: true, weightage: 25 },
            ],
          },
          {
            title: "Multiply by Two",
            language: "java",
            marks: 30,
            problemStatement: "Read integer n and print n * 2.",
            testCases: [
              { input: "5", expectedOutput: "10", isHidden: false, weightage: 15 },
              { input: "12", expectedOutput: "24", isHidden: true, weightage: 15 },
            ],
          },
          {
            title: "Broken Syntax Case",
            language: "java",
            marks: 20,
            problemStatement: "Intentionally receives a compilation error submission.",
            testCases: [
              { input: "1", expectedOutput: "1", isHidden: false, weightage: 20 },
            ],
          },
        ],
      },
      {
        setName: "Set B",
        marks: 100,
        problems: [
          {
            title: "Square Integer",
            language: "java",
            marks: 100,
            problemStatement: "Read n and print n * n.",
            testCases: [
              { input: "4", expectedOutput: "16", isHidden: false, weightage: 50 },
              { input: "9", expectedOutput: "81", isHidden: true, weightage: 50 },
            ],
          },
        ],
      },
    ],
  });
  assert.equal(createRes.status, 201);
  assert.equal(createRes.data.exam.questionSets.length, 2);

  // 2. Student fetches Paper Code exam -> verify hidden test cases & expected outputs are stripped
  const getExamRes = await apiJson("GET", `/exam/${TEST_CODE}?email=${encodeURIComponent(STUDENT_EMAIL)}`);
  assert.equal(getExamRes.status, 200);
  assert.equal(getExamRes.data.assessmentType, "paper_code");
  const studentSetA = getExamRes.data.questionSets.find((s) => s.setName === "Set A");
  assert.equal(studentSetA.problems[0].hiddenTestCasesCount, 1);
  assert.equal(studentSetA.problems[0].testCases.length, 1);
  assert.equal(studentSetA.problems[0].testCases[0].expectedOutput, "7");
  assert.ok(!studentSetA.problems[0].testCases.some((tc) => tc.expectedOutput === "40"));

  // 3. Admin allocates Set A to student in Lobby Set Allocation
  const assignRes = await apiJson(
    "POST",
    `/exam/coding/assign-set/${TEST_CODE}/${encodeURIComponent(STUDENT_EMAIL)}`,
    { assignedSet: "Set A" }
  );
  assert.equal(assignRes.status, 200);

  // 4. Student saves draft via heartbeat while editing Question 1..3
  const correctJavaSum = `
import java.util.*;
public class Solution {
  public static void main(String[] args) {
    Scanner sc = new Scanner(System.in);
    int a = sc.nextInt();
    int b = sc.nextInt();
    System.out.println(a + b);
  }
}`;
  const partialJavaWrong = `
import java.util.*;
public class Solution {
  public static void main(String[] args) {
    Scanner sc = new Scanner(System.in);
    int n = sc.nextInt();
    System.out.println(n == 5 ? 10 : 999);
  }
}`;
  const brokenJavaCompile = `
public class Solution {
  public static void main(String[] args) {
    System.out.println("missing semicolon")
  }
}`;

  const hbRes = await apiJson("POST", `/exam/heartbeat/${TEST_CODE}/${encodeURIComponent(STUDENT_EMAIL)}`, {
    name: "Paper Test Student",
    rollNumber: "REG-77",
    paperDrafts: {
      assignedSet: "Set A",
      codeSubmissions: [
        { questionIndex: 0, questionTitle: "Sum of Two Integers", language: "java", code: correctJavaSum },
        { questionIndex: 1, questionTitle: "Multiply by Two", language: "java", code: partialJavaWrong },
        { questionIndex: 2, questionTitle: "Broken Syntax Case", language: "java", code: brokenJavaCompile },
      ],
    },
  });
  assert.equal(hbRes.status, 200);
  assert.equal(hbRes.data.assignedSet, "Set A");

  // 5. Student submits notepad answers -> verify stored with PENDING verdicts & score 0 before evaluation
  const submitRes = await apiJson("POST", `/exam/submit/${TEST_CODE}`, {
    studentName: "Paper Test Student",
    studentEmail: STUDENT_EMAIL,
    studentRollNumber: "REG-77",
    assignedSet: "Set A",
    codeSubmissions: [
      { questionIndex: 0, questionTitle: "Sum of Two Integers", language: "java", code: correctJavaSum },
      { questionIndex: 1, questionTitle: "Multiply by Two", language: "java", code: partialJavaWrong },
      { questionIndex: 2, questionTitle: "Broken Syntax Case", language: "java", code: brokenJavaCompile },
    ],
  });
  assert.equal(submitRes.status, 200);
  assert.equal(submitRes.data.score, 0);
  assert.equal(submitRes.data.totalMarks, 100);

  // QA admin submission as well -> must be excluded from mailStats
  await apiJson("POST", `/exam/submit/${TEST_CODE}`, {
    studentName: "Core System Admin",
    studentEmail: ADMIN_QA_EMAIL,
    assignedSet: "Set B",
    codeSubmissions: [{ questionIndex: 0, language: "java", code: correctJavaSum }],
  });

  // Verify student report is hidden while unreleased
  const lockedRep = await apiJson("GET", `/exam/student-reports/${encodeURIComponent(STUDENT_EMAIL)}`);
  assert.equal(lockedRep.status, 200);
  const myLocked = lockedRep.data.reports.find((r) => r.examCode === TEST_CODE);
  assert.equal(myLocked.isResultReleased, false);
  assert.equal(myLocked.score, null);

  // 6. Admin runs Compiler Evaluation for candidate
  const evalRes = await apiJson(
    "POST",
    `/exam/paper-code/evaluate/${TEST_CODE}/${encodeURIComponent(STUDENT_EMAIL)}`
  );
  assert.equal(evalRes.status, 200, `Unexpected eval failure: ${JSON.stringify(evalRes.data)}`);
  assert.equal(evalRes.data.isCompilerEvaluated, true);
  assert.equal(evalRes.data.score, 65); // Q1: 50/50 (AC), Q2: 15/30 (WA, 1/2 case passed), Q3: 0/20 (CE)
  assert.equal(evalRes.data.totalMarks, 100);

  const q1 = evalRes.data.codeSubmissions[0];
  const q2 = evalRes.data.codeSubmissions[1];
  const q3 = evalRes.data.codeSubmissions[2];
  assert.equal(q1.verdict, "AC");
  assert.equal(q1.scoreAwarded, 50);
  assert.equal(q1.openTestCasesPassed, 1);
  assert.equal(q1.hiddenTestCasesPassed, 1);

  assert.equal(q2.verdict, "WA");
  assert.equal(q2.scoreAwarded, 15);
  assert.equal(q2.openTestCasesPassed, 1);
  assert.equal(q2.hiddenTestCasesPassed, 0);

  assert.equal(q3.verdict, "CE");
  assert.equal(q3.scoreAwarded, 0);
  assert.ok(q3.compileError.length > 0, "Compilation error output must be captured");

  // 7. Admin releases scores & sends mails -> QA account must be blocked/excluded from mail counts
  const relRes = await apiJson("POST", `/exam/${TEST_CODE}/release-results`, { isResultReleased: true });
  assert.equal(relRes.status, 200);

  const unlockedRep = await apiJson("GET", `/exam/student-reports/${encodeURIComponent(STUDENT_EMAIL)}`);
  assert.equal(unlockedRep.status, 200);
  const myUnlocked = unlockedRep.data.reports.find((r) => r.examCode === TEST_CODE);
  assert.equal(myUnlocked.isCompilerEvaluated, true);
  assert.equal(myUnlocked.score, 65);
  assert.equal(myUnlocked.totalMarks, 100);
  assert.equal(myUnlocked.questionAnalysis.length, 3);
  assert.equal(myUnlocked.questionAnalysis[0].verdict, "AC");
  assert.equal(myUnlocked.questionAnalysis[2].verdict, "CE");
  assert.ok(myUnlocked.questionAnalysis[0].visibleCaseResults.every((tc) => !tc.isHidden));

  // Verify mailStats excludes QA test submission
  const allExamsRes = await apiJson("GET", "/exam/all?summary=1");
  const examsList = Array.isArray(allExamsRes.data?.exams) ? allExamsRes.data.exams : [];
  const createdExamSummary = examsList.find((e) => e.examCode === TEST_CODE);
  assert.ok(createdExamSummary, "Created exam must appear in /exam/all?summary=1");
  assert.equal(createdExamSummary.mailStats.totalResults, 1);

  // Verify batch compiler evaluation endpoint runs across all submissions cleanly
  const evalAllRes = await apiJson("POST", `/exam/paper-code/evaluate-all/${TEST_CODE}`);
  assert.equal(evalAllRes.status, 200);
  assert.equal(evalAllRes.data.evaluatedCount, 2);
  assert.equal(evalAllRes.data.failCount, 0);

  // Verify single send rejects QA email
  const qaMailRes = await apiJson("POST", `/exam/send-result-email/${TEST_CODE}`, {
    studentEmail: ADMIN_QA_EMAIL,
  });
  assert.equal(qaMailRes.status, 400);
});
