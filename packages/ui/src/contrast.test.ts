import { expect, test } from 'bun:test';
import { workspaceColours } from './workspace-colours';

const css = await Bun.file(new URL('styles/tokens.css', import.meta.url)).text();
const colour = /--([\w-]+): light-dark\((#[0-9a-f]{6}), (#[0-9a-f]{6})\)/g;
const root = readColours(css.slice(0, css.indexOf('\n}')));

const pages = ['bg', 'surface', 'overlay'];
const states = ['hover', 'pressed', 'selected'];
const onAnyBackground = [...pages, ...states];

/** WCAG 2.2 AA: 4.5 for text, 3 for the edge of a control. */
const pairings: { front: string; backs: string[]; least: number }[] = [
  ...['text', 'text-muted', 'action', 'danger', 'warn', 'ok'].map((front) => ({
    front,
    backs: onAnyBackground,
    least: 4.5,
  })),
  ...['action-hover', 'action-pressed'].map((front) => ({ front, backs: pages, least: 4.5 })),
  {
    front: 'on-fill',
    backs: ['action', 'action-hover', 'action-pressed', 'danger', 'danger-hover', 'danger-pressed'],
    least: 4.5,
  },
  { front: 'bg', backs: ['text'], least: 4.5 },
  { front: 'control', backs: onAnyBackground, least: 3 },
];

const cases = pairings.flatMap(({ front, backs, least }) =>
  backs.flatMap((back) =>
    (['light', 'dark'] as const).map((theme) => ({ front, back, theme, least })),
  ),
);

test.each(cases)('$front on $back in $theme', ({ front, back, theme, least }) => {
  expect(contrast(get(front)[theme], get(back)[theme])).toBeGreaterThanOrEqual(least);
});

test('every colour is checked against something', () => {
  // A hairline only decorates: whatever it separates is also set apart by space.
  const checked = new Set(['line', ...pairings.flatMap(({ front, backs }) => [front, ...backs])]);
  expect([...root.keys()].filter((name) => !checked.has(name))).toEqual([]);
});

test.each([...workspaceColours])('text can be read on %s', (name) => {
  const start = css.indexOf(`[data-workspace-colour="${name}"]`);
  const fill = readColours(css.slice(start, css.indexOf('}', start))).get('workspace');
  const text = /--workspace-text: (#[0-9a-f]{6})/.exec(css)?.[1];
  if (!fill || !text) throw new Error(`tokens.css has no ${name}`);
  expect(contrast(text, fill.light)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(text, fill.dark)).toBeGreaterThanOrEqual(4.5);
});

function readColours(block: string) {
  return new Map(
    [...block.matchAll(colour)].map(([, name = '', light = '', dark = '']) => [
      name,
      { light, dark },
    ]),
  );
}

function get(name: string) {
  const found = root.get(name);
  if (!found) throw new Error(`tokens.css has no --${name}`);
  return found;
}

function contrast(one: string, other: string): number {
  const [lighter = 0, darker = 0] = [luminance(one), luminance(other)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

function luminance(hex: string): number {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}
