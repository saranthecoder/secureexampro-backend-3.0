const DEFAULT_LEETCODE_IMPORTS = [
  "import java.util.*;",
  "import java.util.stream.*;",
  "import java.util.function.*;",
  "import java.util.regex.*;",
  "import java.util.concurrent.*;",
  "import java.util.concurrent.atomic.*;",
  "import java.math.*;",
  "import java.io.*;",
  "import java.text.*;",
];

function stripComments(code) {
  return String(code || "")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/.*$/gm, "");
}

function hasMainMethod(sourceCode) {
  const stripped = stripComments(sourceCode);
  return /\bpublic\s+static\s+void\s+main\s*\(/.test(stripped);
}

function needsLeetCodeDriver(sourceCode) {
  if (hasMainMethod(sourceCode)) return false;
  const stripped = stripComments(sourceCode);
  return /\bclass\s+Solution\b/.test(stripped) || /\bclass\s+[A-Za-z_]\w*\b/.test(stripped);
}

function extractClassBody(code, classNameRegex) {
  const match = code.match(classNameRegex);
  if (!match || match.index === undefined) return null;
  const openIdx = code.indexOf("{", match.index);
  if (openIdx < 0) return null;

  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = openIdx; i < code.length; i++) {
    const c = code[i];
    const prev = i > 0 ? code[i - 1] : "";
    if (c === "'" && !inDouble && prev !== "\\") {
      inSingle = !inSingle;
      continue;
    }
    if (c === '"' && !inSingle && prev !== "\\") {
      inDouble = !inDouble;
      continue;
    }
    if (inSingle || inDouble) continue;
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) {
        return code.slice(openIdx + 1, i);
      }
    }
  }
  return code.slice(openIdx + 1);
}

function splitTopLevelParams(rawParams) {
  const trimmed = String(rawParams || "").trim();
  if (!trimmed) return [];
  const parts = [];
  let angleDepth = 0;
  let bracketDepth = 0;
  let cur = "";
  for (let i = 0; i < trimmed.length; i++) {
    const c = trimmed[i];
    if (c === "<") angleDepth++;
    else if (c === ">" && angleDepth > 0) angleDepth--;
    else if (c === "[") bracketDepth++;
    else if (c === "]" && bracketDepth > 0) bracketDepth--;

    if (c === "," && angleDepth === 0 && bracketDepth === 0) {
      if (cur.trim()) parts.push(cur.trim());
      cur = "";
    } else {
      cur += c;
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function normalizeJavaType(rawType) {
  return String(rawType || "")
    .replace(/\bfinal\s+/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*([<>[\],])\s*/g, "$1")
    .replace(/([A-Za-z_>\[\]])\s+(\[\])/g, "$1$2")
    .trim();
}

function parseParamItem(rawParam, idx) {
  const cleaned = String(rawParam || "")
    .replace(/@[A-Za-z_]\w*(?:\([^)]*\))?\s*/g, "")
    .replace(/\bfinal\s+/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*([<>,])\s*/g, "$1")
    .replace(/\s*\[\s*\]/g, "[]")
    .trim();

  // Handle C-style array parameter like "int nums[]" or "int[] nums"
  let cArraySuffix = "";
  let core = cleaned;
  const cArrMatch = core.match(/(\[\s*\])$/);
  if (cArrMatch) {
    const beforeBrackets = core.slice(0, cArrMatch.index).trim();
    const lastSp = beforeBrackets.lastIndexOf(" ");
    if (lastSp > 0) {
      cArraySuffix = cArrMatch[1].replace(/\s+/g, "");
      core = beforeBrackets;
    }
  }

  const lastSpace = core.lastIndexOf(" ");
  if (lastSpace > 0) {
    const type = normalizeJavaType(core.slice(0, lastSpace) + cArraySuffix);
    const name = core.slice(lastSpace + 1).trim();
    return { type, name };
  }
  return { type: normalizeJavaType(core + cArraySuffix), name: `arg${idx}` };
}

function collectTopLevelSolutionMethods(solutionBody) {
  if (!solutionBody) return [];
  const methods = [];
  let depth = 0;
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let headerStart = 0;

  while (i < solutionBody.length) {
    const c = solutionBody[i];
    const prev = i > 0 ? solutionBody[i - 1] : "";
    if (c === "'" && !inDouble && prev !== "\\") {
      inSingle = !inSingle;
      i++;
      continue;
    }
    if (c === '"' && !inSingle && prev !== "\\") {
      inDouble = !inDouble;
      i++;
      continue;
    }
    if (inSingle || inDouble) {
      i++;
      continue;
    }

    if (depth === 0 && c === ";") {
      headerStart = i + 1;
      i++;
      continue;
    }

    if (c === "{") {
      if (depth === 0) {
        const header = solutionBody.slice(headerStart, i).replace(/\s+/g, " ").trim();
        // Match top-level method header (excludes constructors & class/init blocks)
        const m = header.match(
          /^(?:(?:@[A-Za-z_]\w*(?:\([^)]*\))?\s*|public\s+|protected\s+|private\s+|static\s+|final\s+|synchronized\s+)*)([\w<>\[\],.?]+(?:\s*<[\w<>\[\],\s.?]+>)?(?:\s*\[\])*)\s+([A-Za-z_]\w*)\s*\(([^)]*)\)(?:\s*throws\s+[\w.,\s]+)?$/
        );
        if (m && m[2] !== "Solution" && !/\bclass\b|\binterface\b|\benum\b/.test(header)) {
          const isPublic = /\bpublic\b/.test(header);
          const isStatic = /\bstatic\b/.test(header);
          const returnType = normalizeJavaType(m[1]);
          const methodName = m[2].trim();
          const params = splitTopLevelParams(m[3]).map(parseParamItem);
          methods.push({ methodName, returnType, params, isPublic, isStatic });
        }
      }
      depth++;
    } else if (c === "}") {
      depth = Math.max(0, depth - 1);
      if (depth === 0) headerStart = i + 1;
    }
    i++;
  }
  return methods;
}

