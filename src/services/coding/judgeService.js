const AppError = require("../../utils/AppError");
const judge0Client = require("./judge0Client");
const isolatedJavaRunner = require("./isolatedJavaRunner");
const { compareOutputs } = require("./outputComparator");
const { wrapLeetCodeJavaSolution, needsLeetCodeDriver, parseMethodSignature, splitPrintedAndReturned } = require("./leetcodeJavaDriver");

const MAX_CONCURRENT_EXECUTIONS = Math.max(2, Number(process.env.CODING_MAX_CONCURRENCY) || 4);
const MAX_QUEUE_SIZE = Math.max(20, Number(process.env.CODING_MAX_QUEUE_SIZE) || 100);
let activeExecutions = 0;
const waitQueue = [];

async function withConcurrencySlot(taskFn) {
  if (activeExecutions >= MAX_CONCURRENT_EXECUTIONS) {
    if (waitQueue.length >= MAX_QUEUE_SIZE) {
      throw new AppError("Execution queue is temporarily busy. Please retry in a few seconds.", 503);
    }
    await new Promise((resolve) => waitQueue.push(resolve));
  }
  activeExecutions++;
  try {
    return await taskFn();
  } finally {
    activeExecutions--;
    const next = waitQueue.shift();
    if (next) next();
  }
}

class JudgeService {
  getQueueStats() {
    return {
      maxConcurrency: MAX_CONCURRENT_EXECUTIONS,
      maxQueueSize: MAX_QUEUE_SIZE,
      activeExecutions,
      queuedRequests: waitQueue.length,
    };
  }

  getProvider() {
    const forced = (process.env.CODING_JUDGE_PROVIDER || "").trim().toLowerCase();
    if (forced === "judge0") return "judge0";
    if (forced === "local_sandbox") return "local_sandbox";
    if (judge0Client.isConfigured()) return "judge0";
    if (isolatedJavaRunner.isLocalJdkAvailable()) return "local_sandbox";
    if (judge0Client.isFallbackAvailable()) return "judge0";
    return "local_sandbox";
  }

  async executeCode({ language = "java", sourceCode, stdin = "", timeLimitMs = 3000, memoryLimitMb = 256, leetcodeMeta = null }) {
    if (!sourceCode || !String(sourceCode).trim()) {
      throw new AppError("sourceCode cannot be empty.", 400);
    }

    const isWrappedLeetCode = language === "java" && needsLeetCodeDriver(sourceCode);
    const effectiveSourceCode =
      language === "java" ? wrapLeetCodeJavaSolution(sourceCode, leetcodeMeta) : sourceCode;

    const provider = this.getProvider();
    const forced = (process.env.CODING_JUDGE_PROVIDER || "").trim().toLowerCase();

    return withConcurrencySlot(async () => {
      let resolved;
      if (provider === "judge0") {
        resolved = await judge0Client.execute({
          language,
          sourceCode: effectiveSourceCode,
          stdin,
          timeLimitMs,
          memoryLimitMb,
        });
      } else {
        if (language !== "java") {
          throw new AppError(
            `Local sandbox currently handles Java execution; configure JUDGE0_BASE_URL for '${language}'.`,
            400
          );
        }
        resolved = await isolatedJavaRunner.compileAndRunJava({
          sourceCode: effectiveSourceCode,
          stdin,
          timeLimitMs,
          memoryLimitMb,
        });
        if (resolved?.verdict === "IE" && forced !== "local_sandbox" && judge0Client.isFallbackAvailable()) {
          resolved = await judge0Client.execute({
            language,
            sourceCode: effectiveSourceCode,
            stdin,
            timeLimitMs,
            memoryLimitMb,
          });
        }
      }
      const split = splitPrintedAndReturned(resolved.stdout, isWrappedLeetCode);
      const displayStdout = split.printedOutput && split.returnedOutput
        ? `${split.printedOutput}\n${split.returnedOutput}`
        : split.cleanStdout;
      return {
        ...resolved,
        stdout: displayStdout,
        printedOutput: split.printedOutput,
        returnedOutput: split.returnedOutput,
        hasReturnValue: split.hasReturnValue,
      };
    });
  }

