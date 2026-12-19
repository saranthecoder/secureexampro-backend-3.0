const CodingQuestion = require("../../models/CodingQuestion");
const CodingTestCase = require("../../models/CodingTestCase");

class CodingQuestionRepository {
  async createQuestion(data) {
    return CodingQuestion.create(data);
  }

  async findById(questionId) {
    return CodingQuestion.findById(questionId).lean();
  }

  async findByExamId(examId) {
    const CodingExam = require("../../models/CodingExam");
    const exam = await CodingExam.findById(examId, { questionIds: 1 }).lean();
    const refIds = (exam?.questionIds || []).map((id) => id.toString());

    const docs = await CodingQuestion.find({
      $or: [
        { examId },
        ...(refIds.length > 0 ? [{ _id: { $in: refIds } }] : []),
      ],
    })
      .sort({ order: 1, createdAt: 1 })
      .lean();

    const seenIds = new Set();
    const uniqueDocs = docs.filter((d) => {
      const key = d?._id ? String(d._id) : "";
      if (!key || seenIds.has(key)) return false;
      seenIds.add(key);
      return true;
    });

    if (refIds.length === 0) return uniqueDocs;
    const refOrder = new Map(refIds.map((id, idx) => [id, idx]));
    return uniqueDocs.sort((a, b) => {
      const ia = refOrder.has(a._id.toString()) ? refOrder.get(a._id.toString()) : Number.MAX_SAFE_INTEGER;
      const ib = refOrder.has(b._id.toString()) ? refOrder.get(b._id.toString()) : Number.MAX_SAFE_INTEGER;
      if (ia !== ib) return ia - ib;
      return (a.order || 0) - (b.order || 0);
    });
  }

  async findBankQuestions({ search = "", difficulty = "", topic = "", includeArchived = false, createdBy = "" } = {}) {
    const filter = {};
    if (!includeArchived) {
      filter.isArchived = { $ne: true };
    }
    if (createdBy) {
      filter.createdBy = createdBy.toLowerCase().trim();
    }
    if (difficulty && difficulty !== "ALL") {
      filter.difficulty = difficulty;
    }
    if (topic && topic !== "ALL") {
      filter.topicTags = { $regex: new RegExp(`^${topic.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") };
    }
    if (search && search.trim()) {
      const rx = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ title: rx }, { problemStatement: rx }, { topicTags: rx }];
    }
    return CodingQuestion.find(filter).sort({ updatedAt: -1, createdAt: -1 }).lean();
  }

  async updateById(questionId, updateData) {
    return CodingQuestion.findByIdAndUpdate(
      questionId,
      { $set: updateData },
      { new: true, runValidators: true }
    ).lean();
  }

  async deleteById(questionId) {
    await CodingTestCase.deleteMany({ questionId });
    return CodingQuestion.findByIdAndDelete(questionId).lean();
  }

  async deleteByExamId(examId) {
    await CodingTestCase.deleteMany({ examId });
    return CodingQuestion.deleteMany({ examId });
  }

  async createTestCases(testCases) {
    return CodingTestCase.insertMany(testCases, { ordered: true });
  }

  async updateTestCaseById(testCaseId, updateData) {
    return CodingTestCase.findByIdAndUpdate(testCaseId, { $set: updateData }, { new: true, runValidators: true }).lean();
  }

  async findTestCaseById(testCaseId) {
    return CodingTestCase.findById(testCaseId).lean();
  }

  async deleteTestCaseById(testCaseId) {
    return CodingTestCase.findByIdAndDelete(testCaseId).lean();
  }

  async findTestCasesByQuestion(questionId, { includeHidden = false } = {}) {
    const filter = { questionId };
    if (!includeHidden) {
      filter.isHidden = false;
      filter.visibility = { $ne: "hidden" };
    }
    return CodingTestCase.find(filter).sort({ isHidden: 1, order: 1, createdAt: 1 }).lean();
  }

  async findSampleTestCasesByExam(examId) {
    const questions = await this.findByExamId(examId);
    const qIds = questions.map((q) => q._id);
    if (qIds.length === 0) return [];
    return CodingTestCase.find({
      questionId: { $in: qIds },
      isHidden: false,
      visibility: { $ne: "hidden" },
    })
      .sort({ order: 1, createdAt: 1 })
      .lean();
  }

  async sumMarksByExam(examId) {
    const questions = await this.findByExamId(examId);
    return questions.reduce((sum, q) => sum + Number(q.maxMarks || 0), 0);
  }
}

module.exports = new CodingQuestionRepository();
