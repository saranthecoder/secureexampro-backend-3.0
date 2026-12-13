const crypto = require("crypto");
const User = require("../models/User");
const AppError = require("../utils/AppError");

function getJwtSecret() {
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.trim()) {
    return process.env.JWT_SECRET.trim();
  }
  const seed = process.env.MONGO_URI || "secure-exam-pro-coding-secret";
  return crypto.createHash("sha256").update(`sep_jwt_${seed}`).digest("hex");
}

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(JSON.stringify(input));
  return buf.toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function base64UrlDecode(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  return Buffer.from(padded, "base64").toString("utf8");
}

function signAuthToken(user, expiresInSeconds) {
  const ttl =
    Number(expiresInSeconds) > 0
      ? Number(expiresInSeconds)
      : ["admin", "examiner"].includes(user.role)
        ? 7 * 24 * 60 * 60
        : 24 * 60 * 60;
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode({ alg: "HS256", typ: "JWT" });
  const payload = base64UrlEncode({
    sub: user._id ? user._id.toString() : user.id,
    email: (user.email || "").toLowerCase().trim(),
    role: user.role,
    registerId: user.registerId || user.rollNumber || "",
    name: user.name || "",
    iat: now,
    exp: now + ttl,
  });
  const sig = crypto
    .createHmac("sha256", getJwtSecret())
    .update(`${header}.${payload}`)
    .digest("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");

  return `${header}.${payload}.${sig}`;
}

function verifyAuthToken(token, { allowExpired = false, maxExpiredAgeSeconds = 30 * 24 * 60 * 60 } = {}) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) {
    throw new AppError("Invalid authentication token format.", 401);
  }
  const [header, payload, signature] = parts;
  const expectedSig = crypto
    .createHmac("sha256", getJwtSecret())
    .update(`${header}.${payload}`)
    .digest("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");

  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    throw new AppError("Invalid authentication token signature.", 401);
  }

  let decoded;
  try {
    decoded = JSON.parse(base64UrlDecode(payload));
  } catch {
    throw new AppError("Malformed authentication token payload.", 401);
  }

  const now = Math.floor(Date.now() / 1000);
  if (!decoded.exp) {
    throw new AppError("Authentication token missing expiry.", 401);
  }
  if (decoded.exp < now) {
    if (!allowExpired || now - decoded.exp > maxExpiredAgeSeconds) {
      throw new AppError("Authentication token expired.", 401);
    }
  }

  return decoded;
}

async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || "";
    if (!authHeader.startsWith("Bearer ")) {
      throw new AppError("Authentication required. Missing Bearer token.", 401);
    }

    const token = authHeader.slice(7).trim();
    const claims = verifyAuthToken(token);

    let dbUser = null;
    if (claims.sub) {
      dbUser = await User.findById(claims.sub).lean().catch(() => null);
    }
    if (!dbUser && claims.email) {
      dbUser = await User.findOne({ email: claims.email.toLowerCase().trim() }).lean();
    }
    if (!dbUser) {
      throw new AppError("Authenticated user account no longer exists.", 401);
    }

    req.authUser = {
      id: dbUser._id.toString(),
      email: (dbUser.email || "").toLowerCase().trim(),
      role: dbUser.role,
      name: dbUser.name || "",
      registerId: (dbUser.registerId || dbUser.rollNumber || "").toUpperCase().trim(),
      batch: dbUser.batch || "",
    };

    next();
  } catch (err) {
    next(err);
  }
}

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.authUser) {
      return next(new AppError("Authentication required.", 401));
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      return next(new AppError(`Forbidden: requires role [${allowedRoles.join(" | ")}].`, 403));
    }
    next();
  };
}

module.exports = {
  signAuthToken,
  verifyAuthToken,
  requireAuth,
  requireRole,
};
