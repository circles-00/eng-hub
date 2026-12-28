import { describe, expect, test } from 'bun:test';
import { workspaceColours } from './workspace-colours';

interface Pair {
  light: string;
  dark: string;
}

const css = await Bun.file(new URL('styles/tokens.css', import.meta.url)).text();
const colour = /--([\w-]+): light-dark\((#[0-9a-f]{6}), (#[0-9a-f]{6})\)/g;
const root = readColours(css.slice(0, css.indexOf('\n}')));

const panels = ['bg', 'panel', 'hover', 'pressed'];
const fills = ['fill', 'fill-hover', 'fill-pressed'];

/** WCAG 2.2 AA: 4.5 for text, 3 for the edge of a control. */
const pairings: { front: string; backs: string[]; least: number }[] = [
  { front: 'text', backs: [...panels, ...fills, 'danger-soft', 'warn-soft'], least: 4.5 },
  { front: 'text-muted', backs: panels, least: 4.5 },
  { front: 'danger', backs: [...panels, 'danger-soft'], least: 4.5 },
  { front: 'warn', backs: [...panels, 'warn-soft'], least: 4.5 },
  { front: 'ok', backs: panels, least: 4.5 },
  { front: 'info', backs: panels, least: 4.5 },
  {
    front: 'on-strong',
    backs: ['ok-strong', 'ok-strong-hover', 'danger-strong', 'danger-strong-hover'],
    least: 4.5,
  },
  { front: 'panel', backs: ['text'], least: 4.5 },
  { front: 'control', backs: panels, least: 3 },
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
  // These only decorate: a panel is also set apart by space, and a button by its label.
  const checked = new Set(['line', 'fill-line', ...pairings.flatMap(({ front, backs }) => [front, ...backs])]);
  expect([...root.keys()].filter((name) => !checked.has(name))).toEqual([]);
});

describe.each([...workspaceColours])('%s', (name) => {
  const start = css.indexOf(`[data-workspace-colour="${name}"]`);
  const shades = readColours(css.slice(start, css.indexOf('}', start)));

  test.each(['sidebar', 'accent', 'accent-hover'])('white can be read on %s', (shade) => {
    expectContrast(get('on-strong'), get(shade, shades), 4.5);
  });

  test('text can be read on a selected row', () => {
    for (const front of ['text', 'text-muted', 'ok', 'info', 'warn', 'danger']) {
      expectContrast(get(front), get('accent-soft', shades), 4.5);
    }
  });

  test('the main button stands out from its background', () => {
    expectContrast(get('accent', shades), get('panel'), 3);
    expectContrast(get('accent', shades), get('bg'), 3);
  });
});

function expectContrast(front: Pair, back: Pair, least: number) {
  expect(contrast(front.light, back.light)).toBeGreaterThanOrEqual(least);
  expect(contrast(front.dark, back.dark)).toBeGreaterThanOrEqual(least);
}

function readColours(block: string) {
  return new Map(
    [...block.matchAll(colour)].map(([, name = '', light = '', dark = '']) => [
      name,
      { light, dark },
    ]),
  );
}

function get(name: string, colours = root): Pair {
  const found = colours.get(name);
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
