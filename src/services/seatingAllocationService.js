const crypto = require("crypto");
const ExamSeatingPlan = require("../models/ExamSeatingPlan");

/**
 * Deterministic 32-bit PRNG (Mulberry32) seeded by SHA-256 of any seed string.
 */
function createSeededRng(seedString) {
  const hash = crypto.createHash("sha256").update(String(seedString || "sep_seed")).digest();
  let state = hash.readUInt32LE(0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Unbiased Fisher-Yates Shuffle running in O(n) time.
 * Uses crypto.randomInt when seedString is omitted, or deterministic PRNG when provided.
 */
function fisherYatesShuffle(list, seedString = null) {
  const arr = Array.isArray(list) ? [...list] : [];
  if (arr.length <= 1) return arr;
  const rng = seedString ? createSeededRng(seedString) : null;

  for (let i = arr.length - 1; i > 0; i--) {
    const j = rng ? Math.floor(rng() * (i + 1)) : crypto.randomInt(i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

const CARDINAL_OFFSETS = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

const ALL_SURROUNDING_OFFSETS = [
  ...CARDINAL_OFFSETS,
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
];

/**
 * Selects `count` desks from `freeDesks` spread across the ENTIRE classroom using
 * farthest-first (max-min Euclidean distance) placement with a seeded random starting desk,
 * so even a few students are distributed across the full room instead of starting from A1.
 */
function pickSpreadDesks(freeDesks, existingOccupiedCoords = [], count = 0, seedString = null) {
  if (count <= 0 || freeDesks.length === 0) return [];
  if (count >= freeDesks.length) return freeDesks.slice(0, count);

  const rng = seedString ? createSeededRng(seedString) : null;
  const chosen = [];
  const used = new Array(freeDesks.length).fill(false);
  const minDistSq = new Array(freeDesks.length).fill(Infinity);

  const relaxDistances = (row, col) => {
    for (let i = 0; i < freeDesks.length; i++) {
      if (used[i]) continue;
      const dr = freeDesks[i].row - row;
      const dc = freeDesks[i].col - col;
      const d2 = dr * dr + dc * dc;
      if (d2 < minDistSq[i]) minDistSq[i] = d2;
    }
  };

  if (existingOccupiedCoords.length > 0) {
    for (const occ of existingOccupiedCoords) {
      relaxDistances(occ.row, occ.col);
    }
  } else {
    // Pick a random starting desk across the full hall (not always A1)
    const startIdx = rng ? Math.floor(rng() * freeDesks.length) : crypto.randomInt(freeDesks.length);
    used[startIdx] = true;
    chosen.push(freeDesks[startIdx]);
    relaxDistances(freeDesks[startIdx].row, freeDesks[startIdx].col);
  }

  while (chosen.length < count) {
    let bestIdx = -1;
    let bestMinD2 = -1;
    let bestTie = -1;

    for (let i = 0; i < freeDesks.length; i++) {
      if (used[i]) continue;
      const d2 = minDistSq[i];
      // Slight seeded tie-breaker so reshuffles produce fresh spreads across the room
      const tie = rng ? rng() : Math.random();
      if (d2 > bestMinD2 || (d2 === bestMinD2 && tie > bestTie)) {
        bestMinD2 = d2;
        bestTie = tie;
        bestIdx = i;
      }
    }

    if (bestIdx === -1) break;
    used[bestIdx] = true;
    chosen.push(freeDesks[bestIdx]);
    relaxDistances(freeDesks[bestIdx].row, freeDesks[bestIdx].col);
  }

  return chosen;
}

function formatSeatLabel(row, col) {
  const rowAlpha = row <= 26 ? String.fromCharCode(64 + row) : `R${row}`;
  return `${rowAlpha}${col}`;
}

function getNeighborOffsets(neighborMode = "8-way") {
  return neighborMode === "4-way" ? CARDINAL_OFFSETS : ALL_SURROUNDING_OFFSETS;
}

/**
 * Picks a conflict-free question sequence (O(n) Fisher-Yates) for one seat, ensuring
 * its first question Q1 (and exact sequence) does not collide with already-placed neighbors.
 */
function buildSeatQuestionOrder(questionCount, neighborSeats, seatSeed, poolIds = null) {
  if (!Number.isFinite(questionCount) || questionCount <= 0) {
    return { questionOrder: [], assignedQuestionIds: [] };
  }

  const baseIndices = Array.from({ length: questionCount }, (_, idx) => idx);
  let shuffled = fisherYatesShuffle(baseIndices, seatSeed);

  if (questionCount > 1 && neighborSeats.length > 0) {
    const neighborFirstQuestions = new Set(
      neighborSeats
        .map((ns) => (Array.isArray(ns.questionOrder) && ns.questionOrder.length > 0 ? ns.questionOrder[0] : null))
        .filter((v) => v !== null)
    );
    const neighborOrderSignatures = new Set(
      neighborSeats
        .map((ns) => (Array.isArray(ns.questionOrder) ? ns.questionOrder.join(",") : ""))
        .filter(Boolean)
    );

    if (neighborFirstQuestions.has(shuffled[0])) {
      const altPos = shuffled.findIndex((qIdx) => !neighborFirstQuestions.has(qIdx));
      if (altPos > 0) {
        const tmp = shuffled[0];
        shuffled[0] = shuffled[altPos];
        shuffled[altPos] = tmp;
      }
    }

    // If entire permutation happened to match a neighbor (small Q count), rotate/reshuffle once
    if (neighborOrderSignatures.has(shuffled.join(","))) {
      for (let attempt = 1; attempt <= 5; attempt++) {
        const candidate = fisherYatesShuffle(baseIndices, `${seatSeed}_retry_${attempt}`);
        if (!neighborOrderSignatures.has(candidate.join(",")) && !neighborFirstQuestions.has(candidate[0])) {
          shuffled = candidate;
          break;
        }
      }
    }
  }

  const assignedQuestionIds = Array.isArray(poolIds) && poolIds.length === questionCount
    ? shuffled.map((idx) => String(poolIds[idx]))
    : [];

  return { questionOrder: shuffled, assignedQuestionIds };
}

/**
 * Builds normalized custom set names across CBT, NotePad Code, and Coding exams.
 */
function buildCustomSetList({ availableSets = [], customSetCount = 0, customSetLabels = [] } = {}) {
  const cleanedLabels = (Array.isArray(customSetLabels) ? customSetLabels : [])
    .map((s) => String(s || "").trim())
    .filter(Boolean);

  const requestedCount = Number(customSetCount || 0);
  if (requestedCount > 0) {
    const safeCount = Math.max(1, Math.min(12, Math.floor(requestedCount)));
    const result = [];
    for (let i = 0; i < safeCount; i++) {
      if (cleanedLabels[i]) {
        result.push(cleanedLabels[i]);
      } else if (i < 26) {
        result.push(`Set ${String.fromCharCode(65 + i)}`);
      } else {
        result.push(`Set ${i + 1}`);
      }
    }
    return Array.from(new Set(result));
  }

  if (cleanedLabels.length > 0) {
    return Array.from(new Set(cleanedLabels));
  }

  if (Array.isArray(availableSets) && availableSets.length > 0) {
    return Array.from(new Set(availableSets.map((s) => String(s || "").trim()).filter(Boolean)));
  }

  return ["Set A", "Set B", "Set C", "Set D"];
}

/**
 * Picks a Set for seat (row, col) avoiding surrounding neighbors.
 * When >= 4 distinct sets exist, ((row - 1) % 2) * 2 + ((col - 1) % 2) over Fisher-Yates-shuffled sets
 * guarantees 0 conflicts across all 8 surrounding neighbors mathematically.
 * For 2 or 3 sets, cardinal (up/down/left/right) neighbors are avoided strictly first.
 */
function pickConflictFreeSet({ row, col, availableSets, shuffledSets, neighborSeats, coordSeatMap = null }) {
  if (!Array.isArray(shuffledSets) || shuffledSets.length === 0) return "";

  if (shuffledSets.length >= 4) {
    const slot = ((row - 1) % 2) * 2 + ((col - 1) % 2);
    const candidate = shuffledSets[slot % shuffledSets.length];
    const hasConflict = neighborSeats.some((n) => n.assignedSet === candidate);
    if (!hasConflict) return candidate;
  }

  const neighborSetCounts = new Map();
  for (const n of neighborSeats) {
    if (n.assignedSet) {
      neighborSetCounts.set(n.assignedSet, (neighborSetCounts.get(n.assignedSet) || 0) + 1);
    }
  }

  const nonConflicting = shuffledSets.filter((s) => !neighborSetCounts.has(s));
  if (nonConflicting.length > 0) {
    return nonConflicting[(row + col) % nonConflicting.length];
  }

  // Strictly avoid cardinal (up/down/left/right) neighbor collisions before diagonal fallback
  const cardinalSetCounts = new Map();
  if (coordSeatMap) {
    for (const [dr, dc] of CARDINAL_OFFSETS) {
      const cn = coordSeatMap.get(`${row + dr}:${col + dc}`);
      if (cn && !cn.blocked && cn.studentEmail && cn.assignedSet) {
        cardinalSetCounts.set(cn.assignedSet, (cardinalSetCounts.get(cn.assignedSet) || 0) + 1);
      }
    }
  }

  let bestSet = shuffledSets[(row + col) % shuffledSets.length];
  let bestScore = Infinity;
  for (let i = 0; i < shuffledSets.length; i++) {
    const s = shuffledSets[i];
    const cardinalCnt = cardinalSetCounts.get(s) || 0;
    const totalCnt = neighborSetCounts.get(s) || 0;
    const score = cardinalCnt * 100 + totalCnt;
    if (score < bestScore) {
      bestScore = score;
      bestSet = s;
    }
  }
  return bestSet;
}

/**
 * Audits all surrounding pairs in a classroom grid and returns deduplicated conflict records.
 */
function auditSeatingConflicts(seats, rows, columns, neighborMode = "8-way", examType = "cbt") {
  const byCoord = new Map();
  for (const s of seats) {
    byCoord.set(`${s.row}:${s.col}`, s);
  }

  const offsets = getNeighborOffsets(neighborMode);
  const seenPairs = new Set();
  const conflicts = [];

  for (const seat of seats) {
    if (seat.blocked || !seat.studentEmail) continue;

    for (const [dr, dc] of offsets) {
      const nr = seat.row + dr;
      const nc = seat.col + dc;
      if (nr < 1 || nr > rows || nc < 1 || nc > columns) continue;

      const neighbor = byCoord.get(`${nr}:${nc}`);
      if (!neighbor || neighbor.blocked || !neighbor.studentEmail) continue;

      const pairKey = [seat.seatLabel, neighbor.seatLabel].sort().join("<->");
      if (seenPairs.has(pairKey)) continue;

      let reason = "";
      if (examType === "notepad") {
        if (seat.assignedSet && neighbor.assignedSet && seat.assignedSet === neighbor.assignedSet) {
          reason = `Adjacent seats (${seat.seatLabel} & ${neighbor.seatLabel}) share the same Set (${seat.assignedSet}).`;
        }
      } else {
        if (seat.assignedSet && neighbor.assignedSet && seat.assignedSet === neighbor.assignedSet) {
          reason = `Adjacent seats (${seat.seatLabel} & ${neighbor.seatLabel}) share the same Set (${seat.assignedSet}).`;
        } else {
          const myFirst = Array.isArray(seat.questionOrder) && seat.questionOrder.length > 0 ? seat.questionOrder[0] : null;
          const nFirst = Array.isArray(neighbor.questionOrder) && neighbor.questionOrder.length > 0 ? neighbor.questionOrder[0] : null;
          const myIds = Array.isArray(seat.assignedQuestionIds) ? seat.assignedQuestionIds.join(",") : "";
          const nIds = Array.isArray(neighbor.assignedQuestionIds) ? neighbor.assignedQuestionIds.join(",") : "";

          if (myIds && nIds && myIds === nIds && myFirst === nFirst) {
            reason = `Adjacent seats (${seat.seatLabel} & ${neighbor.seatLabel}) share identical question sequence.`;
          } else if (myFirst !== null && nFirst !== null && myFirst === nFirst && (seat.questionOrder?.length || 0) > 1) {
            reason = `Adjacent seats (${seat.seatLabel} & ${neighbor.seatLabel}) start with the same question (#${myFirst + 1}).`;
          }
        }
      }

      if (reason) {
        seenPairs.add(pairKey);
        conflicts.push({
          row: seat.row,
          col: seat.col,
          neighborRow: neighbor.row,
          neighborCol: neighbor.col,
          reason,
        });
      }
    }
  }

  return conflicts;
}

/**
 * Generates an R x C classroom grid, seats students (with Fisher-Yates / Register ID / Snake),
 * and allocates custom sets & O(n) Fisher-Yates question permutations.
 */
function generateSeatingPlanPayload({
  examCode,
  examTitle = "",
  examType = "cbt",
  roomName = "Hall A",
  rows = 5,
  columns = 6,
  neighborMode = "8-way",
  seatingOrderMode = "fisher_yates",
  blockedSeats = [],
  students = [],
  availableSets = [],
  customSetCount = 0,
  customSetLabels = [],
  headCount = 0,
  customQuestionsPerStudent = 0,
  questionCount = 0,
  codingDrawCount = 0,
  questionPoolIds = [],
  shuffleSeed = null,
}) {
  const cleanCode = String(examCode || "").trim().toUpperCase();
  const safeRows = Math.max(1, Math.min(40, Number(rows) || 5));
  const safeCols = Math.max(1, Math.min(40, Number(columns) || 6));
  const baseSeed = shuffleSeed ? String(shuffleSeed).trim() : `${cleanCode}_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;

  const blockedSet = new Set(
    (Array.isArray(blockedSeats) ? blockedSeats : []).map((b) => `${Number(b.row)}:${Number(b.col)}`)
  );

  // Build ordered list of desk coordinates
  const rawCoords = [];
  for (let r = 1; r <= safeRows; r++) {
    const colsForRow =
      seatingOrderMode === "snake" && r % 2 === 0
        ? Array.from({ length: safeCols }, (_, idx) => safeCols - idx)
        : Array.from({ length: safeCols }, (_, idx) => idx + 1);
    for (const c of colsForRow) {
      if (!blockedSet.has(`${r}:${c}`)) {
        rawCoords.push({ row: r, col: c });
      }
    }
  }

  // Deduplicate incoming students by email and honor optional headCount cap
  const uniqueStudents = [];
  const seenEmails = new Set();
  for (const st of Array.isArray(students) ? students : []) {
    const em = String(st?.email || st?.studentEmail || "").trim().toLowerCase();
    if (!em || seenEmails.has(em)) continue;
    seenEmails.add(em);
    uniqueStudents.push({
      studentEmail: em,
      studentName: String(st?.name || st?.studentName || em.split("@")[0]).trim(),
      registerId: String(st?.registerId || st?.rollNumber || "").trim().toUpperCase(),
    });
  }

  const normalizedHeadCount = Number(headCount || 0) > 0 ? Math.floor(Number(headCount)) : 0;
  const cappedStudents =
    normalizedHeadCount > 0 && uniqueStudents.length > normalizedHeadCount
      ? uniqueStudents.slice(0, normalizedHeadCount)
      : uniqueStudents;

  let orderedStudents = [...cappedStudents];
  if (seatingOrderMode === "fisher_yates") {
    orderedStudents = fisherYatesShuffle(orderedStudents, `${baseSeed}_students`);
  } else {
    orderedStudents.sort((a, b) => (a.registerId || a.studentEmail).localeCompare(b.registerId || b.studentEmail));
  }

  const effectiveSets = buildCustomSetList({ availableSets, customSetCount, customSetLabels });
  const shuffledSets = fisherYatesShuffle(effectiveSets, `${baseSeed}_sets`);
  const effectivePoolSize = questionPoolIds.length > 0 ? questionPoolIds.length : Number(questionCount || 0);

  const rawCustomQCount = Number(customQuestionsPerStudent || 0);
  const requestedDraw = rawCustomQCount > 0 ? rawCustomQCount : Number(codingDrawCount || 0);
  const drawLimit =
    requestedDraw > 0 && requestedDraw < effectivePoolSize
      ? requestedDraw
      : effectivePoolSize;

  // Build reusable set-level base question order & NotePad source set mapping
  const baseSourceSets = Array.isArray(availableSets) && availableSets.length > 0 ? availableSets : ["Set A", "Set B", "Set C", "Set D"];
  const baseIndices = Array.from({ length: Math.max(0, effectivePoolSize) }, (_, i) => i);
  const setMappings = effectiveSets.map((setName, idx) => {
    const orderFull = baseIndices.length > 0 ? fisherYatesShuffle(baseIndices, `${baseSeed}_set_${setName}_${idx}`) : [];
    const order = drawLimit < orderFull.length ? orderFull.slice(0, drawLimit) : orderFull;
    const assignedIds =
      Array.isArray(questionPoolIds) && questionPoolIds.length === effectivePoolSize
        ? order.map((qIdx) => String(questionPoolIds[qIdx]))
        : [];
    const exactMatch = baseSourceSets.find((bs) => bs.toLowerCase() === setName.toLowerCase());
    return {
      setName,
      sourceSetName: exactMatch || baseSourceSets[idx % baseSourceSets.length] || "",
      questionOrder: order,
      assignedQuestionIds: assignedIds,
    };
  });

  const coordSeatMap = new Map();
  const offsets = getNeighborOffsets(neighborMode);

  for (let r = 1; r <= safeRows; r++) {
    for (let c = 1; c <= safeCols; c++) {
      const label = formatSeatLabel(r, c);
      if (blockedSet.has(`${r}:${c}`)) {
        coordSeatMap.set(`${r}:${c}`, {
          row: r,
          col: c,
          seatLabel: label,
          blocked: true,
          studentEmail: "",
          studentName: "",
          registerId: "",
          assignedSet: "",
          assignedQuestionIds: [],
          questionOrder: [],
          seatSeed: "",
        });
      }
    }
  }

  // Spread students across the ENTIRE classroom when fewer students than desks exist
  const chosenSpreadDesks =
    orderedStudents.length < rawCoords.length
      ? pickSpreadDesks(rawCoords, [], orderedStudents.length, `${baseSeed}_spread`)
      : rawCoords.slice(0, orderedStudents.length);

  const occupantByCoord = new Map();
  for (let i = 0; i < orderedStudents.length && i < chosenSpreadDesks.length; i++) {
    const dc = chosenSpreadDesks[i];
    occupantByCoord.set(`${dc.row}:${dc.col}`, orderedStudents[i]);
  }

  for (const coord of rawCoords) {
    const { row, col } = coord;
    const label = formatSeatLabel(row, col);
    const occupant = occupantByCoord.get(`${row}:${col}`) || null;
    const seatSeed = `${baseSeed}_r${row}_c${col}`;

    if (!occupant) {
      coordSeatMap.set(`${row}:${col}`, {
        row,
        col,
        seatLabel: label,
        blocked: false,
        studentEmail: "",
        studentName: "",
        registerId: "",
        assignedSet: "",
        assignedQuestionIds: [],
        questionOrder: [],
        seatSeed,
      });
      continue;
    }

    const neighborSeats = [];
    for (const [dr, dc] of offsets) {
      const nb = coordSeatMap.get(`${row + dr}:${col + dc}`);
      if (nb && !nb.blocked && nb.studentEmail) {
        neighborSeats.push(nb);
      }
    }

    const assignedSet = pickConflictFreeSet({
      row,
      col,
      availableSets: effectiveSets,
      shuffledSets,
      neighborSeats,
      coordSeatMap,
    });

    const { questionOrder, assignedQuestionIds } = buildSeatQuestionOrder(
      effectivePoolSize,
      neighborSeats,
      `${seatSeed}_${assignedSet}`,
      questionPoolIds
    );

    const slicedOrder = drawLimit < questionOrder.length ? questionOrder.slice(0, drawLimit) : questionOrder;
    const slicedIds = drawLimit < assignedQuestionIds.length ? assignedQuestionIds.slice(0, drawLimit) : assignedQuestionIds;

    coordSeatMap.set(`${row}:${col}`, {
      row,
      col,
      seatLabel: label,
      blocked: false,
      studentEmail: occupant.studentEmail,
      studentName: occupant.studentName,
      registerId: occupant.registerId,
      assignedSet,
      assignedQuestionIds: slicedIds,
      questionOrder: slicedOrder,
      seatSeed,
    });
  }

  const seats = [];
  for (let r = 1; r <= safeRows; r++) {
    for (let c = 1; c <= safeCols; c++) {
      seats.push(coordSeatMap.get(`${r}:${c}`));
    }
  }

  const conflicts = auditSeatingConflicts(seats, safeRows, safeCols, neighborMode, examType);

  return {
    examCode: cleanCode,
    examTitle,
    examType,
    roomName: String(roomName || "Hall A").trim(),
    rows: safeRows,
    columns: safeCols,
    neighborMode,
    seatingOrderMode,
    headCount: normalizedHeadCount,
    customSetCount: effectiveSets.length,
    customSetLabels: effectiveSets,
    customQuestionsPerStudent: rawCustomQCount,
    shuffleSeed: shuffleSeed ? String(shuffleSeed).trim() : "",
    setMappings,
    blockedSeats: Array.from(blockedSet).map((k) => {
      const [r, c] = k.split(":").map(Number);
      return { row: r, col: c };
    }),
    seats,
    totalDesks: rawCoords.length,
    occupiedCount: chosenSpreadDesks.length,
    conflictCount: conflicts.length,
    conflicts,
  };
}

async function findStudentSeat(examCode, email, registerId = "") {
  const cleanCode = String(examCode || "").trim().toUpperCase();
  const cleanEmail = String(email || "").trim().toLowerCase();
  const cleanReg = String(registerId || "").trim().toUpperCase();
  if (!cleanCode || (!cleanEmail && !cleanReg)) return null;

  const plans = await ExamSeatingPlan.find({
    examCode: cleanCode,
    status: { $ne: "draft" },
  })
    .sort({ savedAt: -1, updatedAt: -1 })
    .lean();

  for (const plan of plans) {
    const matched = (plan.seats || []).find(
      (s) =>
        !s.blocked &&
        ((cleanEmail && s.studentEmail === cleanEmail) || (cleanReg && s.registerId === cleanReg))
    );
    if (matched) {
      const setMapping = (plan.setMappings || []).find(
        (m) => String(m.setName || "").toLowerCase() === String(matched.assignedSet || "").toLowerCase()
      );
      return {
        planId: plan._id,
        roomName: plan.roomName,
        rows: plan.rows,
        columns: plan.columns,
        examType: plan.examType,
        sourceSetName: setMapping?.sourceSetName || "",
        customQuestionsPerStudent: Number(plan.customQuestionsPerStudent || 0),
        ...matched,
      };
    }
  }
  return null;
}

module.exports = {
  createSeededRng,
  fisherYatesShuffle,
  pickSpreadDesks,
  formatSeatLabel,
  buildCustomSetList,
  auditSeatingConflicts,
  generateSeatingPlanPayload,
  findStudentSeat,
};
