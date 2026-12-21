import { FINDING_TEXT, StoredFinding } from '@/lib/cleanup-findings';
import { button, COLORS, emailLayout, escapeHtml, footer, oneLine, paragraph, textLink } from '@/lib/email-layout';

/** The weekly cleanup email. Pure text work: nothing is read or sent here. */

interface PageLink {
  name: string;
  url: string;
}

export interface CleanupEmail {
  leagueName: string;
  findings: StoredFinding[];
  dashboardUrl: string;
  /** The admin page where the email is switched on and off. */
  settingsPage: PageLink;
  /** The admin page where the owner acts on a check's findings. */
  pageOf: (check: StoredFinding['check']) => PageLink;
  /** Whether the league can connect an AI assistant. */
  hasAssistant: boolean;
  /** The one an owner asked to see, rather than the weekly one. */
  isTest?: boolean;
}

export function renderCleanupEmail({ findings, dashboardUrl, settingsPage, pageOf, hasAssistant, isTest, ...rest }: CleanupEmail) {
  const league = oneLine(rest.leagueName);
  const count = findings.length;
  const things = `${count} ${count === 1 ? 'thing' : 'things'} to clean up`;
  const subject = `${isTest ? '[Test] ' : ''}${league}: ${count ? `${things} this week` : 'nothing to clean up'}`;

  const groups = [
    { title: 'Look at these first', items: findings.filter((f) => f.severity === 'medium') },
    { title: 'When you have time', items: findings.filter((f) => f.severity !== 'medium') },
  ].filter((group) => group.items.length > 0);
  const line = ({ check, count }: StoredFinding) => {
    const page = pageOf(check);
    return { text: FINDING_TEXT[check].says(count), page: page.name, url: page.url };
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
  const why = isTest
    ? 'To get this email on Mondays when something needs attention, turn on "Weekly cleanup email" on the'
    : `You get this email because you are an owner of ${league} and "Weekly cleanup email" is on. It comes on Mondays, only when something needs attention. To stop it, turn that off on the`;

  const text = [
    testNote,
    intro,
    ...groups.map(({ title, items }) =>
      [`${title}:`, ...items.map(line).map((item) => `- ${item.text}\n  ${item.page}: ${item.url}`)].join('\n')
    ),
    ask,
    onPurpose,
    count ? `See the details on your dashboard: ${dashboardUrl}` : null,
    `--\n${why} ${settingsPage.name} page:\n${settingsPage.url}`,
  ]
    .filter((part) => part !== null)
    .join('\n\n');

  const e = escapeHtml;
  const { line: border } = COLORS;
  const p = (content: string | null) => (content ? paragraph(content) : '');
  const html = emailLayout({
    title: subject,
    header: league,
    align: 'left',
    testNote,
    body: `${p(intro)}
    ${groups
      .map(
        ({ title, items }) => `<h2 style="font-size: 20px; font-weight: 700; margin: 24px 0 8px;">${e(title)}</h2>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse: collapse;">
      ${items
        .map(line)
        .map(
          (item) => `<tr>
        <td bgcolor="${COLORS.card}" style="background-color: ${COLORS.card}; padding: 10px 12px 10px 0; border-top: 1px solid ${border}; color: ${COLORS.ink}; font-size: 16px;">${e(item.text)}</td>
        <td bgcolor="${COLORS.card}" style="background-color: ${COLORS.card}; padding: 10px 0; border-top: 1px solid ${border}; text-align: right; vertical-align: top; font-size: 16px;">${textLink(item.page, item.url)}</td>
      </tr>`
        )
        .join('\n      ')}
    </table>`
      )
      .join('\n    ')}
    ${count ? `<p style="margin: 28px 0;">${button('See the details', dashboardUrl)}</p>` : ''}
    ${p(ask)}
    ${p(onPurpose)}
    ${footer(`${e(why)} ${textLink(`${settingsPage.name} page`, settingsPage.url)}.`)}`,
  });
  return { subject, text, html };
}
