const mongoose = require("mongoose");

const exampleSchema = new mongoose.Schema(
  {
    input: { type: String, default: "" },
    output: { type: String, default: "" },
    explanation: { type: String, default: "" },
    imageUrl: { type: String, default: "" },
  },
  { _id: false }
);

const codingQuestionSchema = new mongoose.Schema(
  {
    examId: { type: mongoose.Schema.Types.ObjectId, ref: "CodingExam", default: null, index: true },
    isBankQuestion: { type: Boolean, default: true, index: true },
    isArchived: { type: Boolean, default: false, index: true },
    sourceUrl: { type: String, default: "", trim: true },
    title: { type: String, required: true, trim: true },
    slug: { type: String, trim: true, lowercase: true, index: true },
    difficulty: {
      type: String,
      enum: ["Easy", "Medium", "Hard"],
      default: "Medium",
    },
    topicTags: [{ type: String, trim: true }],
    problemStatement: { type: String, required: true },
    problemHtml: { type: String, default: "" },
    inputFormat: { type: String, default: "" },
    outputFormat: { type: String, default: "" },
    constraints: { type: String, default: "" },
    examples: [exampleSchema],
    leetcodeMeta: {
      methodName: { type: String, default: "" },
      params: [
        {
          name: { type: String, default: "" },
          type: { type: String, default: "" },
          _id: false,
        },
      ],
      returnType: { type: String, default: "" },
    },
    timeLimitMs: { type: Number, default: 2000, min: 100, max: 30000 },
    memoryLimitMb: { type: Number, default: 256, min: 16, max: 1024 },
    allowedLanguages: {
      type: [String],
      default: ["java", "python", "cpp", "c", "javascript"],
    },
    starterTemplates: {
      java: {
        type: String,
        default:
          "import java.util.*;\n\npublic class Main {\n    public static void main(String[] args) {\n        Scanner sc = new Scanner(System.in);\n\n        // Write your solution here\n\n        sc.close();\n    }\n}",
      },
      python: { type: String, default: "def solve():\n    pass\n\nif __name__ == '__main__':\n    solve()" },
      cpp: { type: String, default: "#include <iostream>\nusing namespace std;\n\nint main() {\n    return 0;\n}" },
      c: { type: String, default: "#include <stdio.h>\n\nint main() {\n    return 0;\n}" },
      javascript: { type: String, default: "const fs = require('fs');\nconst input = fs.readFileSync(0, 'utf8').trim();\n" },
    },
    maxMarks: { type: Number, default: 100, min: 0 },
    order: { type: Number, default: 0 },
    createdBy: { type: String, lowercase: true, trim: true, default: "" },
  },
  { timestamps: true }
);

codingQuestionSchema.index({ examId: 1, order: 1 });

module.exports = mongoose.model("CodingQuestion", codingQuestionSchema);
