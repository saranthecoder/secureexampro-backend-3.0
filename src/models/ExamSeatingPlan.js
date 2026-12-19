const mongoose = require("mongoose");

const seatEntrySchema = new mongoose.Schema(
  {
    row: { type: Number, required: true, min: 1 },
    col: { type: Number, required: true, min: 1 },
    seatLabel: { type: String, required: true, trim: true },
    blocked: { type: Boolean, default: false },
    studentEmail: { type: String, default: "", lowercase: true, trim: true },
    studentName: { type: String, default: "", trim: true },
    registerId: { type: String, default: "", uppercase: true, trim: true },
    assignedSet: { type: String, default: "", trim: true },
    assignedQuestionIds: [{ type: String }],
    questionOrder: [{ type: Number }],
    optionOrder: { type: mongoose.Schema.Types.Mixed, default: {} },
    seatSeed: { type: String, default: "" },
  },
  { _id: false }
);

const examSeatingPlanSchema = new mongoose.Schema(
  {
    examCode: { type: String, required: true, uppercase: true, trim: true, index: true },
    examTitle: { type: String, default: "", trim: true },
    examType: {
      type: String,
      enum: ["cbt", "notepad", "coding"],
      default: "cbt",
    },
    roomName: { type: String, required: true, default: "Hall A", trim: true },
    rows: { type: Number, required: true, min: 1, max: 40 },
    columns: { type: Number, required: true, min: 1, max: 40 },
    neighborMode: {
      type: String,
      enum: ["8-way", "4-way"],
      default: "8-way",
    },
    seatingOrderMode: {
      type: String,
      enum: ["fisher_yates", "register_id", "snake"],
      default: "fisher_yates",
    },
    blockedSeats: [
      {
        row: { type: Number, required: true },
        col: { type: Number, required: true },
        _id: false,
      },
    ],
    seats: {
      type: [seatEntrySchema],
      default: [],
    },
    totalDesks: { type: Number, default: 0 },
    occupiedCount: { type: Number, default: 0 },
    conflictCount: { type: Number, default: 0 },
    conflicts: [
      {
        row: Number,
        col: Number,
        neighborRow: Number,
        neighborCol: Number,
        reason: String,
        _id: false,
      },
    ],
    createdBy: { type: String, default: "" },
    headCount: { type: Number, default: 0 },
    customSetCount: { type: Number, default: 4 },
    customSetLabels: { type: [String], default: [] },
    customQuestionsPerStudent: { type: Number, default: 0 },
    shuffleSeed: { type: String, default: "" },
    status: {
      type: String,
      enum: ["draft", "saved"],
      default: "saved",
    },
    savedAt: { type: Date, default: Date.now },
    setMappings: [
      {
        setName: { type: String, trim: true },
        sourceSetName: { type: String, trim: true, default: "" },
        questionOrder: [{ type: Number }],
        assignedQuestionIds: [{ type: String }],
        _id: false,
      },
    ],
  },
  { timestamps: true }
);

examSeatingPlanSchema.index({ examCode: 1, roomName: 1 }, { unique: true });

module.exports = mongoose.model("ExamSeatingPlan", examSeatingPlanSchema);