function parseMethodSignature(sourceCode, leetcodeMeta = null) {
  const stripped = stripComments(sourceCode);
  const solBody = extractClassBody(stripped, /\bclass\s+Solution\b/);
  if (solBody) {
    const methods = collectTopLevelSolutionMethods(solBody);
    if (methods.length > 0) {
      if (leetcodeMeta?.methodName) {
        const exact = methods.find((m) => m.methodName === leetcodeMeta.methodName);
        if (exact) return exact;
      }
      const firstPublic = methods.find((m) => m.isPublic);
      return firstPublic || methods[0];
    }
  }

  if (leetcodeMeta?.methodName) {
    const mapMetaType = (t) => {
      const lower = String(t || "").trim();
      const map = {
        integer: "int",
        "integer[]": "int[]",
        "integer[][]": "int[][]",
        "list<integer>": "List<Integer>",
        "list<list<integer>>": "List<List<Integer>>",
        long: "long",
        "long[]": "long[]",
        "long[][]": "long[][]",
        double: "double",
        "double[]": "double[]",
        "double[][]": "double[][]",
        boolean: "boolean",
        "boolean[]": "boolean[]",
        character: "char",
        "character[]": "char[]",
        "character[][]": "char[][]",
        string: "String",
        "string[]": "String[]",
        "string[][]": "String[][]",
        "list<string>": "List<String>",
        "list<list<string>>": "List<List<String>>",
        treenode: "TreeNode",
        "treenode[]": "TreeNode[]",
        listnode: "ListNode",
        "listnode[]": "ListNode[]",
        node: "Node",
        void: "void",
      };
      return map[lower] || map[lower.toLowerCase()] || lower;
    };

    return {
      methodName: leetcodeMeta.methodName,
      returnType: mapMetaType(leetcodeMeta.returnType || "void"),
      params: (leetcodeMeta.params || []).map((p) => ({
        name: p.name,
        type: mapMetaType(p.type),
      })),
    };
  }

  return null;
}

function buildDeserializerExpr(javaType, rawExpr) {
  switch (javaType) {
    case "int":
      return `_LcCodec.toInt(${rawExpr})`;
    case "Integer":
      return `_LcCodec.toBoxedInt(${rawExpr})`;
    case "long":
      return `_LcCodec.toLong(${rawExpr})`;
    case "Long":
      return `_LcCodec.toBoxedLong(${rawExpr})`;
    case "double":
    case "float":
      return `_LcCodec.toDouble(${rawExpr})`;
    case "Double":
      return `_LcCodec.toBoxedDouble(${rawExpr})`;
    case "boolean":
      return `_LcCodec.toBool(${rawExpr})`;
    case "Boolean":
      return `_LcCodec.toBoxedBool(${rawExpr})`;
    case "char":
      return `_LcCodec.toChar(${rawExpr})`;
    case "Character":
      return `Character.valueOf(_LcCodec.toChar(${rawExpr}))`;
    case "String":
      return `_LcCodec.toStr(${rawExpr})`;
    case "int[]":
      return `_LcCodec.toIntArr(${rawExpr})`;
    case "Integer[]":
      return `_LcCodec.toIntegerArr(${rawExpr})`;
    case "long[]":
      return `_LcCodec.toLongArr(${rawExpr})`;
    case "double[]":
      return `_LcCodec.toDoubleArr(${rawExpr})`;
    case "boolean[]":
      return `_LcCodec.toBoolArr(${rawExpr})`;
    case "char[]":
      return `_LcCodec.toCharArr(${rawExpr})`;
    case "String[]":
      return `_LcCodec.toStrArr(${rawExpr})`;
    case "int[][]":
      return `_LcCodec.toIntMat(${rawExpr})`;
    case "long[][]":
      return `_LcCodec.toLongMat(${rawExpr})`;
    case "double[][]":
      return `_LcCodec.toDoubleMat(${rawExpr})`;
    case "boolean[][]":
      return `_LcCodec.toBoolMat(${rawExpr})`;
    case "char[][]":
      return `_LcCodec.toCharMat(${rawExpr})`;
    case "String[][]":
      return `_LcCodec.toStrMat(${rawExpr})`;
    case "List<Integer>":
      return `_LcCodec.toIntList(${rawExpr})`;
    case "List<Long>":
      return `_LcCodec.toLongList(${rawExpr})`;
    case "List<Double>":
      return `_LcCodec.toDoubleList(${rawExpr})`;
    case "List<Boolean>":
      return `_LcCodec.toBoolList(${rawExpr})`;
    case "List<Character>":
      return `_LcCodec.toCharList(${rawExpr})`;
    case "List<String>":
      return `_LcCodec.toStrList(${rawExpr})`;
    case "List<List<Integer>>":
      return `_LcCodec.toIntList2D(${rawExpr})`;
    case "List<List<Long>>":
      return `_LcCodec.toLongList2D(${rawExpr})`;
    case "List<List<String>>":
      return `_LcCodec.toStrList2D(${rawExpr})`;
    case "TreeNode":
      return `_LcCodec.toTreeNode(${rawExpr})`;
    case "TreeNode[]":
      return `_LcCodec.toTreeNodeArr(${rawExpr})`;
    case "ListNode":
      return `_LcCodec.toListNode(${rawExpr})`;
    case "ListNode[]":
      return `_LcCodec.toListNodeArr(${rawExpr})`;
    case "Node":
      return `_LcCodec.toNode(${rawExpr})`;
    default:
      return `_LcCodec.toStr(${rawExpr})`;
  }
}

function buildSerializerExpr(javaType, varName) {
  switch (javaType) {
    case "int":
    case "Integer":
    case "long":
    case "Long":
    case "double":
    case "Double":
    case "float":
    case "boolean":
    case "Boolean":
    case "char":
    case "Character":
      return `String.valueOf(${varName})`;
    case "String":
      return `(${varName} == null ? "null" : ${varName})`;
    case "int[]":
      return `_LcCodec.fmtIntArr(${varName})`;
    case "Integer[]":
      return `_LcCodec.fmtObjArr(${varName})`;
    case "long[]":
      return `_LcCodec.fmtLongArr(${varName})`;
    case "double[]":
      return `_LcCodec.fmtDoubleArr(${varName})`;
    case "boolean[]":
      return `_LcCodec.fmtBoolArr(${varName})`;
    case "char[]":
      return `_LcCodec.fmtCharArr(${varName})`;
    case "String[]":
      return `_LcCodec.fmtStrArr(${varName})`;
    case "int[][]":
      return `_LcCodec.fmtIntMat(${varName})`;
    case "long[][]":
      return `_LcCodec.fmtLongMat(${varName})`;
    case "double[][]":
      return `_LcCodec.fmtDoubleMat(${varName})`;
    case "boolean[][]":
      return `_LcCodec.fmtBoolMat(${varName})`;
    case "char[][]":
      return `_LcCodec.fmtCharMat(${varName})`;
    case "String[][]":
      return `_LcCodec.fmtStrMat(${varName})`;
    case "List<Integer>":
    case "List<Long>":
    case "List<Double>":
    case "List<Boolean>":
      return `_LcCodec.fmtNumList(${varName})`;
    case "List<Character>":
      return `_LcCodec.fmtCharList(${varName})`;
    case "List<String>":
      return `_LcCodec.fmtStrList(${varName})`;
    case "List<List<Integer>>":
    case "List<List<Long>>":
    case "List<List<Double>>":
      return `_LcCodec.fmtNumList2D(${varName})`;
    case "List<List<String>>":
      return `_LcCodec.fmtStrList2D(${varName})`;
    case "TreeNode":
      return `_LcCodec.fmtTreeNode(${varName})`;
    case "ListNode":
      return `_LcCodec.fmtListNode(${varName})`;
    case "Node":
      return `_LcCodec.fmtNode(${varName})`;
    default:
      return `_LcCodec.fmtDynamic(${varName})`;
  }
}

