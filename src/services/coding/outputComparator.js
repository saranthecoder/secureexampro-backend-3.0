function normalizeBracketSpacing(text) {
  // Collapse whitespace right after '[' or ',', and right before ']' inside array/matrix outputs
  // without altering normal prose strings.
  const trimmed = String(text || "").trim();
  if (!(trimmed.startsWith("[") && trimmed.endsWith("]"))) {
    return text;
  }
  let out = "";
  let inQuote = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"' && (i === 0 || text[i - 1] !== "\\")) {
      inQuote = !inQuote;
      out += c;
      continue;
    }
    if (!inQuote) {
      if (c === " " || c === "\t") {
        const prev = out[out.length - 1] || "";
        const next = text[i + 1] || "";
        if (prev === "," || prev === "[" || next === "]" || next === ",") {
          continue;
        }
      }
    }
    out += c;
  }
  return out;
}

function tryNumericEqual(a, b) {
  if (!/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(a) || !/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(b)) {
    return false;
  }
  const na = Number(a);
  const nb = Number(b);
  if (!Number.isFinite(na) || !Number.isFinite(nb)) return false;
  // Exact for integers; 1e-5 tolerance for floating-point LeetCode outputs (e.g., 2.0 vs 2.00000)
  if (!a.includes(".") && !b.includes(".") && !a.toLowerCase().includes("e") && !b.toLowerCase().includes("e")) {
    return a === b;
  }
  return Math.abs(na - nb) <= 1e-5;
}

function normalizeOutput(raw, config = {}) {
  const {
    mode = "standard",
    ignoreTrailingSpaces = true,
    ignoreTrailingNewlines = true,
    normalizeCarriageReturn = true,
  } = config || {};

  let text = String(raw ?? "");

  if (normalizeCarriageReturn) {
    text = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  }

  if (mode === "strict") {
    return text;
  }

  if (mode === "ignore_whitespace") {
    return text.replace(/\s+/g, " ").trim();
  }

  let lines = text.split("\n");

  if (ignoreTrailingSpaces) {
    lines = lines.map((line) => line.replace(/[ \t]+$/g, ""));
  }

  if (ignoreTrailingNewlines) {
    while (lines.length > 0 && lines[lines.length - 1] === "") {
      lines.pop();
    }
  }

  let joined = lines.join("\n");
  if (mode === "case_insensitive") {
    joined = joined.toLowerCase();
  }
  return joined;
}

function parseBracketItems(rawArrayText) {
  const s = String(rawArrayText || "").trim();
  if (!(s.startsWith("[") && s.endsWith("]"))) return null;
  const inner = s.slice(1, -1).trim();
  if (!inner) return [];
  const items = [];
  let depth = 0;
  let inQuote = false;
  let cur = "";
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === '"' && (i === 0 || inner[i - 1] !== "\\")) {
      inQuote = !inQuote;
      cur += c;
    } else if (!inQuote) {
      if (c === "[" || c === "{" || c === "(") {
        depth++;
        cur += c;
      } else if (c === "]" || c === "}" || c === ")") {
        depth--;
        cur += c;
      } else if (c === "," && depth === 0) {
        items.push(cur.trim());
        cur = "";
      } else {
        cur += c;
      }
    } else {
      cur += c;
    }
  }
  if (cur.trim()) items.push(cur.trim());
  return items;
}

function tryInplaceLeetCodeMatch(normActual, normExpected, config = {}, meta = {}) {
  const m = String(normExpected || "")
    .trim()
    .match(/^(-?\d+)\s*,\s*[A-Za-z_]\w*\s*=\s*(\[[\s\S]*\])$/);
  if (!m) return null;

  const expectedK = Number(m[1]);
  if (!Number.isInteger(expectedK) || expectedK < 0) return false;
  if (!tryNumericEqual(String(normActual || "").trim(), String(expectedK))) {
    return false;
  }

  if (!meta?.inplaceParam0) {
    return false;
  }

  const expectedItems = parseBracketItems(m[2]);
  const actualItems = parseBracketItems(meta.inplaceParam0);
  if (!expectedItems || !actualItems || actualItems.length < expectedK) {
    return false;
  }

  const nonWildcardExpected = expectedItems.filter((tok) => tok !== "_");
  const expectedPrefix =
    nonWildcardExpected.length >= expectedK
      ? nonWildcardExpected.slice(0, expectedK)
      : expectedItems.slice(0, expectedK);
  const actualPrefix = actualItems.slice(0, expectedK);
  if (actualPrefix.length !== expectedPrefix.length) {
    return false;
  }

  const normalizeTok = (t) => normalizeBracketSpacing(String(t || "").trim());
  const expNorm = expectedPrefix.map(normalizeTok);
  const actNorm = actualPrefix.map(normalizeTok);

  if (meta?.methodName === "removeElement" || config?.unorderedInplacePrefix) {
    expNorm.sort();
    actNorm.sort();
  }

  return expNorm.every((val, idx) => val === actNorm[idx]);
}

function compareOutputs(actual, expected, config = {}, meta = {}) {
  const normActual = normalizeOutput(actual, config);
  const normExpected = normalizeOutput(expected, config);

  if (normActual.length === 0 && normExpected.length > 0) {
    return false;
  }

  if (normActual === normExpected) {
    return true;
  }

  if (config?.mode === "strict") {
    return false;
  }

  const trimmedA = normActual.trim();
  const trimmedE = normExpected.trim();

  if (tryNumericEqual(trimmedA, trimmedE)) {
    return true;
  }

  if (normalizeBracketSpacing(trimmedA) === normalizeBracketSpacing(trimmedE)) {
    return true;
  }

  const inplaceMatch = tryInplaceLeetCodeMatch(trimmedA, trimmedE, config, meta);
  if (inplaceMatch !== null) {
    return inplaceMatch;
  }

  return false;
}

module.exports = {
  normalizeOutput,
  compareOutputs,
};
