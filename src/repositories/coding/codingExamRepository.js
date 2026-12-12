const CodingExam = require("../../models/CodingExam");
const CodingExamSettings = require("../../models/CodingExamSettings");

class CodingExamRepository {
  async createExam(data) {
    return CodingExam.create(data);
  }

  async findById(examId) {
    return CodingExam.findById(examId).lean();
  }

  async findByCode(examCode) {
    return CodingExam.findOne({ examCode: examCode.toUpperCase().trim() }).lean();
  }

  async findByTitle(title, excludeExamId = null) {
    const cleanTitle = String(title || "").trim();
    if (!cleanTitle) return null;
    const escaped = cleanTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const filter = { title: { $regex: new RegExp(`^${escaped}$`, "i") } };
    if (excludeExamId) {
      filter._id = { $ne: excludeExamId };
    }
    return CodingExam.findOne(filter).lean();
  }

  async findAllForAdmin({ createdBy } = {}) {
    const filter = {};
    if (createdBy) {
      filter.createdBy = createdBy.toLowerCase().trim();
    }
    return CodingExam.find(filter).sort({ createdAt: -1 }).lean();
  }

  async updateById(examId, updateData) {
    return CodingExam.findByIdAndUpdate(examId, { $set: updateData }, { new: true, runValidators: true }).lean();
  }

  async deleteById(examId) {
    await CodingExamSettings.deleteOne({ examId });
    return CodingExam.findByIdAndDelete(examId).lean();
  }

  async addQuestionRef(examId, questionId, totalMarks) {
    return CodingExam.findByIdAndUpdate(
      examId,
      {
        $addToSet: { questionIds: questionId },
        ...(totalMarks !== undefined ? { $set: { totalMarks } } : {}),
      },
      { new: true }
    ).lean();
  }

  async removeQuestionRefFromAllExams(questionId) {
    const affected = await CodingExam.find({ questionIds: questionId }, { _id: 1 }).lean();
    if (affected.length > 0) {
      await CodingExam.updateMany({ questionIds: questionId }, { $pull: { questionIds: questionId } });
    }
    return affected.map((e) => e._id);
  }

  async assignTargets(examId, { candidateEmails = [], registerIds = [], batches = [] }) {
    const addToSet = {};
    if (candidateEmails.length > 0) {
      addToSet.assignedCandidates = { $each: candidateEmails.map((e) => e.toLowerCase().trim()) };
    }
    if (registerIds.length > 0) {
      addToSet.assignedRegisterIds = { $each: registerIds.map((r) => r.toUpperCase().trim()) };
    }
    if (batches.length > 0) {
      addToSet.assignedBatches = { $each: batches.map((b) => b.trim()) };
    }
    if (Object.keys(addToSet).length === 0) {
      return this.findById(examId);
    }
    return CodingExam.findByIdAndUpdate(examId, { $addToSet: addToSet }, { new: true }).lean();
  }

  async findAssignedForCandidate({ email, registerId, batch }) {
    const orConditions = [];
    if (email) orConditions.push({ assignedCandidates: email.toLowerCase().trim() });
    if (registerId) orConditions.push({ assignedRegisterIds: registerId.toUpperCase().trim() });
    if (batch) orConditions.push({ assignedBatches: batch.trim() });
    if (orConditions.length === 0) return [];

    return CodingExam.find({
      status: "published",
      $or: orConditions,
    })
      .sort({ startTime: 1 })
      .lean();
  }

  async getSettings(examId) {
    return CodingExamSettings.findOne({ examId }).lean();
  }

  async upsertSettings(examId, settingsData) {
    const flatSet = { examId };
    const nestedKeys = ["outputComparison", "clipboardRestrictions", "keyboardRestrictions", "kioskMode"];
    for (const [k, v] of Object.entries(settingsData || {})) {
      if (nestedKeys.includes(k) && v && typeof v === "object" && !Array.isArray(v)) {
        for (const [subKey, subVal] of Object.entries(v)) {
          flatSet[`${k}.${subKey}`] = subVal;
        }
      } else {
        flatSet[k] = v;
      }
    }
    return CodingExamSettings.findOneAndUpdate(
      { examId },
      { $set: flatSet },
      { new: true, upsert: true, runValidators: true }
    ).lean();
  }
}

module.exports = new CodingExamRepository();