function extractPackageAndImports(sourceCode) {
  let pkgLine = "";
  const userImports = [];
  const bodyLines = [];
  const lines = String(sourceCode || "").split(/\r?\n/);
  let inBlockComment = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!inBlockComment && trimmed.startsWith("/*") && !trimmed.includes("*/")) {
      inBlockComment = true;
      bodyLines.push(line);
      continue;
    }
    if (inBlockComment) {
      if (trimmed.includes("*/")) inBlockComment = false;
      bodyLines.push(line);
      continue;
    }
    if (!pkgLine && /^package\s+[^;]+;\s*$/.test(trimmed)) {
      pkgLine = trimmed;
      continue;
    }
    if (/^import\s+(?:static\s+)?[^;]+;\s*$/.test(trimmed)) {
      userImports.push(trimmed);
      continue;
    }
    bodyLines.push(line);
  }

  const seen = new Set(userImports);
  const combinedImports = [...userImports];
  for (const defImp of DEFAULT_LEETCODE_IMPORTS) {
    if (!seen.has(defImp)) {
      seen.add(defImp);
      combinedImports.push(defImp);
    }
  }

  return {
    topHeader: `${pkgLine ? pkgLine + "\n" : ""}${combinedImports.join("\n")}\n`,
    body: bodyLines.join("\n"),
  };
}

function buildHelperClasses(stripped) {
  const usesTreeNode = /\bTreeNode\b/.test(stripped);
  const usesListNode = /\bListNode\b/.test(stripped);
  const usesNode = /\bNode\b/.test(stripped);
  const hasTreeClass = /\bclass\s+TreeNode\b/.test(stripped);
  const hasListClass = /\bclass\s+ListNode\b/.test(stripped);
  const hasNodeClass = /\bclass\s+Node\b/.test(stripped);

  const treeNodeHelper =
    usesTreeNode && !hasTreeClass
      ? `class TreeNode {
    int val;
    TreeNode left;
    TreeNode right;
    TreeNode() {}
    TreeNode(int val) { this.val = val; }
    TreeNode(int val, TreeNode left, TreeNode right) {
        this.val = val;
        this.left = left;
        this.right = right;
    }
}\n`
      : "";

  const listNodeHelper =
    usesListNode && !hasListClass
      ? `class ListNode {
    int val;
    ListNode next;
    ListNode() {}
    ListNode(int val) { this.val = val; }
    ListNode(int val, ListNode next) { this.val = val; this.next = next; }
}\n`
      : "";

  let nodeHelper = "";
  if (usesNode && !hasNodeClass) {
    const usesNeighbors = /\bneighbors\b/.test(stripped);
    const usesChildren = /\bchildren\b/.test(stripped);
    const usesRandom = /\brandom\b/.test(stripped);
    nodeHelper = `class Node {
    public int val;
    ${usesNeighbors ? "public List<Node> neighbors = new ArrayList<>();" : "public List<Node> neighbors = new ArrayList<>();"}
    ${usesChildren ? "public List<Node> children = new ArrayList<>();" : "public List<Node> children = new ArrayList<>();"}
    public Node left;
    public Node right;
    public Node next;
    public Node random;
    public Node() {}
    public Node(int _val) {
        this.val = _val;
        this.neighbors = new ArrayList<>();
        this.children = new ArrayList<>();
    }
    ${
      usesRandom
        ? `public Node(int _val, Node _next, Node _random) { this.val = _val; this.next = _next; this.random = _random; }`
        : usesChildren
        ? `public Node(int _val, List<Node> _children) { this.val = _val; this.children = _children; }`
        : `public Node(int _val, ArrayList<Node> _neighbors) { this.val = _val; this.neighbors = _neighbors; }`
    }
    public Node(int _val, Node _left, Node _right, Node _next) {
        this.val = _val; this.left = _left; this.right = _right; this.next = _next;
    }
}\n`;
  }

  return { usesTreeNode, usesListNode, usesNode, hasTreeClass, hasListClass, hasNodeClass, treeNodeHelper, listNodeHelper, nodeHelper };
}

