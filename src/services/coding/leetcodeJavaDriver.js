function stripComments(code) {
  return String(code || "")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/.*$/gm, "");
}

function needsLeetCodeDriver(sourceCode) {
  const stripped = stripComments(sourceCode);
  if (/\bpublic\s+static\s+void\s+main\s*\(/.test(stripped)) {
    return false;
  }
  return /\bclass\s+Solution\b/.test(stripped);
}

function parseMethodSignature(sourceCode, leetcodeMeta = null) {
  const stripped = stripComments(sourceCode);
  // Look inside class Solution for first public method declaration
  const solIdx = stripped.search(/\bclass\s+Solution\b/);
  if (solIdx >= 0) {
    const afterSol = stripped.slice(solIdx);
    const sigMatch = afterSol.match(
      /\bpublic\s+([\w<>\[\],\s]+?)\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*(?:throws\s+[\w,\s]+)?\{/
    );
    if (sigMatch) {
      const returnType = sigMatch[1].replace(/\s+/g, " ").replace(/\s*([<>[\],])\s*/g, "$1").trim();
      const methodName = sigMatch[2].trim();
      const rawParams = sigMatch[3].trim();
      const params = rawParams
        ? rawParams.split(",").map((p, idx) => {
            const cleaned = p.replace(/\s+/g, " ").replace(/\s*([<>[\]])\s*/g, "$1").trim();
            const lastSpace = cleaned.lastIndexOf(" ");
            if (lastSpace > 0) {
              return {
                type: cleaned.slice(0, lastSpace).replace(/\s+/g, ""),
                name: cleaned.slice(lastSpace + 1).trim(),
              };
            }
            return { type: cleaned, name: `arg${idx}` };
          })
        : [];
      return { methodName, returnType, params };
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
        double: "double",
        "double[]": "double[]",
        boolean: "boolean",
        "boolean[]": "boolean[]",
        character: "char",
        "character[]": "char[]",
        "character[][]": "char[][]",
        string: "String",
        "string[]": "String[]",
        "list<string>": "List<String>",
        "list<list<string>>": "List<List<String>>",
        TreeNode: "TreeNode",
        ListNode: "ListNode",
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
      return `Integer.valueOf(_LcCodec.toInt(${rawExpr}))`;
    case "long":
      return `_LcCodec.toLong(${rawExpr})`;
    case "Long":
      return `Long.valueOf(_LcCodec.toLong(${rawExpr}))`;
    case "double":
      return `_LcCodec.toDouble(${rawExpr})`;
    case "Double":
      return `Double.valueOf(_LcCodec.toDouble(${rawExpr}))`;
    case "boolean":
      return `_LcCodec.toBool(${rawExpr})`;
    case "Boolean":
      return `Boolean.valueOf(_LcCodec.toBool(${rawExpr}))`;
    case "char":
      return `_LcCodec.toChar(${rawExpr})`;
    case "String":
      return `_LcCodec.toStr(${rawExpr})`;
    case "int[]":
      return `_LcCodec.toIntArr(${rawExpr})`;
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
    case "char[][]":
      return `_LcCodec.toCharMat(${rawExpr})`;
    case "List<Integer>":
      return `_LcCodec.toIntList(${rawExpr})`;
    case "List<String>":
      return `_LcCodec.toStrList(${rawExpr})`;
    case "List<List<Integer>>":
      return `_LcCodec.toIntList2D(${rawExpr})`;
    case "List<List<String>>":
      return `_LcCodec.toStrList2D(${rawExpr})`;
    case "TreeNode":
      return `_LcCodec.toTreeNode(${rawExpr})`;
    case "ListNode":
      return `_LcCodec.toListNode(${rawExpr})`;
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
    case "boolean":
    case "Boolean":
      return `String.valueOf(${varName})`;
    case "char":
      return `String.valueOf(${varName})`;
    case "String":
      return `(${varName} == null ? "null" : ${varName})`;
    case "int[]":
      return `_LcCodec.fmtIntArr(${varName})`;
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
    case "char[][]":
      return `_LcCodec.fmtCharMat(${varName})`;
    case "List<Integer>":
    case "List<Long>":
    case "List<Double>":
    case "List<Boolean>":
      return `_LcCodec.fmtNumList(${varName})`;
    case "List<String>":
      return `_LcCodec.fmtStrList(${varName})`;
    case "List<List<Integer>>":
      return `_LcCodec.fmtNumList2D(${varName})`;
    case "List<List<String>>":
      return `_LcCodec.fmtStrList2D(${varName})`;
    case "TreeNode":
      return `_LcCodec.fmtTreeNode(${varName})`;
    case "ListNode":
      return `_LcCodec.fmtListNode(${varName})`;
    default:
      return `String.valueOf(${varName})`;
  }
}

function wrapLeetCodeJavaSolution(sourceCode, leetcodeMeta = null) {
  if (!needsLeetCodeDriver(sourceCode)) {
    return sourceCode;
  }

  const sig = parseMethodSignature(sourceCode, leetcodeMeta);
  if (!sig || !sig.methodName) {
    return sourceCode;
  }

  const stripped = stripComments(sourceCode);
  const usesTreeNode = /\bTreeNode\b/.test(stripped);
  const usesListNode = /\bListNode\b/.test(stripped);
  const hasTreeClass = /\bclass\s+TreeNode\b/.test(stripped);
  const hasListClass = /\bclass\s+ListNode\b/.test(stripped);

  const sanitizedUserCode = String(sourceCode || "").replace(/\bpublic\s+class\s+Solution\b/g, "class Solution");

  const hasUtilImport = /\bimport\s+java\.util\.\*\s*;/.test(sanitizedUserCode);
  const importHeader = hasUtilImport ? "" : "import java.util.*;\n";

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

  const paramDecls = sig.params
    .map((p, idx) => `        ${p.type} _p${idx} = ${buildDeserializerExpr(p.type, `_args.get(${idx})`)};`)
    .join("\n");

  const callArgs = sig.params.map((_, idx) => `_p${idx}`).join(", ");
  const isVoid = sig.returnType === "void";

  const invokeBlock = isVoid
    ? `        _sol.${sig.methodName}(${callArgs});\n        System.out.println(${
        sig.params.length > 0 ? buildSerializerExpr(sig.params[0].type, "_p0") : '""'
      });`
    : `        ${sig.returnType} _out = _sol.${sig.methodName}(${callArgs});\n        System.out.println(${buildSerializerExpr(
        sig.returnType,
        "_out"
      )});`;

  const treeCodecMethods =
    usesTreeNode || hasTreeClass
      ? `
    static TreeNode toTreeNode(String s) {
        List<String> items = splitTopLevelArray(s);
        if (items.isEmpty() || items.get(0).equals("null")) return null;
        TreeNode root = new TreeNode(Integer.parseInt(items.get(0)));
        Queue<TreeNode> q = new LinkedList<>();
        q.offer(root);
        int i = 1;
        while (!q.isEmpty() && i < items.size()) {
            TreeNode cur = q.poll();
            if (i < items.size()) {
                String v = items.get(i++);
                if (!v.equals("null")) {
                    cur.left = new TreeNode(Integer.parseInt(v));
                    q.offer(cur.left);
                }
            }
            if (i < items.size()) {
                String v = items.get(i++);
                if (!v.equals("null")) {
                    cur.right = new TreeNode(Integer.parseInt(v));
                    q.offer(cur.right);
                }
            }
        }
        return root;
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

  const listCodecMethods =
    usesListNode || hasListClass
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
    static String fmtListNode(ListNode head) {
        StringBuilder sb = new StringBuilder("[");
        boolean first = true;
        while (head != null) {
            if (!first) sb.append(",");
            sb.append(head.val);
            first = false;
            head = head.next;
        }
        sb.append("]");
        return sb.toString();
    }`
      : "";

  return `${importHeader}${treeNodeHelper}${listNodeHelper}${sanitizedUserCode}

class _LcCodec {
    static List<String> parseInputArgs(String raw, int expectedCount) {
        List<String> args = new ArrayList<>();
        String s = raw == null ? "" : raw.trim();
        if (s.isEmpty()) return args;
        // Split into top-level balanced tokens across newlines / commas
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

        for (String chunk : chunks) {
            String item = chunk.trim();
            // Handle LeetCode "param = value" assignment syntax outside quotes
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
        if (s.startsWith("[") && s.endsWith("]")) s = s.substring(1, s.length() - 1).trim();
        if (s.isEmpty()) return res;
        int depth = 0;
        boolean inQ = false;
        StringBuilder cur = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '"' && (i == 0 || s.charAt(i - 1) != '\\\\')) {
                inQ = !inQ;
                cur.append(c);
            } else if (!inQ) {
                if (c == '[') depth++;
                else if (c == ']') depth--;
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
            return t.substring(1, t.length() - 1);
        }
        return t;
    }

    static int toInt(String s) { return Integer.parseInt(s.trim()); }
    static long toLong(String s) { return Long.parseLong(s.trim()); }
    static double toDouble(String s) { return Double.parseDouble(s.trim()); }
    static boolean toBool(String s) { return Boolean.parseBoolean(s.trim()); }
    static char toChar(String s) { String u = unquote(s); return u.isEmpty() ? '\\0' : u.charAt(0); }
    static String toStr(String s) { return unquote(s); }

    static int[] toIntArr(String s) {
        List<String> parts = splitTopLevelArray(s);
        int[] a = new int[parts.size()];
        for (int i = 0; i < parts.size(); i++) a[i] = Integer.parseInt(parts.get(i));
        return a;
    }
    static long[] toLongArr(String s) {
        List<String> parts = splitTopLevelArray(s);
        long[] a = new long[parts.size()];
        for (int i = 0; i < parts.size(); i++) a[i] = Long.parseLong(parts.get(i));
        return a;
    }
    static double[] toDoubleArr(String s) {
        List<String> parts = splitTopLevelArray(s);
        double[] a = new double[parts.size()];
        for (int i = 0; i < parts.size(); i++) a[i] = Double.parseDouble(parts.get(i));
        return a;
    }
    static boolean[] toBoolArr(String s) {
        List<String> parts = splitTopLevelArray(s);
        boolean[] a = new boolean[parts.size()];
        for (int i = 0; i < parts.size(); i++) a[i] = Boolean.parseBoolean(parts.get(i));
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
    static char[][] toCharMat(String s) {
        List<String> rows = splitTopLevelArray(s);
        char[][] m = new char[rows.size()][];
        for (int i = 0; i < rows.size(); i++) m[i] = toCharArr(rows.get(i));
        return m;
    }
    static List<Integer> toIntList(String s) {
        List<Integer> list = new ArrayList<>();
        for (int x : toIntArr(s)) list.add(x);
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
        for (int i = 0; i < a.length; i++) { if (i > 0) sb.append(","); sb.append("\\"").append(a[i]).append("\\""); }
        return sb.append("]").toString();
    }
    static String fmtIntMat(int[][] m) {
        if (m == null) return "[]";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < m.length; i++) { if (i > 0) sb.append(","); sb.append(fmtIntArr(m[i])); }
        return sb.append("]").toString();
    }
    static String fmtCharMat(char[][] m) {
        if (m == null) return "[]";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < m.length; i++) { if (i > 0) sb.append(","); sb.append(fmtCharArr(m[i])); }
        return sb.append("]").toString();
    }
    static String fmtNumList(List<?> list) {
        if (list == null) return "[]";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < list.size(); i++) { if (i > 0) sb.append(","); sb.append(list.get(i)); }
        return sb.append("]").toString();
    }
    static String fmtStrList(List<String> list) {
        if (list == null) return "[]";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < list.size(); i++) { if (i > 0) sb.append(","); sb.append("\\"").append(list.get(i)).append("\\""); }
        return sb.append("]").toString();
    }
    static String fmtNumList2D(List<List<Integer>> list) {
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
    }${treeCodecMethods}${listCodecMethods}
}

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

module.exports = {
  needsLeetCodeDriver,
  parseMethodSignature,
  wrapLeetCodeJavaSolution,
};
