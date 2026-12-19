const express = require("express");
const router = express.Router();
const {
  getClassroomCatalog,
  listClassrooms,
  createClassroom,
  getClassroomState,
  updateClassroomRounds,
  setRoundsLock,
  joinClassroom,
  admitOrRejectParticipants,
  assignSeating,
  swapOrBlockDesk,
  launchRound,
  closeRound,
  updateParticipantStatus,
  getActiveClassroomExamMap,
  endClassroomDrive,
  updateClassroomDetails,
  deleteClassroom,
} = require("../controller/classroomController");

router.get("/catalog", getClassroomCatalog);
router.get("/exam-map", getActiveClassroomExamMap);
router.get("/", listClassrooms);
router.post("/create", createClassroom);
router.get("/:code", getClassroomState);
router.put("/:code/rounds", updateClassroomRounds);
router.patch("/:code/rounds/lock", setRoundsLock);
router.post("/:code/join", joinClassroom);
router.patch("/:code/admit", admitOrRejectParticipants);
router.post("/:code/seating", assignSeating);
router.patch("/:code/seating/swap", swapOrBlockDesk);
router.post("/:code/rounds/:roundIndex/launch", launchRound);
router.post("/:code/rounds/:roundIndex/close", closeRound);
router.post("/:code/end-drive", endClassroomDrive);
router.patch("/:code/participant-status", updateParticipantStatus);
router.patch("/:code", updateClassroomDetails);
router.delete("/:code", deleteClassroom);

module.exports = router;
