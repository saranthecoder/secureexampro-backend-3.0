const judgeService = require("./coding/judgeService");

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
  // Map Set A..Z deterministically modulo sets.length when virtual sets exceed authored sets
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
      (item) => item && item.questionTitle && String(item.questionTitle).trim().toLowerCase() === cleanTitle
    );
    if (byTitle) return byTitle;
  }

  return (
    list.find((item) => item && item.questionIndex !== undefined && Number(item.questionIndex) === idx) ||
    list[idx] ||
    null
  );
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
      timeLimitMs: Number(prob?.timeLimitMs || 3000),
      memoryLimitMb: Number(prob?.memoryLimitMb || 256),
      leetcodeMeta: prob?.leetcodeMeta || null,
      problemStatement: String(prob?.problemStatement || "").trim(),
      sampleInputOutput: String(prob?.sampleInputOutput || "").trim(),
      instructions: String(prob?.instructions || "").trim(),
      starterTemplates: prob?.starterTemplates || {},
      testCases: normalizeTestCases(prob?.testCases, setObj?.testCases),
    }));
  }

  return [
    {
      questionIndex: 0,
      questionId: String(setObj?._id || "prob_1"),
      title: String(setObj?.title || "Problem 1").trim(),
      language: "java",
      marks: resolveProblemMaxMarks(null, setObj),
      timeLimitMs: 3000,
      memoryLimitMb: 256,
      leetcodeMeta: null,
      problemStatement: String(setObj?.problemStatement || "").trim(),
      sampleInputOutput: String(setObj?.sampleInputOutput || "").trim(),
      instructions: String(setObj?.instructions || "").trim(),
      starterTemplates: setObj?.starterTemplates || {},
      testCases: normalizeTestCases(setObj?.testCases, []),
    },
  ];
}

function normalizeTestCases(primaryCases, fallbackCases) {
  const raw =
    Array.isArray(primaryCases) && primaryCases.length > 0
      ? primaryCases
      : Array.isArray(fallbackCases)
        ? fallbackCases
        : [];
  return raw.map((tc, idx) => ({
    _id: String(tc?._id || `tc_${idx + 1}`),
    input: String(tc?.input ?? ""),
    expectedOutput: String(tc?.expectedOutput ?? ""),
    explanation: String(tc?.explanation || ""),
    isHidden: Boolean(tc?.isHidden),
    weightage: Math.max(0, Number(tc?.weightage ?? tc?.marks ?? 10)),
  }));
}

function resolveProblemMaxMarks(prob, setObj) {
  const cases = normalizeTestCases(prob?.testCases, setObj?.testCases);
  const weightSum = cases.reduce((acc, tc) => acc + Math.max(0, Number(tc.weightage || 0)), 0);
  const explicit = Number(prob?.marks ?? setObj?.marks ?? 0);
  if (explicit > 0) return explicit;
  if (weightSum > 0) return weightSum;
  return 50;
}

function computeSetMaxMarks(exam, assignedSetName, fallbackSourceSetName = "") {
  const setObj = resolveAssignedSet(exam, assignedSetName, fallbackSourceSetName);
  const problems = getProblemsForSet(setObj);
  return problems.reduce((sum, p) => sum + Number(p.marks || 0), 0);
}

/**
 * Strips hidden test cases & evaluation answers before returning Paper Code sets to candidates.
 */
function sanitizeQuestionSetsForStudent(questionSets = []) {
  if (!Array.isArray(questionSets)) return [];
  return questionSets.map((setObj) => {
    const plain = typeof setObj?.toObject === "function" ? setObj.toObject() : { ...setObj };
    const cleanProblems = (Array.isArray(plain.problems) ? plain.problems : []).map((prob) => {
      const pPlain = typeof prob?.toObject === "function" ? prob.toObject() : { ...prob };
      const allCases = Array.isArray(pPlain.testCases) ? pPlain.testCases : [];
      return {
        ...pPlain,
        language: pPlain.language || "java",
        marks: resolveProblemMaxMarks(pPlain, plain),
        hiddenTestCasesCount: allCases.filter((tc) => Boolean(tc?.isHidden)).length,
        testCases: allCases
          .filter((tc) => !tc?.isHidden)
          .map((tc) => ({
            input: tc.input || "",
            expectedOutput: tc.expectedOutput || "",
            explanation: tc.explanation || "",
            isHidden: false,
            weightage: tc.weightage || 10,
          })),
      };
    });

    const setCases = Array.isArray(plain.testCases) ? plain.testCases : [];
    return {
      ...plain,
      hiddenTestCasesCount: setCases.filter((tc) => Boolean(tc?.isHidden)).length,
      testCases: setCases
        .filter((tc) => !tc?.isHidden)
        .map((tc) => ({
          input: tc.input || "",
          expectedOutput: tc.expectedOutput || "",
          explanation: tc.explanation || "",
          isHidden: false,
          weightage: tc.weightage || 10,
        })),
      problems: cleanProblems,
    };
  });
}

