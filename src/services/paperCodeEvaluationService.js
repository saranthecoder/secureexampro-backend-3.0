const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const judge0Client = require("./coding/judge0Client");

function findCompilerBinary(binName) {
  const candidates = [];
  if (binName === "javac" && process.env.JAVAC_PATH) {
    candidates.push(process.env.JAVAC_PATH.trim());
  }
  if (binName === "javac" && process.env.JAVA_HOME) {
    candidates.push(path.join(process.env.JAVA_HOME.trim(), "bin", "javac"));
  }
  const pathDirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    candidates.push(path.join(dir, binName));
  }
  const commonDirs = [
    "/usr/bin",
    "/usr/local/bin",
    "/opt/homebrew/bin",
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
  if (binName === "javac") {
    try {
      if (fs.existsSync("/usr/lib/jvm")) {
        for (const entry of fs.readdirSync("/usr/lib/jvm")) {
          candidates.push(path.join("/usr/lib/jvm", entry, "bin", "javac"));
        }
      }
    } catch {}
  }
  for (const cand of new Set(candidates.filter(Boolean))) {
    try {
      if (fs.existsSync(cand)) return cand;
    } catch {}
  }
  return null;
}

/**
 * Last-resort static syntax validator used only when BOTH local compiler binaries
 * AND Judge0 CE remote compilation are unreachable.
 */
function staticSyntaxFallback(language, code) {
  const lang = String(language || "java").toLowerCase();
  const stripped = stripCommentsAndStrings(code, lang);
  const errors = [];

  // 1. Check balanced brackets/braces/parentheses
  const stack = [];
  const pairs = { ")": "(", "}": "{", "]": "[" };
  for (let i = 0; i < stripped.length; i++) {
    const ch = stripped[i];
    if (ch === "(" || ch === "{" || ch === "[") {
      stack.push(ch);
    } else if (pairs[ch]) {
      if (stack.length === 0 || stack[stack.length - 1] !== pairs[ch]) {
        errors.push(`Unmatched '${ch}' delimiter.`);
        break;
      }
      stack.pop();
    }
  }
  if (stack.length > 0 && errors.length === 0) {
    errors.push(`Unclosed '${stack[stack.length - 1]}' delimiter.`);
  }

  // 2. Basic language structure checks
  if (lang === "java" && !/\bclass\s+[A-Za-z_][A-Za-z0-9_]*/.test(stripped)) {
    errors.push("Missing Java class declaration.");
  }

  return {
    syntaxValid: errors.length === 0,
    compiler: "static_syntax_fallback",
    compileError: errors.join("\n"),
    syntaxErrors: errors,
    executionTimeMs: 0,
  };
}

function resolveAssignedSet(exam, assignedSetName, fallbackSourceSetName = "") {
  const sets = Array.isArray(exam?.questionSets) ? exam.questionSets : [];
  if (sets.length === 0) return null;
  const cleanAssigned = String(assignedSetName || "").trim().toLowerCase();
  if (cleanAssigned) {
    const found = sets.find(
      (s) => String(s?.setName || "").trim().toLowerCase() === cleanAssigned
    );
    if (found) return found;
  }
  const cleanFallback = String(fallbackSourceSetName || "").trim().toLowerCase();
  if (cleanFallback) {
    const fallbackFound = sets.find(
      (s) => String(s?.setName || "").trim().toLowerCase() === cleanFallback
    );
    if (fallbackFound) return fallbackFound;
  }
  const letterMatch = cleanAssigned.match(/^set\s+([a-z])$/i);
  if (letterMatch) {
    const idx = letterMatch[1].toLowerCase().charCodeAt(0) - 97;
    if (idx >= 0) return sets[idx % sets.length];
  }
  return sets[0];
}

function matchSubmittedProblem(list = [], prob, idx) {
  if (!Array.isArray(list) || list.length === 0) return null;
  const byId = list.find(
    (item) => item && item.questionId && String(item.questionId) === String(prob.questionId)
  );
  if (byId) return byId;

  const cleanTitle = String(prob?.title || "").trim().toLowerCase();
  if (cleanTitle) {
    const byTitle = list.find(
      (item) =>
        item &&
        item.questionTitle &&
        String(item.questionTitle).trim().toLowerCase() === cleanTitle
    );
    if (byTitle) return byTitle;
  }

  return (
    list.find(
      (item) => item && item.questionIndex !== undefined && Number(item.questionIndex) === idx
    ) ||
    list[idx] ||
    null
  );
}

function resolveProblemMaxMarks(prob, setObj) {
  const explicit = Number(prob?.marks ?? setObj?.marks ?? 0);
  if (explicit > 0) return explicit;
  return 50;
}

