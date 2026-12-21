/**
 * The look of every email the site sends: dark, with one accent, Indigo. Approved
 * by the owner; the full guide is the "Design system for Open Bar League" doc.
 *
 * Inboxes are strict: inline styles and tables only, no <style> block, flexbox or
 * gradient. Every table cell sets its own background (bgcolor too), so an inbox
 * that forces light mode still shows light text on a dark cell. Every text color
 * passes WCAG AA (4.5:1) on the surface it is used on.
 *
 * Nothing here escapes text for you except where a parameter says "text". Parts
 * that take "html" expect markup that is already escaped.
 */

export const COLORS = {
  /** Behind the card */
  night: '#0b1120',
  card: '#111827',
  /** The band with the league's name */
  slate: '#1e293b',
  /** Borders and dividers */
  line: '#334155',
  /** Headlines and body, 16.2:1 on card */
  ink: '#f1f5f9',
  /** Game line, captions, footer, 6.9:1 */
  muted: '#94a3b8',
  /** The only accent: buttons, links, stars, key numbers. 5.9:1 on card */
  indigo: '#818cf8',
  /** Text on an Indigo button, 6.0:1 */
  indigoInk: '#14123a',
  /** Panel around one highlighted figure */
  tint: '#1c1d3f',
  testFill: '#3a2a06',
  testInk: '#fcd34d',
} as const;

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

export const escapeHtml = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** On one line: a name must not add lines to the email or its subject. */
// eslint-disable-next-line no-control-regex
export const oneLine = (text: string) => text.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();

const e = escapeHtml;

/** A paragraph of text. */
export const paragraph = (text: string, style = '') =>
  `<p style="margin: 0 0 16px; color: ${COLORS.ink}; font-size: 16px; overflow-wrap: anywhere;${style}">${e(text)}</p>`;

/** The one main action of an email. */
export const button = (label: string, url: string) =>
  `<a href="${e(url)}" style="display: inline-block; background-color: ${COLORS.indigo}; color: ${COLORS.indigoInk}; padding: 12px 24px; font-size: 16px; font-weight: 700; text-decoration: none; border-radius: 10px; box-shadow: 0 0 18px rgba(129,140,248,.35);">${e(label)}</a>`;

/** Every other action. */
export const textLink = (label: string, url: string, style = '') =>
  `<a href="${e(url)}" style="color: ${COLORS.indigo}; text-decoration: underline;${style}">${e(label)}</a>`;

/** One highlighted figure, such as the season ranking. */
export const panel = (html: string) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse: separate; margin: 24px 0 0;">
      <tr><td bgcolor="${COLORS.tint}" style="background-color: ${COLORS.tint}; border: 1px solid ${COLORS.line}; border-radius: 10px; padding: 14px 16px;">${html}</td></tr>
    </table>`;

/** Why the email came, and where to stop it. `html` is already escaped. */
export const footer = (html: string) =>
  `<p style="margin: 28px 0 0; padding-top: 16px; border-top: 1px solid ${COLORS.line}; color: ${COLORS.muted}; font-size: 13px; overflow-wrap: anywhere;">${html}</p>`;

/** A thin divider line. */
export const divider = (margin = '24px 0') =>
  `<div style="border-top: 1px solid ${COLORS.line}; margin: ${margin}; height: 0; line-height: 0; font-size: 0;">&nbsp;</div>`;

interface Layout {
  /** The <title>: usually the subject. Text. */
  title: string;
  /** The name in the band at the top: the league's, or "Open Bar League". Text. */
  header: string;
  /** Results and password reset are centered; the cleanup list is not. */
  align: 'center' | 'left';
  /** Only in test emails: the amber note above the card. Text. */
  testNote?: string | null;
  /** The inside of the card. */
  body: string;
}

/** A whole email around its body: background, wordmark, test note, card with the league's name. */
export function emailLayout({ title, header, align, testNote, body }: Layout) {
  const cell = (color: string) => `bgcolor="${color}" style="background-color: ${color};`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="dark">
  <meta name="supported-color-schemes" content="dark">
  <title>${e(title)}</title>
</head>
<body bgcolor="${COLORS.night}" style="margin: 0; padding: 0; background-color: ${COLORS.night}; color: ${COLORS.ink}; font-family: ${FONT}; line-height: 1.5;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" ${cell(COLORS.night)}">
  <tr><td align="center" ${cell(COLORS.night)} padding: 20px 16px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; border-collapse: separate;">
    <tr><td ${cell(COLORS.night)} padding: 0 4px 10px; color: ${COLORS.muted}; font-size: 12px; font-weight: 600; letter-spacing: .12em; text-transform: uppercase; text-align: ${align};">&#9824; Open Bar League</td></tr>${
      testNote
        ? `
    <tr><td ${cell(COLORS.testFill)} padding: 10px 14px; color: ${COLORS.testInk}; font-size: 14px; border-radius: 10px; overflow-wrap: anywhere;">${e(testNote)}</td></tr>
    <tr><td ${cell(COLORS.night)} height: 12px; line-height: 12px; font-size: 0;">&nbsp;</td></tr>`
        : ''
    }
    <tr><td ${cell(COLORS.card)} border: 1px solid ${COLORS.line}; border-radius: 14px; overflow: hidden; padding: 0;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse: collapse;">
        <tr><td ${cell(COLORS.slate)} padding: 16px 24px; border-bottom: 2px solid ${COLORS.indigo}; border-radius: 13px 13px 0 0; color: #ffffff; font-size: 18px; font-weight: 700; text-align: ${align}; overflow-wrap: anywhere;">${e(header)}</td></tr>
        <tr><td ${cell(COLORS.card)} padding: 28px 24px; border-radius: 0 0 13px 13px; color: ${COLORS.ink}; font-size: 16px; text-align: ${align};">
    ${body}
        </td></tr>
      </table>
    </td></tr>
  </table>
  </td></tr>
</table>
</body>
</html>
`;
}
