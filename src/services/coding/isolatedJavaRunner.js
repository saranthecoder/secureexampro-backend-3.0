const { spawn, spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { compareOutputs } = require("./outputComparator");
const { splitPrintedAndReturned } = require("./leetcodeJavaDriver");

const MAX_OUTPUT_BYTES = 512 * 1024; // 512 KB cap to prevent output flooding
const SANDBOX_ENV = {
  PATH: process.env.PATH || "/usr/bin:/bin:/usr/local/bin",
  LANG: "en_US.UTF-8",
};

let cachedToolchain;

function findExecutableCandidates(binName) {
  const candidates = [];
  if (binName === "javac" && process.env.JAVAC_PATH) {
    candidates.push(process.env.JAVAC_PATH.trim());
  }
  if (binName === "java" && process.env.JAVA_PATH) {
    candidates.push(process.env.JAVA_PATH.trim());
  }
  if (process.env.JAVA_HOME) {
    candidates.push(path.join(process.env.JAVA_HOME.trim(), "bin", binName));
  }

  const pathDirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    candidates.push(path.join(dir, binName));
  }

  const commonDirs = [
    "/usr/bin",
    "/usr/local/bin",
    "/opt/homebrew/opt/openjdk/bin",
    "/opt/homebrew/opt/openjdk@17/bin",
    "/opt/homebrew/opt/openjdk@21/bin",
    "/usr/lib/jvm/default-java/bin",
    "/usr/lib/jvm/java-21-openjdk-amd64/bin",
    "/usr/lib/jvm/java-17-openjdk-amd64/bin",
    "/usr/lib/jvm/java-17-openjdk/bin",
    "/usr/lib/jvm/java-11-openjdk-amd64/bin",
  ];
  for (const dir of commonDirs) {
    candidates.push(path.join(dir, binName));
  }

  try {
    if (fs.existsSync("/usr/lib/jvm")) {
      for (const entry of fs.readdirSync("/usr/lib/jvm")) {
        candidates.push(path.join("/usr/lib/jvm", entry, "bin", binName));
      }
    }
  } catch {}

  return Array.from(new Set(candidates.filter(Boolean)));
}

function resolveJavaToolchain(forceRefresh = false) {
  if (!forceRefresh && cachedToolchain !== undefined) {
    return cachedToolchain;
  }

  const javacCandidates = findExecutableCandidates("javac");
  const javaCandidates = findExecutableCandidates("java");

  let javacPath = null;
  for (const cand of javacCandidates) {
    try {
      if (!fs.existsSync(cand)) continue;
      const probe = spawnSync(cand, ["-version"], { encoding: "utf8", timeout: 4000 });
      if (probe.status === 0) {
        javacPath = cand;
        break;
      }
    } catch {}
  }

  if (!javacPath) {
    cachedToolchain = null;
    return null;
  }

  const siblingJava = path.join(path.dirname(javacPath), "java");
  const orderedJava = [siblingJava, ...javaCandidates];
  let javaPath = null;
  for (const cand of orderedJava) {
    try {
      if (!fs.existsSync(cand)) continue;
      const probe = spawnSync(cand, ["-version"], { encoding: "utf8", timeout: 4000 });
      if (probe.status === 0) {
        javaPath = cand;
        break;
      }
    } catch {}
  }

  cachedToolchain = javacPath && javaPath ? { javacPath, javaPath } : null;
  return cachedToolchain;
}

