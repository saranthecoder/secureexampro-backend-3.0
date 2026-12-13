const User = require("../models/User");

const STATIC_QA_STAFF_EMAILS = [
  "coreadmin@secureexam.com",
  "admin@secureexam.com",
  "systemadmin@secureexam.com",
];

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

/**
 * Loads all Admin & Examiner account emails from MongoDB plus built-in
 * system/QA emails and any caller-supplied extra creator/auth emails.
 */
async function getQaStaffEmailSet({ extraEmails = [] } = {}) {
  const emailSet = new Set(STATIC_QA_STAFF_EMAILS);

  for (const extra of extraEmails) {
    const norm = normalizeEmail(extra);
    if (norm) emailSet.add(norm);
  }

  try {
    const staffUsers = await User.find({ role: { $in: ["admin", "examiner"] } })
      .select("email")
      .lean();
    for (const u of staffUsers) {
      const norm = normalizeEmail(u?.email);
      if (norm) emailSet.add(norm);
    }
  } catch (err) {
    console.warn("[QA Filter] Failed to load admin/examiner emails:", err.message);
  }

  return emailSet;
}

function isQaStaffEmail(email, qaEmailSet) {
  const norm = normalizeEmail(email);
  if (!norm) return false;
  if (STATIC_QA_STAFF_EMAILS.includes(norm)) return true;
  if (!qaEmailSet) return false;
  return qaEmailSet.has(norm);
}

/**
 * Returns case-insensitive regexes / exact forms suitable for MongoDB `$nin` queries.
 */
function buildQaEmailExclusionList(qaEmailSet) {
  const values = [];
  for (const email of qaEmailSet || STATIC_QA_STAFF_EMAILS) {
    const norm = normalizeEmail(email);
    if (!norm) continue;
    const escaped = norm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    values.push(norm, new RegExp(`^${escaped}$`, "i"));
  }
  return values;
}

module.exports = {
  STATIC_QA_STAFF_EMAILS,
  normalizeEmail,
  getQaStaffEmailSet,
  isQaStaffEmail,
  buildQaEmailExclusionList,
};
