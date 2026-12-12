const VERDICT_LABELS = {
  AC: "Accepted",
  WA: "Wrong Answer",
  CE: "Compilation Error",
  RE: "Runtime Error",
  TLE: "Time Limit Exceeded",
  MLE: "Memory Limit Exceeded",
  IE: "Internal Error",
  PENDING: "Pending",
  SAVED: "Saved",
};

function getVerdictLabel(verdict) {
  return VERDICT_LABELS[verdict] || verdict || "Unknown";
}

function computeSubmissionScore({
  caseResults = [],
  questionMaxMarks = 0,
  scoringMode = "weighted",
  isSubmit = true,
}) {
  const maxMarks = Number(questionMaxMarks || 0);
  const totalCases = caseResults.length;

  if (totalCases === 0) {
    return { scoreAwarded: 0, caseMarks: [] };
  }

  const totalWeight = caseResults.reduce((sum, r) => sum + Math.max(0, Number(r.weightage || 0)), 0);
  const useWeights = scoringMode === "weighted" && totalWeight > 0;

  let passedCount = 0;
  let passedWeight = 0;

  const perCaseMax = caseResults.map((r) => {
    if (useWeights) {
      return Number(((Math.max(0, Number(r.weightage || 0)) / totalWeight) * maxMarks).toFixed(2));
    }
    return Number((maxMarks / totalCases).toFixed(2));
  });

  const caseMarks = caseResults.map((r, idx) => {
    if (r.passed) {
      passedCount++;
      passedWeight += Math.max(0, Number(r.weightage || 0));
      return perCaseMax[idx];
    }
    return 0; // Zero marks for failed cases
  });

  if (!isSubmit) {
    return { scoreAwarded: 0, caseMarks: caseResults.map(() => 0), perCaseMax };
  }

  let scoreAwarded = 0;
  if (scoringMode === "all_or_nothing") {
    scoreAwarded = passedCount === totalCases ? maxMarks : 0;
  } else if (useWeights) {
    scoreAwarded = Number(((passedWeight / totalWeight) * maxMarks).toFixed(2));
  } else {
    // partial_equal (or weighted fallback when weights sum to 0)
    scoreAwarded = Number(((passedCount / totalCases) * maxMarks).toFixed(2));
  }

  return {
    scoreAwarded,
    caseMarks: scoringMode === "all_or_nothing" && passedCount < totalCases ? caseResults.map(() => 0) : caseMarks,
    perCaseMax,
  };
}

function aggregateAttemptScore(submissions = [], aggregationMode = "best") {
  const byQuestion = new Map();
  // Sort ascending by createdAt so "last" naturally overwrites with latest submission
  const ordered = [...submissions]
    .filter((s) => s.submissionType === "submit")
    .sort((a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime());

  for (const sub of ordered) {
    const qKey = sub.questionId.toString();
    const score = Number(sub.scoreAwarded || 0);
    if (aggregationMode === "last") {
      byQuestion.set(qKey, score);
    } else {
      byQuestion.set(qKey, Math.max(byQuestion.get(qKey) || 0, score));
    }
  }

  let totalScore = 0;
  for (const val of byQuestion.values()) {
    totalScore += val;
  }
  return Number(totalScore.toFixed(2));
}

module.exports = {
  VERDICT_LABELS,
  getVerdictLabel,
  computeSubmissionScore,
  aggregateAttemptScore,
};