function spawnIsolated(cmd, args, { cwd, stdin = "", timeoutMs = 5000 } = {}) {
  return new Promise((resolve) => {
    const startNs = process.hrtime.bigint();
    let stdout = "";
    let stderr = "";
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let outputTruncated = false;
    let timedOut = false;
    let settled = false;

    const child = spawn(cmd, args, {
      cwd,
      env: SANDBOX_ENV,
      detached: true, // own process group so timeouts kill all descendants
      stdio: ["pipe", "pipe", "pipe"],
    });

    const killProcessGroup = () => {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        try {
          child.kill("SIGKILL");
        } catch {}
      }
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessGroup();
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      if (stdoutBytes < MAX_OUTPUT_BYTES) {
        const remaining = MAX_OUTPUT_BYTES - stdoutBytes;
        const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
        stdout += slice.toString("utf8");
        stdoutBytes += slice.length;
        if (chunk.length > remaining) outputTruncated = true;
      } else {
        outputTruncated = true;
        killProcessGroup();
      }
    });

    child.stderr.on("data", (chunk) => {
      if (stderrBytes < MAX_OUTPUT_BYTES) {
        const remaining = MAX_OUTPUT_BYTES - stderrBytes;
        const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
        stderr += slice.toString("utf8");
        stderrBytes += slice.length;
      }
    });

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1e6;
      resolve({
        exitCode: 1,
        signal: null,
        stdout,
        stderr: err.message,
        timedOut: false,
        outputTruncated,
        elapsedMs: Math.round(elapsedMs),
      });
    });

    child.on("close", (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1e6;
      resolve({
        exitCode: code ?? (timedOut ? 124 : 1),
        signal,
        stdout,
        stderr,
        timedOut,
        outputTruncated,
        elapsedMs: Math.round(elapsedMs),
      });
    });

    if (child.stdin) {
      child.stdin.on("error", () => {}); // prevent EPIPE crash if process exits before consuming stdin
      if (stdin !== undefined && stdin !== null && String(stdin).length > 0) {
        child.stdin.write(String(stdin));
      }
      child.stdin.end();
    }
  });
}

function stripJavaCommentsAndStrings(source) {
  return String(source || "")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/.*$/gm, "")
    .replace(/"(?:\\.|[^"\\])*"/g, '""');
}

