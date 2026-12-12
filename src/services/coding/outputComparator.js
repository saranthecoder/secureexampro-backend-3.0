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

  // "standard" or "case_insensitive"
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

  // Never match empty actual output with non-empty expected output
  if (normActual.length === 0 && normExpected.length > 0) {
    return false;
  }

  return normActual === normExpected;
}

module.exports = {
  normalizeOutput,
  compareOutputs,
};