function buildCodecBlock({ includeTree, includeList, includeNode }) {
  const treeCodecMethods = includeTree
    ? `
    static TreeNode toTreeNode(String s) {
        List<String> items = splitTopLevelArray(s);
        if (items.isEmpty() || items.get(0).equals("null")) return null;
        TreeNode root = new TreeNode(Integer.parseInt(items.get(0).trim()));
        Queue<TreeNode> q = new LinkedList<>();
        q.offer(root);
        int i = 1;
        while (!q.isEmpty() && i < items.size()) {
            TreeNode cur = q.poll();
            if (i < items.size()) {
                String v = items.get(i++).trim();
                if (!v.equals("null") && !v.isEmpty()) {
                    cur.left = new TreeNode(Integer.parseInt(v));
                    q.offer(cur.left);
                }
            }
            if (i < items.size()) {
                String v = items.get(i++).trim();
                if (!v.equals("null") && !v.isEmpty()) {
                    cur.right = new TreeNode(Integer.parseInt(v));
                    q.offer(cur.right);
                }
            }
        }
        return root;
    }
    static TreeNode[] toTreeNodeArr(String s) {
        List<String> parts = splitTopLevelArray(s);
        TreeNode[] res = new TreeNode[parts.size()];
        for (int i = 0; i < parts.size(); i++) res[i] = toTreeNode(parts.get(i));
        return res;
    }
    static String fmtTreeNode(TreeNode root) {
        if (root == null) return "[]";
        List<String> out = new ArrayList<>();
        Queue<TreeNode> q = new LinkedList<>();
        q.offer(root);
        while (!q.isEmpty()) {
            TreeNode cur = q.poll();
            if (cur == null) {
                out.add("null");
            } else {
                out.add(String.valueOf(cur.val));
                q.offer(cur.left);
                q.offer(cur.right);
            }
        }
        while (!out.isEmpty() && out.get(out.size() - 1).equals("null")) {
            out.remove(out.size() - 1);
        }
        return "[" + String.join(",", out) + "]";
    }`
    : "";

  const listCodecMethods = includeList
    ? `
    static ListNode toListNode(String s) {
        int[] arr = toIntArr(s);
        ListNode dummy = new ListNode(0);
        ListNode cur = dummy;
        for (int v : arr) {
            cur.next = new ListNode(v);
            cur = cur.next;
        }
        return dummy.next;
    }
    static ListNode[] toListNodeArr(String s) {
        List<String> parts = splitTopLevelArray(s);
        ListNode[] arr = new ListNode[parts.size()];
        for (int i = 0; i < parts.size(); i++) arr[i] = toListNode(parts.get(i));
        return arr;
    }
    static String fmtListNode(ListNode head) {
        StringBuilder sb = new StringBuilder("[");
        boolean first = true;
        int guard = 0;
        while (head != null && guard++ < 100000) {
            if (!first) sb.append(",");
            sb.append(head.val);
            first = false;
            head = head.next;
        }
        sb.append("]");
        return sb.toString();
    }`
    : "";

  const nodeCodecMethods = includeNode
    ? `
    static Node toNode(String s) {
        String trimmed = s == null ? "" : s.trim();
        if (trimmed.isEmpty() || trimmed.equals("[]") || trimmed.equals("null")) return null;
        // Detect Graph adjacency list [[2,4],[1,3],...] vs N-ary tree [1,null,3,2,4,...]
        List<String> top = splitTopLevelArray(trimmed);
        if (top.isEmpty()) return null;
        if (top.get(0).trim().startsWith("[")) {
            Map<Integer, Node> map = new LinkedHashMap<>();
            for (int i = 1; i <= top.size(); i++) map.put(i, new Node(i));
            for (int i = 0; i < top.size(); i++) {
                int[] nbrs = toIntArr(top.get(i));
                Node cur = map.get(i + 1);
                for (int nb : nbrs) {
                    Node target = map.get(nb);
                    if (target != null) cur.neighbors.add(target);
                }
            }
            return map.get(1);
        }
        // N-ary tree level order [1,null,3,2,4,null,5,6]
        if (top.get(0).equals("null")) return null;
        Node root = new Node(Integer.parseInt(top.get(0).trim()));
        Queue<Node> q = new LinkedList<>();
        q.offer(root);
        int i = 2;
        while (!q.isEmpty() && i < top.size()) {
            Node parent = q.poll();
            while (i < top.size() && !top.get(i).trim().equals("null")) {
                Node child = new Node(Integer.parseInt(top.get(i).trim()));
                parent.children.add(child);
                q.offer(child);
                i++;
            }
            i++;
        }
        return root;
    }
    static String fmtNode(Node node) {
        if (node == null) return "[]";
        if (node.neighbors != null && !node.neighbors.isEmpty()) {
            Map<Integer, List<Integer>> adj = new TreeMap<>();
            Queue<Node> q = new LinkedList<>();
            Set<Integer> visited = new HashSet<>();
            q.offer(node);
            visited.add(node.val);
            while (!q.isEmpty()) {
                Node cur = q.poll();
                List<Integer> list = new ArrayList<>();
                for (Node nb : cur.neighbors) {
                    list.add(nb.val);
                    if (visited.add(nb.val)) q.offer(nb);
                }
                adj.put(cur.val, list);
            }
            List<List<Integer>> rows = new ArrayList<>(adj.values());
            return fmtNumList2D(rows);
        }
        List<String> out = new ArrayList<>();
        Queue<Node> q = new LinkedList<>();
        q.offer(node);
        out.add(String.valueOf(node.val));
        out.add("null");
        while (!q.isEmpty()) {
            Node cur = q.poll();
            if (cur.children != null) {
                for (Node ch : cur.children) {
                    out.add(String.valueOf(ch.val));
                    q.offer(ch);
                }
            }
            out.add("null");
        }
        while (!out.isEmpty() && out.get(out.size() - 1).equals("null")) out.remove(out.size() - 1);
        return "[" + String.join(",", out) + "]";
    }`
    : "";

  return `
class _LcCodec {
    static List<String> parseInputArgs(String raw, int expectedCount) {
        List<String> args = new ArrayList<>();
        String s = raw == null ? "" : raw.trim();
        if (s.isEmpty()) {
            while (args.size() < expectedCount) args.add("");
            return args;
        }
        List<String> chunks = new ArrayList<>();
        int depth = 0;
        boolean inQuote = false;
        StringBuilder cur = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '"' && (i == 0 || s.charAt(i - 1) != '\\\\')) {
                inQuote = !inQuote;
                cur.append(c);
            } else if (!inQuote) {
                if (c == '[' || c == '{' || c == '(') { depth++; cur.append(c); }
                else if (c == ']' || c == '}' || c == ')') { depth--; cur.append(c); }
                else if (depth == 0 && (c == '\\n' || c == '\\r' || (c == ',' && expectedCount > 1))) {
                    String t = cur.toString().trim();
                    if (!t.isEmpty()) chunks.add(t);
                    cur.setLength(0);
                } else {
                    cur.append(c);
                }
            } else {
                cur.append(c);
            }
        }
        String last = cur.toString().trim();
        if (!last.isEmpty()) chunks.add(last);

        // Fallback: split whitespace tokens on single line when expectedCount > 1 (e.g. "5 7")
        if (chunks.size() == 1 && expectedCount > 1) {
            String single = chunks.get(0);
            if (!single.startsWith("[") && !single.startsWith("\\"") && findTopLevelEquals(single) < 0) {
                String[] ws = single.split("\\\\s+");
                if (ws.length == expectedCount) {
                    chunks = new ArrayList<>(Arrays.asList(ws));
                }
            }
        }

        for (String chunk : chunks) {
            String item = chunk.trim();
            int eq = findTopLevelEquals(item);
            if (eq > 0) item = item.substring(eq + 1).trim();
            if (!item.isEmpty()) args.add(item);
        }
        while (args.size() < expectedCount) args.add("");
        return args;
    }

    static int findTopLevelEquals(String item) {
        boolean inQ = false;
        int depth = 0;
        for (int i = 0; i < item.length(); i++) {
            char c = item.charAt(i);
            if (c == '"' && (i == 0 || item.charAt(i - 1) != '\\\\')) inQ = !inQ;
            else if (!inQ) {
                if (c == '[' || c == '{') depth++;
                else if (c == ']' || c == '}') depth--;
                else if (c == '=' && depth == 0) {
                    String lhs = item.substring(0, i).trim();
                    if (lhs.matches("[A-Za-z_][A-Za-z0-9_]*")) return i;
                    return -1;
                }
            }
        }
        return -1;
    }

    static List<String> splitTopLevelArray(String raw) {
        List<String> res = new ArrayList<>();
        if (raw == null) return res;
        String s = raw.trim();
        if (s.equals("null")) return res;
        if (s.startsWith("[") && s.endsWith("]")) {
            s = s.substring(1, s.length() - 1).trim();
            if (s.isEmpty()) return res;
        } else {
            if (s.isEmpty()) return res;
            if (!s.contains(",") && !s.startsWith("\\"") && !s.startsWith("'")) {
                String[] ws = s.split("\\\\s+");
                for (String w : ws) {
                    if (!w.trim().isEmpty()) res.add(w.trim());
                }
                return res;
            }
        }
        int depth = 0;
        boolean inQ = false;
        char qChar = 0;
        StringBuilder cur = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if ((c == '"' || c == '\\'') && (i == 0 || s.charAt(i - 1) != '\\\\')) {
                if (!inQ) { inQ = true; qChar = c; }
                else if (qChar == c) { inQ = false; }
                cur.append(c);
            } else if (!inQ) {
                if (c == '[') depth++;
                else if (c == ']' && depth > 0) depth--;
                if (c == ',' && depth == 0) {
                    res.add(cur.toString().trim());
                    cur.setLength(0);
                    continue;
                }
                cur.append(c);
            } else {
                cur.append(c);
            }
        }
        if (cur.length() > 0) res.add(cur.toString().trim());
        return res;
    }

    static String unquote(String s) {
        String t = s == null ? "" : s.trim();
        if (t.length() >= 2 && ((t.startsWith("\\"") && t.endsWith("\\"")) || (t.startsWith("'") && t.endsWith("'")))) {
            t = t.substring(1, t.length() - 1);
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < t.length(); i++) {
                char c = t.charAt(i);
                if (c == '\\\\' && i + 1 < t.length()) {
                    char next = t.charAt(i + 1);
                    if (next == 'n') { sb.append('\\n'); i++; continue; }
                    if (next == 't') { sb.append('\\t'); i++; continue; }
                    if (next == 'r') { sb.append('\\r'); i++; continue; }
                    if (next == '"' || next == '\\'' || next == '\\\\') { sb.append(next); i++; continue; }
                }
                sb.append(c);
            }
            return sb.toString();
        }
        return t;
    }

    static int toInt(String s) { return Integer.parseInt(s.trim()); }
    static Integer toBoxedInt(String s) { String t = s == null ? "" : s.trim(); return (t.isEmpty() || t.equals("null")) ? null : Integer.valueOf(Integer.parseInt(t)); }
    static long toLong(String s) { return Long.parseLong(s.trim()); }
    static Long toBoxedLong(String s) { String t = s == null ? "" : s.trim(); return (t.isEmpty() || t.equals("null")) ? null : Long.valueOf(Long.parseLong(t)); }
    static double toDouble(String s) { return Double.parseDouble(s.trim()); }
    static Double toBoxedDouble(String s) { String t = s == null ? "" : s.trim(); return (t.isEmpty() || t.equals("null")) ? null : Double.valueOf(Double.parseDouble(t)); }
    static boolean toBool(String s) { return Boolean.parseBoolean(s.trim()); }
    static Boolean toBoxedBool(String s) { String t = s == null ? "" : s.trim(); return (t.isEmpty() || t.equals("null")) ? null : Boolean.valueOf(Boolean.parseBoolean(t)); }
    static char toChar(String s) { String u = unquote(s); return u.isEmpty() ? '\\0' : u.charAt(0); }
    static String toStr(String s) { String t = s == null ? "" : s.trim(); return t.equals("null") ? null : unquote(t); }

    static int[] toIntArr(String s) {
        List<String> parts = splitTopLevelArray(s);
        int[] a = new int[parts.size()];
        for (int i = 0; i < parts.size(); i++) a[i] = Integer.parseInt(parts.get(i).trim());
        return a;
    }
    static Integer[] toIntegerArr(String s) {
        List<String> parts = splitTopLevelArray(s);
        Integer[] a = new Integer[parts.size()];
        for (int i = 0; i < parts.size(); i++) a[i] = toBoxedInt(parts.get(i));
        return a;
    }
    static long[] toLongArr(String s) {
        List<String> parts = splitTopLevelArray(s);
        long[] a = new long[parts.size()];
        for (int i = 0; i < parts.size(); i++) a[i] = Long.parseLong(parts.get(i).trim());
        return a;
    }
    static double[] toDoubleArr(String s) {
        List<String> parts = splitTopLevelArray(s);
        double[] a = new double[parts.size()];
        for (int i = 0; i < parts.size(); i++) a[i] = Double.parseDouble(parts.get(i).trim());
        return a;
    }
    static boolean[] toBoolArr(String s) {
        List<String> parts = splitTopLevelArray(s);
        boolean[] a = new boolean[parts.size()];
        for (int i = 0; i < parts.size(); i++) a[i] = Boolean.parseBoolean(parts.get(i).trim());
        return a;
    }
    static char[] toCharArr(String s) {
        List<String> parts = splitTopLevelArray(s);
        char[] a = new char[parts.size()];
        for (int i = 0; i < parts.size(); i++) a[i] = toChar(parts.get(i));
        return a;
    }
    static String[] toStrArr(String s) {
        List<String> parts = splitTopLevelArray(s);
        String[] a = new String[parts.size()];
        for (int i = 0; i < parts.size(); i++) a[i] = unquote(parts.get(i));
        return a;
    }
    static int[][] toIntMat(String s) {
        List<String> rows = splitTopLevelArray(s);
        int[][] m = new int[rows.size()][];
        for (int i = 0; i < rows.size(); i++) m[i] = toIntArr(rows.get(i));
        return m;
    }
    static long[][] toLongMat(String s) {
        List<String> rows = splitTopLevelArray(s);
        long[][] m = new long[rows.size()][];
        for (int i = 0; i < rows.size(); i++) m[i] = toLongArr(rows.get(i));
        return m;
    }
    static double[][] toDoubleMat(String s) {
        List<String> rows = splitTopLevelArray(s);
        double[][] m = new double[rows.size()][];
        for (int i = 0; i < rows.size(); i++) m[i] = toDoubleArr(rows.get(i));
        return m;
    }
    static boolean[][] toBoolMat(String s) {
        List<String> rows = splitTopLevelArray(s);
        boolean[][] m = new boolean[rows.size()][];
        for (int i = 0; i < rows.size(); i++) m[i] = toBoolArr(rows.get(i));
        return m;
    }
    static char[][] toCharMat(String s) {
        List<String> rows = splitTopLevelArray(s);
        char[][] m = new char[rows.size()][];
        for (int i = 0; i < rows.size(); i++) m[i] = toCharArr(rows.get(i));
        return m;
    }
    static String[][] toStrMat(String s) {
        List<String> rows = splitTopLevelArray(s);
        String[][] m = new String[rows.size()][];
        for (int i = 0; i < rows.size(); i++) m[i] = toStrArr(rows.get(i));
        return m;
    }
    static List<Integer> toIntList(String s) {
        List<Integer> list = new ArrayList<>();
        for (int x : toIntArr(s)) list.add(x);
        return list;
    }
    static List<Long> toLongList(String s) {
        List<Long> list = new ArrayList<>();
        for (long x : toLongArr(s)) list.add(x);
        return list;
    }
    static List<Double> toDoubleList(String s) {
        List<Double> list = new ArrayList<>();
        for (double x : toDoubleArr(s)) list.add(x);
        return list;
    }
    static List<Boolean> toBoolList(String s) {
        List<Boolean> list = new ArrayList<>();
        for (boolean x : toBoolArr(s)) list.add(x);
        return list;
    }
    static List<Character> toCharList(String s) {
        List<Character> list = new ArrayList<>();
        for (char x : toCharArr(s)) list.add(x);
        return list;
    }
    static List<String> toStrList(String s) {
        return new ArrayList<>(Arrays.asList(toStrArr(s)));
    }
    static List<List<Integer>> toIntList2D(String s) {
        List<List<Integer>> res = new ArrayList<>();
        for (String r : splitTopLevelArray(s)) res.add(toIntList(r));
        return res;
    }
    static List<List<Long>> toLongList2D(String s) {
        List<List<Long>> res = new ArrayList<>();
        for (String r : splitTopLevelArray(s)) res.add(toLongList(r));
        return res;
    }
    static List<List<String>> toStrList2D(String s) {
        List<List<String>> res = new ArrayList<>();
        for (String r : splitTopLevelArray(s)) res.add(toStrList(r));
        return res;
    }

    static String fmtIntArr(int[] a) {
        if (a == null) return "[]";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < a.length; i++) { if (i > 0) sb.append(","); sb.append(a[i]); }
        return sb.append("]").toString();
    }
    static String fmtObjArr(Object[] a) {
        if (a == null) return "[]";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < a.length; i++) { if (i > 0) sb.append(","); sb.append(fmtDynamic(a[i])); }
        return sb.append("]").toString();
    }
    static String fmtLongArr(long[] a) {
        if (a == null) return "[]";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < a.length; i++) { if (i > 0) sb.append(","); sb.append(a[i]); }
        return sb.append("]").toString();
    }
    static String fmtDoubleArr(double[] a) {
        if (a == null) return "[]";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < a.length; i++) { if (i > 0) sb.append(","); sb.append(a[i]); }
        return sb.append("]").toString();
    }
    static String fmtBoolArr(boolean[] a) {
        if (a == null) return "[]";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < a.length; i++) { if (i > 0) sb.append(","); sb.append(a[i]); }
        return sb.append("]").toString();
    }
    static String fmtCharArr(char[] a) {
        if (a == null) return "[]";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < a.length; i++) { if (i > 0) sb.append(","); sb.append("\\"").append(a[i]).append("\\""); }
        return sb.append("]").toString();
    }
    static String fmtStrArr(String[] a) {
        if (a == null) return "[]";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < a.length; i++) { if (i > 0) sb.append(","); sb.append(a[i] == null ? "null" : "\\"" + a[i] + "\\""); }
        return sb.append("]").toString();
    }
    static String fmtIntMat(int[][] m) {
        if (m == null) return "[]";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < m.length; i++) { if (i > 0) sb.append(","); sb.append(fmtIntArr(m[i])); }
        return sb.append("]").toString();
    }
    static String fmtLongMat(long[][] m) {
        if (m == null) return "[]";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < m.length; i++) { if (i > 0) sb.append(","); sb.append(fmtLongArr(m[i])); }
        return sb.append("]").toString();
    }
    static String fmtDoubleMat(double[][] m) {
        if (m == null) return "[]";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < m.length; i++) { if (i > 0) sb.append(","); sb.append(fmtDoubleArr(m[i])); }
        return sb.append("]").toString();
    }
    static String fmtBoolMat(boolean[][] m) {
        if (m == null) return "[]";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < m.length; i++) { if (i > 0) sb.append(","); sb.append(fmtBoolArr(m[i])); }
        return sb.append("]").toString();
    }
    static String fmtCharMat(char[][] m) {
        if (m == null) return "[]";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < m.length; i++) { if (i > 0) sb.append(","); sb.append(fmtCharArr(m[i])); }
        return sb.append("]").toString();
    }
    static String fmtStrMat(String[][] m) {
        if (m == null) return "[]";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < m.length; i++) { if (i > 0) sb.append(","); sb.append(fmtStrArr(m[i])); }
        return sb.append("]").toString();
    }
    static String fmtNumList(List<?> list) {
        if (list == null) return "[]";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < list.size(); i++) { if (i > 0) sb.append(","); sb.append(list.get(i)); }
        return sb.append("]").toString();
    }
    static String fmtCharList(List<Character> list) {
        if (list == null) return "[]";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < list.size(); i++) { if (i > 0) sb.append(","); sb.append("\\"").append(list.get(i)).append("\\""); }
        return sb.append("]").toString();
    }
    static String fmtStrList(List<String> list) {
        if (list == null) return "[]";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < list.size(); i++) { if (i > 0) sb.append(","); sb.append(list.get(i) == null ? "null" : "\\"" + list.get(i) + "\\""); }
        return sb.append("]").toString();
    }
    static String fmtNumList2D(List<? extends List<?>> list) {
        if (list == null) return "[]";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < list.size(); i++) { if (i > 0) sb.append(","); sb.append(fmtNumList(list.get(i))); }
        return sb.append("]").toString();
    }
    static String fmtStrList2D(List<List<String>> list) {
        if (list == null) return "[]";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < list.size(); i++) { if (i > 0) sb.append(","); sb.append(fmtStrList(list.get(i))); }
        return sb.append("]").toString();
    }
    static String fmtDynamic(Object v) {
        if (v == null) return "null";
        if (v instanceof int[]) return fmtIntArr((int[]) v);
        if (v instanceof long[]) return fmtLongArr((long[]) v);
        if (v instanceof double[]) return fmtDoubleArr((double[]) v);
        if (v instanceof boolean[]) return fmtBoolArr((boolean[]) v);
        if (v instanceof char[]) return fmtCharArr((char[]) v);
        if (v instanceof String[]) return fmtStrArr((String[]) v);
        if (v instanceof int[][]) return fmtIntMat((int[][]) v);
        if (v instanceof String) return "\\"" + v + "\\"";
        if (v instanceof List<?>) {
            List<?> l = (List<?>) v;
            StringBuilder sb = new StringBuilder("[");
            for (int i = 0; i < l.size(); i++) { if (i > 0) sb.append(","); sb.append(fmtDynamic(l.get(i))); }
            return sb.append("]").toString();
        }
        return String.valueOf(v);
    }
    static Object convertByType(java.lang.reflect.Type target, String raw) {
        String typeName = target.getTypeName();
        if (typeName.equals("int") || typeName.equals("java.lang.Integer")) return toInt(raw);
        if (typeName.equals("long") || typeName.equals("java.lang.Long")) return toLong(raw);
        if (typeName.equals("double") || typeName.equals("java.lang.Double")) return toDouble(raw);
        if (typeName.equals("boolean") || typeName.equals("java.lang.Boolean")) return toBool(raw);
        if (typeName.equals("char") || typeName.equals("java.lang.Character")) return toChar(raw);
        if (typeName.equals("java.lang.String")) return toStr(raw);
        if (typeName.equals("int[]")) return toIntArr(raw);
        if (typeName.equals("java.lang.String[]")) return toStrArr(raw);
        if (typeName.equals("int[][]")) return toIntMat(raw);
        return toStr(raw);
    }${treeCodecMethods}${listCodecMethods}${nodeCodecMethods}
}`;
}

