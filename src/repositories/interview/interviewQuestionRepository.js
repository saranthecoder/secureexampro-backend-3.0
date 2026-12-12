const InterviewQuestion = require("../../models/interview/InterviewQuestion");
const InterviewAnswerRubric = require("../../models/interview/InterviewAnswerRubric");

class InterviewQuestionRepository {
  async createQuestionWithRubric(questionData, rubricData) {
    const question = await InterviewQuestion.create(questionData);
    try {
      const rubric = await InterviewAnswerRubric.create({
        ...rubricData,
        questionId: question._id,
      });
      return { question: question.toObject(), rubric: rubric.toObject() };
    } catch (err) {
      await InterviewQuestion.findByIdAndDelete(question._id).catch(() => {});
      throw err;
    }
  }

  async findById(questionId) {
    return InterviewQuestion.findById(questionId).lean();
  }

  async findWithRubricById(questionId) {
    const [question, rubric] = await Promise.all([
      InterviewQuestion.findById(questionId).lean(),
      InterviewAnswerRubric.findOne({ questionId }).lean(),
    ]);
    if (!question) return null;
    return { ...question, rubric: rubric || null };
  }

  async findByIds(questionIds) {
    if (!Array.isArray(questionIds) || questionIds.length === 0) return [];
    return InterviewQuestion.find({ _id: { $in: questionIds } }).lean();
  }

  /**
   * Candidate-safe projection: explicitly strips rubrics, reference answers, and private grading keys.
   */
  async findCandidateSafeByIds(questionIds) {
    if (!Array.isArray(questionIds) || questionIds.length === 0) return [];
    return InterviewQuestion.find(
      { _id: { $in: questionIds }, isArchived: { $ne: true } },
      {
        _id: 1,
        title: 1,
        questionDescription: 1,
        category: 1,
        difficulty: 1,
        groupTag: 1,
        maxMarks: 1,
        expectedAnswerDurationSeconds: 1,
      }
    ).lean();
  }

  async findAllWithRubrics({ createdBy, category, difficulty, includeArchived = false, search } = {}) {
    const filter = {};
    if (createdBy) filter.createdBy = createdBy.toLowerCase().trim();
    if (category && category !== "ALL") filter.category = category.trim();
    if (difficulty && difficulty !== "ALL") filter.difficulty = difficulty.trim();
    if (!includeArchived) filter.isArchived = { $ne: true };
    if (search && search.trim()) {
      const escaped = search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const rx = new RegExp(escaped, "i");
      filter.$or = [
        { title: rx },
        { questionDescription: rx },
        { category: rx },
        { groupTag: rx },
      ];
    }

    const questions = await InterviewQuestion.find(filter).sort({ createdAt: -1 }).lean();
    if (questions.length === 0) return [];

    const qIds = questions.map((q) => q._id);
    const rubrics = await InterviewAnswerRubric.find({ questionId: { $in: qIds } }).lean();
    const rubricMap = new Map(rubrics.map((r) => [r.questionId.toString(), r]));

    return questions.map((q) => ({
      ...q,
      rubric: rubricMap.get(q._id.toString()) || null,
    }));
  }

  async updateQuestion(questionId, updateData) {
    return InterviewQuestion.findByIdAndUpdate(
      questionId,
      { $set: updateData },
      { new: true, runValidators: true }
    ).lean();
  }

  async upsertRubric(questionId, rubricData) {
    return InterviewAnswerRubric.findOneAndUpdate(
      { questionId },
      {
        $set: { ...rubricData, questionId },
        $inc: { rubricVersion: 1 },
      },
      { new: true, upsert: true, runValidators: true }
    ).lean();
  }

  async deleteQuestionAndRubric(questionId) {
    await InterviewAnswerRubric.deleteOne({ questionId });
    return InterviewQuestion.findByIdAndDelete(questionId).lean();
  }
}

module.exports = new InterviewQuestionRepository();