function resolveEvalWeights(exam) {
  const rawSyntax = exam?.syntaxWeightPercent;
  const rawLogic = exam?.logicWeightPercent;
  if (
    rawSyntax !== undefined &&
    rawLogic !== undefined &&
    Number.isFinite(Number(rawSyntax)) &&
    Number.isFinite(Number(rawLogic)) &&
    Number(rawSyntax) + Number(rawLogic) > 0
  ) {
    const sum = Number(rawSyntax) + Number(rawLogic);
    return {
      syntaxWeightPercent: Math.round((Number(rawSyntax) / sum) * 100),
      logicWeightPercent: Math.round((Number(rawLogic) / sum) * 100),
    };
  }
  // Default 50% Syntax & Compilation / 50% Logic
  return { syntaxWeightPercent: 50, logicWeightPercent: 50 };
}

function getProblemsForSet(setObj) {
  if (!setObj) return [];
  if (Array.isArray(setObj.problems) && setObj.problems.length > 0) {
    return setObj.problems.map((prob, idx) => ({
      questionIndex: idx,
      questionId: String(prob?._id || `prob_${idx + 1}`),
      title: String(prob?.title || `Question ${idx + 1}`).trim(),
      language: String(prob?.language || "java").trim().toLowerCase() || "java",
      marks: resolveProblemMaxMarks(prob, setObj),
      problemStatement: String(prob?.problemStatement || "").trim(),
      sampleInputOutput: String(prob?.sampleInputOutput || "").trim(),
      instructions: String(prob?.instructions || "").trim(),
      logicHint: String(prob?.logicHint || setObj?.logicHint || "").trim(),
      starterTemplates: prob?.starterTemplates || {},
      testCases: [],
    }));
  }

  return [
    {
      questionIndex: 0,
      questionId: String(setObj?._id || "prob_1"),
      title: String(setObj?.title || "Problem 1").trim(),
      language: "java",
      marks: resolveProblemMaxMarks(null, setObj),
      problemStatement: String(setObj?.problemStatement || "").trim(),
      sampleInputOutput: String(setObj?.sampleInputOutput || "").trim(),
      instructions: String(setObj?.instructions || "").trim(),
      logicHint: String(setObj?.logicHint || "").trim(),
      starterTemplates: setObj?.starterTemplates || {},
      testCases: [],
    },
  ];
}

function computeSetMaxMarks(exam, assignedSetName, fallbackSourceSetName = "") {
  const setObj = resolveAssignedSet(exam, assignedSetName, fallbackSourceSetName);
  const problems = getProblemsForSet(setObj);
  return problems.reduce((sum, p) => sum + Number(p.marks || 0), 0);
}

/**
 * Strips test cases from Paper Code sets before returning to candidates.
 */
function sanitizeQuestionSetsForStudent(questionSets = []) {
  if (!Array.isArray(questionSets)) return [];
  return questionSets.map((setObj) => {
    const plain = typeof setObj?.toObject === "function" ? setObj.toObject() : { ...setObj };
    const cleanProblems = (Array.isArray(plain.problems) ? plain.problems : []).map((prob) => {
      const pPlain = typeof prob?.toObject === "function" ? prob.toObject() : { ...prob };
      return {
        ...pPlain,
        language: pPlain.language || "java",
        marks: resolveProblemMaxMarks(pPlain, plain),
        hiddenTestCasesCount: 0,
        testCases: [],
      };
    });

    return {
      ...plain,
      hiddenTestCasesCount: 0,
      testCases: [],
      problems: cleanProblems,
    };
  });
}

function normalizeSubmittedPaperAnswers(
  exam,
  assignedSetName,
  incomingSubmissions = [],
  fallbackSourceSetName = ""
) {
  const setObj = resolveAssignedSet(exam, assignedSetName, fallbackSourceSetName);
  const problems = getProblemsForSet(setObj);
  const weights = resolveEvalWeights(exam);
  const list = Array.isArray(incomingSubmissions) ? incomingSubmissions : [];

  return problems.map((prob, idx) => {
    const match = matchSubmittedProblem(list, prob, idx);
    const code = String(match?.code ?? "");
    const maxMarks = Number(prob.marks || 50);
    const syntaxMaxMarks = Number(((maxMarks * weights.syntaxWeightPercent) / 100).toFixed(2));
    const logicMaxMarks = Number((maxMarks - syntaxMaxMarks).toFixed(2));

    return {
      questionIndex: idx,
      questionId: prob.questionId,
      questionTitle: prob.title,
      language: prob.language || "java",
      code,
      evaluationMode: "syntax_logic",
      verdict: code.trim() ? "PENDING" : "UNATTEMPTED",
      syntaxValid: false,
      syntaxScore: 0,
      syntaxMaxMarks,
      syntaxErrors: [],
      compileError: "",
      logicScore: 0,
      logicMaxMarks,
      logicSummary: "",
      strengths: [],
      logicIssues: [],
      missingEdgeCases: [],
      evaluationMethod: "",
      runtimeError: "",
      executionTimeMs: 0,
      provider: "syntax_logic",
      openTestCasesPassed: 0,
      openTestCasesTotal: 0,
      hiddenTestCasesPassed: 0,
      hiddenTestCasesTotal: 0,
      totalTestCasesPassed: 0,
      totalTestCasesCount: 0,
      scoreAwarded: 0,
      maxMarks,
      evaluatedAt: null,
      testCaseResults: [],
    };
  });
}