function wrapLeetCodeJavaSolution(sourceCode, leetcodeMeta = null) {
  if (!needsLeetCodeDriver(sourceCode)) {
    return sourceCode;
  }

  const stripped = stripComments(sourceCode);
  const helpers = buildHelperClasses(stripped);

  // Case A: Standard LeetCode class Solution
  if (/\bclass\s+Solution\b/.test(stripped)) {
    const sig = parseMethodSignature(sourceCode, leetcodeMeta);
    if (!sig || !sig.methodName) {
      return sourceCode;
    }

    const { topHeader, body: sanitizedUserCode } = extractPackageAndImports(
      String(sourceCode || "").replace(/\bpublic\s+class\s+Solution\b/g, "class Solution")
    );

    const paramDecls = sig.params
      .map((p, idx) => `        ${p.type} _p${idx} = ${buildDeserializerExpr(p.type, `_args.get(${idx})`)};`)
      .join("\n");

    const callArgs = sig.params.map((_, idx) => `_p${idx}`).join(", ");
    const isVoid = sig.returnType === "void";

    const invokeBlock = isVoid
      ? `        java.io.PrintStream _origOut = System.out;
        java.io.ByteArrayOutputStream _userBaos = new java.io.ByteArrayOutputStream();
        java.io.PrintStream _capOut = new java.io.PrintStream(_userBaos, true, "UTF-8");
        System.setOut(_capOut);
        try {
            _sol.${sig.methodName}(${callArgs});
        } finally {
            _capOut.flush();
            System.setOut(_origOut);
        }
        String _userPrinted = _userBaos.toString("UTF-8");
        if (!_userPrinted.isEmpty()) {
            System.out.println("<<<__SEP_PRINT_START__>>>");
            System.out.print(_userPrinted);
            if (!_userPrinted.endsWith("\\n")) System.out.println();
            System.out.println("<<<__SEP_PRINT_END__>>>");
        }
        System.out.println(${sig.params.length > 0 ? buildSerializerExpr(sig.params[0].type, "_p0") : '""'});`
      : `        java.io.PrintStream _origOut = System.out;
        java.io.ByteArrayOutputStream _userBaos = new java.io.ByteArrayOutputStream();
        java.io.PrintStream _capOut = new java.io.PrintStream(_userBaos, true, "UTF-8");
        System.setOut(_capOut);
        ${sig.returnType} _out;
        try {
            _out = _sol.${sig.methodName}(${callArgs});
        } finally {
            _capOut.flush();
            System.setOut(_origOut);
        }
        String _userPrinted = _userBaos.toString("UTF-8");
        if (!_userPrinted.isEmpty()) {
            System.out.println("<<<__SEP_PRINT_START__>>>");
            System.out.print(_userPrinted);
            if (!_userPrinted.endsWith("\\n")) System.out.println();
            System.out.println("<<<__SEP_PRINT_END__>>>");
        }
        System.out.println(${buildSerializerExpr(sig.returnType, "_out")});${
          (sig.returnType === "int" || sig.returnType === "Integer") &&
          sig.params.length > 0 &&
          /\[\]$/.test(sig.params[0].type)
            ? `\n        System.out.println("<<<__SEP_INPLACE_P0__>>>" + ${buildSerializerExpr(sig.params[0].type, "_p0")});`
            : ""
        }`;

    const codec = buildCodecBlock({
      includeTree: helpers.usesTreeNode || helpers.hasTreeClass,
      includeList: helpers.usesListNode || helpers.hasListClass,
      includeNode: helpers.usesNode || helpers.hasNodeClass,
    });

    return `${topHeader}${helpers.treeNodeHelper}${helpers.listNodeHelper}${helpers.nodeHelper}${sanitizedUserCode}
${codec}

public class Main {
    public static void main(String[] args) throws Exception {
        Scanner sc = new Scanner(System.in);
        sc.useDelimiter("\\\\A");
        String raw = sc.hasNext() ? sc.next() : "";
        sc.close();
        List<String> _args = _LcCodec.parseInputArgs(raw, ${sig.params.length});
        Solution _sol = new Solution();
${paramDecls}
${invokeBlock}
    }
}
`;
  }

  // Case B: LeetCode Design Problems (class LRUCache, MinStack, Trie, MyQueue, etc.)
  const designClassMatch = stripped.match(/\b(?:public\s+)?class\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
  if (!designClassMatch) {
    return sourceCode;
  }
  const { topHeader, body: sanitizedUserCode } = extractPackageAndImports(
    String(sourceCode || "").replace(/\bpublic\s+class\s+([A-Za-z_]\w*)\b/g, "class $1")
  );
  const codec = buildCodecBlock({
    includeTree: helpers.usesTreeNode || helpers.hasTreeClass,
    includeList: helpers.usesListNode || helpers.hasListClass,
    includeNode: helpers.usesNode || helpers.hasNodeClass,
  });

  return `${topHeader}${helpers.treeNodeHelper}${helpers.listNodeHelper}${helpers.nodeHelper}${sanitizedUserCode}
${codec}

public class Main {
    public static void main(String[] args) throws Exception {
        Scanner sc = new Scanner(System.in);
        sc.useDelimiter("\\\\A");
        String raw = sc.hasNext() ? sc.next() : "";
        sc.close();
        List<String> _lines = _LcCodec.parseInputArgs(raw, 2);
        String[] ops = _LcCodec.toStrArr(_lines.get(0));
        List<String> argRows = _LcCodec.splitTopLevelArray(_lines.get(1));
        if (ops.length == 0) { System.out.println("[]"); return; }

        Class<?> cls = Class.forName(ops[0]);
        List<String> ctorRawArgs = argRows.size() > 0 ? _LcCodec.splitTopLevelArray(argRows.get(0)) : new ArrayList<>();
        java.lang.reflect.Constructor<?> chosenCtor = null;
        for (java.lang.reflect.Constructor<?> c : cls.getDeclaredConstructors()) {
            if (c.getParameterCount() == ctorRawArgs.size()) { chosenCtor = c; break; }
        }
        chosenCtor.setAccessible(true);
        java.lang.reflect.Type[] ctorParamTypes = chosenCtor.getGenericParameterTypes();
        Object[] ctorArgs = new Object[ctorRawArgs.size()];
        for (int j = 0; j < ctorRawArgs.size(); j++) {
            ctorArgs[j] = _LcCodec.convertByType(ctorParamTypes[j], ctorRawArgs.get(j));
        }
        Object instance = chosenCtor.newInstance(ctorArgs);

        java.io.PrintStream _origOut = System.out;
        java.io.ByteArrayOutputStream _userBaos = new java.io.ByteArrayOutputStream();
        java.io.PrintStream _capOut = new java.io.PrintStream(_userBaos, true, "UTF-8");
        System.setOut(_capOut);
        List<String> out = new ArrayList<>();
        try {
            out.add("null");
            for (int i = 1; i < ops.length; i++) {
                String opName = ops[i];
                List<String> callRawArgs = i < argRows.size() ? _LcCodec.splitTopLevelArray(argRows.get(i)) : new ArrayList<>();
                java.lang.reflect.Method targetMethod = null;
                for (java.lang.reflect.Method m : cls.getMethods()) {
                    if (m.getName().equals(opName) && m.getParameterCount() == callRawArgs.size()) {
                        targetMethod = m;
                        break;
                    }
                }
                if (targetMethod == null) {
                    for (java.lang.reflect.Method m : cls.getDeclaredMethods()) {
                        if (m.getName().equals(opName) && m.getParameterCount() == callRawArgs.size()) {
                            targetMethod = m;
                            break;
                        }
                    }
                }
                targetMethod.setAccessible(true);
                java.lang.reflect.Type[] mTypes = targetMethod.getGenericParameterTypes();
                Object[] mArgs = new Object[callRawArgs.size()];
                for (int j = 0; j < callRawArgs.size(); j++) {
                    mArgs[j] = _LcCodec.convertByType(mTypes[j], callRawArgs.get(j));
                }
                Object ret = targetMethod.invoke(instance, mArgs);
                if (targetMethod.getReturnType() == void.class) out.add("null");
                else out.add(_LcCodec.fmtDynamic(ret));
            }
        } finally {
            _capOut.flush();
            System.setOut(_origOut);
        }
        String _userPrinted = _userBaos.toString("UTF-8");
        if (!_userPrinted.isEmpty()) {
            System.out.println("<<<__SEP_PRINT_START__>>>");
            System.out.print(_userPrinted);
            if (!_userPrinted.endsWith("\\n")) System.out.println();
            System.out.println("<<<__SEP_PRINT_END__>>>");
        }
        System.out.println("[" + String.join(",", out) + "]");
    }
}
`;
}

function splitPrintedAndReturned(rawStdout, isWrappedMethod = false) {
  let raw = String(rawStdout ?? "");
  let inplaceParam0 = null;
  const inplaceRe = /\r?\n?<<<__SEP_INPLACE_P0__>>>([^\r\n]*)/;
  const inplaceMatch = raw.match(inplaceRe);
  if (inplaceMatch) {
    inplaceParam0 = inplaceMatch[1].trim();
    raw = raw.replace(inplaceRe, "");
  }

  const startMarker = "<<<__SEP_PRINT_START__>>>";
  const endMarker = "<<<__SEP_PRINT_END__>>>";
  const sIdx = raw.indexOf(startMarker);
  const eIdx = raw.indexOf(endMarker);

  if (sIdx !== -1 && eIdx !== -1 && eIdx > sIdx) {
    const printed = raw.slice(sIdx + startMarker.length, eIdx).replace(/^\r?\n/, "").replace(/\r?\n$/, "");
    const returned = raw.slice(eIdx + endMarker.length).replace(/^\r?\n/, "").trimEnd();
    return {
      printedOutput: printed,
      returnedOutput: returned,
      cleanStdout: returned,
      hasReturnValue: true,
      inplaceParam0,
    };
  }

  if (isWrappedMethod) {
    const trimmed = raw.trimEnd();
    return {
      printedOutput: "",
      returnedOutput: trimmed,
      cleanStdout: trimmed,
      hasReturnValue: true,
      inplaceParam0,
    };
  }

  return {
    printedOutput: raw,
    returnedOutput: "",
    cleanStdout: raw,
    hasReturnValue: false,
    inplaceParam0,
  };
}

module.exports = {
  needsLeetCodeDriver,
  parseMethodSignature,
  wrapLeetCodeJavaSolution,
  splitPrintedAndReturned,
};