function detectJavaClassName(sourceCode) {
  const cleaned = stripJavaCommentsAndStrings(sourceCode);
  const publicMatch = cleaned.match(/\bpublic\s+(?:final\s+|abstract\s+)?class\s+([A-Za-z_][A-Za-z0-9_]*)/);
  if (publicMatch) return publicMatch[1];

  // Track brace depth across class declarations so nested classes never steal the enclosing main class name
  const classRegex = /\bclass\s+([A-Za-z_][A-Za-z0-9_]*)[^{]*\{/g;
  let m;
  let firstClass = null;
  while ((m = classRegex.exec(cleaned)) !== null) {
    const className = m[1];
    if (!firstClass) firstClass = className;
    let depth = 1;
    let pos = classRegex.lastIndex;
    while (pos < cleaned.length && depth > 0) {
      if (cleaned[pos] === "{") depth++;
      else if (cleaned[pos] === "}") depth--;
      pos++;
    }
    const classBody = cleaned.slice(classRegex.lastIndex, pos);
    if (/\bpublic\s+static\s+void\s+main\s*\(/.test(classBody)) {
      return className;
    }
  }

  return firstClass || "Main";
}

function parseTimeMemoryStats(rawStderr) {
  let memoryKb = 0;
  let cleanedStderr = rawStderr || "";

  if (process.platform === "darwin") {
    const rssMatch = cleanedStderr.match(/^\s*(\d+)\s+maximum resident set size/m);
    if (rssMatch) {
      memoryKb = Math.round(Number(rssMatch[1]) / 1024);
    }
    // Strip macOS `/usr/bin/time -l` footer starting at `<time> real ... user ... sys`
    cleanedStderr = cleanedStderr.replace(/\n?\s*[\d.]+\s+real\s+[\d.]+\s+user\s+[\d.]+\s+sys[\s\S]*$/m, "");
  } else if (process.platform === "linux") {
    const rssMatch = cleanedStderr.match(/Maximum resident set size \(kbytes\):\s*(\d+)/);
    if (rssMatch) {
      memoryKb = Number(rssMatch[1]);
    }
    cleanedStderr = cleanedStderr.replace(/\n?\s*Command being timed:[\s\S]*$/m, "");
  }

  return { memoryKb, cleanedStderr: cleanedStderr.trimEnd() };
}

class IsolatedJavaRunner {
  isLocalJdkAvailable() {
    return Boolean(resolveJavaToolchain());
  }

  async compileAndRunJava({ sourceCode, stdin = "", timeLimitMs = 3000, memoryLimitMb = 256 }) {
    const toolchain = resolveJavaToolchain();
    if (!toolchain) {
      return {
        provider: "local_sandbox",
        verdict: "IE",
        statusDescription: "JDK Unavailable",
        stdout: "",
        stderr: "Java compiler (javac) is unavailable on the local execution host.",
        compileOutput: "Java compiler (javac) is unavailable on the local execution host.",
        executionTimeMs: 0,
        memoryKb: 0,
        exitCode: 127,
        timedOut: false,
      };
    }

    const sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), "sep_java_"));

    try {
      const className = detectJavaClassName(sourceCode);
      const sourceFile = path.join(sandboxDir, `${className}.java`);
      fs.writeFileSync(sourceFile, sourceCode, "utf8");

      // 1. Compile in isolated sandbox dir
      const compileRes = await spawnIsolated(
        toolchain.javacPath,
        ["-encoding", "UTF-8", "-J-Xmx256m", sourceFile],
        { cwd: sandboxDir, timeoutMs: 12000 }
      );

      if (compileRes.stderr && compileRes.stderr.includes("ENOENT")) {
        return {
          provider: "local_sandbox",
          verdict: "IE",
          statusDescription: "JDK Unavailable",
          stdout: "",
          stderr: compileRes.stderr,
          compileOutput: "Java compiler (javac) is unavailable on the local execution host.",
          executionTimeMs: compileRes.elapsedMs,
          memoryKb: 0,
          exitCode: 127,
          timedOut: false,
        };
      }

      if (compileRes.timedOut) {
        return {
          provider: "local_sandbox",
          verdict: "CE",
          statusDescription: "Compilation Timed Out",
          stdout: "",
          stderr: "",
          compileOutput: "Compilation exceeded the 12s limit.",
          executionTimeMs: compileRes.elapsedMs,
          memoryKb: 0,
          exitCode: compileRes.exitCode,
          timedOut: false,
        };
      }

      if (compileRes.exitCode !== 0) {
        return {
          provider: "local_sandbox",
          verdict: "CE",
          statusDescription: "Compilation Error",
          stdout: "",
          stderr: "",
          compileOutput: (compileRes.stderr || compileRes.stdout || "javac exited with error").trim(),
          executionTimeMs: compileRes.elapsedMs,
          memoryKb: 0,
          exitCode: compileRes.exitCode,
          timedOut: false,
        };
      }

      // 2. Execute compiled bytecode in isolated JVM child process with memory & CPU limits
      const safeMemMb = Math.max(32, Math.min(512, Number(memoryLimitMb) || 256));
      const safeTimeoutMs = Math.max(500, Math.min(15000, Number(timeLimitMs) || 3000));

      const javaArgs = [
        "-Xms16m",
        `-Xmx${safeMemMb}m`,
        "-XX:+ExitOnOutOfMemoryError",
        "-Djava.awt.headless=true",
        "-cp",
        sandboxDir,
        className,
      ];

      const hasTimeCmd = fs.existsSync("/usr/bin/time");
      let execCmd = toolchain.javaPath;
      let execArgs = javaArgs;
      if (hasTimeCmd && process.platform === "darwin") {
        execCmd = "/usr/bin/time";
        execArgs = ["-l", toolchain.javaPath, ...javaArgs];
      } else if (hasTimeCmd && process.platform === "linux") {
        execCmd = "/usr/bin/time";
        execArgs = ["-v", toolchain.javaPath, ...javaArgs];
      }

      const runRes = await spawnIsolated(execCmd, execArgs, {
        cwd: sandboxDir,
        stdin,
        timeoutMs: safeTimeoutMs,
      });

      const { memoryKb, cleanedStderr } = parseTimeMemoryStats(runRes.stderr);

      if (runRes.timedOut) {
        return {
          provider: "local_sandbox",
          verdict: "TLE",
          statusDescription: "Time Limit Exceeded",
          stdout: runRes.stdout,
          stderr: `Execution timed out after ${safeTimeoutMs} ms (possible infinite loop).`,
          compileOutput: "",
          executionTimeMs: runRes.elapsedMs,
          memoryKb,
          exitCode: runRes.exitCode,
          timedOut: true,
        };
      }

      if (runRes.outputTruncated) {
        return {
          provider: "local_sandbox",
          verdict: "RE",
          statusDescription: "Output Limit Exceeded",
          stdout: runRes.stdout,
          stderr: "Output exceeded 512 KB limit and was terminated.",
          compileOutput: "",
          executionTimeMs: runRes.elapsedMs,
          memoryKb,
          exitCode: 1,
          timedOut: false,
        };
      }

      const isOom = cleanedStderr.includes("OutOfMemoryError");
      if (isOom) {
        return {
          provider: "local_sandbox",
          verdict: "MLE",
          statusDescription: "Memory Limit Exceeded",
          stdout: runRes.stdout,
          stderr: cleanedStderr,
          compileOutput: "",
          executionTimeMs: runRes.elapsedMs,
          memoryKb,
          exitCode: runRes.exitCode,
          timedOut: false,
        };
      }

      if (runRes.exitCode !== 0) {
        return {
          provider: "local_sandbox",
          verdict: "RE",
          statusDescription: "Runtime Error",
          stdout: runRes.stdout,
          stderr: cleanedStderr || `Process exited with code ${runRes.exitCode}`,
          compileOutput: "",
          executionTimeMs: runRes.elapsedMs,
          memoryKb,
          exitCode: runRes.exitCode,
          timedOut: false,
        };
      }

      return {
        provider: "local_sandbox",
        verdict: "OK",
        statusDescription: "Accepted / Executed",
        stdout: runRes.stdout,
        stderr: cleanedStderr,
        compileOutput: "",
        executionTimeMs: runRes.elapsedMs,
        memoryKb,
        exitCode: 0,
        timedOut: false,
      };
    } finally {
      try {
        fs.rmSync(sandboxDir, { recursive: true, force: true });
      } catch {}
    }
  }

  async compileAndRunTestCases({ sourceCode, testCases = [], timeLimitMs = 3000, memoryLimitMb = 256, comparisonConfig = {}, methodName = "" }) {
    const toolchain = resolveJavaToolchain();
    if (!toolchain) {
      return {
        provider: "local_sandbox",
        verdict: "IE",
        compileOutput: "Java compiler (javac) is unavailable on the local execution host.",
        executionTimeMs: 0,
        memoryKb: 0,
        results: testCases.map((tc) => ({
          testCaseId: tc._id,
          isHidden: Boolean(tc.isHidden || tc.visibility === "hidden"),
          status: "IE",
          passed: false,
          actualOutput: "",
          errorOutput: "Internal compiler error: javac missing on host",
          executionTimeMs: 0,
          memoryKb: 0,
          weightage: Number(tc.weightage ?? 10),
        })),
      };
    }

    const sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), "sep_java_batch_"));

    try {
      const className = detectJavaClassName(sourceCode);
      const sourceFile = path.join(sandboxDir, `${className}.java`);
      fs.writeFileSync(sourceFile, sourceCode, "utf8");

      const compileRes = await spawnIsolated(
        toolchain.javacPath,
        ["-encoding", "UTF-8", "-J-Xmx256m", sourceFile],
        { cwd: sandboxDir, timeoutMs: 12000 }
      );

      if (compileRes.stderr && compileRes.stderr.includes("ENOENT")) {
        return {
          provider: "local_sandbox",
          verdict: "IE",
          compileOutput: "Java compiler (javac) is unavailable on the execution host.",
          executionTimeMs: compileRes.elapsedMs,
          memoryKb: 0,
          results: testCases.map((tc) => ({
            testCaseId: tc._id,
            isHidden: Boolean(tc.isHidden || tc.visibility === "hidden"),
            status: "IE",
            passed: false,
            actualOutput: "",
            errorOutput: "Internal compiler error",
            executionTimeMs: 0,
            memoryKb: 0,
            weightage: Number(tc.weightage ?? 10),
          })),
        };
      }

      if (compileRes.timedOut || compileRes.exitCode !== 0) {
        const compileErr = compileRes.timedOut
          ? "Compilation exceeded the 12s limit."
          : (compileRes.stderr || compileRes.stdout || "javac exited with error").trim();
        return {
          provider: "local_sandbox",
          verdict: "CE",
          compileOutput: compileErr,
          executionTimeMs: compileRes.elapsedMs,
          memoryKb: 0,
          results: testCases.map((tc) => ({
            testCaseId: tc._id,
            isHidden: Boolean(tc.isHidden || tc.visibility === "hidden"),
            status: "CE",
            passed: false,
            actualOutput: "",
            errorOutput: compileErr,
            executionTimeMs: 0,
            memoryKb: 0,
            weightage: Number(tc.weightage ?? 10),
          })),
        };
      }

      const safeMemMb = Math.max(32, Math.min(512, Number(memoryLimitMb) || 256));
      const hasTimeCmd = fs.existsSync("/usr/bin/time");
      const javaArgs = [
        "-Xms16m",
        `-Xmx${safeMemMb}m`,
        "-XX:+ExitOnOutOfMemoryError",
        "-Djava.awt.headless=true",
        "-cp",
        sandboxDir,
        className,
      ];

      let execCmd = toolchain.javaPath;
      let execArgs = javaArgs;
      if (hasTimeCmd && process.platform === "darwin") {
        execCmd = "/usr/bin/time";
        execArgs = ["-l", toolchain.javaPath, ...javaArgs];
      } else if (hasTimeCmd && process.platform === "linux") {
        execCmd = "/usr/bin/time";
        execArgs = ["-v", toolchain.javaPath, ...javaArgs];
      }

      const caseResults = [];
      let totalTimeMs = 0;
      let peakMemoryKb = 0;
      let hasTLE = false;
      let hasMLE = false;
      let hasRE = false;
      let allPassed = true;

      for (const tc of testCases) {
        const tcTimeout = Math.max(500, Math.min(15000, Number(tc.timeLimitMs || timeLimitMs) || 3000));
        const runRes = await spawnIsolated(execCmd, execArgs, {
          cwd: sandboxDir,
          stdin: tc.input || "",
          timeoutMs: tcTimeout,
        });

        const { memoryKb, cleanedStderr } = parseTimeMemoryStats(runRes.stderr);
        totalTimeMs += runRes.elapsedMs;
        if (memoryKb > peakMemoryKb) peakMemoryKb = memoryKb;

        const isHidden = Boolean(tc.isHidden || tc.visibility === "hidden");
        let status = "FAILED";
        let passed = false;
        let errorOutput = cleanedStderr;

        const parsedOut = splitPrintedAndReturned(runRes.stdout, false);
        const evalActual = parsedOut.cleanStdout;
        if (runRes.timedOut) {
          status = "TLE";
          hasTLE = true;
          allPassed = false;
          errorOutput = `Execution timed out after ${tcTimeout} ms.`;
        } else if (runRes.outputTruncated) {
          status = "RE";
          hasRE = true;
          allPassed = false;
          errorOutput = "Output exceeded 512 KB limit.";
        } else if (cleanedStderr.includes("OutOfMemoryError")) {
          status = "MLE";
          hasMLE = true;
          allPassed = false;
        } else if (runRes.exitCode !== 0) {
          status = "RE";
          hasRE = true;
          allPassed = false;
          errorOutput = cleanedStderr || `Process exited with code ${runRes.exitCode}`;
        } else if (
          compareOutputs(evalActual, tc.expectedOutput, comparisonConfig, {
            inplaceParam0: parsedOut.inplaceParam0,
            methodName,
          })
        ) {
          status = "PASSED";
          passed = true;
        } else {
          status = "FAILED";
          allPassed = false;
        }

        caseResults.push({
          testCaseId: tc._id,
          isHidden,
          status,
          passed,
          actualOutput: (evalActual || "").trimEnd(),
          errorOutput,
          executionTimeMs: runRes.elapsedMs,
          memoryKb,
          weightage: Number(tc.weightage ?? 10),
        });
      }

      const verdict = allPassed ? "AC" : hasTLE ? "TLE" : hasMLE ? "MLE" : hasRE ? "RE" : "WA";

      return {
        provider: "local_sandbox",
        verdict,
        compileOutput: "",
        executionTimeMs: totalTimeMs,
        memoryKb: peakMemoryKb,
        results: caseResults,
      };
    } finally {
      try {
        fs.rmSync(sandboxDir, { recursive: true, force: true });
      } catch {}
    }
  }
}

module.exports = new IsolatedJavaRunner();
