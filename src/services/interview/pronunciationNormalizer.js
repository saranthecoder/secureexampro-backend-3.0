const JAVA_TECH_PRONUNCIATION_RULES = [
  [/\bJavaScript\b/g, "Java Script"],
  [/\bTypeScript\b/g, "Type Script"],
  [/\bReactJS\b/gi, "React J S"],
  [/\bNode\.?js\b/gi, "Node J S"],
  [/\bMySQL\b/gi, "My Sequel"],
  [/\bPostgreSQL\b/gi, "Post gres Q L"],
  [/\bSQL\b/g, "S Q L"],
  [/\bJDBC\b/g, "J D B C"],
  [/\bJVM\b/g, "J V M"],
  [/\bJDK\b/g, "J D K"],
  [/\bJRE\b/g, "J R E"],
  [/\bOOP\b/g, "O O P"],
  [/\bHTML\b/g, "H T M L"],
  [/\bCSS\b/g, "C S S"],
  [/\bJSON\b/g, "Jason"],
  [/\bAPI\b/g, "A P I"],
  [/\bAPIs\b/g, "A P Is"],
  [/\bREST\b/g, "Rest"],
  [/\bHTTP\b/g, "H T T P"],
  [/\bCRUD\b/g, "C R U D"],
  [/\bDSA\b/g, "D S A"],
  [/\bAI\b/g, "A I"],
  [/\bTTS\b/g, "T T S"],
  [/\bSTT\b/g, "S T T"],
  [/\bHashMap\b/g, "Hash Map"],
  [/\bHashSet\b/g, "Hash Set"],
  [/\bArrayList\b/g, "Array List"],
  [/\bLinkedList\b/g, "Linked List"],
  [/\bTreeMap\b/g, "Tree Map"],
  [/\bNullPointerException\b/g, "Null Pointer Exception"],
  [/\bRuntimeException\b/g, "Runtime Exception"],
  [/\bClassCastException\b/g, "Class Cast Exception"],
  [/\bStackOverflowError\b/g, "Stack Overflow Error"],
  [/\bThrowable\b/g, "Throw-able"],
  [/\bJVM\b/gi, "J V M"],
  [/\bSpringBoot\b/gi, "Spring Boot"],
];

function escapeXml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function normalizeForNaturalSpeech(rawText) {
  let text = String(rawText || "").replace(/\s+/g, " ").trim();
  if (!text) return "";

  for (const [pattern, replacement] of JAVA_TECH_PRONUNCIATION_RULES) {
    text = text.replace(pattern, replacement);
  }

  // Smooth phrasing around colons/semicolons so voices insert a natural breath pause
  text = text.replace(/\s*:\s*/g, ", ").replace(/\s*;\s*/g, ". ");
  return text;
}

function buildSsmlPrompt(rawText, voiceName = "en-IN-NeerjaNeural") {
  const normalized = normalizeForNaturalSpeech(rawText);
  const escaped = escapeXml(normalized)
    .replace(/\.\s+/g, '. <break time="320ms"/> ')
    .replace(/\?\s+/g, '? <break time="350ms"/> ');

  return `<speak version="1.0" xml:lang="en-IN"><voice name="${escapeXml(
    voiceName
  )}"><prosody rate="0.96" pitch="0%">${escaped}</prosody></voice></speak>`;
}

function buildGoogleSsmlPrompt(rawText) {
  const normalized = normalizeForNaturalSpeech(rawText);
  const escaped = escapeXml(normalized)
    .replace(/\.\s+/g, '. <break time="320ms"/> ')
    .replace(/\?\s+/g, '? <break time="350ms"/> ');
  return `<speak>${escaped}</speak>`;
}

module.exports = {
  normalizeForNaturalSpeech,
  buildSsmlPrompt,
  buildGoogleSsmlPrompt,
};
