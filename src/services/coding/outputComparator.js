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

function compareOutputs(actual, expected, config = {}) {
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

  return false;
}

module.exports = {
  normalizeOutput,
  compareOutputs,
};