function stripCommentsAndStrings(code, language = "java") {
  let cleaned = String(code || "");
  if (language === "python") {
    cleaned = cleaned
      .replace(/'''[\s\S]*?'''|"""[\s\S]*?"""/g, " ")
      .replace(/#.*$/gm, " ")
      .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, '""');
  } else {
    cleaned = cleaned
      .replace(/\/\*[\s\S]*?\*\//g, " ")
      .replace(/\/\/.*$/gm, " ")
      .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, '""');
  }
  return cleaned;
}

function parseCompilerErrors(stderrText = "") {
  const lines = String(stderrText || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];
  const errors = [];
  for (const line of lines) {
    if (errors.length >= 8) break;
    // Skip pure caret/pointer lines unless they carry message info
    if (/^\^+$/.test(line)) continue;
    errors.push(line);
  }
  return errors.slice(0, 8);
}

/**
 * Stage 1: Real syntax & compilation check ONLY.
 * Priority:
 *   1. Local compiler binary (javac / python3 / node / gcc / g++) found via full path scan.
 *   2. Judge0 CE remote compile check when local binary is missing (ENOENT on cloud containers).
 *      Checks ONLY compilation error (verdict === "CE"); ignores runtime/output.
 *   3. Built-in static syntax fallback if both local compiler & Judge0 are unreachable.
 */
async function checkSyntaxAndCompile({ language = "java", sourceCode = "" }) {
  const lang = String(language || "java").trim().toLowerCase();
  const code = String(sourceCode || "");
  const startMs = Date.now();

  if (!code.trim()) {
    return {
      syntaxValid: false,
      compiler: "none",
      compileError: "No code written in notepad.",
      syntaxErrors: ["Empty submission"],
      executionTimeMs: 0,
    };
  }

  let binName = "javac";
  let fileName = "Solution.java";
  let argsBuilder = (fp, dir) => ["-encoding", "UTF-8", "-d", dir, fp];
  let compilerName = "javac";

  if (lang === "java") {
    const pubMatch = code.match(/\bpublic\s+class\s+([A-Za-z_][A-Za-z0-9_]*)/);
    const anyClassMatch = code.match(/\bclass\s+([A-Za-z_][A-Za-z0-9_]*)/);
    const className = pubMatch ? pubMatch[1] : anyClassMatch ? anyClassMatch[1] : "Solution";
    binName = "javac";
    fileName = `${className}.java`;
    argsBuilder = (fp, dir) => ["-encoding", "UTF-8", "-d", dir, fp];
    compilerName = "javac";
  } else if (lang === "python" || lang === "py") {
    binName = "python3";
    fileName = "solution.py";
    argsBuilder = (fp) => ["-m", "py_compile", fp];
    compilerName = "python3 -m py_compile";
  } else if (lang === "javascript" || lang === "js" || lang === "node") {
    binName = "node";
    fileName = "solution.js";
    argsBuilder = (fp) => ["--check", fp];
    compilerName = "node --check";
  } else if (lang === "c") {
    binName = "gcc";
    fileName = "solution.c";
    argsBuilder = (fp) => ["-fsyntax-only", "-Wall", fp];
    compilerName = "gcc -fsyntax-only";
  } else if (lang === "cpp" || lang === "c++") {
    binName = "g++";
    fileName = "solution.cpp";
    argsBuilder = (fp) => ["-fsyntax-only", "-Wall", fp];
    compilerName = "g++ -fsyntax-only";
  }

  const localBinPath = findCompilerBinary(binName);
  if (localBinPath) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sep-syntax-"));
    try {
      const filePath = path.join(tmpDir, fileName);
      fs.writeFileSync(filePath, code, "utf8");
      const res = spawnSync(localBinPath, argsBuilder(filePath, tmpDir), {
        encoding: "utf8",
        timeout: 8000,
        maxBuffer: 256 * 1024,
      });

      const elapsedMs = Date.now() - startMs;
      if (!res.error) {
        const stderr = String(res.stderr || res.stdout || "")
          .replaceAll(tmpDir + path.sep, "")
          .trim();

        if (res.status !== 0) {
          return {
            syntaxValid: false,
            compiler: compilerName,
            compileError: stderr || "Syntax / Compilation Error",
            syntaxErrors: parseCompilerErrors(stderr || "Syntax / Compilation Error"),
            executionTimeMs: elapsedMs,
          };
        }

        return {
          syntaxValid: true,
          compiler: compilerName,
          compileError: "",
          syntaxErrors: [],
          executionTimeMs: elapsedMs,
        };
      }
      // If spawn failed unexpectedly (e.g. ENOENT/EACCES), fall through to Judge0 remote compile check
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {}
    }
  }

  // Fallback 1: Judge0 CE remote compilation check (works on cloud containers without local JDK)
  if (judge0Client.isFallbackAvailable()) {
    try {
      const remote = await judge0Client.execute({
        language: lang === "py" ? "python" : lang === "js" ? "javascript" : lang,
        sourceCode: code,
        stdin: "",
        timeLimitMs: 2500,
      });
      const elapsedMs = Date.now() - startMs;
      if (remote && remote.verdict !== "IE") {
        if (remote.verdict === "CE") {
          const errText = String(remote.compileOutput || remote.stderr || "Compilation Error").trim();
          return {
            syntaxValid: false,
            compiler: "judge0_compile_check",
            compileError: errText,
            syntaxErrors: parseCompilerErrors(errText),
            executionTimeMs: elapsedMs,
          };
        }
        // Any non-CE verdict (OK/RE/TLE) means syntax & compilation PASSED cleanly
        return {
          syntaxValid: true,
          compiler: "judge0_compile_check",
          compileError: "",
          syntaxErrors: [],
          executionTimeMs: elapsedMs,
        };
      }
    } catch {}
  }

  // Fallback 2: Built-in static syntax validator (never marks valid code 0 due to missing javac!)
  return staticSyntaxFallback(lang, code);
}