function normalizeSubmittedPaperAnswers(exam, assignedSetName, incomingSubmissions = [], fallbackSourceSetName = "") {
  const setObj = resolveAssignedSet(exam, assignedSetName, fallbackSourceSetName);
  const problems = getProblemsForSet(setObj);
  const list = Array.isArray(incomingSubmissions) ? incomingSubmissions : [];

  return problems.map((prob, idx) => {
    const match = matchSubmittedProblem(list, prob, idx);

    const code = String(match?.code ?? "");
    const tcOpenTotal = prob.testCases.filter((tc) => !tc.isHidden).length;
    const tcHiddenTotal = prob.testCases.filter((tc) => tc.isHidden).length;

    return {
      questionIndex: idx,
      questionId: prob.questionId,
      questionTitle: prob.title,
      language: prob.language || "java",
      code,
      verdict: code.trim() ? "PENDING" : "UNATTEMPTED",
      compileError: "",
      runtimeError: "",
      executionTimeMs: 0,
      provider: "",
      openTestCasesPassed: 0,
      openTestCasesTotal: tcOpenTotal,
      hiddenTestCasesPassed: 0,
      hiddenTestCasesTotal: tcHiddenTotal,
      totalTestCasesPassed: 0,
      totalTestCasesCount: prob.testCases.length,
      scoreAwarded: 0,
      maxMarks: prob.marks,
      evaluatedAt: null,
      testCaseResults: [],
    };
  });
}

/**
 * Compiles & executes a candidate's notepad answers against all test cases of their assigned set.
 */
