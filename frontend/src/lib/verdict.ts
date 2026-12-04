// The verdict band at the top of a case (DESIGN.md "Verdict band", #67): one place for the
// words and the colour tokens each proposed action uses, so the view and the tests agree.
import type { Action } from "../api/types";

export const HEADLINES: Record<Action, string> = {
  block: "Block this payment",
  clarify: "Ask the vendor before paying",
  approve: "Ready to approve",
};

// Token names from styles/tokens.css. `text` is the eyebrow colour on the band: clarify's
// orange is a fill colour, its darker text tone is the one that reads on the light band.
export const BAND_TOKENS: Record<Action, { bg: string; rule: string; text: string }> = {
  block: { bg: "block-bg", rule: "block", text: "block" },
  clarify: { bg: "clarify-bg", rule: "clarify", text: "clarify-text" },
  approve: { bg: "approve-bg", rule: "approve", text: "approve" },
};

export function eyebrowText(actionLabel: string, closedLabel?: string): string {
  const base = `Proposed action · ${actionLabel}`;
  return closedLabel ? `${base} · ${closedLabel}` : base;
}

// WCAG 2.x contrast ratio between two #rrggbb colours.
export function contrastRatio(a: string, b: string): number {
  const lum = (hex: string): number => {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
    if (!m) throw new Error(`not a #rrggbb colour: ${hex}`);
    const n = parseInt(m[1], 16);
    const [r, g, bl] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Reads `--name: #hex;` declarations out of a stylesheet's text.
export function parseColorTokens(css: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of css.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})\s*;/gi)) out[m[1]] = m[2];
  return out;
}
