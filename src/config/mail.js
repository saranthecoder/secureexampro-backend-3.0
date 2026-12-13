const nodemailer = require("nodemailer");
const dotenv = require("dotenv");
dotenv.config();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
let brevoApiCooldownUntil = 0;

function isValidDeliverableEmail(email) {
  const clean = String(email || "").trim().toLowerCase();
  if (!clean || !EMAIL_RE.test(clean)) return false;
  if (clean.endsWith(".local")) return false;
  return true;
}

const sendMail = async (toOrOptions, subject, text, html) => {
  let to, sub, contentHtml;

  if (typeof toOrOptions === "object" && toOrOptions !== null) {
    to = toOrOptions.to;
    sub = toOrOptions.subject;
    contentHtml = toOrOptions.html || toOrOptions.text;
  } else {
    to = toOrOptions;
    sub = subject;
    contentHtml = html || text;
  }

  const targetEmail = typeof to === "string" ? to.trim().toLowerCase() : "";
  if (!isValidDeliverableEmail(targetEmail)) {
    throw new Error(`Invalid or placeholder recipient email address: "${to || ""}"`);
  }

  const apiKey = (process.env.BREVO_API_KEY || "").trim();
  const mailUser = (process.env.MAIL_USER || process.env.GMAIL_USER || "").trim();
  const mailPass = (process.env.MAIL_PASS || process.env.GMAIL_APP_PASSWORD || "").trim();
  const smtpKey = (process.env.BREVO_SMTP_KEY || "").trim();
  const senderEmail = (
    process.env.MAIL_FROM ||
    process.env.BREVO_SMTP_SENDER ||
    mailUser ||
    "aspiringmind05@gmail.com"
  ).trim();
  const senderName = (process.env.MAIL_FROM_NAME || "Secure Exam Pro").trim();

  const errors = [];

  // Strategy 1: Brevo HTTP REST API (v3)
  const hasFallbackTransport = Boolean(mailPass || smtpKey);
  const skipBrevoApiTemporarily = hasFallbackTransport && Date.now() < brevoApiCooldownUntil;

  if (apiKey && apiKey.startsWith("xkeysib") && !skipBrevoApiTemporarily) {
    try {
      const resp = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          "accept": "application/json",
          "content-type": "application/json",
          "api-key": apiKey,
        },
        body: JSON.stringify({
          sender: { name: senderName, email: senderEmail },
          to: [{ email: targetEmail }],
          subject: sub,
          htmlContent: contentHtml || "<p></p>",
        }),
        signal: AbortSignal.timeout(12000),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok) {
        brevoApiCooldownUntil = 0;
        return { provider: "brevo-api", messageId: data.messageId || "sent", ...data };
      }
      const msg = data.message || `HTTP ${resp.status}`;
      errors.push(`Brevo API: ${msg}`);
      if ((resp.status === 401 || resp.status === 403) && hasFallbackTransport) {
        brevoApiCooldownUntil = Date.now() + 5 * 60 * 1000;
        console.warn(`⚠️ Brevo REST API (${msg}) — switching cleanly to fallback SMTP for 5m.`);
      } else {
        console.warn("⚠️ Brevo API failed:", msg);
      }
    } catch (sdkErr) {
      errors.push(`Brevo API: ${sdkErr.message}`);
      console.warn("⚠️ Brevo API error, trying fallback:", sdkErr.message);
    }
  }

  // Strategy 2: Gmail SMTP with App Password
  if (mailPass) {
    try {
      const gmailAccount = mailUser || senderEmail;
      const transporter = nodemailer.createTransport({
        service: "gmail",
        auth: {
          user: gmailAccount,
          pass: mailPass,
        },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000,
      });

      const info = await transporter.sendMail({
        from: `"${senderName}" <${gmailAccount}>`,
        to: targetEmail,
        subject: sub,
        html: contentHtml,
      });

      return { provider: "gmail-smtp", ...info };
    } catch (gmailErr) {
      errors.push(`Gmail SMTP: ${gmailErr.message}`);
      console.warn("⚠️ Gmail SMTP error, trying fallback:", gmailErr.message);
    }
  }

  // Strategy 3: Brevo SMTP Relay (xsmtpsib-...)
  const smtpUser = (process.env.BREVO_SMTP_USER || "a9e7fe001@smtp-brevo.com").trim();
  const smtpHost = (process.env.BREVO_SMTP_HOST || "smtp-relay.brevo.com").trim();
  const smtpPort = parseInt(process.env.BREVO_SMTP_PORT || "587", 10);
  const passToUse = smtpKey || apiKey;

  if (passToUse) {
    try {
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: smtpPort,
        secure: smtpPort === 465,
        auth: {
          user: smtpUser,
          pass: passToUse,
        },
        tls: {
          rejectUnauthorized: false,
        },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000,
      });

      const info = await transporter.sendMail({
        from: `"${senderName}" <${senderEmail}>`,
        to: targetEmail,
        subject: sub,
        html: contentHtml,
      });

      return { provider: "brevo-smtp", ...info };
    } catch (smtpErr) {
      errors.push(`Brevo SMTP: ${smtpErr.message}`);
    }
  } else if (errors.length === 0) {
    errors.push("No mail provider credentials configured (BREVO_API_KEY, MAIL_PASS, or BREVO_SMTP_KEY).");
  }

  const combined = errors.join(" | ");
  const hasIpBlock = /Unauthorized IP|525/i.test(combined);
  const hint = hasIpBlock
    ? " — Action needed: Disable Authorized IP restriction or whitelist this server IP in Brevo (SMTP & API settings), or enable BREVO_API_KEY / configure Gmail MAIL_USER + MAIL_PASS."
    : "";
  throw new Error(`${combined}${hint}`);
};

module.exports = { sendMail, isValidDeliverableEmail };
