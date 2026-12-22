// lib/email.ts

import nodemailer from "nodemailer";
import { button, COLORS, emailLayout, footer, oneLine, paragraph, textLink } from "@/lib/email-layout";

const port = parseInt(process.env.SMTP_PORT || "587");

// Gmail: smtp.gmail.com, port 587. Cloudflare: smtp.mx.cloudflare.net, port 465 only,
// user "api_token", an API token as the password, and SMTP_FROM on its own domain.
const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || "smtp.gmail.com",
  port,
  secure: port === 465, // Encrypted from the start on 465, switched on after connecting elsewhere
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASSWORD,
  },
});

interface SendEmailOptions {
  to: string;
  subject: string;
  text: string;
  html: string;
  headers?: Record<string, string>;
}

/** One plain address. Anything else could reach several people or none. */
export const isEmailAddress = (text: string | null | undefined): text is string =>
  !!text && text.length <= 254 && /^[^\s@,;<>"()]+@[^\s@,;<>"()]+\.[^\s@,;<>"()]+$/.test(text);

/** tests/mcp/preload.mjs puts a fake here, so tests never reach the real mail server. */
const senderForTests = () =>
  (globalThis as { sendEmailForTests?: (email: SendEmailOptions) => Promise<void> }).sendEmailForTests;

/**
 * Whether the server may send email nobody is waiting for. Only the live site: a
 * copy on a developer's computer can have the live database and mail password.
 */
export function canSendAutomaticEmail(): boolean {
  if (senderForTests()) return true;
  try {
    const { protocol, hostname } = new URL(process.env.NEXTAUTH_URL ?? "");
    return process.env.NODE_ENV === "production" && protocol === "https:" && hostname !== "localhost";
  } catch {
    return false;
  }
}

/** True only for errors from before the message was handed over, so sending again can't send it twice. */
export function wasSurelyNotSent(error: unknown): boolean {
  const { code, syscall, message } = (error ?? {}) as { code?: string; syscall?: string; message?: string };
  return (
    code === "EAUTH" ||
    code === "EDNS" ||
    syscall === "connect" ||
    ["Email service not configured", "Connection timeout", "Greeting never received"].includes(message ?? "")
  );
}

export async function sendEmail({ to, subject, text, html, headers }: SendEmailOptions) {
  const fake = senderForTests();
  if (fake) return fake({ to, subject, text, html, ...(headers && { headers }) });

  const from = process.env.SMTP_FROM || process.env.SMTP_USER;

  if (!process.env.SMTP_USER || !process.env.SMTP_PASSWORD) {
    console.error("Email credentials not configured");
    throw new Error("Email service not configured");
  }

  await transporter.sendMail({
    from,
    to,
    subject,
    text,
    html,
    headers,
  });
}

export async function sendPasswordResetEmail(
  email: string,
  resetToken: string,
  leagueName: string
) {
  const baseUrl = process.env.NEXTAUTH_URL || "http://localhost:3000";
  const resetUrl = `${baseUrl}/reset-password?token=${resetToken}`;

  const league = oneLine(leagueName);
  const subject = `Reset your password - ${league} on Open Bar League`;

  const text = `You requested a password reset for your player account with ${league} on Open Bar League.

Click the link below to reset your password:
${resetUrl}

This link will expire in 1 hour.

If you did not request this reset, you can safely ignore this email. Your password won't be changed.
`;

  const { muted } = COLORS;
  const small = (html: string) => `<p style="margin: 0 0 12px; color: ${muted}; font-size: 14px;">${html}</p>`;
  const html = emailLayout({
    title: subject,
    header: "Open Bar League",
    align: "center",
    body: `<h1 style="margin: 0 0 12px; font-size: 26px; font-weight: 700; line-height: 1.25;">Reset your password</h1>
    ${paragraph(`You requested a password reset for your player account with ${league}. Click the button below to create a new password.`)}
    <p style="margin: 28px 0;">${button("Reset password", resetUrl)}</p>
    ${small("This link will expire in 1 hour.")}
    ${small("If you didn&#39;t request this reset, you can safely ignore this email. Your password won&#39;t be changed.")}
    ${footer(`If the button doesn&#39;t work, copy and paste this link into your browser:<br>${textLink(resetUrl, resetUrl, " word-break: break-all;")}`)}`,
  });

  await sendEmail({ to: email, subject, text, html });
}
