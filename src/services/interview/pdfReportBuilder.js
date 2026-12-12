/**
 * Zero-dependency deterministic multi-page PDF 1.4 generator for AI Voice Interview Reports.
 * Renders clean typography using standard Type1 fonts (/Helvetica and /Helvetica-Bold)
 * so every report downloads directly as a valid, readable .pdf document without external binaries.
 */

function sanitizePdfText(input) {
  return String(input || "")
    .replace(/[\r\n]+/g, " ")
    .replace(/[^\x20-\x7E]/g, (ch) => {
      if (ch === "•" || ch === "·") return "-";
      if (ch === "—" || ch === "–") return "-";
      if (ch === "“" || ch === "”") return '"';
      if (ch === "‘" || ch === "’") return "'";
      return " ";
    })
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)")
    .trim();
}

function wrapLine(text, maxChars = 88) {
  const clean = String(text || "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return [""];

  const words = clean.split(" ");
  const lines = [];
  let current = "";

  for (const word of words) {
    if (word.length > maxChars) {
      if (current) {
        lines.push(current);
        current = "";
      }
      for (let i = 0; i < word.length; i += maxChars) {
        lines.push(word.slice(i, i + maxChars));
      }
      continue;
    }
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function formatDuration(seconds = 0) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}m ${rem}s`;
}

function buildInterviewReportPdfBuffer(report) {
  const PAGE_W = 595;
  const PAGE_H = 842;
  const MARGIN_X = 44;
  const TOP_Y = 798;
  const BOTTOM_Y = 52;

  const pages = [[]];
  let currentY = TOP_Y;

  const ensureSpace = (neededHeight) => {
    if (currentY - neededHeight < BOTTOM_Y) {
      pages.push([]);
      currentY = TOP_Y;
    }
  };

  const pushCmd = (cmd) => {
    pages[pages.length - 1].push(cmd);
  };

  const drawTextLine = (text, { x = MARGIN_X, size = 10, bold = false, leading = 14, color = "0.1 0.12 0.18" } = {}) => {
    ensureSpace(leading + 4);
    const fontKey = bold ? "/F2" : "/F1";
    const escaped = sanitizePdfText(text);
    pushCmd(`BT ${fontKey} ${size} Tf ${color} rg 1 0 0 1 ${x} ${currentY} Tm (${escaped}) Tj ET`);
    currentY -= leading;
  };

  const drawWrapped = (text, { x = MARGIN_X, size = 9.5, bold = false, maxChars = 88, leading = 13, color = "0.18 0.22 0.28" } = {}) => {
    const lines = wrapLine(text, maxChars);
    for (const line of lines) {
      drawTextLine(line, { x, size, bold, leading, color });
    }
  };

  const drawSectionHeader = (title) => {
    ensureSpace(28);
    currentY -= 6;
    pushCmd(`0.88 0.91 0.97 RG 1 w ${MARGIN_X} ${currentY + 12} m ${PAGE_W - MARGIN_X} ${currentY + 12} l S`);
    drawTextLine(title.toUpperCase(), { size: 10.5, bold: true, leading: 16, color: "0.18 0.26 0.56" });
  };

  // Document Header
  drawTextLine("SECURE EXAM PRO - SARU AI VOICE INTERVIEW PERFORMANCE REPORT", {
    size: 14,
    bold: true,
    leading: 20,
    color: "0.08 0.14 0.36",
  });
  drawTextLine(
    `${report.interviewTitle || "Technical Interview"} (${report.interviewCategory || "Technical"})  |  Code: ${report.interviewCode || "N/A"}`,
    { size: 10, bold: true, leading: 16, color: "0.28 0.34 0.45" }
  );
  drawTextLine(
    `Generated: ${new Date(report.generatedAt || Date.now()).toLocaleString("en-IN")}  |  Outcome: ${report.recommendation || "Borderline"} (${report.passed ? "PASSED" : "NEEDS REVIEW"})`,
    { size: 9, leading: 15, color: "0.35 0.4 0.48" }
  );

  // 1. Interview & Candidate Summary
  drawSectionHeader("Interview & Candidate Summary");
  drawWrapped(
    `Candidate: ${report.candidateName || "Candidate"} (${report.candidateEmail || ""})  |  Candidate ID: ${report.registerId || report.candidateId || "N/A"}`,
    { bold: true }
  );
  drawWrapped(
    `Interview Date: ${new Date(report.interviewDate || report.generatedAt || Date.now()).toLocaleString("en-IN")}  |  Duration: ${formatDuration(report.totalDurationSeconds)} (Configured: ${report.configuredDurationMinutes || 20}m)`
  );
  const scoreOutOf100 = Number(
    (Number(report.maxScore || 0) === 100
      ? Number(report.totalScore || 0)
      : Number(report.percentage || 0)
    ).toFixed(1)
  );
  const rawSuffix =
    Number(report.maxScore || 0) !== 100 && Number(report.maxScore || 0) > 0
      ? ` (Raw: ${report.totalScore || 0} / ${report.maxScore})`
      : "";
  drawWrapped(
    `Questions Completed: ${report.questionsAnswered || 0} / ${report.questionsTotal || 0}  |  Score: ${scoreOutOf100} / 100${rawSuffix} (${report.percentage || 0}%)  |  Passing Marks: ${report.passingMarks || 0}`,
    { bold: true, color: "0.06 0.38 0.24" }
  );
  if (report.overallFeedback) {
    drawWrapped(`Overall Summary: ${report.overallFeedback}`);
  }

  // 2. Performance Analysis (5 Dimensions)
  const pa = report.performanceAnalysis || {};
  drawSectionHeader("Performance Analysis (Rubric Dimensions)");
  drawWrapped(
    `Technical Knowledge: ${pa.technicalKnowledge ?? 0}%   |   Conceptual Understanding: ${pa.conceptualUnderstanding ?? 0}%   |   Answer Completeness: ${pa.answerCompleteness ?? 0}%`,
    { bold: true }
  );
  drawWrapped(
    `Communication Clarity: ${pa.communicationClarity ?? 0}%   |   Problem-Solving Explanation: ${pa.problemSolvingExplanation ?? 0}%`,
    { bold: true }
  );

  // 3. Category Breakdown
  if ((report.categoryBreakdown || []).length > 0) {
    drawSectionHeader("Category-Wise Performance");
    for (const cb of report.categoryBreakdown) {
      const pct = cb.maxScore > 0 ? ((cb.score / cb.maxScore) * 100).toFixed(1) : "0.0";
      drawWrapped(`- ${cb.category}: ${cb.score} / ${cb.maxScore} (${pct}%)`);
    }
  }

  // 4. Strengths, Weaknesses & Study Recommendations
  drawSectionHeader("Strengths, Weaknesses & Study Recommendations");
  drawTextLine("Strengths:", { size: 9.5, bold: true, leading: 13 });
  const strengths = (report.strengths || []).length > 0 ? report.strengths : ["Demonstrated baseline familiarity with foundational topics."];
  strengths.forEach((s) => drawWrapped(`  + ${s}`, { maxChars: 84 }));

  drawTextLine("Weaknesses:", { size: 9.5, bold: true, leading: 13 });
  const weaknesses = (report.weaknesses || report.areasForImprovement || []).length > 0
    ? report.weaknesses || report.areasForImprovement
    : ["No critical conceptual weaknesses flagged."];
  weaknesses.forEach((w) => drawWrapped(`  - ${w}`, { maxChars: 84 }));

  drawTextLine("Recommended Study Topics:", { size: 9.5, bold: true, leading: 13 });
  const recs = (report.studyRecommendations || report.areasForImprovement || []).length > 0
    ? report.studyRecommendations || report.areasForImprovement
    : ["Continue practicing structured explanations with real-world edge cases."];
  recs.forEach((r) => drawWrapped(`  * ${r}`, { maxChars: 84 }));

  // 5. Question-Wise Evaluation & Submitted Answers
  drawSectionHeader("Question-Wise Evaluation");
  for (const qr of report.questionWiseResults || []) {
    ensureSpace(58);
    drawWrapped(
      `Q${qr.order}. ${qr.title} [${qr.category || "Technical"}] - Marks: ${qr.awardedMarks} / ${qr.maxMarks} (${String(qr.technicalCorrectnessStatus || "").replace(/_/g, " ")})`,
      { size: 9.8, bold: true, color: "0.08 0.14 0.36" }
    );
    drawWrapped(`Submitted Answer: ${qr.submittedAnswer || "No response submitted."}`, {
      x: MARGIN_X + 8,
      maxChars: 84,
      color: "0.22 0.25 0.3",
    });
    drawWrapped(`Evaluation Summary: ${qr.feedbackSummary || "N/A"}`, {
      x: MARGIN_X + 8,
      maxChars: 84,
    });
    if ((qr.matchedConcepts || []).length > 0) {
      drawWrapped(`Correct Concepts: ${qr.matchedConcepts.join(", ")}`, {
        x: MARGIN_X + 8,
        maxChars: 84,
        color: "0.06 0.38 0.24",
      });
    }
    if ((qr.missingConcepts || []).length > 0) {
      drawWrapped(`Missing Concepts: ${qr.missingConcepts.join(", ")}`, {
        x: MARGIN_X + 8,
        maxChars: 84,
        color: "0.62 0.18 0.12",
      });
    }
    if ((qr.improvementSuggestions || []).length > 0) {
      drawWrapped(`Improvement Areas: ${qr.improvementSuggestions.join("; ")}`, {
        x: MARGIN_X + 8,
        maxChars: 84,
      });
    }
    currentY -= 4;
  }

  // Assemble valid PDF 1.4 objects
  // Object 1: Catalog
  // Object 2: Pages
  // Object 3: Helvetica (/F1)
  // Object 4: Helvetica-Bold (/F2)
  // Objects 5..: Alternating Content Stream and Page Objects
  const objects = [];
  const pageObjectIds = [];
  let nextObjId = 5;

  const pagePairs = [];
  for (let i = 0; i < pages.length; i += 1) {
    const streamContent = `${pages[i].join("\n")}\n`;
    const contentId = nextObjId++;
    const pageId = nextObjId++;
    pageObjectIds.push(pageId);
    pagePairs.push({ contentId, pageId, streamContent });
  }

  objects[1] = `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`;
  objects[2] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageObjectIds.length} >>\nendobj\n`;
  objects[3] = `3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`;
  objects[4] = `4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n`;

  for (const pair of pagePairs) {
    const len = Buffer.byteLength(pair.streamContent, "utf8");
    objects[pair.contentId] = `${pair.contentId} 0 obj\n<< /Length ${len} >>\nstream\n${pair.streamContent}endstream\nendobj\n`;
    objects[pair.pageId] = `${pair.pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pair.contentId} 0 R >>\nendobj\n`;
  }

  const chunks = ["%PDF-1.4\n"];
  const offsets = [0];
  let byteOffset = Buffer.byteLength(chunks[0], "utf8");

  for (let i = 1; i < objects.length; i += 1) {
    offsets[i] = byteOffset;
    chunks.push(objects[i]);
    byteOffset += Buffer.byteLength(objects[i], "utf8");
  }

  const xrefOffset = byteOffset;
  chunks.push(`xref\n0 ${objects.length}\n0000000000 65535 f \n`);
  for (let i = 1; i < objects.length; i += 1) {
    chunks.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  chunks.push(`trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);

  return Buffer.from(chunks.join(""), "utf8");
}

module.exports = {
  buildInterviewReportPdfBuffer,
};
