import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const designMd = read('../../../../docs/design.md');
const sidecar = JSON.parse(read('../../../../.impeccable/design.json')) as {
  extensions: { motion: { name: string; value: string }[] };
};
const tokensCss = read('./tokens.css');
const globalsCss = read('./globals.css');

interface Role {
  fontFamily: string;
  fontSize: string;
}
const front = parse(designMd.split(/^---$/m)[1]!) as {
  colors: Record<string, string>;
  typography: Record<string, Role>;
  spacing: Record<string, string>;
  rounded: Record<string, string>;
};

function block(css: string, selector: string): Map<string, string> {
  const start = css.indexOf(selector + ' {');
  expect(start, selector).toBeGreaterThanOrEqual(0);
  const body = css.slice(start + selector.length + 2, css.indexOf('}', start));
  const vars = new Map<string, string>();
  for (const m of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
    vars.set(m[1]!, m[2]!.replace(/\s+/g, ' ').trim());
  }
  return vars;
}

const light = block(tokensCss, ':root');
const darkMedia = block(tokensCss, ":root:not([data-theme='light'])");
const darkForced = block(tokensCss, ":root[data-theme='dark']");
const isColor = (v: string) => /^#[0-9a-f]{6}$/i.test(v);

describe('tokens.css matches docs/design.md', () => {
  it('has every light colour, and only those', () => {
    const css = [...light].filter(([, v]) => isColor(v)).map(([k, v]) => [k.slice(2), v]);
    const doc = Object.entries(front.colors).filter(([k]) => !k.endsWith('-dark'));
    expect(Object.fromEntries(css)).toEqual(Object.fromEntries(doc));
  });

  it('has every dark colour, and only those', () => {
    const css = [...darkMedia]
      .filter(([, v]) => isColor(v))
      .map(([k, v]) => [`${k.slice(2)}-dark`, v]);
    const doc = Object.entries(front.colors).filter(([k]) => k.endsWith('-dark'));
    expect(Object.fromEntries(css)).toEqual(Object.fromEntries(doc));
  });

  it('repeats the dark theme exactly for data-theme="dark"', () => {
    expect(Object.fromEntries(darkForced)).toEqual(Object.fromEntries(darkMedia));
  });

  it('has the type roles', () => {
    for (const [role, t] of Object.entries(front.typography)) {
      expect(light.get(`--text-${role}`), role).toBe(t.fontSize);
    }
    const families = new Set(Object.values(front.typography).map((t) => t.fontFamily));
    expect(
      new Set([light.get('--f-display'), light.get('--f-body'), light.get('--f-mono')]),
    ).toEqual(families);
  });

  it('has the spacing and radius scales', () => {
    for (const [k, v] of Object.entries(front.spacing))
      expect(light.get(`--space-${k}`), k).toBe(v);
    for (const [k, v] of Object.entries(front.rounded))
      expect(light.get(`--radius-${k}`), k).toBe(v);
  });

  it('has the motion values from the sidecar', () => {
    for (const { name, value } of sidecar.extensions.motion) {
      expect(light.get(`--${name}`), name).toBe(value);
    }
  });
});

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

// Rows of the "Contrast pairs" table: | `fg` | `bg` | 4.5 | ... |
const pairs = [...designMd.matchAll(/^\| `([\w-]+)` +\| `([\w-]+)` +\| ([\d.]+) +\|/gm)].map(
  (m) => ({ fore: m[1]!, back: m[2]!, need: Number(m[3]) }),
);

describe('contrast pairs in docs/design.md', () => {
  it('lists pairs', () => expect(pairs.length).toBeGreaterThan(10));

  for (const theme of ['light', 'dark'] as const) {
    const color = (name: string) =>
      (theme === 'dark' ? front.colors[`${name}-dark`] : undefined) ?? front.colors[name];
    for (const { fore, back, need } of pairs) {
      it(`${theme}: ${fore} on ${back} is at least ${need}:1`, () => {
        expect(color(fore), fore).toBeDefined();
        expect(color(back), back).toBeDefined();
        expect(contrast(color(fore)!, color(back)!)).toBeGreaterThanOrEqual(need);
      });
    }
  }
});

describe('globals.css uses the tokens', () => {
  const decls = [...globalsCss.matchAll(/([\w-]+):\s*([^;{}]+);/g)].map((m) => [
    m[1]!,
    m[2]!.trim(),
  ]);

  it('uses only custom properties that tokens.css defines', () => {
    const defined = new Set(tokensCss.match(/--[\w-]+(?=:)/g));
    const used = [...globalsCss.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]!);
    expect(used.filter((v) => !defined.has(v))).toEqual([]);
  });

  it('has no colour literals', () => {
    expect(decls.filter(([, v]) => /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(v!))).toEqual([]);
  });

  it('takes font sizes, radii and spacing from tokens', () => {
    const scaled = /^(font-size|border-radius|gap|row-gap|column-gap|padding|margin)(-[\w-]+)?$/;
    const raw = decls.filter(([k, v]) => scaled.test(k!) && /\d(px|rem)\b/.test(v!));
    // .sr-only's 1px clip box is the standard visually-hidden pattern, not a spacing choice.
    expect(raw.filter(([k, v]) => !(k === 'margin' && v === '-1px'))).toEqual([]);
  });
});
