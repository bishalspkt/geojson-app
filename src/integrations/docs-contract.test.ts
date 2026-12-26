// @ts-expect-error -- src/ is type-checked without Node's types, so app code can't use Node APIs by mistake.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COMMAND_NAMES, EVENT_NAMES } from './commands';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

const reference = read('docs/developers-api.md');
const llms = read('public/llms.txt');

/** Names the text doesn't mention, as `name` or `name(…)`. */
const missing = (text: string, names: readonly string[]) =>
  names.filter((name) => !text.includes(`\`${name}\``) && !text.includes(`\`${name}(`));

describe('public docs name everything the code exposes', () => {
  it('docs/developers-api.md: a heading per command, a table row per event', () => {
    const headings = reference.split('\n').filter((line) => line.startsWith('#### ')).join('\n');
    expect(missing(headings, COMMAND_NAMES)).toEqual([]);
    const events = reference.split('\n## Events\n')[1].split('\n## ')[0];
    expect(EVENT_NAMES.filter((name) => !events.includes(`\n| \`${name}\` |`))).toEqual([]);
  });

  it('public/llms.txt: commands and events', () => {
    expect(missing(llms, COMMAND_NAMES)).toEqual([]);
    expect(missing(llms, EVENT_NAMES)).toEqual([]);
  });

  it('docs/developers-api.md: URL parameters', () => {
    const source = read('src/integrations/embed/params.ts');
    const names = [...source.matchAll(/params\.(?:get|has)\('(\w+)'\)/g)].map((match) => match[1]);
    expect(names).toContain('geojson');
    const section = reference.split('### Embed URL parameters')[1].split('\n#')[0];
    expect(missing(section, names)).toEqual([]);
  });
});
