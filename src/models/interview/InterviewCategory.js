const mongoose = require("mongoose");

const interviewCategorySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    description: { type: String, default: "", trim: true },
    isDefault: { type: Boolean, default: false },
    createdBy: { type: String, default: "system", lowercase: true, trim: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model("InterviewCategory", interviewCategorySchema);
