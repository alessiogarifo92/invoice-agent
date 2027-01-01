// Share invoice-agent (#95): the row on "How it's tested" and its full-screen QR page.
import { expect, test, type Page } from "@playwright/test";
import jsQR from "jsqr";

import { expectTouchTargets, shot } from "./helpers";
import { mockApi, watchConsole } from "./mocks";

type Fake = "ok" | "fail" | "none";

/** Replaces the share sheet and the clipboard, which a headless browser cannot show. */
async function fakes(page: Page, share: Fake, clipboard: Fake): Promise<void> {
  await page.addInitScript(
    ([shareMode, clipMode]) => {
      const calls: unknown[] = [];
      const answer = (mode: string) => (data: unknown) => {
        calls.push(data);
        return mode === "ok" ? Promise.resolve() : Promise.reject(new DOMException("", "NotAllowedError"));
      };
      const define = (name: string, value: unknown) =>
        Object.defineProperty(navigator, name, { configurable: true, value });
      define("canShare", undefined);
      define("share", shareMode === "none" ? undefined : answer(shareMode));
      define("clipboard", clipMode === "none" ? undefined : { writeText: answer(clipMode) });
      Object.assign(window, { shareCalls: calls });
    },
    [share, clipboard],
  );
}

const calls = (page: Page) => page.evaluate(() => (window as unknown as { shareCalls: unknown[] }).shareCalls);

async function openShare(page: Page) {
  await page.goto("/evaluation");
  await page.getByRole("button", { name: /Share invoice-agent/ }).click();
  const dialog = page.getByRole("dialog", { name: "invoice-agent" });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Reads the QR from the pixels on screen, quiet zone included, as a camera would. */
async function scan(page: Page): Promise<string | undefined> {
  const png = await page.getByTestId("share-qr").screenshot({ animations: "disabled" });
  const { data, width, height } = await page.evaluate(async (src) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = document.createElement("canvas");
    // Smaller than the screenshot (about 5 px a module): passing raw pixels out is the slow part.
    canvas.width = canvas.height = 185;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const read = context.getImageData(0, 0, canvas.width, canvas.height);
    return { data: Array.from(read.data), width: read.width, height: read.height };
  }, `data:image/png;base64,${png.toString("base64")}`);
  return jsQR(Uint8ClampedArray.from(data), width, height)?.data;
}

/** The whole page fits: nothing to scroll in either direction. */
async function expectFits(page: Page): Promise<void> {
  const over = await page.getByTestId("share-page").evaluate((el) => ({
    x: el.scrollWidth - el.clientWidth,
    y: el.scrollHeight - el.clientHeight,
  }));
  expect(over).toEqual({ x: 0, y: 0 });
}

test.beforeEach(async ({ page }) => {
  await mockApi(page, {});
});

test("the row opens a QR of the origin; share and copy pass that link only", async ({ page }, testInfo) => {
  const problems = watchConsole(page);
  await fakes(page, "ok", "ok");
  await page.goto("/evaluation");
  await expect(page.getByTestId("share-row")).toBeVisible();
  await shot(page, testInfo, "share-row", false);

  const dialog = await openShare(page);
  const origin = new URL(page.url()).origin;
  await shot(page, testInfo, "share-page", false);
  expect(await scan(page)).toBe(origin);
  await expectTouchTargets(page);
  await expectFits(page);

  await dialog.getByRole("button", { name: "Share", exact: true }).click();
  await dialog.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByTestId("share-notice")).toHaveText("Link copied");
  expect(await calls(page)).toEqual([{ title: "invoice-agent", url: origin }, origin]);
  await shot(page, testInfo, "share-copied", false);

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("share-row")).toBeFocused();
  expect(problems).toEqual([]);
});

test("without a share sheet, a refused copy leaves the link selected", async ({ page }, testInfo) => {
  await fakes(page, "none", "fail");
  const dialog = await openShare(page);
  await expect(dialog.getByRole("button", { name: "Share", exact: true })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByTestId("share-notice")).toContainText("Couldn't copy");
  expect(await page.evaluate(() => getSelection()?.toString())).toBe(new URL(page.url()).origin);
  // One line, like "Link copied": the centred layout does not jump under the pointer.
  expect((await page.getByTestId("share-notice").boundingBox())?.height).toBeLessThanOrEqual(24);
  await expectFits(page);
  await shot(page, testInfo, "share-copy-failed", false);
});

test("a phone on its side shows the code and both buttons, also when the copy fails", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 740, height: 360 });
  await fakes(page, "ok", "fail");
  const dialog = await openShare(page);
  await dialog.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByTestId("share-notice")).toContainText("Couldn't copy");
  await expectFits(page);
  await expectTouchTargets(page);
  await shot(page, testInfo, "share-landscape", false);
  expect(await scan(page)).toBe(new URL(page.url()).origin);
});

for (const [name, width, height] of [
  ["the smallest phone", 320, 568],
  ["a low desktop window", 1280, 600],
] as const) {
  test(`${name} fits the code, the message and the buttons`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await fakes(page, "ok", "fail");
    const dialog = await openShare(page);
    await dialog.getByRole("button", { name: "Copy link" }).click();
    await expect(page.getByTestId("share-notice")).toContainText("Couldn't copy");
    await expectFits(page);
    expect(await scan(page)).toBe(new URL(page.url()).origin);
    await shot(page, testInfo, `share-${width}x${height}`, false);
  });
}
