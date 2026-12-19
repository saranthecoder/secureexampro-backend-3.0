/**
 * Zero-dependency visual multi-page PDF 1.4 generator for AI Voice Interview Reports.
 * Draws a rich vector layout matching the Admin Detailed Candidate Report UI:
 *   - Dark indigo header banner with pills & 4 KPI cards
 *   - 5-Axis Rubric Pentagon Radar Chart + Progress Bars
 *   - Question-Wise Bar Chart + Category-Wise Performance Bars
 *   - Strengths / Areas to Improve cards & full Question-by-Question Audit
 *
 * Works identically for single PDF downloads and bulk "All PDFs (.zip)" exports.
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

function wrapLine(text, maxChars = 84) {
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

function truncateText(text, maxChars = 28) {
  const clean = String(text || "").trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(1, maxChars - 1))}...`;
}

function formatDuration(seconds = 0) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}m ${rem}s`;
}

function fmtDateShort(input) {
  const d = new Date(input || Date.now());
  if (Number.isNaN(d.getTime())) return "N/A";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function f(n) {
  return Number(n).toFixed(2);
}

function buildInterviewReportPdfBuffer(report = {}) {
  const PAGE_W = 595;
  const PAGE_H = 842;
  const MARGIN = 28;
  const CONTENT_W = PAGE_W - MARGIN * 2;
  const BOTTOM_Y = 42;

  const pages = [[]];
  let y = PAGE_H - MARGIN;

  const push = (cmd) => pages[pages.length - 1].push(cmd);

  const ensureSpace = (h) => {
    if (y - h < BOTTOM_Y) {
      pages.push([]);
      y = PAGE_H - MARGIN;
      return true;
    }
    return false;
  };

  // Vector primitives
  const fillRect = (rx, ry, rw, rh, rgb) => {
    push(`${rgb} rg ${f(rx)} ${f(ry)} ${f(rw)} ${f(rh)} re f`);
  };
  const strokeRect = (rx, ry, rw, rh, rgb, lw = 0.7) => {
    push(`${rgb} RG ${f(lw)} w ${f(rx)} ${f(ry)} ${f(rw)} ${f(rh)} re S`);
  };
  const drawCard = (rx, ry, rw, rh, fillRgb, strokeRgb = "0.87 0.90 0.94", lw = 0.7) => {
    push(`${fillRgb} rg ${strokeRgb} RG ${f(lw)} w ${f(rx)} ${f(ry)} ${f(rw)} ${f(rh)} re B`);
  };
  const drawText = (text, tx, ty, { size = 9, bold = false, color = "0.09 0.12 0.18" } = {}) => {
    const font = bold ? "/F2" : "/F1";
    push(`BT ${font} ${size} Tf ${color} rg 1 0 0 1 ${f(tx)} ${f(ty)} Tm (${sanitizePdfText(text)}) Tj ET`);
  };
  const drawCenteredText = (text, cx, ty, { size = 7.5, bold = false, color = "0.35 0.40 0.48" } = {}) => {
    const safe = sanitizePdfText(text);
    const estW = safe.length * size * (bold ? 0.54 : 0.48);
    drawText(safe, cx - estW / 2, ty, { size, bold, color });
  };
  const drawPill = (label, px, py, bgRgb, textRgb, { size = 6.8, padX = 6, h = 13 } = {}) => {
    const safe = sanitizePdfText(label);
    const w = Math.max(24, safe.length * size * 0.54 + padX * 2);
    fillRect(px, py, w, h, bgRgb);
    drawText(safe, px + padX, py + 4, { size, bold: true, color: textRgb });
    return w;
  };
  const drawProgressBar = (bx, by, bw, bh, pct, fillRgb, trackRgb = "0.89 0.91 0.94") => {
    fillRect(bx, by, bw, bh, trackRgb);
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    if (clamped > 0) {
      fillRect(bx, by, (bw * clamped) / 100, bh, fillRgb);
    }
  };

  // Compute core metrics
  const scoreOutOf100 = Number(
    (Number(report.maxScore || 0) === 100
      ? Number(report.totalScore || 0)
      : Number(report.percentage || 0)
    ).toFixed(2)
  );
  const pct = Number(report.percentage || 0);
  const passed = Boolean(report.passed);
  const pa = report.performanceAnalysis || {};
  const qResults = Array.isArray(report.questionWiseResults) ? report.questionWiseResults : [];
  const categories = Array.isArray(report.categoryBreakdown) ? report.categoryBreakdown : [];

  // ======================== 1. DARK INDIGO HEADER BANNER ========================
  const headerH = 148;
  const headerY = y - headerH;
  drawCard(MARGIN, headerY, CONTENT_W, headerH, "0.09 0.11 0.22", "0.16 0.19 0.34", 1);
  // Subtle top accent bar
  fillRect(MARGIN, headerY + headerH - 4, CONTENT_W, 4, "0.39 0.40 0.95");

  // Top Pills
  let px = MARGIN + 16;
  const pillY = headerY + headerH - 25;
  px += drawPill(report.interviewCategory || "Technical", px, pillY, "0.22 0.26 0.50", "0.82 0.85 1.00") + 6;
  px += drawPill(`Code: ${report.interviewCode || "N/A"}`, px, pillY, "0.19 0.22 0.34", "0.88 0.91 0.96") + 6;
  drawPill(
    report.recommendation || (passed ? "Recommended" : "Needs Improvement"),
    px,
    pillY,
    passed ? "0.04 0.38 0.27" : "0.11 0.35 0.28",
    passed ? "0.65 0.96 0.82" : "0.80 0.95 0.86"
  );

  // Title & subtitle
  drawText(
    truncateText(report.interviewTitle || "AI Voice Interview Report", 54),
    MARGIN + 16,
    headerY + headerH - 46,
    { size: 15, bold: true, color: "1 1 1" }
  );
  drawText(
    truncateText(
      `Completed ${report.questionsAnswered || 0} of ${report.questionsTotal || qResults.length} questions with ${pct}% overall score (${report.recommendation || (passed ? "Passed" : "Needs Improvement")}).`,
      98
    ),
    MARGIN + 16,
    headerY + headerH - 61,
    { size: 8, color: "0.78 0.82 0.92" }
  );

  // 4 Dark KPI Cards inside Banner
  const kpiGap = 8;
  const kpiW = (CONTENT_W - 32 - kpiGap * 3) / 4;
  const kpiH = 54;
  const kpiY = headerY + 14;
  const kpis = [
    {
      label: "CANDIDATE",
      val: truncateText(report.candidateName || "Candidate", 18),
      sub: `ID: ${report.registerId || report.candidateId || "N/A"}`,
      valColor: "1 1 1",
    },
    {
      label: "OVERALL SCORE (OUT OF 100)",
      val: `${scoreOutOf100} / 100`,
      sub: `${pct}% (Pass: ${report.passingMarks || 25}/100)`,
      valColor: passed ? "0.29 0.91 0.65" : "0.35 0.90 0.68",
    },
    {
      label: "QUESTIONS",
      val: `${report.questionsAnswered || 0} / ${report.questionsTotal || qResults.length}`,
      sub: "Completed",
      valColor: "1 1 1",
    },
    {
      label: "DURATION & DATE",
      val: formatDuration(report.totalDurationSeconds),
      sub: fmtDateShort(report.interviewDate || report.generatedAt),
      valColor: "1 1 1",
    },
  ];
  kpis.forEach((k, i) => {
    const kx = MARGIN + 16 + i * (kpiW + kpiGap);
    drawCard(kx, kpiY, kpiW, kpiH, "0.14 0.16 0.28", "0.26 0.30 0.45", 0.7);
    drawText(k.label, kx + 9, kpiY + kpiH - 13, { size: 5.8, bold: true, color: "0.66 0.72 0.84" });
    drawText(k.val, kx + 9, kpiY + kpiH - 31, { size: i === 1 ? 12 : 10.5, bold: true, color: k.valColor });
    drawText(truncateText(k.sub, 24), kx + 9, kpiY + 9, { size: 6.5, color: "0.72 0.77 0.88" });
  });

  y = headerY - 12;

  // ======================== 2. TWO-COLUMN CHARTS ROW ========================
  const rowH = 262;
  const colGap = 10;
  const colW = (CONTENT_W - colGap) / 2;
  const rowY = y - rowH;

  // Left Card: Performance Analysis (Radar + 5 Bars)
  drawCard(MARGIN, rowY, colW, rowH, "1 1 1", "0.87 0.90 0.94", 0.8);
  drawText("PERFORMANCE ANALYSIS (RUBRIC DIMENSIONS)", MARGIN + 12, rowY + rowH - 16, {
    size: 7.5,
    bold: true,
    color: "0.20 0.25 0.33",
  });
  drawText("Communication clarity reflects structured explanation.", MARGIN + 12, rowY + rowH - 27, {
    size: 6.3,
    color: "0.45 0.50 0.58",
  });

  const radarAxes = [
    { label: "Technical", val: Number(pa.technicalKnowledge ?? 0) },
    { label: "Conceptual", val: Number(pa.conceptualUnderstanding ?? 0) },
    { label: "Completeness", val: Number(pa.answerCompleteness ?? 0) },
    { label: "Clarity", val: Number(pa.communicationClarity ?? 0) },
    { label: "Problem-Solving", val: Number(pa.problemSolvingExplanation ?? 0) },
  ];

  // Draw 5-axis pentagon radar chart
  const cx = MARGIN + colW / 2;
  const cy = rowY + rowH - 102;
  const maxR = 52;
  const angleFor = (idx) => Math.PI / 2 - (idx * 2 * Math.PI) / 5;

  // Concentric grid rings (25%, 50%, 75%, 100%)
  for (const frac of [0.25, 0.5, 0.75, 1]) {
    let pathCmd = "";
    for (let i = 0; i < 5; i++) {
      const a = angleFor(i);
      const vx = cx + maxR * frac * Math.cos(a);
      const vy = cy + maxR * frac * Math.sin(a);
      pathCmd += i === 0 ? `${f(vx)} ${f(vy)} m ` : `${f(vx)} ${f(vy)} l `;
    }
    push(`0.84 0.87 0.92 RG 0.5 w ${pathCmd}h S`);
  }
  // Radial spokes + labels
  for (let i = 0; i < 5; i++) {
    const a = angleFor(i);
    const ex = cx + maxR * Math.cos(a);
    const ey = cy + maxR * Math.sin(a);
    push(`0.84 0.87 0.92 RG 0.5 w ${f(cx)} ${f(cy)} m ${f(ex)} ${f(ey)} l S`);
    const lx = cx + (maxR + 14) * Math.cos(a);
    const ly = cy + (maxR + 11) * Math.sin(a) - 2;
    drawCenteredText(radarAxes[i].label, lx, ly, { size: 6.2, bold: true, color: "0.28 0.33 0.41" });
  }
  // Candidate value polygon (filled soft indigo + solid indigo stroke)
  let polyCmd = "";
  for (let i = 0; i < 5; i++) {
    const a = angleFor(i);
    const frac = Math.max(0.03, Math.min(1, radarAxes[i].val / 100));
    const vx = cx + maxR * frac * Math.cos(a);
    const vy = cy + maxR * frac * Math.sin(a);
    polyCmd += i === 0 ? `${f(vx)} ${f(vy)} m ` : `${f(vx)} ${f(vy)} l `;
  }
  push(`0.76 0.77 0.98 rg 0.39 0.40 0.95 RG 1.4 w ${polyCmd}h B`);
  // Vertex dots
  for (let i = 0; i < 5; i++) {
    const a = angleFor(i);
    const frac = Math.max(0.03, Math.min(1, radarAxes[i].val / 100));
    const vx = cx + maxR * frac * Math.cos(a);
    const vy = cy + maxR * frac * Math.sin(a);
    fillRect(vx - 1.8, vy - 1.8, 3.6, 3.6, "0.31 0.27 0.90");
  }

  // 5 Progress bars underneath radar (2-column grid)
  const barColW = (colW - 34) / 2;
  radarAxes.forEach((ax, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const bx = MARGIN + 12 + col * (barColW + 10);
    const by = rowY + 62 - row * 24;
    drawText(ax.label, bx, by + 8, { size: 6.8, bold: true, color: "0.22 0.27 0.35" });
    drawText(`${ax.val}%`, bx + barColW - 22, by + 8, { size: 6.8, bold: true, color: "0.31 0.27 0.90" });
    drawProgressBar(bx, by, barColW, 4.5, ax.val, "0.39 0.40 0.95");
  });

  // Right Card: Question-Wise Bar Chart + Category Breakdown
  const rightX = MARGIN + colW + colGap;
  drawCard(rightX, rowY, colW, rowH, "1 1 1", "0.87 0.90 0.94", 0.8);
  drawText("QUESTION-WISE SCORE DISTRIBUTION", rightX + 12, rowY + rowH - 16, {
    size: 7.5,
    bold: true,
    color: "0.20 0.25 0.33",
  });
  drawText("Marks awarded (emerald) vs maximum marks (slate).", rightX + 12, rowY + rowH - 27, {
    size: 6.3,
    color: "0.45 0.50 0.58",
  });

  const chartX = rightX + 24;
  const chartY = rowY + 126;
  const chartW = colW - 36;
  const chartH = 92;
  const maxQMarks = Math.max(10, ...qResults.map((q) => Number(q.maxMarks || 10)));

  // Horizontal grid lines + y-axis labels
  for (let t = 0; t <= 4; t++) {
    const gy = chartY + (chartH * t) / 4;
    push(`0.90 0.92 0.95 RG 0.4 w ${f(chartX)} ${f(gy)} m ${f(chartX + chartW)} ${f(gy)} l S`);
    const labelVal = Math.round((maxQMarks * t) / 4);
    drawText(String(labelVal), rightX + 10, gy - 2, { size: 5.8, color: "0.45 0.50 0.58" });
  }

  // Question bars
  const barCount = Math.max(1, qResults.length);
  const slotW = chartW / barCount;
  const singleBarW = Math.min(10, slotW * 0.36);
  qResults.forEach((q, idx) => {
    const slotCenter = chartX + idx * slotW + slotW / 2;
    const maxH = (Math.max(0, Number(q.maxMarks || 0)) / maxQMarks) * chartH;
    const awH = (Math.max(0, Number(q.awardedMarks || 0)) / maxQMarks) * chartH;
    fillRect(slotCenter - singleBarW - 0.8, chartY, singleBarW, maxH, "0.80 0.84 0.89");
    if (awH > 0) {
      fillRect(slotCenter + 0.8, chartY, singleBarW, awH, "0.06 0.73 0.51");
    }
    drawCenteredText(`Q${q.order || idx + 1}`, slotCenter, chartY - 9, {
      size: barCount > 10 ? 5 : 6,
      bold: true,
      color: "0.35 0.40 0.48",
    });
  });

  // Category-Wise Performance section inside Right Card
  drawText("CATEGORY-WISE PERFORMANCE", rightX + 12, rowY + 98, {
    size: 7,
    bold: true,
    color: "0.35 0.40 0.48",
  });
  const catList = categories.length > 0
    ? categories.slice(0, 4)
    : [{ category: report.interviewCategory || "Technical", score: report.totalScore || 0, maxScore: report.maxScore || 100 }];
  catList.forEach((cb, i) => {
    const cyBar = rowY + 78 - i * 21;
    const cpct = Number(cb.maxScore) > 0 ? Number(((Number(cb.score) / Number(cb.maxScore)) * 100).toFixed(1)) : 0;
    drawText(truncateText(cb.category || "General", 28), rightX + 12, cyBar + 8, {
      size: 6.8,
      bold: true,
      color: "0.18 0.22 0.30",
    });
    drawText(`${cb.score} / ${cb.maxScore} (${cpct}%)`, rightX + colW - 76, cyBar + 8, {
      size: 6.4,
      bold: true,
      color: "0.30 0.35 0.44",
    });
    drawProgressBar(rightX + 12, cyBar, colW - 24, 4.5, cpct, "0.06 0.73 0.51");
  });

  y = rowY - 12;

  // ======================== 3. STRENGTHS & AREAS TO IMPROVE ========================
  const strengths = (report.strengths || []).length > 0
    ? report.strengths.slice(0, 3)
    : ["Demonstrated baseline familiarity with core interview topics."];
  const weaknesses = (report.weaknesses || report.areasForImprovement || []).length > 0
    ? (report.weaknesses || report.areasForImprovement).slice(0, 3)
    : ["Continue practicing structured answers with concrete examples."];

  const swLinesS = strengths.flatMap((s) => wrapLine(`+ ${s}`, 44));
  const swLinesW = weaknesses.flatMap((w) => wrapLine(`- ${w}`, 44));
  const swH = Math.max(58, Math.max(swLinesS.length, swLinesW.length) * 10 + 28);
  ensureSpace(swH + 10);
  const swY = y - swH;

  drawCard(MARGIN, swY, colW, swH, "0.95 0.99 0.97", "0.73 0.93 0.84", 0.7);
  drawText("KEY STRENGTHS", MARGIN + 10, swY + swH - 14, { size: 7.2, bold: true, color: "0.02 0.47 0.34" });
  swLinesS.forEach((ln, i) => {
    drawText(ln, MARGIN + 10, swY + swH - 27 - i * 10, { size: 7, color: "0.10 0.28 0.22" });
  });

  drawCard(rightX, swY, colW, swH, "1.00 0.98 0.93", "0.98 0.86 0.62", 0.7);
  drawText("AREAS FOR IMPROVEMENT", rightX + 10, swY + swH - 14, { size: 7.2, bold: true, color: "0.68 0.35 0.04" });
  swLinesW.forEach((ln, i) => {
    drawText(ln, rightX + 10, swY + swH - 27 - i * 10, { size: 7, color: "0.35 0.22 0.06" });
  });

  y = swY - 14;

  // Overall feedback banner
  if (report.overallFeedback) {
    const fbLines = wrapLine(report.overallFeedback, 108);
    const fbH = fbLines.length * 10 + 22;
    ensureSpace(fbH + 8);
    const fbY = y - fbH;
    drawCard(MARGIN, fbY, CONTENT_W, fbH, "0.96 0.97 0.99", "0.86 0.89 0.95", 0.7);
    drawText("OVERALL EVALUATOR SUMMARY", MARGIN + 10, fbY + fbH - 12, { size: 7, bold: true, color: "0.28 0.33 0.48" });
    fbLines.forEach((ln, i) => {
      drawText(ln, MARGIN + 10, fbY + fbH - 23 - i * 10, { size: 7.3, color: "0.20 0.24 0.32" });
    });
    y = fbY - 14;
  }

  // ======================== 4. QUESTION-BY-QUESTION AUDIT ========================
  ensureSpace(26);
  drawText("QUESTION-WISE EVALUATION AUDIT", MARGIN, y - 6, { size: 9, bold: true, color: "0.09 0.12 0.24" });
  y -= 16;

  for (const qr of qResults) {
    const ansLines = wrapLine(`Answer: ${qr.submittedAnswer || "No response submitted."}`, 106);
    const sumLines = wrapLine(`Summary: ${qr.feedbackSummary || "N/A"}`, 106);
    const matchedLine = (qr.matchedConcepts || []).length > 0
      ? wrapLine(`Demonstrated: ${qr.matchedConcepts.slice(0, 6).join(", ")}`, 106)
      : [];
    const missingLine = (qr.missingConcepts || []).length > 0
      ? wrapLine(`Missing / Review: ${qr.missingConcepts.slice(0, 6).join(", ")}`, 106)
      : [];

    const totalLines = ansLines.length + sumLines.length + matchedLine.length + missingLine.length;
    const cardH = Math.min(260, totalLines * 9.5 + 32);

    ensureSpace(cardH + 8);
    const cardY = y - cardH;
    drawCard(MARGIN, cardY, CONTENT_W, cardH, "1 1 1", "0.86 0.89 0.93", 0.7);
    fillRect(MARGIN, cardY + cardH - 20, CONTENT_W, 20, "0.96 0.97 0.99");

    const titleLine = `Q${qr.order || 1}. ${truncateText(qr.title || "Interview Question", 66)}  [${qr.category || "Technical"}]`;
    drawText(titleLine, MARGIN + 8, cardY + cardH - 13, { size: 7.8, bold: true, color: "0.09 0.14 0.34" });
    drawText(
      `${qr.awardedMarks ?? 0} / ${qr.maxMarks ?? 10} Marks`,
      MARGIN + CONTENT_W - 68,
      cardY + cardH - 13,
      {
        size: 7.6,
        bold: true,
        color: Number(qr.awardedMarks || 0) >= Number(qr.maxMarks || 10) * 0.5 ? "0.02 0.47 0.34" : "0.68 0.35 0.04",
      }
    );

    let ly = cardY + cardH - 30;
    for (const ln of ansLines) {
      if (ly < cardY + 6) break;
      drawText(ln, MARGIN + 8, ly, { size: 6.9, color: "0.22 0.26 0.33" });
      ly -= 9.5;
    }
    for (const ln of sumLines) {
      if (ly < cardY + 6) break;
      drawText(ln, MARGIN + 8, ly, { size: 6.9, color: "0.14 0.18 0.26" });
      ly -= 9.5;
    }
    for (const ln of matchedLine) {
      if (ly < cardY + 6) break;
      drawText(ln, MARGIN + 8, ly, { size: 6.8, color: "0.02 0.47 0.34" });
      ly -= 9.5;
    }
    for (const ln of missingLine) {
      if (ly < cardY + 6) break;
      drawText(ln, MARGIN + 8, ly, { size: 6.8, color: "0.66 0.20 0.14" });
      ly -= 9.5;
    }

    y = cardY - 8;
  }

  // Footers on every page
  const totalPages = pages.length;
  for (let p = 0; p < totalPages; p++) {
    const footerLine = `Secure Exam Pro  •  Saru AI Voice Interview Report  •  ${report.candidateName || report.candidateEmail || ""}  •  Page ${p + 1} of ${totalPages}`;
    pages[p].push(`0.88 0.90 0.94 RG 0.5 w ${f(MARGIN)} 28 m ${f(PAGE_W - MARGIN)} 28 l S`);
    const estW = sanitizePdfText(footerLine).length * 6.5 * 0.46;
    pages[p].push(
      `BT /F1 6.5 Tf 0.48 0.52 0.60 rg 1 0 0 1 ${f(PAGE_W / 2 - estW / 2)} 18 Tm (${sanitizePdfText(footerLine)}) Tj ET`
    );
  }

  // Assemble PDF 1.4 objects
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
