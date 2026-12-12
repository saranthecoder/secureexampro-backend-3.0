function buildGreetingDialogue({ candidateName, category, title, totalQuestions }) {
  const firstName = (candidateName || "Candidate").trim().split(/\s+/)[0] || "Candidate";
  const topic = category || title || "technical concepts";
  return `Hello ${firstName}! I am Saru, your AI interviewer. Welcome to your ${title} interview. I will be asking you ${totalQuestions} structured question${
    totalQuestions === 1 ? "" : "s"
  } focused on ${topic}. Please answer each question clearly. Shall we begin?`;
}

function buildQuestionDialogue({ question, index, totalQuestions, isAfterAnswer = false }) {
  const promptText = String(question?.questionDescription || "").trim();
  if (index === 0) {
    return `Let's start with the fundamentals. ${promptText}`;
  }
  if (index === totalQuestions - 1) {
    return `${
      isAfterAnswer ? "Thank you for your answer. " : ""
    }Now for our final question (Question ${index + 1} of ${totalQuestions}): ${promptText}`;
  }
  return `${
    isAfterAnswer ? "Thank you for your answer. Let's move on to the next question. " : ""
  }Question ${index + 1} of ${totalQuestions}: ${promptText}`;
}

function buildClarificationDialogue() {
  return "Could you please explain that a little more?";
}

function buildSilencePromptDialogue() {
  return "Take your time. You can start when you are ready.";
}

function buildFollowUpDialogue(configuredFollowUpPrompt) {
  return `Thank you for sharing that. Before we move on, ${String(configuredFollowUpPrompt || "").trim()}`;
}

function buildClosingDialogue({ candidateName, title }) {
  const firstName = (candidateName || "Candidate").trim().split(/\s+/)[0] || "Candidate";
  return `Thank you for completing your ${title} interview, ${firstName}. This is Saru — all your responses have been saved and evaluated, and your final interview report is ready.`;
}

module.exports = {
  buildGreetingDialogue,
  buildQuestionDialogue,
  buildClarificationDialogue,
  buildSilencePromptDialogue,
  buildFollowUpDialogue,
  buildClosingDialogue,
};
