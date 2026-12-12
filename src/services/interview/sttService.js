const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const AppError = require("../../utils/AppError");

const AUDIO_ROOT = path.resolve(
  process.env.INTERVIEW_AUDIO_DIR || path.join(__dirname, "../../../uploads/interview_audio")
);

const LANGUAGE_TO_CODES = {
  english: { iso639: "en", bcp47: "en-IN" },
  "english (india)": { iso639: "en", bcp47: "en-IN" },
  "english (us)": { iso639: "en", bcp47: "en-US" },
  hindi: { iso639: "hi", bcp47: "hi-IN" },
  tamil: { iso639: "ta", bcp47: "ta-IN" },
  telugu: { iso639: "te", bcp47: "te-IN" },
};

function resolveLanguageCodes(languageLabel = "English") {
  const key = String(languageLabel || "English").trim().toLowerCase();
  return LANGUAGE_TO_CODES[key] || { iso639: "en", bcp47: "en-IN" };
}

function resolveConfiguredSttProvider() {
  const forced = (process.env.INTERVIEW_STT_PROVIDER || "").trim().toLowerCase();
  if (forced) return forced;
  if (process.env.OPENAI_API_KEY && process.env.OPENAI_API_KEY.trim()) return "whisper";
  if (process.env.DEEPGRAM_API_KEY && process.env.DEEPGRAM_API_KEY.trim()) return "deepgram";
  return "browser_hybrid";
}

function getSafeAudioExtension(mimeType = "") {
  const lower = String(mimeType).toLowerCase();
  if (lower.includes("wav")) return "wav";
  if (lower.includes("mp4") || lower.includes("m4a")) return "m4a";
  if (lower.includes("ogg")) return "ogg";
  return "webm";
}

async function transcribeWithOpenAI({ buffer, mimeType, language }) {
  const apiKey = (process.env.OPENAI_API_KEY || "").trim();
  if (!apiKey) throw new Error("OPENAI_API_KEY not configured");

  const { iso639 } = resolveLanguageCodes(language);
  const ext = getSafeAudioExtension(mimeType);
  const form = new FormData();
  form.append("file", new Blob([buffer], { type: mimeType || "audio/webm" }), `answer.${ext}`);
  form.append("model", process.env.INTERVIEW_OPENAI_STT_MODEL || "whisper-1");
  form.append("language", iso639);
  form.append("response_format", "verbose_json");

  const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    signal: AbortSignal.timeout(15000),
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`OpenAI STT failed (${res.status}): ${errText.slice(0, 200)}`);
  }
  const data = await res.json();
  return {
    transcript: String(data.text || "").trim(),
    sttSource: "whisper",
    confidence: 0.92,
  };
}

async function transcribeWithDeepgram({ buffer, mimeType, language }) {
  const apiKey = (process.env.DEEPGRAM_API_KEY || "").trim();
  if (!apiKey) throw new Error("DEEPGRAM_API_KEY not configured");

  const { bcp47 } = resolveLanguageCodes(language);
  const url = `https://api.deepgram.com/v1/listen?model=nova-2&smart_format=true&punctuate=true&language=${encodeURIComponent(
    bcp47
  )}`;

  const res = await fetch(url, {
    method: "POST",
    signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: `Token ${apiKey}`,
      "Content-Type": mimeType || "audio/webm",
    },
    body: buffer,
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Deepgram STT failed (${res.status}): ${errText.slice(0, 200)}`);
  }
  const data = await res.json();
  const alt = data?.results?.channels?.[0]?.alternatives?.[0];
  return {
    transcript: String(alt?.transcript || "").trim(),
    sttSource: "deepgram",
    confidence: typeof alt?.confidence === "number" ? Number(alt.confidence.toFixed(3)) : null,
  };
}

async function persistRetainedAudioIfConfigured({
  retentionPolicy,
  sessionId,
  buffer,
  mimeType,
}) {
  const effectivePolicy =
    retentionPolicy || process.env.INTERVIEW_AUDIO_RETENTION || "delete_after_transcription";

  if (effectivePolicy !== "retain_for_review") {
    return { audioStorageKey: "", retained: false };
  }

  const safeSessionDir = String(sessionId).replace(/[^a-zA-Z0-9_-]/g, "");
  const dirPath = path.join(AUDIO_ROOT, safeSessionDir);
  await fs.promises.mkdir(dirPath, { recursive: true });

  const ext = getSafeAudioExtension(mimeType);
  const fileName = `${Date.now()}_${crypto.randomBytes(5).toString("hex")}.${ext}`;
  const fullPath = path.join(dirPath, fileName);
  await fs.promises.writeFile(fullPath, buffer);

  return {
    audioStorageKey: `${safeSessionDir}/${fileName}`,
    retained: true,
  };
}

function resolveRetainedAudioPath(audioStorageKey) {
  const cleanKey = String(audioStorageKey || "").trim();
  if (!cleanKey || cleanKey.includes("..")) {
    throw new AppError("Invalid audio storage key.", 400);
  }
  const resolved = path.resolve(AUDIO_ROOT, cleanKey);
  if (!resolved.startsWith(AUDIO_ROOT)) {
    throw new AppError("Forbidden audio path traversal detected.", 403);
  }
  return resolved;
}

class SttService {
  async transcribeAudio({
    buffer,
    mimeType = "audio/webm",
    language = "English",
    clientTranscript = "",
    sessionId,
    retentionPolicy = "delete_after_transcription",
  }) {
    if (!buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new AppError("Recorded audio payload is empty.", 400);
    }

    const provider = resolveConfiguredSttProvider();
    const cleanClientTranscript = String(clientTranscript || "").trim();

    let result = null;
    let providerError = null;

    if (provider === "whisper") {
      try {
        result = await transcribeWithOpenAI({ buffer, mimeType, language });
      } catch (err) {
        providerError = err.message;
      }
    } else if (provider === "deepgram") {
      try {
        result = await transcribeWithDeepgram({ buffer, mimeType, language });
      } catch (err) {
        providerError = err.message;
      }
    }

    if (!result) {
      result = {
        transcript: cleanClientTranscript,
        sttSource: cleanClientTranscript ? "browser_stt" : "browser_stt",
        confidence: cleanClientTranscript ? 0.85 : null,
        cloudProviderUnavailable: provider !== "browser_hybrid",
        fallbackNote: providerError || (cleanClientTranscript ? "" : "No speech detected in audio or cloud STT key not set. Review or type transcript before submitting."),
      };
    }

    const storage = await persistRetainedAudioIfConfigured({
      retentionPolicy,
      sessionId,
      buffer,
      mimeType,
    });

    return {
      ...result,
      ...storage,
      audioMimeType: mimeType,
      bytesReceived: buffer.length,
      languageCodes: resolveLanguageCodes(language),
    };
  }
}

module.exports = new SttService();
module.exports.resolveLanguageCodes = resolveLanguageCodes;
module.exports.resolveConfiguredSttProvider = resolveConfiguredSttProvider;
module.exports.resolveRetainedAudioPath = resolveRetainedAudioPath;
