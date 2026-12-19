const mongoose = require("mongoose");

const classroomParticipantSchema = new mongoose.Schema(
  {
    studentEmail: { type: String, required: true, lowercase: true, trim: true },
    studentName: { type: String, default: "", trim: true },
    registerId: { type: String, default: "", uppercase: true, trim: true },
    batch: { type: String, default: "", trim: true },
    status: {
      type: String,
      enum: ["pending", "admitted", "rejected", "terminated"],
      default: "pending",
    },
    requestedAt: { type: Date, default: Date.now },
    admittedAt: { type: Date, default: null },
    rejectedAt: { type: Date, default: null },
    seatRow: { type: Number, default: 0 },
    seatCol: { type: Number, default: 0 },
    seatLabel: { type: String, default: "", trim: true },
    currentRoundStatus: {
      type: String,
      enum: ["waiting", "in_exam", "submitted", "terminated"],
      default: "waiting",
    },
    lastRoundSubmitted: { type: Number, default: 0 },
    violationCount: { type: Number, default: 0 },
    lastViolationReason: { type: String, default: "", trim: true },
    screenShareActive: { type: Boolean, default: false },
    cameraActive: { type: Boolean, default: false },
  },
  { _id: false }
);

const classroomRoundSchema = new mongoose.Schema(
  {
    roundIndex: { type: Number, required: true, min: 1 },
    examCode: { type: String, required: true, uppercase: true, trim: true },
    examId: { type: String, default: "", trim: true },
    examTitle: { type: String, default: "", trim: true },
    examType: {
      type: String,
      enum: ["cbt", "notepad", "coding", "interview"],
      required: true,
    },
    allocationMode: {
      type: String,
      enum: ["sets", "shuffle_qa", "random_draw", "individual"],
      default: "sets",
    },
    scheduledStartTime: { type: Date, default: null },
    scheduledEndTime: { type: Date, default: null },
    autoLaunch: { type: Boolean, default: true },
    customSetCount: { type: Number, default: 1, min: 0, max: 12 },
    customSetLabels: { type: [String], default: [] },
    customQuestionsPerStudent: { type: Number, default: 0 },
    status: {
      type: String,
      enum: ["scheduled", "live", "closed"],
      default: "scheduled",
    },
    launchedAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
    conflictCount: { type: Number, default: 0 },
    allocatedCount: { type: Number, default: 0 },
  },
  { _id: false }
);

const classroomSessionSchema = new mongoose.Schema(
  {
    classroomCode: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
      index: true,
    },
    title: { type: String, required: true, default: "Live Examination Classroom", trim: true },
    roomName: { type: String, required: true, default: "Hall A", trim: true },
    status: {
      type: String,
      enum: ["lobby", "seating_assigned", "in_progress", "completed"],
      default: "lobby",
      index: true,
    },
    seatingConfig: {
      rows: { type: Number, default: 5, min: 1, max: 40 },
      columns: { type: Number, default: 6, min: 1, max: 40 },
      neighborMode: { type: String, enum: ["8-way", "4-way"], default: "8-way" },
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
      seatingAssigned: { type: Boolean, default: false },
      seatingAssignedAt: { type: Date, default: null },
    },
    participants: { type: [classroomParticipantSchema], default: [] },
    rounds: { type: [classroomRoundSchema], default: [] },
    roundsLocked: { type: Boolean, default: false },
    roundsLockedAt: { type: Date, default: null },
    activeRoundIndex: { type: Number, default: 0 },
    createdBy: { type: String, default: "", lowercase: true, trim: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model("ClassroomSession", classroomSessionSchema);
