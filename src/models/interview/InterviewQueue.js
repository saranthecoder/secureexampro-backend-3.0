const mongoose = require("mongoose");

const queueEntrySchema = new mongoose.Schema(
  {
    studentEmail: { type: String, required: true, lowercase: true, trim: true },
    studentName: { type: String, default: "", trim: true },
    registerId: { type: String, default: "", trim: true, uppercase: true },
    batch: { type: String, default: "", trim: true },
    tokenNumber: { type: Number, required: true },
    status: {
      type: String,
      enum: ["waiting", "scheduled", "in_interview", "completed", "no_show", "left"],
      default: "scheduled",
    },
    panelNumber: { type: Number, default: 0 },
    assignedRoom: { type: String, default: "" },
    slotStartTime: { type: Date, default: null },
    slotEndTime: { type: Date, default: null },
    joinedAt: { type: Date, default: Date.now },
    calledAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    notes: { type: String, default: "" },
  },
  { _id: false }
);

const interviewQueueSchema = new mongoose.Schema(
  {
    queueCode: { type: String, required: true, unique: true, uppercase: true, trim: true },
    title: { type: String, required: true, trim: true, default: "HR Panel Interview Queue" },
    description: { type: String, default: "", trim: true },
    status: {
      type: String,
      enum: ["open", "paused", "closed"],
      default: "open",
    },
    startTime: { type: Date, default: () => new Date() },
    slotDurationMinutes: { type: Number, default: 15, min: 1, max: 240 },
    bufferMinutes: { type: Number, default: 0, min: 0, max: 120 },
    numberOfRooms: { type: Number, default: 3, min: 1, max: 100 },
    roomPrefix: { type: String, default: "Panel", trim: true },
    nextTokenNumber: { type: Number, default: 1 },
    entries: { type: [queueEntrySchema], default: [] },
    createdBy: { type: String, default: "", lowercase: true, trim: true },
  },
  { timestamps: true }
);

interviewQueueSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.model("InterviewQueue", interviewQueueSchema);
