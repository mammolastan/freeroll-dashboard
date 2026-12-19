import { z } from 'zod';
import { HELP_GUIDES, getHelpGuide, renderGuideBody } from '@/lib/help/guides';
import { adminBase, adminPageLink, allAdminPages } from '@/lib/mcp/admin-pages';
import type { McpLeague } from '@/lib/mcp/config';
import {
  LEAGUE_FACTS,
  SETTING_AREAS,
  SettingArea,
  SETUP_CATALOG,
  WorkingSetting,
  WORKING_SETTINGS,
} from '@/types/settings-catalog';

/** What the assistant knows about the product. The same for every league, apart from links. */

export const AREA_NAMES = Object.keys(SETTING_AREAS) as [SettingArea, ...SettingArea[]];

/** The allowed values, as JSON Schema without the noise zod adds to whole numbers. */
function allowedValues(schema: z.ZodType) {
  const allowed = z.toJSONSchema(schema, {
    override: ({ jsonSchema }) => {
      if (jsonSchema.maximum === Number.MAX_SAFE_INTEGER) delete jsonSchema.maximum;
    },
  });
  delete allowed.$schema;
  return allowed;
}

const inArea = <T extends { area: SettingArea }>(area: SettingArea, entry: T) => entry.area === area;

/** Without an area: every setting in one line each. With one: everything about it. */
export function describeSettings(league: McpLeague, area?: SettingArea) {
  if (!area) {
    return {
      facts: LEAGUE_FACTS,
      areas: AREA_NAMES.map((name) => ({
        area: name,
        about: SETTING_AREAS[name],
        settings: WORKING_SETTINGS.filter(({ meaning }) => inArea(name, meaning)).map(
          ({ key, meaning }) => ({ key, label: meaning.label, whatItDoes: meaning.whatItDoes })
        ),
        setup: SETUP_CATALOG.filter((entry) => inArea(name, entry)).map((entry) => ({
          key: entry.key,
          label: entry.label,
          whatItDoes: entry.whatItDoes,
          listTool: entry.listTool,
        })),
      })),
      // Also in the instructions, but some assistants cut those short
      adminPages: allAdminPages(league),
      next: 'Before advising on a setting, call this again with its area: that adds what it affects, its risk, its allowed values and its admin page.',
    };
  }

  const describe = ({ key, schema, default: standard, meaning }: WorkingSetting) => ({
    key,
    label: meaning.label,
    allowedValues: allowedValues(schema),
    default: standard,
    whatItDoes: meaning.whatItDoes,
    whenToUseIt: meaning.whenToUseIt,
    affects: meaning.affects,
    risk: meaning.risk,
    adminPage: adminPageLink(league, meaning.adminPage),
  });
  return {
    area,
    about: SETTING_AREAS[area],
    facts: LEAGUE_FACTS,
    ...(area === 'scoring' && {
      whoChangesIt:
        'Until the first game of the league is finalized, you can propose the scoring with propose_setting_change (medium risk). After that the owner changes it on the Scoring page.',
    }),
    settings: WORKING_SETTINGS.filter(({ meaning }) => inArea(area, meaning)).map(describe),
    setup: SETUP_CATALOG.filter((entry) => inArea(area, entry)).map((entry) => ({
      key: entry.key,
      label: entry.label,
      listTool: entry.listTool,
      whatItDoes: entry.whatItDoes,
      whenToUseIt: entry.whenToUseIt,
      affects: entry.affects,
      risk: entry.risk,
      goodToKnow: entry.goodToKnow,
      adminPage: adminPageLink(league, entry.adminPage),
    })),
  };
}

export const listGuides = () => ({
  guides: HELP_GUIDES.map(({ slug, title, summary, category }) => ({ slug, title, summary, category })),
});

export function readGuide(league: McpLeague, slug: string) {
  const guide = getHelpGuide(slug);
  if (!guide) return null;
  return {
    slug: guide.slug,
    title: guide.title,
    updated: guide.updated,
    settings: guide.settings ?? [],
    url: `${adminBase(league)}/help/${guide.slug}/`,
    // Screenshots are on the page itself
    body: renderGuideBody(guide, adminBase(league)).replace(/^\s*!\[.*\]\(.*\)\n+/gm, ''),
  };
}
