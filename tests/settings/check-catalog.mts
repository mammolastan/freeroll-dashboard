// Part of `npm run build`: stops the build when the assistant's knowledge no
// longer matches the app. Needs no database. Run it alone with
// `npm run check:settings`.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { HELP_GUIDES } from '../../lib/help/guides';
import { HYGIENE_PAGES } from '../../lib/mcp/hygiene';
import { ADMIN_PAGES, SETTINGS_CATALOG, SETUP_CATALOG } from '../../types/settings-catalog';

const root = path.resolve(import.meta.dirname, '../..');
const CONFIG_FILE = path.join(root, 'types/league-config.ts');
const ADMIN_FOLDER = path.join(root, 'app/l/[leagueSlug]/admin');

/** Every setting in the LeagueConfig type, such as "gameDefaults.allowChat". Optional ones too. */
export function leagueConfigKeys(source = readFileSync(CONFIG_FILE, 'utf8')): string[] {
  const options: ts.CompilerOptions = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022 };
  const host = ts.createCompilerHost(options);
  const readSourceFile = host.getSourceFile;
  host.getSourceFile = (file, target, ...rest) =>
    file === CONFIG_FILE
      ? ts.createSourceFile(file, source, target, true)
      : readSourceFile(file, target, ...rest);

  const program = ts.createProgram([CONFIG_FILE], options, host);
  const checker = program.getTypeChecker();
  const config = program
    .getSourceFile(CONFIG_FILE)!
    .statements.find(
      (node): node is ts.InterfaceDeclaration =>
        ts.isInterfaceDeclaration(node) && node.name.text === 'LeagueConfig'
    );
  if (!config) throw new Error('LeagueConfig not found in types/league-config.ts');

  const keysOf = (type: ts.Type, prefix: string): string[] =>
    type.getProperties().flatMap((property) => {
      const key = prefix + property.name;
      const value = checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(property, config));
      const isGroup = value.flags & ts.TypeFlags.Object && !checker.isArrayLikeType(value);
      return isGroup ? keysOf(value, `${key}.`) : [key];
    });
  return keysOf(checker.getTypeAtLocation(config), '');
}

/** What is wrong, one line per problem. Empty means everything matches. */
export function findProblems(configKeys = leagueConfigKeys()): string[] {
  const problems: string[] = [];
  const catalogKeys = SETTINGS_CATALOG.map(({ key }) => key);

  for (const key of configKeys) {
    if (!catalogKeys.includes(key)) problems.push(`LeagueConfig.${key} is not in types/settings-catalog.ts`);
  }
  for (const { key, schema, default: standard, meaning } of SETTINGS_CATALOG) {
    if (!configKeys.includes(key)) problems.push(`"${key}" is in the catalog but not in LeagueConfig`);
    if (meaning.status === 'working' && key !== 'leagueName' && !schema.safeParse(standard).success) {
      problems.push(`The default value of "${key}" is not allowed by its own catalog entry`);
    }
  }

  for (const page of Object.keys(ADMIN_PAGES)) {
    if (!existsSync(path.join(ADMIN_FOLDER, page, 'page.tsx'))) problems.push(`Admin page "${page}" does not exist`);
  }

  const pageExists = (page: string) =>
    [page, `(fullscreen)/${page}`].some((folder) => existsSync(path.join(ADMIN_FOLDER, folder, 'page.tsx')));
  for (const page of HYGIENE_PAGES) {
    if (!pageExists(page)) problems.push(`The cleanup report links to an admin page that does not exist: ${page}`);
  }

  const settingKeys = [...catalogKeys, ...SETUP_CATALOG.map(({ key }) => key)];
  for (const guide of HELP_GUIDES) {
    for (const key of guide.settings ?? []) {
      if (!settingKeys.includes(key)) problems.push(`Guide "${guide.slug}" names an unknown setting: ${key}`);
    }
    for (const [, page] of guide.body.matchAll(/\{\{admin\}\}\/([\w/-]+)/g)) {
      if (!pageExists(page)) problems.push(`Guide "${guide.slug}" links to an admin page that does not exist: ${page}`);
    }
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = findProblems();
  if (problems.length) {
    console.error(`The settings catalog is out of date:\n- ${problems.join('\n- ')}`);
    process.exit(1);
  }
  console.log(`Settings catalog: all ${SETTINGS_CATALOG.length} settings are described.`);
}
