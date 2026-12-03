import { describe, expect, it } from "vitest";

import {
  DOCKED_MIN_VIEWPORT,
  PANEL_MIN_PX,
  STORAGE_KEY,
  isDocked,
  loadRatio,
  maxWidth,
  percentOf,
  ratioForKey,
  ratioFromPointer,
  saveRatio,
  widthFor,
} from "./panelWidth";

class MemoryStorage {
  data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
}

function throwing(): Storage {
  return {
    getItem() {
      throw new DOMException("blocked", "SecurityError");
    },
    setItem() {
      throw new DOMException("quota", "QuotaExceededError");
    },
  } as unknown as Storage;
}

describe("panel width", () => {
  it("docks beside the case only on wide viewports", () => {
    expect(isDocked(1280)).toBe(true);
    expect(isDocked(DOCKED_MIN_VIEWPORT)).toBe(true);
    expect(isDocked(DOCKED_MIN_VIEWPORT - 1)).toBe(false);
    // A 1280 px screen at 200% zoom is a 640 CSS px viewport.
    expect(isDocked(640)).toBe(false);
  });

  it("keeps the width between the minimum and 80% of the viewport", () => {
    expect(widthFor(0.5, 1280)).toBe(640);
    expect(widthFor(0.1, 1280)).toBe(PANEL_MIN_PX);
    expect(widthFor(0.95, 1280)).toBe(1024);
    expect(maxWidth(1280)).toBe(1024);
    expect(widthFor(Number.NaN, 1000)).toBe(500);
  });

  it("follows the pointer from the right edge", () => {
    expect(widthFor(ratioFromPointer(480, 1280), 1280)).toBe(800);
    expect(widthFor(ratioFromPointer(1200, 1280), 1280)).toBe(PANEL_MIN_PX);
    expect(widthFor(ratioFromPointer(0, 1280), 1280)).toBe(1024);
  });

  it("steps 5% with the arrows and jumps with Home/End", () => {
    const wider = ratioForKey("ArrowLeft", 0.5, 1000);
    const narrower = ratioForKey("ArrowRight", 0.5, 1000);
    expect(widthFor(wider!, 1000)).toBe(550);
    expect(widthFor(narrower!, 1000)).toBe(450);
    expect(widthFor(ratioForKey("Home", 0.5, 1000)!, 1000)).toBe(PANEL_MIN_PX);
    expect(widthFor(ratioForKey("End", 0.5, 1000)!, 1000)).toBe(800);
    expect(widthFor(ratioForKey("ArrowLeft", 0.8, 1000)!, 1000)).toBe(800);
    expect(ratioForKey("Enter", 0.5, 1000)).toBeNull();
  });

  it("reports the width as a percentage of the viewport", () => {
    expect(percentOf(0.5, 1280)).toBe(50);
    expect(percentOf(0.1, 1000)).toBe(36);
  });
});

describe("remembered width", () => {
  it("round-trips through storage", () => {
    const store = new MemoryStorage() as unknown as Storage;
    expect(loadRatio(store)).toBeNull();
    saveRatio(2 / 3, store);
    expect(loadRatio(store)).toBeCloseTo(0.6667, 4);
  });

  it("ignores junk and out-of-range values", () => {
    const store = new MemoryStorage();
    for (const raw of ["wide", "0", "-0.5", "1.5", ""]) {
      store.setItem(STORAGE_KEY, raw);
      expect(loadRatio(store as unknown as Storage)).toBeNull();
    }
  });

  it("never throws when storage is blocked or missing", () => {
    expect(loadRatio(throwing())).toBeNull();
    expect(() => saveRatio(0.5, throwing())).not.toThrow();
    expect(loadRatio(null)).toBeNull();
    expect(() => saveRatio(0.5, null)).not.toThrow();
  });
});
