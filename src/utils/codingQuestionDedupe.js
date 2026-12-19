const crypto = require("crypto");

function normalizeQuestionTitle(title) {
  return String(title || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function normalizeStatementSignature(statement) {
  const clean = String(statement || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length >= 40 ? clean.slice(0, 180) : "";
}

/**
 * Returns canonical uniqueness keys for a coding question so duplicate copies
 * imported or created under different Mongo ObjectIds are treated as the same problem.
 */
function getQuestionIdentityKey(question) {
  if (!question) return "";
  const titleKey = normalizeQuestionTitle(question.title);
  if (titleKey) return `title:${titleKey}`;
  const stmtKey = normalizeStatementSignature(question.problemStatement);
  if (stmtKey) return `stmt:${stmtKey}`;
  return question._id ? `id:${String(question._id)}` : "";
}

function isSameProblem(a, b) {
  if (!a || !b) return false;
  if (String(a._id) === String(b._id)) return true;
  const ta = normalizeQuestionTitle(a.title);
  const tb = normalizeQuestionTitle(b.title);
  if (ta && tb && ta === tb) return true;
  const sa = normalizeStatementSignature(a.problemStatement);
  const sb = normalizeStatementSignature(b.problemStatement);
  if (sa && sb && sa === sb) return true;
  return false;
}

/**
 * Deduplicates an ordered list of question documents, preserving first occurrence
 * per _id, normalized title, and problem statement signature.
 */
function dedupeUniqueQuestions(pool = []) {
  const seenIds = new Set();
  const seenTitles = new Set();
  const seenStatements = new Set();
  const out = [];

  for (const q of pool) {
    if (!q || !q._id) continue;
    const idStr = String(q._id);
    const titleKey = normalizeQuestionTitle(q.title);
    const stmtKey = normalizeStatementSignature(q.problemStatement);

    if (seenIds.has(idStr)) continue;
    if (titleKey && seenTitles.has(titleKey)) continue;
    if (stmtKey && seenStatements.has(stmtKey)) continue;

    seenIds.add(idStr);
    if (titleKey) seenTitles.add(titleKey);
    if (stmtKey) seenStatements.add(stmtKey);
    out.push(q);
  }

  return out;
}

/**
 * Fisher-Yates shuffle returning a new array.
 */
function secureShuffle(items = []) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Selects up to `count` strictly unique problems from `pool`.
 * Even if `pool` contains duplicate CodingQuestion records with different `_id`s
 * for the same problem, only one copy can ever be selected for a candidate.
 */
function selectUniqueRandomQuestions(pool = [], count = 0) {
  // Shuffle raw pool first so when duplicate variants exist, selection is unbiased,
  // then deduplicate by problem identity so every candidate sees strictly unique problems.
  const uniqueShuffled = dedupeUniqueQuestions(secureShuffle(pool));
  const limit = Number(count || 0);
  if (!Number.isFinite(limit) || limit <= 0 || limit >= uniqueShuffled.length) {
    return uniqueShuffled;
  }
  return uniqueShuffled.slice(0, limit);
}

/**
 * Repairs an attempt's assignedQuestionIds if duplicates exist in the assigned set
 * (either duplicate IDs or two separate question records with identical title/statement).
 * Preserves questions listed in `protectedIds` (e.g. already submitted/edited).
 */
function repairDuplicateAssignedQuestions(
  pool = [],
  assignedIds = [],
  targetCount = 0,
  protectedIds = new Set()
) {
  const poolMap = new Map(pool.map((q) => [String(q._id), q]));
  const desiredCount = Math.max(
    Number(targetCount || 0),
    Array.isArray(assignedIds) ? assignedIds.length : 0
  );

  // Order assigned items so protected questions come first and win deduplication
  const resolved = (assignedIds || [])
    .map((id) => poolMap.get(String(id)))
    .filter(Boolean);

  const orderedForKeep = [
    ...resolved.filter((q) => protectedIds.has(String(q._id))),
    ...resolved.filter((q) => !protectedIds.has(String(q._id))),
  ];

  const kept = dedupeUniqueQuestions(orderedForKeep);
  const hadDuplicates = kept.length < resolved.length;

  // Restore relative order among kept IDs from original assignedIds when unchanged
  const keptIdSet = new Set(kept.map((q) => String(q._id)));
  const orderedKept = [];
  const addedIds = new Set();
  for (const q of resolved) {
    const idStr = String(q._id);
    if (keptIdSet.has(idStr) && !addedIds.has(idStr)) {
      orderedKept.push(q);
      addedIds.add(idStr);
    }
  }

  if (orderedKept.length < desiredCount) {
    const excludedTitles = new Set(orderedKept.map((q) => normalizeQuestionTitle(q.title)).filter(Boolean));
    const excludedStmts = new Set(
      orderedKept.map((q) => normalizeStatementSignature(q.problemStatement)).filter(Boolean)
    );
    const remainingCandidates = secureShuffle(
      pool.filter((q) => {
        if (!q || !q._id) return false;
        const idStr = String(q._id);
        if (addedIds.has(idStr)) return false;
        const tk = normalizeQuestionTitle(q.title);
        if (tk && excludedTitles.has(tk)) return false;
        const sk = normalizeStatementSignature(q.problemStatement);
        if (sk && excludedStmts.has(sk)) return false;
        return true;
      })
    );

    for (const cand of dedupeUniqueQuestions(remainingCandidates)) {
      if (orderedKept.length >= desiredCount) break;
      orderedKept.push(cand);
      addedIds.add(String(cand._id));
    }
  }

  return {
    changed: hadDuplicates,
    questions: orderedKept,
    questionIds: orderedKept.map((q) => q._id),
  };
}

module.exports = {
  normalizeQuestionTitle,
  normalizeStatementSignature,
  getQuestionIdentityKey,
  isSameProblem,
  dedupeUniqueQuestions,
  selectUniqueRandomQuestions,
  repairDuplicateAssignedQuestions,
};
