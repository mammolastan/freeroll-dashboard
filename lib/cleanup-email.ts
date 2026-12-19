import { FINDING_TEXT, StoredFinding } from '@/lib/cleanup-findings';

/** The weekly cleanup email. Pure text work: nothing is read or sent here. */

export interface CleanupEmail {
  leagueName: string;
  findings: StoredFinding[];
  /** Address of the league's admin pages, without a slash at the end. */
  adminUrl: string;
  /** The admin page of a check, such as "tournaments". */
  pageOf: (check: StoredFinding['check']) => { name: string; path: string };
  /** Whether the league can connect an AI assistant. */
  hasAssistant: boolean;
  /** The one an owner asked to see, rather than the weekly one. */
  isTest?: boolean;
}

const escapeHtml = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** On one line: a name must not add lines to the email or its subject. */
// eslint-disable-next-line no-control-regex
const oneLine = (text: string) => text.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();

export function renderCleanupEmail({ findings, adminUrl, pageOf, hasAssistant, isTest, ...rest }: CleanupEmail) {
  const league = oneLine(rest.leagueName);
  const count = findings.length;
  const things = `${count} ${count === 1 ? 'thing' : 'things'} to clean up`;
  const subject = `${isTest ? 'Test: ' : ''}${league}: ${count ? `${things} this week` : 'nothing to clean up'}`;

  const groups = [
    { title: 'Look at these first', items: findings.filter((f) => f.severity === 'medium') },
    { title: 'When you have time', items: findings.filter((f) => f.severity !== 'medium') },
  ].filter((group) => group.items.length > 0);
  const line = ({ check, count }: StoredFinding) => {
    const page = pageOf(check);
    return { text: FINDING_TEXT[check].says(count), page: page.name, url: `${adminUrl}/${page.path}/` };
  };

  const intro = count
    ? `The weekly check of ${league} found ${things}.`
    : `The check of ${league} found nothing that needs attention. In a week like this, no email is sent.`;
  const testNote = isTest ? 'This is the test email you asked for. It was sent only to you.' : null;
  const onPurpose = count
    ? 'Some of it may be on purpose, such as a charity game left out of the season. Then leave it as it is.'
    : null;
  const ask = hasAssistant && count
    ? 'Easiest way: ask your connected AI assistant "What needs cleaning up?" and it goes through this with you.'
    : null;
  const dashboard = `${adminUrl}/`;
  const settings = `${adminUrl}/settings/`;
  const why = isTest
    ? 'To get this email on Mondays when something needs attention, turn on "Weekly cleanup email" on the Identity page:'
    : `You get this email because you are an owner of ${league} and "Weekly cleanup email" is on. It comes on Mondays, only when something needs attention. To stop it, turn that off on the Identity page:`;

  const text = [
    testNote,
    intro,
    ...groups.map(({ title, items }) =>
      [`${title}:`, ...items.map(line).map((item) => `- ${item.text}\n  ${item.page}: ${item.url}`)].join('\n')
    ),
    ask,
    onPurpose,
    count ? `See the details on your dashboard: ${dashboard}` : null,
    `--\n${why}\n${settings}`,
  ]
    .filter((part) => part !== null)
    .join('\n\n');

  const e = escapeHtml;
  const p = (content: string | null, style = '') => (content ? `<p style="margin: 0 0 16px;${style}">${e(content)}</p>` : '');
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${e(subject)}</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.5; color: #1f2937; max-width: 600px; margin: 0 auto; padding: 16px;">
  <div style="background-color: #1e40af; padding: 20px 24px; border-radius: 10px 10px 0 0;">
    <h1 style="color: #ffffff; margin: 0; font-size: 20px; overflow-wrap: anywhere;">${e(league)}</h1>
  </div>
  <div style="background: #ffffff; padding: 24px; border: 1px solid #e5e7eb; border-top: none; border-radius: 0 0 10px 10px;">
    ${p(testNote, ' color: #6b7280; font-size: 14px;')}
    ${p(intro)}
    ${groups
      .map(
        ({ title, items }) => `<h2 style="font-size: 16px; margin: 24px 0 8px;">${e(title)}</h2>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse: collapse;">
      ${items
        .map(line)
        .map(
          (item) => `<tr>
        <td style="padding: 10px 12px 10px 0; border-top: 1px solid #e5e7eb;">${e(item.text)}</td>
        <td style="padding: 10px 0; border-top: 1px solid #e5e7eb; text-align: right; vertical-align: top;"><a href="${e(item.url)}" style="color: #2563eb;">${e(item.page)}</a></td>
      </tr>`
        )
        .join('\n      ')}
    </table>`
      )
      .join('\n    ')}
    ${count ? `<p style="margin: 24px 0;"><a href="${e(dashboard)}" style="display: inline-block; background-color: #2563eb; color: #ffffff; padding: 12px 20px; text-decoration: none; border-radius: 8px; font-weight: 600;">See the details</a></p>` : ''}
    ${p(ask)}
    ${p(onPurpose)}
    <p style="margin: 24px 0 0; padding-top: 16px; border-top: 1px solid #e5e7eb; color: #6b7280; font-size: 13px;">${e(why.replace(/Identity page:$/, ''))}<a href="${e(settings)}" style="color: #2563eb;">Identity page</a>.</p>
  </div>
</body>
</html>
`;
  return { subject, text, html };
}
