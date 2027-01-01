import jsQR from "jsqr";
import { describe, expect, it, vi } from "vitest";

import { QUIET_ZONE, canShare, copyLink, openShareSheet, qrShape, shareUrl, type QrShape } from "./share";

const URL_ = "https://invoice-agent-54f.pages.dev";

/** Paints the path at `scale` px per module with the quiet zone, then reads it like a camera. */
function decode({ modules, path }: QrShape, scale = 4): string | undefined {
  const side = (modules + 2 * QUIET_ZONE) * scale;
  const pixels = new Uint8ClampedArray(side * side * 4).fill(255);
  for (const [, x, y, w] of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    for (let py = 0; py < scale; py++) {
      for (let px = 0; px < Number(w) * scale; px++) {
        const at = (((Number(y) + QUIET_ZONE) * scale + py) * side + (Number(x) + QUIET_ZONE) * scale + px) * 4;
        pixels.fill(0, at, at + 3);
      }
    }
  }
  return jsQR(pixels, side, side)?.data;
}

describe("shareUrl", () => {
  it("is the origin only: no path, query or fragment", () => {
    const here = new URL(`${URL_}/invoices/123?token=secret#x`);
    expect(shareUrl(here)).toBe(URL_);
  });
});

describe("qrShape", () => {
  it.each([URL_, "http://localhost:5173", `https://${"a".repeat(60)}.example.com`])("decodes back to %s", (url) => {
    expect(decode(qrShape(url))).toBe(url);
  });
});

describe("canShare", () => {
  it("is false without a share sheet, or when the sheet refuses the link", () => {
    expect(canShare(URL_, {})).toBe(false);
    expect(canShare(URL_, { share: vi.fn(), canShare: () => false })).toBe(false);
  });

  it("is true with a sheet, also when canShare does not exist", () => {
    expect(canShare(URL_, { share: vi.fn() })).toBe(true);
    expect(canShare(URL_, { share: vi.fn(), canShare: () => true })).toBe(true);
  });
});

describe("openShareSheet", () => {
  it("passes the name and the link, nothing else", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    expect(await openShareSheet(URL_, { share })).toBe("shared");
    expect(share).toHaveBeenCalledWith({ title: "invoice-agent", url: URL_ });
  });

  it("tells a closed sheet from a failure", async () => {
    const rejecting = (error: unknown) => ({ share: vi.fn().mockRejectedValue(error) });
    expect(await openShareSheet(URL_, rejecting(new DOMException("", "AbortError")))).toBe("cancelled");
    expect(await openShareSheet(URL_, rejecting(new DOMException("", "NotAllowedError")))).toBe("failed");
    expect(await openShareSheet(URL_, rejecting(undefined))).toBe("failed");
    expect(await openShareSheet(URL_, {})).toBe("failed");
  });
});

describe("copyLink", () => {
  it("writes the link to the clipboard", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    expect(await copyLink(URL_, { clipboard: { writeText } })).toBe(true);
    expect(writeText).toHaveBeenCalledWith(URL_);
  });

  it("is false when the clipboard is missing or refuses", async () => {
    expect(await copyLink(URL_, {})).toBe(false);
    expect(await copyLink(URL_, { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) } })).toBe(false);
  });
});
