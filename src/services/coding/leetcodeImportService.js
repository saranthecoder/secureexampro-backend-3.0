const AppError = require("../../utils/AppError");

const LEETCODE_URL_REGEX = /^https?:\/\/(?:www\.)?leetcode\.com\/problems\/([a-z0-9-]+)(?:\/.*)?$/i;

function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&le;/g, "<=")
    .replace(/&ge;/g, ">=")
    .replace(/&times;/g, "*")
    .replace(/&minus;/g, "-");
}

function htmlToPlainText(html) {
  return decodeHtmlEntities(
    String(html || "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>/gi, "\n\n")
      .replace(/<\/li>/gi, "\n")
      .replace(/<li>/gi, "• ")
      .replace(/<\/pre>/gi, "\n")
      .replace(/<[^>]+>/g, "")
  )
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function normalizeImageSrc(src) {
  const cleaned = String(src || "").trim();
  if (!cleaned) return "";
  if (cleaned.startsWith("/uploads/")) return `https://assets.leetcode.com${cleaned}`;
  if (cleaned.startsWith("//")) return `https:${cleaned}`;
  if (/^https?:\/\//i.test(cleaned)) return cleaned;
  return "";
}

function sanitizeLeetCodeHtml(rawHtml) {
  if (!rawHtml) return "";
  let html = String(rawHtml)
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1="#"');

  // Normalize image tags and resolve LeetCode asset paths
  html = html.replace(/<img\b([^>]*)>/gi, (_, attrs) => {
    const srcMatch = attrs.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const altMatch = attrs.match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const src = normalizeImageSrc(srcMatch?.[1] ?? srcMatch?.[2] ?? "");
    if (!src) return "";
    const rawAlt = altMatch?.[1] ?? altMatch?.[2] ?? "";
    const alt = String(rawAlt || "Diagram").replace(/"/g, "&quot;");
    return `<img src="${src}" alt="${alt}" loading="lazy" />`;
  });

  return html.trim();
}

function normalizeScalarLeetCodeOutput(rawOutput) {
  const cleaned = String(rawOutput || "").trim();
  // Remove outer quotes only if scalar string output like "\"bab\"" -> "bab" (arrays remain "[0,1]")
  if (cleaned.startsWith('"') && cleaned.endsWith('"') && cleaned.length >= 2) {
    return cleaned.slice(1, -1);
  }
  return cleaned;
}

function normalizeLeetCodeValueToJavaStdin(rawInput) {
  const cleaned = String(rawInput || "").trim();
  if (!cleaned) return "";
  const assignments = cleaned.match(/[A-Za-z_]\w*\s*=\s*(?:\[[^\]]*\]|"[^"]*"|[^\s,]+)/g);
  if (!assignments || assignments.length === 0) {
    return cleaned;
  }
  const lines = [];
  for (const part of assignments) {
    const eqIdx = part.indexOf("=");
    const val = part.slice(eqIdx + 1).trim();
    if (val.startsWith("[") && val.endsWith("]")) {
      const inner = val.slice(1, -1).trim();
      const items = inner ? inner.split(",").map((s) => s.trim().replace(/^"|"$/g, "")) : [];
      lines.push(String(items.length));
      if (items.length > 0) lines.push(items.join(" "));
    } else {
      lines.push(val.replace(/^"|"$/g, ""));
    }
  }
  return lines.join("\n");
}

function normalizeLeetCodeOutputToJavaStdout(rawOutput) {
  const cleaned = String(rawOutput || "").trim();
  if (cleaned.startsWith("[") && cleaned.endsWith("]")) {
    const inner = cleaned.slice(1, -1).trim();
    const items = inner ? inner.split(",").map((s) => s.trim().replace(/^"|"$/g, "")) : [];
    return items.join(" ");
  }
  return cleaned.replace(/^"|"$/g, "");
}

function parseLeetCodeContent(html, { exampleTestcaseList = [], useLeetCodeDriver = false } = {}) {
  const sanitizedFullHtml = sanitizeLeetCodeHtml(html);

  // Split sanitized HTML into description section (before Example 1) and example/constraint sections
  const exStartMatch = sanitizedFullHtml.match(/<p[^>]*>\s*(?:<strong[^>]*>)?\s*Example\s*1\s*:/i);
  const constrHtmlMatch = sanitizedFullHtml.match(/<p[^>]*>\s*(?:<strong[^>]*>)?\s*Constraints\s*:/i);

  let descriptionHtml = sanitizedFullHtml;
  if (exStartMatch && exStartMatch.index !== undefined) {
    descriptionHtml = sanitizedFullHtml.slice(0, exStartMatch.index).trim();
  } else if (constrHtmlMatch && constrHtmlMatch.index !== undefined) {
    descriptionHtml = sanitizedFullHtml.slice(0, constrHtmlMatch.index).trim();
  }

  // Extract per-example HTML chunks so diagram <img> tags stay paired with Example 1, Example 2, ...
  const exampleHtmlBlocks = [];
  const exHeaderRegex = /<p[^>]*>\s*(?:<strong[^>]*>)?\s*Example\s*\d+\s*:[\s\S]*?(?=<p[^>]*>\s*(?:<strong[^>]*>)?\s*(?:Example\s*\d+\s*:|Constraints\s*:|Follow[- ]up)|$)/gi;
  let m;
  while ((m = exHeaderRegex.exec(sanitizedFullHtml)) !== null) {
    exampleHtmlBlocks.push(m[0]);
  }

  const plain = htmlToPlainText(html);
  const exampleSplitIdx = plain.search(/\nExample\s*1\s*:/i);
  const constraintsIdx = plain.search(/\nConstraints\s*:/i);

  const description = (
    exampleSplitIdx >= 0
      ? plain.slice(0, exampleSplitIdx)
      : constraintsIdx >= 0
      ? plain.slice(0, constraintsIdx)
      : plain
  ).trim();

  const constraints =
    constraintsIdx >= 0
      ? plain
          .slice(constraintsIdx)
          .replace(/^Constraints\s*:/i, "")
          .trim()
      : "";

  const examples = [];
  const sampleTestCases = [];
  const exampleBlocks = plain.match(/Example\s*\d+\s*:[\s\S]*?(?=\nExample\s*\d+\s*:|\nConstraints\s*:|$)/gi) || [];

  exampleBlocks.forEach((block, idx) => {
    const inputMatch = block.match(/Input:\s*([^\n]+(?:\n(?!Output:)[^\n]+)*)/i);
    const outputMatch = block.match(/Output:\s*([^\n]+)/i);
    const explMatch = block.match(/Explanation:\s*([^\n]+(?:\n(?!Example|Constraints)[^\n]+)*)/i);

    const rawIn = inputMatch ? inputMatch[1].trim() : "";
    const rawOut = outputMatch ? outputMatch[1].trim() : "";
    const expl = explMatch ? explMatch[1].trim() : "";

    const htmlBlock = exampleHtmlBlocks[idx] || "";
    const imgMatch = htmlBlock.match(/<img[^>]+src="([^"]+)"/i);
    const imageUrl = imgMatch ? normalizeImageSrc(imgMatch[1]) : "";

    if (rawIn || rawOut) {
      examples.push({ input: rawIn, output: rawOut, explanation: expl, imageUrl });

      if (useLeetCodeDriver) {
        const lcInput = exampleTestcaseList[idx] !== undefined ? String(exampleTestcaseList[idx]) : rawIn;
        const lcOutput = normalizeScalarLeetCodeOutput(rawOut);
        if (lcOutput) {
          sampleTestCases.push({
            input: lcInput,
            expectedOutput: lcOutput,
            explanation: expl || `LeetCode Example ${idx + 1}`,
            visibility: "sample",
            weightage: 10,
          });
        }
      } else {
        const javaIn = normalizeLeetCodeValueToJavaStdin(rawIn);
        const javaOut = normalizeLeetCodeOutputToJavaStdout(rawOut);
        if (javaOut) {
          sampleTestCases.push({
            input: javaIn,
            expectedOutput: javaOut,
            explanation: expl || "Imported public example (converted to Java stdin/stdout format)",
            visibility: "sample",
            weightage: 10,
          });
        }
      }
    }
  });

  return { description, descriptionHtml, constraints, examples, sampleTestCases };
}

class LeetCodeImportService {
  extractSlug(url) {
    const match = String(url || "").trim().match(LEETCODE_URL_REGEX);
    if (!match) {
      throw new AppError(
        "Invalid LeetCode problem URL. Expected format: https://leetcode.com/problems/<problem-slug>/",
        400
      );
    }
    return match[1].toLowerCase();
  }

  async importFromUrl(url) {
    const slug = this.extractSlug(url);

    let resp;
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 10000);
      resp = await fetch("https://leetcode.com/graphql", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          Referer: "https://leetcode.com",
        },
        body: JSON.stringify({
          query: `
            query questionData($titleSlug: String!) {
              question(titleSlug: $titleSlug) {
                questionId
                title
                titleSlug
                difficulty
                isPaidOnly
                content
                topicTags { name }
                codeSnippets { lang langSlug code }
                metaData
                exampleTestcaseList
              }
            }
          `,
          variables: { titleSlug: slug },
        }),
      });
      clearTimeout(timeoutId);
    } catch (err) {
      throw new AppError(
        `Unable to reach LeetCode public API (${err.message}). Please use manual question creation as fallback.`,
        502
      );
    }

    if (!resp.ok) {
      throw new AppError(
        `LeetCode public API returned HTTP ${resp.status}. Please enter the question manually.`,
        502
      );
    }

    let payload;
    try {
      payload = await resp.json();
    } catch {
      throw new AppError(
        "LeetCode returned a non-JSON response (possibly rate-limited). Please use manual question creation.",
        502
      );
    }

    const q = payload?.data?.question;
    if (!q) {
      throw new AppError(`LeetCode problem '${slug}' was not found.`, 404);
    }
    if (q.isPaidOnly) {
      throw new AppError(
        `LeetCode problem '${q.title}' is subscription-only. Private/paid content cannot be imported; please create it manually.`,
        403
      );
    }

    const javaSnippetObj = Array.isArray(q.codeSnippets)
      ? q.codeSnippets.find((s) => s.langSlug === "java")
      : null;
    const javaTemplate = javaSnippetObj?.code ? String(javaSnippetObj.code) : "";

    let parsedMeta = null;
    try {
      if (q.metaData) {
        const rawMeta = JSON.parse(q.metaData);
        if (rawMeta?.name) {
          parsedMeta = {
            methodName: String(rawMeta.name),
            params: Array.isArray(rawMeta.params)
              ? rawMeta.params.map((p) => ({ name: String(p.name || ""), type: String(p.type || "") }))
              : [],
            returnType: String(rawMeta.return?.type || "void"),
          };
        }
      }
    } catch {}

    const hasLeetCodeJava = Boolean(
      javaTemplate &&
        (/\bclass\s+Solution\b/.test(javaTemplate) ||
          /\bclass\s+[A-Za-z_]\w*\b/.test(javaTemplate)) &&
        !/\bpublic\s+static\s+void\s+main\s*\(/.test(javaTemplate)
    );
    const parsed = parseLeetCodeContent(q.content || "", {
      exampleTestcaseList: Array.isArray(q.exampleTestcaseList) ? q.exampleTestcaseList : [],
      useLeetCodeDriver: hasLeetCodeJava,
    });
    const topicTags = Array.isArray(q.topicTags) ? q.topicTags.map((t) => t.name).filter(Boolean) : [];

    return {
      sourceUrl: `https://leetcode.com/problems/${q.titleSlug}/`,
      title: q.title,
      difficulty: ["Easy", "Medium", "Hard"].includes(q.difficulty) ? q.difficulty : "Medium",
      topicTags,
      problemStatement: parsed.description || htmlToPlainText(q.content || ""),
      problemHtml: parsed.descriptionHtml || "",
      inputFormat: hasLeetCodeJava
        ? `Implement ${parsedMeta?.methodName ? `\`${parsedMeta.methodName}\` inside ` : ""}the provided Java template (LeetCode format).`
        : "Standard input (stdin) formatted for Java Scanner/BufferedReader.",
      outputFormat: hasLeetCodeJava
        ? "Return the expected Java type directly from the Solution method."
        : "Standard output (stdout) matching expected output.",
      constraints: parsed.constraints,
      examples: parsed.examples,
      sampleTestCases: parsed.sampleTestCases,
      ...(javaTemplate ? { starterTemplates: { java: javaTemplate } } : {}),
      leetcodeMeta: parsedMeta,
      timeLimitMs: 2000,
      memoryLimitMb: 256,
      maxMarks: 100,
      reviewNote: hasLeetCodeJava
        ? "Imported LeetCode problem description, diagram images, Java Solution template, and runnable sample test cases."
        : "Public metadata imported from LeetCode. Review test cases and add hidden test cases before saving.",
    };
  }
}

module.exports = new LeetCodeImportService();
