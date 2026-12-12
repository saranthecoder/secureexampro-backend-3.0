const AppError = require("../../utils/AppError");

const JUDGE0_LANGUAGE_IDS = {
  java: 62,       // OpenJDK 13.0.1 / 17+ on Judge0 CE
  python: 71,     // Python 3
  cpp: 54,        // GCC C++17
  c: 50,          // GCC C
  javascript: 63, // Node.js
};

// Judge0 status IDs:
// 3 = Accepted, 4 = Wrong Answer, 5 = Time Limit Exceeded, 6 = Compilation Error,
// 7..12 = Runtime Errors (SIGSEGV, SIGXFSZ, SIGFPE, SIGABRT, NZEC, Other), 13..14 = Internal Error
function mapJudge0Status(statusId) {
  if (statusId === 3) return "OK";
  if (statusId === 5) return "TLE";
  if (statusId === 6) return "CE";
  if (statusId >= 7 && statusId <= 12) return "RE";
  if (statusId === 13 || statusId === 14) return "IE";
  return "RE";
}

function decodeBase64(val) {
  if (!val) return "";
  try {
    return Buffer.from(val, "base64").toString("utf8");
  } catch {
    return String(val);
  }
}

function prepareJudge0JavaSource(sourceCode) {
  const code = String(sourceCode || "");
  if (/\bpublic\s+class\s+Main\b/.test(code) || /\bclass\s+Main\b/.test(code)) {
    return code;
  }
  const pubMatch = code.match(/\bpublic\s+(?:final\s+)?class\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
  if (pubMatch && pubMatch[1] !== "Main") {
    const entryClass = pubMatch[1];
    const demoted = code.replace(
      /\bpublic\s+((?:final\s+)?class\s+[A-Za-z_][A-Za-z0-9_]*\b)/,
      "$1"
    );
    return `${demoted}\n\npublic class Main {\n    public static void main(String[] args) throws Exception {\n        ${entryClass}.main(args);\n    }\n}\n`;
  }
  return code;
}

class Judge0Client {
  isConfigured() {
    return !!(process.env.JUDGE0_BASE_URL && process.env.JUDGE0_BASE_URL.trim());
  }

  getFallbackBaseUrl() {
    const raw = process.env.JUDGE0_FALLBACK_URL;
    if (raw === undefined) return "https://ce.judge0.com";
    const trimmed = String(raw).trim();
    if (!trimmed || trimmed.toLowerCase() === "disabled" || trimmed.toLowerCase() === "false") {
      return "";
    }
    return trimmed.replace(/\/$/, "");
  }

  isFallbackAvailable() {
    return Boolean(this.isConfigured() || this.getFallbackBaseUrl());
  }

  getHeaders() {
    const headers = { "Content-Type": "application/json" };
    if (process.env.JUDGE0_API_KEY) {
      headers["X-RapidAPI-Key"] = process.env.JUDGE0_API_KEY.trim();
      headers["X-Auth-Token"] = process.env.JUDGE0_API_KEY.trim();
    }
    if (process.env.JUDGE0_API_HOST) {
      headers["X-RapidAPI-Host"] = process.env.JUDGE0_API_HOST.trim();
    }
    if (process.env.JUDGE0_AUTH_HEADER && process.env.JUDGE0_AUTH_VALUE) {
      headers[process.env.JUDGE0_AUTH_HEADER.trim()] = process.env.JUDGE0_AUTH_VALUE.trim();
    }
    return headers;
  }

  async execute({ language = "java", sourceCode, stdin = "", timeLimitMs = 2000, memoryLimitMb = 256 }) {
    const baseUrl =
      (process.env.JUDGE0_BASE_URL || "").trim().replace(/\/$/, "") || this.getFallbackBaseUrl();
    if (!baseUrl) {
      throw new AppError("Judge0 service URL is not configured.", 500);
    }

    const preparedSource = language === "java" ? prepareJudge0JavaSource(sourceCode) : sourceCode;

    const languageId = JUDGE0_LANGUAGE_IDS[language];
    if (!languageId) {
      throw new AppError(`Language '${language}' is not supported by Judge0 adapter.`, 400);
    }

    const cpuLimitSec = Math.max(1, Math.min(15, Number((timeLimitMs / 1000).toFixed(2))));
    const memoryLimitKb = Math.max(16384, Math.min(524288, memoryLimitMb * 1024));

    const payload = {
      language_id: languageId,
      source_code: Buffer.from(preparedSource, "utf8").toString("base64"),
      stdin: Buffer.from(stdin || "", "utf8").toString("base64"),
      cpu_time_limit: cpuLimitSec,
      wall_time_limit: Math.min(20, cpuLimitSec + 3),
      memory_limit: memoryLimitKb,
    };

    const retryableStatuses = new Set([429, 502, 503, 504]);
    let submitResp = null;
    let lastNetworkErr = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        submitResp = await fetch(`${baseUrl}/submissions?base64_encoded=true&wait=true`, {
          method: "POST",
          headers: this.getHeaders(),
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(15000),
        });
        if (!retryableStatuses.has(submitResp.status) || attempt === 3) {
          break;
        }
        const retryAfterSec = Number(submitResp.headers.get("retry-after"));
        const delayMs =
          Number.isFinite(retryAfterSec) && retryAfterSec > 0
            ? Math.min(4000, retryAfterSec * 1000)
            : 500 * attempt;
        await new Promise((r) => setTimeout(r, delayMs));
      } catch (err) {
        lastNetworkErr = err;
        if (attempt === 3) {
          throw new AppError(`Judge0 connection failed: ${err.message}`, 502);
        }
        await new Promise((r) => setTimeout(r, 500 * attempt));
      }
    }

    if (!submitResp) {
      throw new AppError(`Judge0 connection failed: ${lastNetworkErr?.message || "Unknown error"}`, 502);
    }

    if (!submitResp.ok) {
      const errText = await submitResp.text().catch(() => "");
      throw new AppError(`Judge0 execution request failed (${submitResp.status}): ${errText}`, 502);
    }

    let result = await submitResp.json();

    // Poll briefly if Judge0 returned a token without wait completion (status 1=In Queue, 2=Processing)
    if (result.token && result.status && result.status.id <= 2) {
      const maxPolls = 20;
      for (let i = 0; i < maxPolls; i++) {
        await new Promise((r) => setTimeout(r, 450));
        const pollResp = await fetch(`${baseUrl}/submissions/${result.token}?base64_encoded=true`, {
          headers: this.getHeaders(),
          signal: AbortSignal.timeout(8000),
        });
        if (!pollResp.ok) break;
        result = await pollResp.json();
        if (!result.status || result.status.id > 2) break;
      }
    }

    const statusId = result.status?.id || 13;
    let verdict = mapJudge0Status(statusId);
    const stdout = decodeBase64(result.stdout);
    const stderr = decodeBase64(result.stderr);
    const compileOutput = decodeBase64(result.compile_output);
    const message = decodeBase64(result.message);
    const memoryKb = result.memory ? Number(result.memory) : 0;

    if (
      verdict === "RE" &&
      (/OutOfMemoryError|Memory limit exceeded/i.test(`${stderr}\n${message}`) ||
        memoryKb >= memoryLimitKb * 0.99)
    ) {
      verdict = "MLE";
    }

    return {
      provider: "judge0",
      verdict,
      statusDescription: result.status?.description || verdict,
      stdout,
      stderr: stderr || (verdict !== "OK" && verdict !== "CE" ? message : ""),
      compileOutput,
      executionTimeMs: result.time ? Math.round(parseFloat(result.time) * 1000) : 0,
      memoryKb,
      exitCode: result.exit_code ?? (verdict === "OK" ? 0 : 1),
      timedOut: statusId === 5,
    };
  }
}

module.exports = new Judge0Client();