async function evaluateSinglePaperCodeCandidate({ exam, resultDoc, resultCollection, fallbackSourceSetName = "" }) {
  const setObj = resolveAssignedSet(exam, resultDoc?.assignedSet, fallbackSourceSetName);
  if (!setObj) {
    throw new Error("Assigned question set was not found on this exam.");
  }

  const assignedSetName = resultDoc?.assignedSet || setObj.setName || "Set A";
  const problems = getProblemsForSet(setObj);
  const existingSubs = Array.isArray(resultDoc?.codeSubmissions) ? resultDoc.codeSubmissions : [];
  const evaluatedAt = new Date();

  const evaluatedSubmissions = [];
  let grandTotalAwarded = 0;
  let grandTotalMaxMarks = 0;

  for (let idx = 0; idx < problems.length; idx++) {
    const prob = problems[idx];
    const maxMarks = Number(prob.marks || 50);
    grandTotalMaxMarks += maxMarks;

    const existing = matchSubmittedProblem(existingSubs, prob, idx);

    const code = String(existing?.code ?? "");
    const language = String(prob.language || existing?.language || "java").trim().toLowerCase() || "java";
    const testCases = prob.testCases || [];
    const openTotal = testCases.filter((tc) => !tc.isHidden).length;
    const hiddenTotal = testCases.filter((tc) => tc.isHidden).length;

    if (!code.trim()) {
      evaluatedSubmissions.push({
        questionIndex: idx,
        questionId: prob.questionId,
        questionTitle: prob.title,
        language,
        code: "",
        verdict: "UNATTEMPTED",
        compileError: "No code written in notepad.",
        runtimeError: "",
        executionTimeMs: 0,
        provider: judgeService.getProvider(),
        openTestCasesPassed: 0,
        openTestCasesTotal: openTotal,
        hiddenTestCasesPassed: 0,
        hiddenTestCasesTotal: hiddenTotal,
        totalTestCasesPassed: 0,
        totalTestCasesCount: testCases.length,
        scoreAwarded: 0,
        maxMarks,
        evaluatedAt,
        testCaseResults: testCases.map((tc, tcIdx) => ({
          caseNumber: tcIdx + 1,
          isHidden: Boolean(tc.isHidden),
          passed: false,
          status: "FAILED",
          input: tc.input,
          expectedOutput: tc.expectedOutput,
          actualOutput: "",
          errorOutput: "Not attempted",
          marksAwarded: 0,
          maxMarks: Number(tc.weightage || 0),
          executionTimeMs: 0,
        })),
      });
      continue;
    }

    if (testCases.length === 0) {
      // Syntax-only compile check when admin hasn't defined test cases yet
      const singleExec = await judgeService.executeCode({
        language,
        sourceCode: code,
        stdin: "",
        timeLimitMs: prob.timeLimitMs,
        memoryLimitMb: prob.memoryLimitMb,
        leetcodeMeta: prob.leetcodeMeta,
      });
      const compiledCleanly = singleExec.verdict === "OK";
      const awarded = compiledCleanly ? maxMarks : 0;
      grandTotalAwarded += awarded;

      evaluatedSubmissions.push({
        questionIndex: idx,
        questionId: prob.questionId,
        questionTitle: prob.title,
        language,
        code,
        verdict: singleExec.verdict === "OK" ? "AC" : singleExec.verdict,
        compileError: singleExec.verdict === "CE" ? singleExec.compileOutput || "Compilation Error" : "",
        runtimeError: singleExec.verdict === "RE" || singleExec.verdict === "TLE" ? singleExec.stderr || singleExec.statusDescription : "",
        executionTimeMs: Number(singleExec.executionTimeMs || 0),
        provider: singleExec.provider || judgeService.getProvider(),
        openTestCasesPassed: 0,
        openTestCasesTotal: 0,
        hiddenTestCasesPassed: 0,
        hiddenTestCasesTotal: 0,
        totalTestCasesPassed: 0,
        totalTestCasesCount: 0,
        scoreAwarded: awarded,
        maxMarks,
        evaluatedAt,
        testCaseResults: [],
      });
      continue;
    }

    const evalOutput = await judgeService.evaluateTestCases({
      language,
      sourceCode: code,
      testCases,
      timeLimitMs: prob.timeLimitMs,
      memoryLimitMb: prob.memoryLimitMb,
      leetcodeMeta: prob.leetcodeMeta,
    });

    const totalWeight = testCases.reduce((sum, tc) => sum + Math.max(0, Number(tc.weightage || 0)), 0);
    const caseRows = [];
    let passedWeight = 0;
    let openPassed = 0;
    let hiddenPassed = 0;
    let firstRuntimeErr = "";

    const rawResults = Array.isArray(evalOutput?.results) ? evalOutput.results : [];
    for (let tcIdx = 0; tcIdx < testCases.length; tcIdx++) {
      const tc = testCases[tcIdx];
      const resRow = rawResults[tcIdx] || {};
      const passed = Boolean(resRow.passed);
      const isHidden = Boolean(tc.isHidden);
      const tcWeight = Math.max(0, Number(tc.weightage || 0));
      const caseMax =
        totalWeight > 0
          ? Number(((tcWeight / totalWeight) * maxMarks).toFixed(2))
          : Number((maxMarks / Math.max(1, testCases.length)).toFixed(2));
      const caseAwarded = passed ? caseMax : 0;

      if (passed) {
        passedWeight += tcWeight;
        if (isHidden) hiddenPassed++;
        else openPassed++;
      } else if (!firstRuntimeErr && resRow.errorOutput && evalOutput.verdict !== "CE") {
        firstRuntimeErr = String(resRow.errorOutput);
      }

      caseRows.push({
        caseNumber: tcIdx + 1,
        isHidden,
        passed,
        status: String(resRow.status || (passed ? "PASSED" : "FAILED")),
        input: tc.input,
        expectedOutput: tc.expectedOutput,
        actualOutput: String(resRow.actualOutput || ""),
        errorOutput: String(resRow.errorOutput || ""),
        marksAwarded: caseAwarded,
        maxMarks: caseMax,
        executionTimeMs: Number(resRow.executionTimeMs || 0),
      });
    }

    let questionScore = 0;
    if (evalOutput.verdict !== "CE") {
      if (evalOutput.verdict === "AC") {
        questionScore = maxMarks;
      } else if (totalWeight > 0) {
        questionScore = Number(((passedWeight / totalWeight) * maxMarks).toFixed(2));
      } else if (testCases.length > 0) {
        questionScore = Number((((openPassed + hiddenPassed) / testCases.length) * maxMarks).toFixed(2));
      }
    }
    questionScore = Math.max(0, Math.min(maxMarks, questionScore));
    grandTotalAwarded = Number((grandTotalAwarded + questionScore).toFixed(2));

    evaluatedSubmissions.push({
      questionIndex: idx,
      questionId: prob.questionId,
      questionTitle: prob.title,
      language,
      code,
      verdict: evalOutput.verdict || "WA",
      compileError: evalOutput.verdict === "CE" ? String(evalOutput.compileOutput || "Compilation Error") : "",
      runtimeError: firstRuntimeErr,
      executionTimeMs: Number(evalOutput.executionTimeMs || 0),
      provider: String(evalOutput.provider || ""),
      openTestCasesPassed: openPassed,
      openTestCasesTotal: openTotal,
      hiddenTestCasesPassed: hiddenPassed,
      hiddenTestCasesTotal: hiddenTotal,
      totalTestCasesPassed: openPassed + hiddenPassed,
      totalTestCasesCount: testCases.length,
      scoreAwarded: questionScore,
      maxMarks,
      evaluatedAt,
      testCaseResults: caseRows,
    });
  }

  await resultCollection.updateOne(
    { _id: resultDoc._id },
    {
      $set: {
        assignedSet: assignedSetName,
        codeSubmissions: evaluatedSubmissions,
        score: grandTotalAwarded,
        positiveMarks: grandTotalAwarded,
        negativeMarks: 0,
        totalMarks: grandTotalMaxMarks,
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
    score: grandTotalAwarded,
    totalMarks: grandTotalMaxMarks,
    isCompilerEvaluated: true,
    evaluatedAt,
    codeSubmissions: evaluatedSubmissions,
  };
}

module.exports = {
  resolveAssignedSet,
  getProblemsForSet,
  computeSetMaxMarks,
  sanitizeQuestionSetsForStudent,
  normalizeSubmittedPaperAnswers,
  evaluateSinglePaperCodeCandidate,
};
