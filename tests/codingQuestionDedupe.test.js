const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const {
  dedupeUniqueQuestions,
  selectUniqueRandomQuestions,
  repairDuplicateAssignedQuestions,
} = require("../src/utils/codingQuestionDedupe");

const oid = (hex) => new mongoose.Types.ObjectId(hex);

describe("codingQuestionDedupe — unique coding question allocation", () => {
  const qTwoSum = {
    _id: oid("6b1cdf27cfa92c58e238f951"),
    title: "Two Sum",
    problemStatement: "Given an array of integers nums and an integer target, return indices of the two numbers.",
    maxMarks: 100,
  };
  const qLcp1 = {
    _id: oid("6b1ce04ecfa92c58e238f97b"),
    title: "Longest Common Prefix",
    problemStatement: "Write a function to find the longest common prefix string amongst an array of strings.",
    maxMarks: 100,
  };
  const qLcp2Dup = {
    _id: oid("6b262c2f6ce5fc1ba05c51f9"),
    title: "  longest   common prefix ",
    problemStatement: "Write a function to find the longest common prefix string amongst an array of strings.",
    maxMarks: 100,
  };
  const qClimbing = {
    _id: oid("6b1ce490cfa92c58e238fa61"),
    title: "Climbing Stairs",
    problemStatement: "You are climbing a staircase. It takes n steps to reach the top.",
    maxMarks: 100,
  };

  it("never picks duplicate copies of the same problem during random draw", () => {
    const pool = [qLcp1, qLcp2Dup, qTwoSum, qClimbing];
    for (let run = 0; run < 50; run++) {
      const drawn = selectUniqueRandomQuestions(pool, 3);
      assert.equal(drawn.length, 3);
      const titles = drawn.map((q) => q.title.trim().toLowerCase().replace(/\s+/g, " "));
      assert.equal(new Set(titles).size, 3, "Each student must receive 3 distinct problems");
    }
  });

  it("caps draw to available unique problems instead of emitting duplicates", () => {
    const drawn = selectUniqueRandomQuestions([qLcp1, qLcp2Dup], 3);
    assert.equal(drawn.length, 1);
    assert.equal(dedupeUniqueQuestions([qLcp1, qLcp2Dup, qLcp1]).length, 1);
  });

  it("repairs duplicate assigned questions while keeping protected submitted ones", () => {
    const pool = [qTwoSum, qLcp1, qLcp2Dup, qClimbing];
    const protectedIds = new Set([String(qClimbing._id), String(qLcp1._id)]);
    const res = repairDuplicateAssignedQuestions(
      pool,
      [qClimbing._id, qLcp1._id, qLcp2Dup._id],
      3,
      protectedIds
    );
    assert.equal(res.changed, true);
    assert.equal(res.questionIds.length, 3);
    assert.equal(String(res.questionIds[0]), String(qClimbing._id));
    assert.equal(String(res.questionIds[1]), String(qLcp1._id));
    assert.equal(String(res.questionIds[2]), String(qTwoSum._id));
  });
});
