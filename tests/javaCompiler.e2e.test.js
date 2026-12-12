require("dotenv").config();
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const connectDB = require("../src/config/db");
const User = require("../src/models/User");
const CodingExam = require("../src/models/CodingExam");
const CodingQuestion = require("../src/models/CodingQuestion");
const CodingTestCase = require("../src/models/CodingTestCase");
const CandidateCodingAttempt = require("../src/models/CandidateCodingAttempt");
const CodingSubmission = require("../src/models/CodingSubmission");
const CodingSubmissionResult = require("../src/models/CodingSubmissionResult");
const ExamViolation = require("../src/models/ExamViolation");
const CodingExamSettings = require("../src/models/CodingExamSettings");

const BASE_URL = "http://localhost:5001/api/coding";
const RUN_ID = `j_${Date.now().toString(36)}`;

const EXAMINER = {
  name: "Java E2E Examiner",
  email: `java_ex_${RUN_ID}@test.local`,
  password: "ExaminerPassword@123",
  role: "examiner",
};

const STUDENT = {
  name: "Java E2E Student",
  email: `java_st_${RUN_ID}@test.local`,
  registerId: `JREG_${RUN_ID}`.toUpperCase(),
  rollNumber: `JREG_${RUN_ID}`.toUpperCase(),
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

describe("Phase 3 — Online Java Compiler E2E Verification (All 11 Scenarios)", () => {
  let examinerToken;
  let studentToken;
  let examId;
  let questionId;
  let attemptId;

  before(async () => {
    await connectDB();
    await User.create([EXAMINER, STUDENT]);

    const exRes = await api("/auth/token", {
      method: "POST",
      body: { email: EXAMINER.email, password: EXAMINER.password },
    });
    examinerToken = exRes.data.token;

    const stRes = await api("/auth/token", {
      method: "POST",
      body: { registerId: STUDENT.registerId, pin: STUDENT.pin },
    });
    studentToken = stRes.data.token;

    const now = Date.now();
    const examRes = await api("/admin/exams", {
      method: "POST",
      token: examinerToken,
      body: {
        title: "Java Compiler Verification Exam",
        examCode: `JCOMP_${RUN_ID}`,
        durationMinutes: 60,
        startTime: new Date(now - 60000).toISOString(),
        endTime: new Date(now + 3600000).toISOString(),
        status: "published",
        settings: {
          allowedLanguages: ["java"],
          defaultLanguage: "java",
          maxRunAttemptsPerMinute: 60,
        },
      },
    });
    examId = examRes.data.exam._id;

    const qRes = await api(`/admin/exams/${examId}/questions`, {
      method: "POST",
      token: examinerToken,
      body: {
        title: "Java Sandbox Problem",
        difficulty: "Medium",
        problemStatement: "Solve using Java 21.",
        timeLimitMs: 1500,
        memoryLimitMb: 256,
        maxMarks: 100,
      },
    });
    questionId = qRes.data.question._id;

    await api(`/admin/exams/${examId}/assign`, {
      method: "POST",
      token: examinerToken,
      body: { candidateEmails: [STUDENT.email] },
    });

    const startRes = await api(`/candidate/exams/${examId}/start`, {
      method: "POST",
      token: studentToken,
    });
    attemptId = startRes.data.attempt._id;
  });

  after(async () => {
    if (examId) {
      const subs = await CodingSubmission.find({ examId }, { _id: 1 }).lean();
      const subIds = subs.map((s) => s._id);
      await Promise.all([
        CodingSubmissionResult.deleteMany({ submissionId: { $in: subIds } }),
        CodingSubmission.deleteMany({ examId }),
        ExamViolation.deleteMany({ examId }),
        CandidateCodingAttempt.deleteMany({ examId }),
        CodingTestCase.deleteMany({ examId }),
        CodingQuestion.deleteMany({ examId }),
        CodingExamSettings.deleteMany({ examId }),
        CodingExam.deleteById ? CodingExam.findByIdAndDelete(examId) : CodingExam.deleteOne({ _id: examId }),
      ]);
    }
    await User.deleteMany({ email: { $in: [EXAMINER.email, STUDENT.email] } });
    await mongoose.disconnect();
  });

  async function runJava(sourceCode, stdin = "") {
    return api(`/candidate/attempts/${attemptId}/run`, {
      method: "POST",
      token: studentToken,
      body: { questionId, language: "java", sourceCode, stdin },
    });
  }

  it("1. Compiles and executes Hello World", async () => {
    const code = `
public class Main {
    public static void main(String[] args) {
        System.out.println("Hello, Secure Exam Pro!");
    }
}`;
    const res = await runJava(code);
    assert.equal(res.status, 200);
    assert.equal(res.data.result.verdict, "OK");
    assert.equal(res.data.result.stdout.trim(), "Hello, Secure Exam Pro!");
    assert.ok(res.data.result.executionTimeMs >= 0);
  });

  it("2. Executes Addition of two numbers with Scanner stdin", async () => {
    const code = `
import java.util.*;
public class Main {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        long a = sc.nextLong();
        long b = sc.nextLong();
        System.out.println(a + b);
        sc.close();
    }
}`;
    const res = await runJava(code, "42 58\n");
    assert.equal(res.status, 200);
    assert.equal(res.data.result.verdict, "OK");
    assert.equal(res.data.result.stdout.trim(), "100");
  });

  it("3. Executes Arrays processing", async () => {
    const code = `
import java.util.*;
public class Main {
    public static void main(String[] args) {
        int[] arr = {5, 1, 9, 3, 7};
        Arrays.sort(arr);
        System.out.println(Arrays.toString(arr));
    }
}`;
    const res = await runJava(code);
    assert.equal(res.status, 200);
    assert.equal(res.data.result.verdict, "OK");
    assert.equal(res.data.result.stdout.trim(), "[1, 3, 5, 7, 9]");
  });

  it("4. Executes Strings manipulation", async () => {
    const code = `
public class Main {
    public static void main(String[] args) {
        String s = "SecureExamPro";
        String rev = new StringBuilder(s).reverse().toString();
        System.out.println(s.toUpperCase() + "|" + rev);
    }
}`;
    const res = await runJava(code);
    assert.equal(res.status, 200);
    assert.equal(res.data.result.verdict, "OK");
    assert.equal(res.data.result.stdout.trim(), "SECUREEXAMPRO|orPmaxEeruceS");
  });

  it("5. Executes Loops", async () => {
    const code = `
public class Main {
    public static void main(String[] args) {
        int sum = 0;
        for (int i = 1; i <= 10; i++) sum += i;
        System.out.println(sum);
    }
}`;
    const res = await runJava(code);
    assert.equal(res.status, 200);
    assert.equal(res.data.result.verdict, "OK");
    assert.equal(res.data.result.stdout.trim(), "55");
  });

  it("6. Executes Methods (recursion / helper method)", async () => {
    const code = `
public class Main {
    static long fact(int n) {
        return n <= 1 ? 1 : n * fact(n - 1);
    }
    public static void main(String[] args) {
        System.out.println(fact(6));
    }
}`;
    const res = await runJava(code);
    assert.equal(res.status, 200);
    assert.equal(res.data.result.verdict, "OK");
    assert.equal(res.data.result.stdout.trim(), "720");
  });

  it("7. Executes Classes and Objects", async () => {
    const code = `
class Candidate {
    private final String name;
    private final int score;
    Candidate(String name, int score) {
        this.name = name;
        this.score = score;
    }
    public String summary() {
        return name + ":" + score;
    }
}
public class Main {
    public static void main(String[] args) {
        Candidate c = new Candidate("Aarav", 95);
        System.out.println(c.summary());
    }
}`;
    const res = await runJava(code);
    assert.equal(res.status, 200);
    assert.equal(res.data.result.verdict, "OK");
    assert.equal(res.data.result.stdout.trim(), "Aarav:95");
  });

  it("8. Captures real javac Compilation Errors", async () => {
    const code = `
public class Main {
    public static void main(String[] args) {
        int x = "not_an_int";
        System.out.println(x);
    }
}`;
    const res = await runJava(code);
    assert.equal(res.status, 200);
    assert.equal(res.data.result.verdict, "CE");
    assert.ok(res.data.result.compileOutput.includes("error:"));
  });

  it("9. Captures Runtime Errors", async () => {
    const code = `
public class Main {
    public static void main(String[] args) {
        int[] a = new int[2];
        System.out.println(a[5]);
    }
}`;
    const res = await runJava(code);
    assert.equal(res.status, 200);
    assert.equal(res.data.result.verdict, "RE");
    assert.ok(res.data.result.stderr.includes("ArrayIndexOutOfBoundsException"));
  });

  it("10. Terminates Infinite Loops via timeout (TLE)", async () => {
    const code = `
public class Main {
    public static void main(String[] args) {
        while (true) {}
    }
}`;
    const res = await runJava(code);
    assert.equal(res.status, 200);
    assert.equal(res.data.result.verdict, "TLE");
    assert.equal(res.data.result.timedOut, true);
  });

  it("11. Handles Large Input and restores autosaved code on reconnect", async () => {
    const n = 10000;
    const nums = Array.from({ length: n }, (_, i) => i + 1).join(" ");
    const stdin = `${n}\n${nums}\n`;
    const code = `
import java.io.*;
import java.util.*;
public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        int n = Integer.parseInt(br.readLine().trim());
        StringTokenizer st = new StringTokenizer(br.readLine());
        long sum = 0;
        for (int i = 0; i < n; i++) sum += Long.parseLong(st.nextToken());
        System.out.println(sum);
    }
}`;
    const res = await runJava(code, stdin);
    assert.equal(res.status, 200);
    assert.equal(res.data.result.verdict, "OK");
    assert.equal(res.data.result.stdout.trim(), "50005000");

    // Verify reconnect restores saved draft from MongoDB
    const reconnectRes = await api(`/candidate/exams/${examId}/questions`, {
      token: studentToken,
    });
    assert.equal(reconnectRes.status, 200);
    const restoredDraft = reconnectRes.data.savedDrafts.find(
      (d) => d.questionId === questionId && d.language === "java"
    );
    assert.ok(restoredDraft);
    assert.ok(restoredDraft.sourceCode.includes("BufferedReader"));
  });
});
