const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFile, execFileSync } = require("child_process");
const { promisify } = require("util");
const AppError = require("../../utils/AppError");
const {
  normalizeForNaturalSpeech,
  buildSsmlPrompt,
  buildGoogleSsmlPrompt,
} = require("./pronunciationNormalizer");

const execFileAsync = promisify(execFile);

const CACHE_DIR = path.resolve(
  process.env.INTERVIEW_TTS_CACHE_DIR || path.join(__dirname, "../../../uploads/tts_cache")
);

function ensureCacheDir() {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }
}

function resolveConfiguredProvider() {
  const forced = (process.env.INTERVIEW_TTS_PROVIDER || "").trim().toLowerCase();
  if (forced) return forced;
  if (process.env.GOOGLE_TTS_API_KEY && process.env.GOOGLE_TTS_API_KEY.trim()) return "google";
  if (process.env.AZURE_SPEECH_KEY && process.env.AZURE_SPEECH_KEY.trim()) return "azure";
  if (process.env.OPENAI_API_KEY && process.env.OPENAI_API_KEY.trim()) return "openai";
  return "system_native";
}

let cachedSystemFemaleVoice = null;

function resolveSystemFemaleIndianVoice() {
  if (cachedSystemFemaleVoice) return cachedSystemFemaleVoice;
  const preferredOrder = ["Veena", "Isha", "Tara", "Sangeeta", "Kavya", "Samantha"];
  try {
    if (process.platform === "darwin" && fs.existsSync("/usr/bin/say")) {
      const list = execFileSync("/usr/bin/say", ["-v", "?"], {
        encoding: "utf8",
        timeout: 3000,
      });
      const installed = new Set(
        list
          .split("\n")
          .map((line) => line.trim().split(/\s+(?=[a-z]{2}_[A-Z]{2}\b|\(|#)/)[0]?.trim())
          .filter(Boolean)
      );
      for (const candidate of preferredOrder) {
        if (installed.has(candidate)) {
          cachedSystemFemaleVoice = candidate;
          return candidate;
        }
      }
    }
  } catch {
    // Fall back cleanly if voice query fails
  }
  cachedSystemFemaleVoice = "Tara";
  return "Tara";
}

function resolveDefaultVoice(provider, accent = "en-IN") {
  if (process.env.INTERVIEW_TTS_VOICE && process.env.INTERVIEW_TTS_VOICE.trim()) {
    return process.env.INTERVIEW_TTS_VOICE.trim();
  }
  const isIndianEnglish = String(accent || "en-IN").toLowerCase().includes("in");
  if (provider === "google") {
    return isIndianEnglish ? "en-IN-Neural2-A" : "en-US-Neural2-F";
  }
  if (provider === "azure") {
    return isIndianEnglish ? "en-IN-NeerjaNeural" : "en-US-JennyNeural";
  }
  if (provider === "openai") {
    return "nova";
  }
  // Prefer Indian English female voices on macOS (Veena / Isha / Tara), never male Rishi / Aman
  return isIndianEnglish ? resolveSystemFemaleIndianVoice() : "Samantha";
}

async function synthesizeWithGoogle(text, accent) {
  const apiKey = (process.env.GOOGLE_TTS_API_KEY || "").trim();
  if (!apiKey) throw new Error("GOOGLE_TTS_API_KEY not configured");

  const voiceName = resolveDefaultVoice("google", accent);
  const languageCode = voiceName.startsWith("en-US") ? "en-US" : "en-IN";
  const res = await fetch(
    `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      signal: AbortSignal.timeout(15000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        input: { ssml: buildGoogleSsmlPrompt(text) },
        voice: { languageCode, name: voiceName },
        audioConfig: {
          audioEncoding: "MP3",
          speakingRate: 0.96,
          pitch: 0.0,
        },
      }),
    }
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Google TTS failed (${res.status}): ${errText.slice(0, 200)}`);
  }
  const data = await res.json();
  if (!data.audioContent) throw new Error("Google TTS returned empty audioContent.");
  return {
    buffer: Buffer.from(data.audioContent, "base64"),
    mimeType: "audio/mpeg",
    ext: "mp3",
    provider: "google",
    voice: voiceName,
  };
}

async function synthesizeWithAzure(text, accent) {
  const key = (process.env.AZURE_SPEECH_KEY || "").trim();
  const region = (process.env.AZURE_SPEECH_REGION || "centralindia").trim();
  if (!key) throw new Error("AZURE_SPEECH_KEY not configured");

  const voiceName = resolveDefaultVoice("azure", accent);
  const ssml = buildSsmlPrompt(text, voiceName);
  const res = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: "POST",
    signal: AbortSignal.timeout(15000),
    headers: {
      "Ocp-Apim-Subscription-Key": key,
      "Content-Type": "application/ssml+xml",
      "X-Microsoft-OutputFormat": "audio-24khz-96kbitrate-mono-mp3",
      "User-Agent": "SecureExamPro-InterviewTTS",
    },
    body: ssml,
  });
  if (!res.ok) {
    throw new Error(`Azure TTS failed (${res.status})`);
  }
  const arr = await res.arrayBuffer();
  return {
    buffer: Buffer.from(arr),
    mimeType: "audio/mpeg",
    ext: "mp3",
    provider: "azure",
    voice: voiceName,
  };
}

async function synthesizeWithOpenAI(text, accent) {
  const apiKey = (process.env.OPENAI_API_KEY || "").trim();
  if (!apiKey) throw new Error("OPENAI_API_KEY not configured");

  const voiceName = resolveDefaultVoice("openai", accent);
  const normalized = normalizeForNaturalSpeech(text);
  const res = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    signal: AbortSignal.timeout(15000),
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: process.env.INTERVIEW_OPENAI_TTS_MODEL || "tts-1",
      voice: voiceName,
      input: normalized,
      response_format: "mp3",
      speed: 0.98,
    }),
  });
  if (!res.ok) {
    throw new Error(`OpenAI TTS failed (${res.status})`);
  }
  const arr = await res.arrayBuffer();
  return {
    buffer: Buffer.from(arr),
    mimeType: "audio/mpeg",
    ext: "mp3",
    provider: "openai",
    voice: voiceName,
  };
}

