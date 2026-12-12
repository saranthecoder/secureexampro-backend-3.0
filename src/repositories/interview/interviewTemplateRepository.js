const InterviewTemplate = require("../../models/interview/InterviewTemplate");

class InterviewTemplateRepository {
  async createTemplate(data) {
    return InterviewTemplate.create(data);
  }

  async findById(templateId) {
    return InterviewTemplate.findById(templateId).lean();
  }

  async findByCode(interviewCode) {
    return InterviewTemplate.findOne({ interviewCode: String(interviewCode || "").toUpperCase().trim() }).lean();
  }

  async findByTitle(title, excludeId = null) {
    const cleanTitle = String(title || "").trim();
    if (!cleanTitle) return null;
    const escaped = cleanTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const filter = { title: { $regex: new RegExp(`^${escaped}$`, "i") } };
    if (excludeId) {
      filter._id = { $ne: excludeId };
    }
    return InterviewTemplate.findOne(filter).lean();
  }

  async findAllForAdmin({ createdBy, category, difficulty, status, search } = {}) {
    const filter = {};
    if (createdBy) filter.createdBy = createdBy.toLowerCase().trim();
    if (category && category !== "ALL") filter.category = category.trim();
    if (difficulty && difficulty !== "ALL") filter.difficultyLevel = difficulty.trim();
    if (status && status !== "ALL") filter.status = status.trim();
    if (search && search.trim()) {
      const escaped = search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const rx = new RegExp(escaped, "i");
      filter.$or = [{ title: rx }, { interviewCode: rx }, { category: rx }, { description: rx }];
    }
    return InterviewTemplate.find(filter).sort({ createdAt: -1 }).lean();
  }

  async updateById(templateId, updateData) {
    return InterviewTemplate.findByIdAndUpdate(
      templateId,
      { $set: updateData },
      { new: true, runValidators: true }
    ).lean();
  }

  async deleteById(templateId) {
    return InterviewTemplate.findByIdAndDelete(templateId).lean();
  }

  async removeQuestionFromTemplates(questionId) {
    return InterviewTemplate.updateMany(
      { "questionSequence.questionId": questionId },
      { $pull: { questionSequence: { questionId } } }
    );
  }

  async findAssignedToCandidate(authUser) {
    const orFilters = [];
    if (authUser.email) {
      orFilters.push({ assignedCandidates: authUser.email.toLowerCase().trim() });
    }
    if (authUser.registerId) {
      orFilters.push({ assignedRegisterIds: authUser.registerId.toUpperCase().trim() });
    }
    if (authUser.batch) {
      orFilters.push({ assignedBatches: authUser.batch.trim() });
    }
    if (orFilters.length === 0) return [];

    return InterviewTemplate.find(
      {
        isEnabled: true,
        status: { $ne: "archived" },
        $or: orFilters,
      },
      {
        _id: 1,
        title: 1,
        interviewCode: 1,
        description: 1,
        category: 1,
        totalDurationMinutes: 1,
        numberOfQuestions: 1,
        difficultyLevel: 1,
        allowedLanguage: 1,
        totalMarks: 1,
        passingMarks: 1,
        maxAnswerDurationSeconds: 1,
        instructions: 1,
        availableFrom: 1,
        deadline: 1,
        allowedAttempts: 1,
        allowQuestionSkip: 1,
        isEnabled: 1,
        questionSequence: 1,
      }
    )
      .sort({ createdAt: -1 })
      .lean();
  }
}

module.exports = new InterviewTemplateRepository();
