require("dotenv").config();
const http = require("http");
const express = require("express");
const app = express();
const connectDB = require("./src/config/db");
const proctorStreamHub = require("./src/services/proctorStreamHub");

const authRoutes = require("./src/routes/authRoutes");
const examRoutes = require("./src/routes/examRoutes");
const codingRoutes = require("./src/routes/codingRoutes");
const interviewRoutes = require("./src/routes/interviewRoutes");
const classroomRoutes = require("./src/routes/classroomRoutes");
const { syncScheduledClassrooms } = require("./src/services/classroomSessionService");
const examController = require("./src/controller/examController");
const cors = require("cors");

connectDB();

app.use(cors({
  origin: "*",
  methods: "GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS",
  credentials: true,
  allowedHeaders: "Origin,X-Requested-With,Content-Type,Accept,Authorization,X-Exam-Session-Id,X-Idempotency-Key"
}));
app.use(express.json({ limit: "10mb" }));

app.use("/api/auth", authRoutes);
app.use("/api/exam", examRoutes);
app.use("/api/coding", codingRoutes);
app.use("/api/interview", interviewRoutes);
app.use("/api/classroom", classroomRoutes);

app.get("/", (req, res) => {
  res.send("Exam Backend Running");
});

const PORT = process.env.PORT || 5000;
const server = http.createServer(app);
proctorStreamHub.attach(server);

server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  console.log(`📡 Live Proctor WebSocket signaling enabled at /ws/proctor`);
  console.log(`📧 Mail config: BREVO_API_KEY=${process.env.BREVO_API_KEY ? "SET(" + process.env.BREVO_API_KEY.length + " chars)" : "NOT SET"}`);
  console.log(`📧 Mail config: BREVO_SMTP_KEY=${process.env.BREVO_SMTP_KEY ? "SET(" + process.env.BREVO_SMTP_KEY.length + " chars)" : "NOT SET"}`);
  console.log(`📧 Mail config: BREVO_SMTP_USER=${process.env.BREVO_SMTP_USER || "NOT SET"}`);
  console.log(`📧 Mail config: BREVO_SMTP_SENDER=${process.env.BREVO_SMTP_SENDER || "NOT SET"}`);

  // Check scheduled Classroom rounds every 1s so exact start/end times auto-launch/close right on time
  let classroomSyncInFlight = false;
  setInterval(() => {
    const mongoose = require("mongoose");
    if (mongoose.connection.readyState !== 1) return;
    if (classroomSyncInFlight) return;
    classroomSyncInFlight = true;
    syncScheduledClassrooms(null, examController.syncSeatingSetAllocations)
      .catch((err) => {
        console.error("Scheduled classroom sync error:", err.message);
      })
      .finally(() => {
        classroomSyncInFlight = false;
      });
  }, 1000);
});
