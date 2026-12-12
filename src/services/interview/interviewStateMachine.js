const AppError = require("../../utils/AppError");
const { INTERVIEW_STATES } = require("../../models/interview/InterviewSession");

const ALLOWED_TRANSITIONS = {
  NOT_STARTED: ["INITIALIZING"],
  INITIALIZING: ["INTERVIEWER_SPEAKING", "INTERRUPTED", "COMPLETED"],
  INTERVIEWER_SPEAKING: ["WAITING_FOR_STUDENT", "STUDENT_SPEAKING", "PROCESSING_ANSWER", "PAUSED", "INTERRUPTED", "COMPLETED"],
  WAITING_FOR_STUDENT: ["STUDENT_SPEAKING", "PROCESSING_ANSWER", "INTERVIEWER_SPEAKING", "PAUSED", "INTERRUPTED", "COMPLETED"],
  // CRITICAL GUARD: STUDENT_SPEAKING can NEVER jump directly to MOVING_TO_NEXT_QUESTION
  STUDENT_SPEAKING: ["PROCESSING_ANSWER", "WAITING_FOR_STUDENT", "PAUSED", "INTERRUPTED", "COMPLETED"],
  PROCESSING_ANSWER: ["EVALUATING_ANSWER", "INTERVIEWER_SPEAKING", "INTERRUPTED", "COMPLETED"],
  EVALUATING_ANSWER: ["MOVING_TO_NEXT_QUESTION", "INTERVIEWER_SPEAKING", "COMPLETED", "INTERRUPTED"],
  MOVING_TO_NEXT_QUESTION: ["INTERVIEWER_SPEAKING", "COMPLETED", "INTERRUPTED"],
  PAUSED: ["INTERVIEWER_SPEAKING", "WAITING_FOR_STUDENT", "COMPLETED", "INTERRUPTED"],
  INTERRUPTED: ["INTERVIEWER_SPEAKING", "WAITING_FOR_STUDENT", "COMPLETED"],
  COMPLETED: [],
};

function assertValidStateName(state) {
  if (!INTERVIEW_STATES.includes(state)) {
    throw new AppError(`Invalid interview conversation state: '${state}'.`, 400);
  }
}

function canTransition(fromState, toState) {
  assertValidStateName(fromState);
  assertValidStateName(toState);
  if (fromState === toState) return true;
  const allowed = ALLOWED_TRANSITIONS[fromState] || [];
  return allowed.includes(toState);
}

function assertTransition(fromState, toState, customMessage = null) {
  if (!canTransition(fromState, toState)) {
    throw new AppError(
      customMessage || `Invalid conversation state transition from '${fromState}' to '${toState}'.`,
      409
    );
  }
}

function assertNotStillSpeakingBeforeAdvance(currentState) {
  if (currentState === "STUDENT_SPEAKING") {
    throw new AppError(
      "Cannot move to the next question while the student is still speaking. Complete or submit the current answer first.",
      409
    );
  }
}

module.exports = {
  INTERVIEW_STATES,
  ALLOWED_TRANSITIONS,
  assertValidStateName,
  canTransition,
  assertTransition,
  assertNotStillSpeakingBeforeAdvance,
};