  async evaluateTestCases({
    language = "java",
    sourceCode,
    testCases = [],
    timeLimitMs,
    defaultTimeLimitMs = 3000,
    memoryLimitMb = 256,
    comparisonConfig = {},
    leetcodeMeta = null,
  }) {
    const resolvedTimeLimitMs = timeLimitMs ?? defaultTimeLimitMs;
    if (!sourceCode || !String(sourceCode).trim()) {
      throw new AppError("sourceCode cannot be empty.", 400);
    }

    const parsedSig = language === "java" ? parseMethodSignature(sourceCode, leetcodeMeta) : null;
    const methodName = parsedSig?.methodName || leetcodeMeta?.methodName || "";
    const effectiveSourceCode =
      language === "java" ? wrapLeetCodeJavaSolution(sourceCode, leetcodeMeta) : sourceCode;

    const provider = this.getProvider();
    const forced = (process.env.CODING_JUDGE_PROVIDER || "").trim().toLowerCase();

    return withConcurrencySlot(async () => {
      if (provider === "local_sandbox") {
        if (language !== "java") {
          throw new AppError(
            `Local sandbox currently handles Java execution; configure JUDGE0_BASE_URL for '${language}'.`,
            400
          );
        }
        const localEval = await isolatedJavaRunner.compileAndRunTestCases({
          sourceCode: effectiveSourceCode,
          testCases,
          timeLimitMs: resolvedTimeLimitMs,
          memoryLimitMb,
          comparisonConfig,
          methodName,
        });
        if (localEval?.verdict !== "IE" || forced === "local_sandbox" || !judge0Client.isFallbackAvailable()) {
          return localEval;
        }
      }

      // Judge0 batch evaluation across test cases
      const caseResults = [];
      let totalTimeMs = 0;
      let peakMemoryKb = 0;
      let compileOutput = "";
      let allPassed = true;
      let hasTLE = false;
      let hasMLE = false;
      let hasRE = false;
      let hasIE = false;

      for (const tc of testCases) {
        const exec = await judge0Client.execute({
          language,
          sourceCode: effectiveSourceCode,
          stdin: tc.input || "",
          timeLimitMs: tc.timeLimitMs || resolvedTimeLimitMs,
          memoryLimitMb,
        });
        totalTimeMs += exec.executionTimeMs || 0;
        if ((exec.memoryKb || 0) > peakMemoryKb) peakMemoryKb = exec.memoryKb || 0;

        const isHidden = Boolean(tc.isHidden || tc.visibility === "hidden");
        if (exec.verdict === "CE") {
          compileOutput = exec.compileOutput || "Compilation Error";
          return {
            provider: "judge0",
            verdict: "CE",
            compileOutput,
            executionTimeMs: exec.executionTimeMs || 0,
            memoryKb: 0,
            results: testCases.map((item) => ({
              testCaseId: item._id,
              isHidden: Boolean(item.isHidden || item.visibility === "hidden"),
              status: "CE",
              passed: false,
              actualOutput: "",
              errorOutput: compileOutput,
              executionTimeMs: 0,
              memoryKb: 0,
              weightage: Number(item.weightage ?? 10),
            })),
          };
        }

        const parsedOut = splitPrintedAndReturned(exec.stdout, false);
        const evalOut = parsedOut.cleanStdout;
        const passed =
          exec.verdict === "OK" &&
          compareOutputs(evalOut, tc.expectedOutput, comparisonConfig, {
            inplaceParam0: parsedOut.inplaceParam0,
            methodName,
          });
        let status = "FAILED";
        if (exec.verdict === "IE") {
          status = "IE";
          hasIE = true;
          allPassed = false;
        } else if (exec.verdict === "TLE") {
          status = "TLE";
          hasTLE = true;
          allPassed = false;
        } else if (exec.verdict === "MLE") {
          status = "MLE";
          hasMLE = true;
          allPassed = false;
        } else if (exec.verdict === "RE") {
          status = "RE";
          hasRE = true;
          allPassed = false;
        } else if (passed) {
          status = "PASSED";
        } else {
          allPassed = false;
        }

        caseResults.push({
          testCaseId: tc._id,
          isHidden,
          status,
          passed,
          actualOutput: (evalOut || "").trimEnd(),
          errorOutput: exec.stderr || "",
          executionTimeMs: exec.executionTimeMs || 0,
          memoryKb: exec.memoryKb || 0,
          weightage: Number(tc.weightage ?? 10),
        });
      }

      const verdict = allPassed ? "AC" : hasIE ? "IE" : hasTLE ? "TLE" : hasMLE ? "MLE" : hasRE ? "RE" : "WA";
      return {
        provider: "judge0",
        verdict,
        compileOutput,
        executionTimeMs: totalTimeMs,
        memoryKb: peakMemoryKb,
        results: caseResults,
      };
    });
  }
}

module.exports = new JudgeService();