/**
 * Optional LLM-powered logic review when OPENAI_API_KEY or GEMINI_API_KEY is configured.
 * Strictly evaluates logic only (never runs test cases).
 */
async function evaluateLogicWithLLM({ language, problemTitle, problemStatement, instructions, logicHint, code }) {
  const prompt = [
    "You are a strict coding exam evaluator. The code has ALREADY passed syntax/compilation checking.",
    "Do NOT simulate running hidden test cases. Evaluate ONLY the program's LOGIC against the problem statement.",
    `Language: ${language}`,
    `Title: ${problemTitle}`,
    `Problem Statement: ${problemStatement}`,
    instructions ? `Instructions: ${instructions}` : "",
    logicHint ? `Expected Logic Hint: ${logicHint}` : "",
    "Candidate Code:",
    "```" + language,
    code,
    "```",
    'Respond ONLY with valid JSON: {"logicRatio": 0.0-1.0, "summary": "short 1-2 sentence assessment", "strengths": ["..."], "issues": ["..."], "missingEdgeCases": ["..."]}',
  ]
    .filter(Boolean)
    .join("\n");

  const openAiKey = (process.env.OPENAI_API_KEY || "").trim();
  if (openAiKey) {
    try {
      const resp = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${openAiKey}`,
        },
        body: JSON.stringify({
          model: process.env.OPENAI_MODEL || "gpt-4o-mini",
          temperature: 0.1,
          response_format: { type: "json_object" },
          messages: [{ role: "user", content: prompt }],
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        const content = data?.choices?.[0]?.message?.content;
        const parsed = JSON.parse(content || "{}");
        if (Number.isFinite(Number(parsed.logicRatio))) {
          return {
            logicRatio: Math.max(0, Math.min(1, Number(parsed.logicRatio))),
            summary: String(parsed.summary || "AI logic review completed."),
            strengths: Array.isArray(parsed.strengths) ? parsed.strengths.slice(0, 5) : [],
            issues: Array.isArray(parsed.issues) ? parsed.issues.slice(0, 5) : [],
            missingEdgeCases: Array.isArray(parsed.missingEdgeCases) ? parsed.missingEdgeCases.slice(0, 5) : [],
            evaluationMethod: "llm_rubric",
          };
        }
      }
    } catch {}
  }

  const geminiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (geminiKey) {
    try {
      const model = process.env.GEMINI_MODEL || "gemini-1.5-flash";
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.1, responseMimeType: "application/json" },
          }),
        }
      );
      if (resp.ok) {
        const data = await resp.json();
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        const parsed = JSON.parse(text || "{}");
        if (Number.isFinite(Number(parsed.logicRatio))) {
          return {
            logicRatio: Math.max(0, Math.min(1, Number(parsed.logicRatio))),
            summary: String(parsed.summary || "AI logic review completed."),
            strengths: Array.isArray(parsed.strengths) ? parsed.strengths.slice(0, 5) : [],
            issues: Array.isArray(parsed.issues) ? parsed.issues.slice(0, 5) : [],
            missingEdgeCases: Array.isArray(parsed.missingEdgeCases) ? parsed.missingEdgeCases.slice(0, 5) : [],
            evaluationMethod: "llm_rubric",
          };
        }
      }
    } catch {}
  }

  return null;
}

/**
 * Deterministic Static Logic Analyzer (used automatically when no LLM API key is configured).
 * Scores 4 dimensions:
 *   - Input/Output handling (0.25)
 *   - Control flow & data structures (0.35)
 *   - Problem concept & logicHint alignment (0.25)
 *   - Completeness & anti-stub check (0.15)
 */
function analyzeLogicStatically({ language = "java", problemTitle = "", problemStatement = "", instructions = "", logicHint = "", code = "" }) {
  const lang = String(language || "java").toLowerCase();
  const raw = String(code || "");
  const stripped = stripCommentsAndStrings(raw, lang);
  const lowerCode = stripped.toLowerCase();
  const lowerProblem = `${problemTitle} ${problemStatement} ${instructions} ${logicHint}`.toLowerCase();

  const strengths = [];
  const issues = [];
  const missingEdgeCases = [];

  // Count non-trivial executable lines (excluding blank, brace-only, import/package lines)
  const execLines = stripped
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^[{}();]+$/.test(l) && !/^(import|package|#include)\b/.test(l));

  // 1. Input / Output handling (0.25)
  let ioScore = 0;
  const hasInput = /\b(scanner|bufferedreader|nextint|nextline|nextdouble|next\(|system\.in|input\(|sys\.stdin|scanf|getchar|fgets|cin\s*>>|getline|readfilesync|readline)\b/.test(
    lowerCode
  );
  const hasOutput = /\b(system\.out\.print|print\(|printf\(|cout\s*<<|console\.log)\b/.test(lowerCode);
  const hasReturn = /\breturn\s+[^;}\n]+/.test(lowerCode);
  const expectsInput = !/print\s+["']?hello\s+world/i.test(lowerProblem);

  if (hasOutput || hasReturn) {
    ioScore += 0.13;
    strengths.push("Produces program output / returns a computed value.");
  } else {
    issues.push("No output statement (print/println/return) detected.");
  }

  if (!expectsInput || hasInput) {
    ioScore += 0.12;
    if (hasInput) strengths.push("Reads input dynamically rather than relying only on constants.");
  } else {
    issues.push("No input-reading logic detected for a problem that expects input.");
  }

  // 2. Control flow & data structures (0.35)
  let cfScore = 0;
  const hasLoop = /\b(for|while|do)\b/.test(lowerCode);
  const hasCond = /\b(if|else|switch|case)\b|\?/.test(lowerCode);
  const hasArithmetic = /[+\-*/%]/.test(stripped);
  const hasDataStruct = /\b(array|list|arraylist|linkedlist|map|hashmap|set|hashset|stack|queue|deque|stringbuilder|stringbuffer|vector|dict|tuple|charat|substring|split|sort|length|size)\b|\[.*\]/.test(
    lowerCode
  );
  const hasMethodCallOrDef =
    (lowerCode.match(/\b(def|function|static|public|private|void|int|long|double|boolean|string)\s+[a-z_][a-z0-9_]*\s*\(/g) || [])
      .length >= 2 || /\breturn\b/.test(lowerCode);

  const needsLoop = /\b(array|list|string|reverse|sort|loop|sum\s+of|count|max|min|search|prime|fibonacci|factorial|palindrome|matrix|tree|graph|traverse|bfs|dfs|each|all|range|digit|frequency|duplicate|subarray|substring|pattern)\b/.test(
    lowerProblem
  );
  const needsCond = /\b(check|if|even|odd|prime|palindrome|valid|compare|max|min|greater|smaller|find|search|match|bracket|parenthes|leap|positive|negative|grade|condition)\b/.test(
    lowerProblem
  );

  if (!needsLoop || hasLoop || hasMethodCallOrDef) {
    cfScore += hasLoop || !needsLoop ? 0.14 : 0.08;
    if (hasLoop) strengths.push("Uses iterative control flow (loops) to process data.");
  } else {
    issues.push("Problem appears to need iteration/recursion, but no loop or helper recursion was found.");
  }

  if (!needsCond || hasCond) {
    cfScore += hasCond || !needsCond ? 0.11 : 0.06;
    if (hasCond) strengths.push("Uses conditional branching for logical decisions.");
  } else {
    missingEdgeCases.push("No conditional checks (if/else/switch) detected for boundary or decision logic.");
  }

  if (hasDataStruct || hasArithmetic) {
    cfScore += 0.10;
    if (hasDataStruct) strengths.push("Uses appropriate data structures / string or array operations.");
  }

  // 3. Problem concept & logicHint alignment (0.25)
  const conceptChecks = [
    { re: /reverse/, codeRe: /(for|while|reverse|stringbuilder|charat|\[::-1\]|swap)/, label: "reversal logic" },
    { re: /add|sum|total/, codeRe: /\+|\+=|sum|reduce/, label: "summation / addition logic" },
    { re: /factorial|fib|fibonacci/, codeRe: /(\*|for|while|if|return)/, label: "sequence / multiplicative logic" },
    { re: /prime/, codeRe: /(%|mod|sqrt|for|while)/, label: "divisibility check for prime" },
    { re: /palindrome/, codeRe: /(charat|equals|reverse|while|for|==|!=)/, label: "character comparison for palindrome" },
    { re: /sort/, codeRe: /(sort|swap|for|while|if|>|<)/, label: "comparison/sorting logic" },
    { re: /stack|parenthes|bracket/, codeRe: /(stack|push|pop|peek|deque|list)/, label: "stack-based logic" },
    { re: /queue|bfs|level order/, codeRe: /(queue|linkedlist|deque|offer|poll|add|remove|while)/, label: "queue / BFS traversal logic" },
    { re: /map|frequency|count|duplicate|anagram/, codeRe: /(map|hashmap|dict|count|set|hashset|sort|for)/, label: "frequency/lookup logic" },
    { re: /max|min|largest|smallest/, codeRe: /(max|min|>|<|if)/, label: "comparison logic for extremum" },
    { re: /hello\s+world/, codeRe: /hello\s+world/i, label: "Hello World output" },
  ];

  let matchedConcepts = 0;
  let totalRelevantConcepts = 0;
  for (const c of conceptChecks) {
    if (c.re.test(lowerProblem)) {
      totalRelevantConcepts++;
      // Special case: hello world lives inside string literals so check raw code
      const targetText = c.label === "Hello World output" ? raw : stripped;
      if (c.codeRe.test(targetText)) {
        matchedConcepts++;
        strengths.push(`Implements ${c.label}.`);
      } else {
        issues.push(`Expected ${c.label} based on the problem statement.`);
      }
    }
  }

  let conceptScore = 0.20;
  if (totalRelevantConcepts > 0) {
    conceptScore = 0.25 * (matchedConcepts / totalRelevantConcepts);
  }

  // Optional admin Logic Hint keyword boost/check
  if (logicHint && logicHint.trim()) {
    const hintTokens = logicHint
      .toLowerCase()
      .split(/[,;\s]+/)
      .filter((t) => t.length >= 3 && !["use", "the", "and", "for", "with", "from", "that", "this"].includes(t));
    if (hintTokens.length > 0) {
      const hits = hintTokens.filter((tok) => lowerCode.includes(tok) || raw.toLowerCase().includes(tok)).length;
      const hintRatio = hits / hintTokens.length;
      conceptScore = Number(((conceptScore * 0.6) + (0.25 * hintRatio * 0.4)).toFixed(3));
      if (hintRatio < 0.5) {
        issues.push("Missing key concepts referenced in the instructor's expected logic hint.");
      }
    }
  }

  // 4. Completeness & anti-stub check (0.15)
  let compScore = 0;
  if (execLines.length >= 6) {
    compScore = 0.15;
  } else if (execLines.length >= 4) {
    compScore = 0.11;
  } else if (execLines.length >= 2) {
    compScore = 0.06;
    issues.push("Solution appears very short or minimal; verify all logic steps are complete.");
  } else {
    compScore = 0.0;
    issues.push("Solution looks like an empty stub or placeholder.");
  }

  if (expectsInput && !hasCond) {
    missingEdgeCases.push("Consider guarding boundary or invalid inputs (empty/zero/negative).");
  }

  const logicRatio = Math.max(0, Math.min(1, Number((ioScore + cfScore + conceptScore + compScore).toFixed(3))));
  const summary =
    logicRatio >= 0.8
      ? "Syntax compiled cleanly and program logic strongly aligns with the problem requirements."
      : logicRatio >= 0.45
        ? "Syntax compiled cleanly, with partial logical alignment; review flagged areas below."
        : "Syntax compiled cleanly, but core program logic is incomplete or does not match the problem requirements.";

  return {
    logicRatio,
    summary,
    strengths: Array.from(new Set(strengths)).slice(0, 5),
    issues: Array.from(new Set(issues)).slice(0, 5),
    missingEdgeCases: Array.from(new Set(missingEdgeCases)).slice(0, 4),
    evaluationMethod: "static_logic_analyzer",
  };
}

/**
 * Evaluates a candidate's NotePad Code submission using:
 *   1. Real syntax & compilation check ONLY (no test cases executed).
 *   2. STRICT RULE: If syntax/compilation fails -> question score is 0!
 *   3. Logic evaluation (LLM rubric if API key configured, otherwise static logic analyzer).
 *   4. Default weighting: 50% Syntax & Compilation / 50% Logic (configurable on Exam).
 */
async function evaluateSinglePaperCodeCandidate({
  exam,
  resultDoc,
  resultCollection,
  fallbackSourceSetName = "",
}) {
  const setObj = resolveAssignedSet(exam, resultDoc?.assignedSet, fallbackSourceSetName);
  if (!setObj) {
    throw new Error("Assigned question set was not found on this exam.");
  }

  const weights = resolveEvalWeights(exam);
  const assignedSetName = resultDoc?.assignedSet || setObj.setName || "Set A";
  const problems = getProblemsForSet(setObj);
  const existingSubs = Array.isArray(resultDoc?.codeSubmissions) ? resultDoc.codeSubmissions : [];
  const evaluatedAt = new Date();

  const evaluatedSubmissions = [];
  let grandTotalAwarded = 0;
  let grandTotalMaxMarks = 0;
  let grandSyntaxAwarded = 0;
  let grandLogicAwarded = 0;

  for (let idx = 0; idx < problems.length; idx++) {
    const prob = problems[idx];
    const maxMarks = Number(prob.marks || 50);
    const syntaxMaxMarks = Number(((maxMarks * weights.syntaxWeightPercent) / 100).toFixed(2));
    const logicMaxMarks = Number((maxMarks - syntaxMaxMarks).toFixed(2));
    grandTotalMaxMarks += maxMarks;

    const existing = matchSubmittedProblem(existingSubs, prob, idx);
    const code = String(existing?.code ?? "");
    const language = String(prob.language || existing?.language || "java").trim().toLowerCase() || "java";

    // Blank submission
    if (!code.trim()) {
      evaluatedSubmissions.push({
        questionIndex: idx,
        questionId: prob.questionId,
        questionTitle: prob.title,
        language,
        code: "",
        evaluationMode: "syntax_logic",
        verdict: "UNATTEMPTED",
        syntaxValid: false,
        syntaxScore: 0,
        syntaxMaxMarks,
        syntaxErrors: ["No code written in notepad."],
        compileError: "No code written in notepad.",
        logicScore: 0,
        logicMaxMarks,
        logicSummary: "Question was left blank.",
        strengths: [],
        logicIssues: ["No code submitted."],
        missingEdgeCases: [],
        evaluationMethod: "syntax_logic",
        runtimeError: "",
        executionTimeMs: 0,
        provider: "syntax_logic",
        openTestCasesPassed: 0,
        openTestCasesTotal: 0,
        hiddenTestCasesPassed: 0,
        hiddenTestCasesTotal: 0,
        totalTestCasesPassed: 0,
        totalTestCasesCount: 0,
        scoreAwarded: 0,
        maxMarks,
        evaluatedAt,
        testCaseResults: [],
      });
      continue;
    }

    // Stage 1: Real Syntax & Compilation check ONLY (local full-path -> Judge0 CE compile check -> static fallback)
    const syntaxResult = await checkSyntaxAndCompile({ language, sourceCode: code });

    // STRICT RULE: If syntax or compilation error -> mark 0!
    if (!syntaxResult.syntaxValid) {
      evaluatedSubmissions.push({
        questionIndex: idx,
        questionId: prob.questionId,
        questionTitle: prob.title,
        language,
        code,
        evaluationMode: "syntax_logic",
        verdict: "SYNTAX_ERROR",
        syntaxValid: false,
        syntaxScore: 0,
        syntaxMaxMarks,
        syntaxErrors: syntaxResult.syntaxErrors,
        compileError: syntaxResult.compileError,
        logicScore: 0,
        logicMaxMarks,
        logicSummary: "Syntax/compilation failed — 0 marks awarded per grading policy.",
        strengths: [],
        logicIssues: ["Code failed syntax/compilation check. Fix compiler errors to earn marks."],
        missingEdgeCases: [],
        evaluationMethod: syntaxResult.compiler,
        runtimeError: "",
        executionTimeMs: syntaxResult.executionTimeMs,
        provider: syntaxResult.compiler,
        openTestCasesPassed: 0,
        openTestCasesTotal: 0,
        hiddenTestCasesPassed: 0,
        hiddenTestCasesTotal: 0,
        totalTestCasesPassed: 0,
        totalTestCasesCount: 0,
        scoreAwarded: 0,
        maxMarks,
        evaluatedAt,
        testCaseResults: [],
      });
      continue;
    }

    // Stage 2: Logic Evaluation (only runs when syntax & compilation pass!)
    const llmResult = await evaluateLogicWithLLM({
      language,
      problemTitle: prob.title,
      problemStatement: prob.problemStatement,
      instructions: prob.instructions,
      logicHint: prob.logicHint,
      code,
    });
    const logicEval =
      llmResult ||
      analyzeLogicStatically({
        language,
        problemTitle: prob.title,
        problemStatement: prob.problemStatement,
        instructions: prob.instructions,
        logicHint: prob.logicHint,
        code,
      });

    const syntaxScore = syntaxMaxMarks;
    const logicScore = Number((logicMaxMarks * logicEval.logicRatio).toFixed(2));
    const questionScore = Math.max(0, Math.min(maxMarks, Number((syntaxScore + logicScore).toFixed(2))));

    grandSyntaxAwarded = Number((grandSyntaxAwarded + syntaxScore).toFixed(2));
    grandLogicAwarded = Number((grandLogicAwarded + logicScore).toFixed(2));
    grandTotalAwarded = Number((grandTotalAwarded + questionScore).toFixed(2));

    const verdict =
      logicEval.logicRatio >= 0.8
        ? "PASS"
        : logicEval.logicRatio >= 0.4
          ? "PARTIAL"
          : "LOGIC_ERROR";

    evaluatedSubmissions.push({
      questionIndex: idx,
      questionId: prob.questionId,
      questionTitle: prob.title,
      language,
      code,
      evaluationMode: "syntax_logic",
      verdict,
      syntaxValid: true,
      syntaxScore,
      syntaxMaxMarks,
      syntaxErrors: [],
      compileError: "",
      logicScore,
      logicMaxMarks,
      logicSummary: logicEval.summary,
      strengths: logicEval.strengths,
      logicIssues: logicEval.issues,
      missingEdgeCases: logicEval.missingEdgeCases,
      evaluationMethod: logicEval.evaluationMethod,
      runtimeError: "",
      executionTimeMs: syntaxResult.executionTimeMs,
      provider: syntaxResult.compiler,
      openTestCasesPassed: 0,
      openTestCasesTotal: 0,
      hiddenTestCasesPassed: 0,
      hiddenTestCasesTotal: 0,
      totalTestCasesPassed: 0,
      totalTestCasesCount: 0,
      scoreAwarded: questionScore,
      maxMarks,
      evaluatedAt,
      testCaseResults: [],
    });
  }

  await resultCollection.updateOne(
    { _id: resultDoc._id },
    {
      $set: {
        assignedSet: assignedSetName,
        evaluationMode: "syntax_logic",
        codeSubmissions: evaluatedSubmissions,
        score: grandTotalAwarded,
        positiveMarks: grandTotalAwarded,
        negativeMarks: 0,
        totalMarks: grandTotalMaxMarks,
        syntaxTotalMarks: grandSyntaxAwarded,
        logicTotalMarks: grandLogicAwarded,
        totalCodingScore: grandTotalAwarded,
        manuallyCorrected: true,
        isCompilerEvaluated: true,
        evaluatedAt,
        codingPhase: "evaluated",
      },
    }
  );

  return {
    studentEmail: resultDoc.studentEmail,
    studentName: resultDoc.studentName || "Candidate",
    assignedSet: assignedSetName,
    evaluationMode: "syntax_logic",
    syntaxWeightPercent: weights.syntaxWeightPercent,
    logicWeightPercent: weights.logicWeightPercent,
    syntaxTotalMarks: grandSyntaxAwarded,
    logicTotalMarks: grandLogicAwarded,
    score: grandTotalAwarded,
    totalMarks: grandTotalMaxMarks,
    isCompilerEvaluated: true,
    evaluatedAt,
    codeSubmissions: evaluatedSubmissions,
  };
}

module.exports = {
  resolveAssignedSet,
  resolveEvalWeights,
  getProblemsForSet,
  computeSetMaxMarks,
  sanitizeQuestionSetsForStudent,
  normalizeSubmittedPaperAnswers,
  checkSyntaxAndCompile,
  analyzeLogicStatically,
  evaluateSinglePaperCodeCandidate,
};