async function synthesizeWithSystemNative(text, accent) {
  if (process.platform !== "darwin" || !fs.existsSync("/usr/bin/say")) {
    throw new Error("Native macOS TTS unavailable on non-Darwin host.");
  }
  ensureCacheDir();
  const normalized = normalizeForNaturalSpeech(text);
  const voiceName = resolveDefaultVoice("system_native", accent);
  const tempId = `${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const aiffPath = path.join(CACHE_DIR, `tmp_${tempId}.aiff`);
  const wavPath = path.join(CACHE_DIR, `tmp_${tempId}.wav`);

  try {
    await execFileAsync("/usr/bin/say", ["-v", voiceName, "-r", "174", normalized, "-o", aiffPath], {
      timeout: 15000,
    });
  } catch {
    // Fallback to verified Indian English / default female voice on macOS
    await execFileAsync("/usr/bin/say", ["-v", "Samantha", "-r", "174", normalized, "-o", aiffPath], {
      timeout: 15000,
    }).catch(async () => {
      await execFileAsync("/usr/bin/say", ["-r", "174", normalized, "-o", aiffPath], {
        timeout: 15000,
      });
    });
  }

  try {
    await execFileAsync("/usr/bin/afconvert", ["-f", "WAVE", "-d", "LEI16@22050", aiffPath, wavPath], {
      timeout: 15000,
    });
    const buffer = await fs.promises.readFile(wavPath);
    return {
      buffer,
      mimeType: "audio/wav",
      ext: "wav",
      provider: "system_native",
      voice: voiceName,
    };
  } finally {
    await Promise.all([
      fs.promises.unlink(aiffPath).catch(() => {}),
      fs.promises.unlink(wavPath).catch(() => {}),
    ]);
  }
}

class TtsService {
  async synthesizeSpeech({ text, accent = "en-IN" }) {
    const cleanText = String(text || "").trim();
    if (!cleanText) {
      throw new AppError("Speech text is required for TTS generation.", 400);
    }
    if (cleanText.length > 3500) {
      throw new AppError("Speech text exceeds maximum length (3500 characters).", 400);
    }

    ensureCacheDir();
    const provider = resolveConfiguredProvider();
    const voice = resolveDefaultVoice(provider, accent);
    const normalizedText = normalizeForNaturalSpeech(cleanText);
    const hash = crypto
      .createHash("sha256")
      .update(`${provider}::${voice}::${accent}::${normalizedText}`)
      .digest("hex")
      .slice(0, 24);

    // Check file cache first (supports both .mp3 and .wav)
    for (const [ext, mimeType] of [
      ["mp3", "audio/mpeg"],
      ["wav", "audio/wav"],
    ]) {
      const cachedPath = path.join(CACHE_DIR, `${hash}.${ext}`);
      if (fs.existsSync(cachedPath)) {
        const buffer = await fs.promises.readFile(cachedPath);
        if (buffer.length > 0) {
          return {
            buffer,
            mimeType,
            provider,
            voice,
            normalizedText,
            cached: true,
          };
        }
      }
    }

    // Attempt configured primary provider, falling back cleanly across alternatives
    const attempts = [];
    if (provider === "google") attempts.push(synthesizeWithGoogle, synthesizeWithSystemNative);
    else if (provider === "azure") attempts.push(synthesizeWithAzure, synthesizeWithSystemNative);
    else if (provider === "openai") attempts.push(synthesizeWithOpenAI, synthesizeWithSystemNative);
    else attempts.push(synthesizeWithSystemNative);

    let lastErr = null;
    for (const fn of attempts) {
      try {
        const result = await fn(cleanText, accent);
        if (result && result.buffer && result.buffer.length > 0) {
          const outPath = path.join(CACHE_DIR, `${hash}.${result.ext}`);
          await fs.promises.writeFile(outPath, result.buffer).catch(() => {});
          return {
            buffer: result.buffer,
            mimeType: result.mimeType,
            provider: result.provider,
            voice: result.voice,
            normalizedText,
            cached: false,
          };
        }
      } catch (err) {
        lastErr = err;
      }
    }

    throw new AppError(
      `TTS speech synthesis failed: ${lastErr?.message || "No active TTS engine available."}`,
      503
    );
  }
}

module.exports = new TtsService();
module.exports.resolveConfiguredProvider = resolveConfiguredProvider;
module.exports.resolveDefaultVoice = resolveDefaultVoice;
