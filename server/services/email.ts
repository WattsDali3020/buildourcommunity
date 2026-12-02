import nodemailer from "nodemailer";
import { maskEmail, logError } from "../requestLogger";

interface EmailOptions {
  to: string;
  subject: string;
  html: string;
}

/** SMTP_TIMEOUT_MS overrides all three timeouts (used by tests); otherwise the default is used. */
function smtpTimeout(defaultMs: number): number {
  const v = parseInt(process.env.SMTP_TIMEOUT_MS || "", 10);
  return Number.isFinite(v) && v > 0 ? v : defaultMs;
}

const EMAIL_ENABLED = !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);

const transporter = EMAIL_ENABLED
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: parseInt(process.env.SMTP_PORT || "465"),
      secure: parseInt(process.env.SMTP_PORT || "465") === 465,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
      // A silent or stalled mail server must not hold a request open for minutes.
      connectionTimeout: smtpTimeout(10000),
      greetingTimeout: smtpTimeout(10000),
      socketTimeout: smtpTimeout(15000),
    })
  : null;

// How long recent sends took. A request that skips its send (notice cooldown) waits about this long, so
// its response time looks like a request that sent one.
const recentSendMs: number[] = [];
function recordSendDuration(ms: number): void {
  recentSendMs.push(ms);
  if (recentSendMs.length > 50) recentSendMs.shift();
}
/** Median of the recent successful send times, or null when there is none yet. */
export function typicalSendMs(): number | null {
  if (recentSendMs.length === 0) return null;
  const sorted = [...recentSendMs].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

export function isEmailEnabled(): boolean {
  return EMAIL_ENABLED && !!transporter;
}

export async function sendEmail(options: EmailOptions): Promise<boolean> {
  if (!EMAIL_ENABLED || !transporter) {
    console.log(`[Email] Would send email to ${maskEmail(options.to)}: ${options.subject}`);
    return true;
  }
  
  try {
    console.log(`[Email] Sending email to ${maskEmail(options.to)}: ${options.subject}`);
    const startedAt = Date.now();
    await transporter.sendMail({
      from: `"RevitaHub" <${process.env.SMTP_USER}>`,
      to: options.to,
      subject: options.subject,
      html: options.html,
    });
    recordSendDuration(Date.now() - startedAt);
    console.log(`[Email] Successfully sent to ${maskEmail(options.to)}`);
    return true;
  } catch (error) {
    logError("[Email] Failed to send email:", error);
    return false;
  }
}

export async function sendPurchaseConfirmation(
  email: string,
  propertyName: string,
  tokenCount: number,
  amount: number
): Promise<boolean> {
  return sendEmail({
    to: email,
    subject: `Purchase Confirmed - ${tokenCount} tokens in ${propertyName}`,
    html: `
      <h1>Purchase Confirmed</h1>
      <p>Thank you for your investment in community revitalization!</p>
      <p><strong>Property:</strong> ${propertyName}</p>
      <p><strong>Tokens:</strong> ${tokenCount}</p>
      <p><strong>Amount:</strong> $${amount.toFixed(2)}</p>
      <p>Your tokens have been added to your portfolio. You can view them in your investor dashboard.</p>
    `,
  });
}

export async function sendRefundNotification(
  email: string,
  propertyName: string,
  refundAmount: number,
  interestAmount: number
): Promise<boolean> {
  return sendEmail({
    to: email,
    subject: `Refund Processed - ${propertyName}`,
    html: `
      <h1>Refund Processed</h1>
      <p>The funding goal for ${propertyName} was not met within the deadline.</p>
      <p>As per our investor protection policy, your investment has been refunded with 3% APR interest.</p>
      <p><strong>Original Investment:</strong> $${(refundAmount - interestAmount).toFixed(2)}</p>
      <p><strong>Interest (3% APR):</strong> $${interestAmount.toFixed(2)}</p>
      <p><strong>Total Refund:</strong> $${refundAmount.toFixed(2)}</p>
    `,
  });
}

export async function sendProposalNotification(
  email: string,
  proposalTitle: string,
  propertyName: string
): Promise<boolean> {
  return sendEmail({
    to: email,
    subject: `New Proposal - ${proposalTitle}`,
    html: `
      <h1>New Governance Proposal</h1>
      <p>A new proposal has been submitted for ${propertyName}:</p>
      <h2>${proposalTitle}</h2>
      <p>As a token holder, you can vote on this proposal in the governance section.</p>
    `,
  });
}

export async function sendVoteConfirmation(
  email: string,
  proposalTitle: string,
  voteDirection: boolean,
  votingPower: number
): Promise<boolean> {
  return sendEmail({
    to: email,
    subject: `Vote Recorded - ${proposalTitle}`,
    html: `
      <h1>Vote Recorded</h1>
      <p>Your vote has been recorded:</p>
      <p><strong>Proposal:</strong> ${proposalTitle}</p>
      <p><strong>Your Vote:</strong> ${voteDirection ? "For" : "Against"}</p>
      <p><strong>Voting Power Used:</strong> ${votingPower}</p>
    `,
  });
}

export async function sendPhaseAdvancementNotification(
  email: string,
  propertyName: string,
  newPhase: string,
  tokenCount: number
): Promise<boolean> {
  const phaseLabels: Record<string, string> = {
    county: "County",
    state: "State",
    national: "National",
    international: "International",
  };
  return sendEmail({
    to: email,
    subject: `Phase Update - ${propertyName} now in ${phaseLabels[newPhase] || newPhase} phase`,
    html: `
      <h1>Offering Phase Update</h1>
      <p>The token offering for <strong>${propertyName}</strong> has advanced to the <strong>${phaseLabels[newPhase] || newPhase}</strong> phase.</p>
      <p>You currently hold <strong>${tokenCount}</strong> tokens in this property.</p>
      <p>New investors from a wider geographic area can now participate, which may increase demand and funding progress.</p>
      <p>Visit your investor dashboard to view the latest offering details.</p>
    `,
  });
}

/** Longest name and organization accepted by the registration form (they are put into an email). */
export const REVITASCORE_NAME_MAX = 100;
export const REVITASCORE_ORGANIZATION_MAX = 200;

export async function sendRevitaScoreApiKey(
  email: string,
  name: string,
  apiKey: string,
  organization?: string,
): Promise<boolean> {
  const orgLine = organization ? `<p><strong>Organization:</strong> ${escapeHtml(organization.slice(0, REVITASCORE_ORGANIZATION_MAX))}</p>` : "";
  return sendEmail({
    to: email,
    subject: "Your RevitaScore API Key",
    html: `
      <h1>Welcome to RevitaScore, ${escapeHtml(name.slice(0, REVITASCORE_NAME_MAX))}!</h1>
      <p>Your free API key is ready to use.</p>
      ${orgLine}
      <div style="background: #f4f4f5; border-radius: 8px; padding: 16px; margin: 16px 0; font-family: monospace; word-break: break-all;">
        ${apiKey}
      </div>
      <h3>Quick Start</h3>
      <p><strong>Discovery (no auth required):</strong></p>
      <ul>
        <li><code>GET /api/revitascore/counties</code> — 25 supported Georgia counties</li>
        <li><code>GET /api/revitascore/project-types</code> — 10 project types</li>
      </ul>
      <p><strong>Scoring (API key required):</strong></p>
      <ul>
        <li><code>GET /api/revitascore/:county/:projectType</code></li>
        <li>Header: <code>X-RevitaScore-Key: your-key</code></li>
      </ul>
      <p><strong>Free Tier:</strong> 3 queries per day. Contact us to upgrade to Pro or Enterprise for unlimited access.</p>
      <h3>Data Sources</h3>
      <p>BEA RIMS II (GDP multipliers) · DOL/HUD (employment benchmarks) · CDC SVI (social vulnerability) · ARC (distress classifications)</p>
      <p style="color: #888; font-size: 12px; margin-top: 24px;">
        This key is linked to ${email}. Keep it secure and do not share publicly.
      </p>
    `,
  });
}

/**
 * Sent instead of a key when a key already exists for the address. The registration form answers
 * the same way for new and existing addresses, and both do the same work (one mail is sent), so
 * the response and its timing do not reveal which addresses have a key. No key is included.
 */
export async function sendRevitaScoreExistingKeyNotice(email: string, name: string): Promise<boolean> {
  return sendEmail({
    to: email,
    subject: "Your RevitaScore API Key",
    html: `
      <h1>RevitaScore API key request</h1>
      <p>Hello ${escapeHtml(name.slice(0, REVITASCORE_NAME_MAX))}, we received a request for a free RevitaScore API key for this email address.</p>
      <p>A key was already issued for this address, so no new key was created. Please check your earlier email from us, or contact us if you need help with it.</p>
      <p style="color: #888; font-size: 12px;">If you did not make this request, you can ignore this message.</p>
    `,
  });
}

const ADMIN_EMAIL = "DEmery@buildourcommunity.co";

function escapeHtml(unsafe: string): string {
  return unsafe
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export async function sendWaitlistNotification(
  subscriberEmail: string,
  role: string,
  message?: string
): Promise<boolean> {
  const roleLabels: Record<string, string> = {
    investor: "Investor",
    property_owner: "Property Owner",
    community_member: "Community Member",
    other: "Other"
  };
  
  const sanitizedMessage = message?.trim();
  const messageSection = sanitizedMessage 
    ? `<p><strong>Message:</strong></p><blockquote style="border-left: 3px solid #ccc; padding-left: 10px; margin: 10px 0; color: #555;">${escapeHtml(sanitizedMessage)}</blockquote>` 
    : "";
  
  return sendEmail({
    to: ADMIN_EMAIL,
    subject: `New Waitlist Signup - ${roleLabels[role] || role}`,
    html: `
      <h1>New Waitlist Signup</h1>
      <p>Someone just joined the RevitaHub beta waitlist!</p>
      <p><strong>Email:</strong> ${escapeHtml(subscriberEmail)}</p>
      <p><strong>Interest:</strong> ${roleLabels[role] || role}</p>
      ${messageSection}
      <p><strong>Time:</strong> ${new Date().toLocaleString()}</p>
    `,
  });
}
