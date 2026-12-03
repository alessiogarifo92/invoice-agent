// The PDF panel's width (#38): pure rules, so the component only wires events to them.
// The width is kept as a share of the viewport, so a remembered width still fits after the
// window (or the browser zoom) changes.

export const PANEL_MIN_PX = 360;
export const PANEL_MAX_RATIO = 0.8;
export const PANEL_DEFAULT_RATIO = 0.5;
export const PANEL_STEP_RATIO = 0.05;
// Below this CSS width (a phone, a small window, or a desktop zoomed to ~150% and more) a
// side-by-side split leaves neither side readable: the panel opens full screen instead.
export const DOCKED_MIN_VIEWPORT = 900;
export const STORAGE_KEY = "invoice-agent.pdf-panel-ratio";

export const PRESETS = [
  { label: "Narrow", ratio: 1 / 3 },
  { label: "Half", ratio: 1 / 2 },
  { label: "Wide", ratio: 2 / 3 },
] as const;

export function isDocked(viewport: number): boolean {
  return viewport >= DOCKED_MIN_VIEWPORT;
}

export function maxWidth(viewport: number): number {
  return Math.max(PANEL_MIN_PX, Math.floor(viewport * PANEL_MAX_RATIO));
}

// The width in px for a share of the viewport, kept between the minimum and the maximum.
export function widthFor(ratio: number, viewport: number): number {
  const wanted = Number.isFinite(ratio) ? ratio * viewport : PANEL_DEFAULT_RATIO * viewport;
  return Math.round(Math.min(maxWidth(viewport), Math.max(PANEL_MIN_PX, wanted)));
}

export function ratioFor(px: number, viewport: number): number {
  return widthFor(px / viewport, viewport) / viewport;
}

// The panel sits on the right, so the handle's distance from the right edge is the width.
export function ratioFromPointer(clientX: number, viewport: number): number {
  return ratioFor(viewport - clientX, viewport);
}

// Keyboard on the handle: Left widens (the handle moves left), Right narrows, Home/End jump
// to the minimum/maximum. Any other key: null.
export function ratioForKey(key: string, ratio: number, viewport: number): number | null {
  const current = widthFor(ratio, viewport);
  const step = PANEL_STEP_RATIO * viewport;
  switch (key) {
    case "ArrowLeft":
      return ratioFor(current + step, viewport);
    case "ArrowRight":
      return ratioFor(current - step, viewport);
    case "Home":
      return ratioFor(PANEL_MIN_PX, viewport);
    case "End":
      return ratioFor(maxWidth(viewport), viewport);
    default:
      return null;
  }
}

export function percentOf(ratio: number, viewport: number): number {
  return Math.round((widthFor(ratio, viewport) / viewport) * 100);
}

function storage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

// The remembered share, or null when none is stored, it is unreadable, or storage is blocked.
export function loadRatio(store: Storage | null = storage()): number | null {
  try {
    const raw = store?.getItem(STORAGE_KEY);
    if (raw == null) return null;
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 && value <= 1 ? value : null;
  } catch {
    return null;
  }
}

// Best effort: a private window or blocked site data just means the width is not remembered.
export function saveRatio(ratio: number, store: Storage | null = storage()): void {
  try {
    store?.setItem(STORAGE_KEY, ratio.toFixed(4));
  } catch {
    // ignored on purpose
  }
}
