import { mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { nextTick } from "vue";

import { STORAGE_KEY } from "../lib/panelWidth";
import PdfDrawer from "./PdfDrawer.vue";

// jsdom's <dialog> may lack show/showModal/close: a minimal stand-in that fires "close".
beforeAll(() => {
  const proto = HTMLDialogElement.prototype as HTMLDialogElement & Record<string, unknown>;
  proto.show = function show(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  proto.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
    this.dataset.modal = "true";
  };
  proto.close = function close(this: HTMLDialogElement) {
    if (!this.hasAttribute("open")) return;
    this.removeAttribute("open");
    delete this.dataset.modal;
    this.dispatchEvent(new Event("close"));
  };
});

function setViewport(width: number): void {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
}

let wrapper: VueWrapper | null = null;

async function openDrawer(): Promise<VueWrapper> {
  const w = mount(PdfDrawer, {
    attachTo: document.body,
    props: { open: false, src: "http://api.test/invoices/1/pdf", filename: "INV-SEED-037.pdf", markers: [] },
  });
  wrapper = w;
  await w.setProps({ open: true });
  await nextTick();
  return w;
}

function lastDock(w: VueWrapper): number | null | undefined {
  const events = w.emitted("dock") as Array<[number | null]> | undefined;
  return events?.at(-1)?.[0];
}

beforeEach(() => {
  window.localStorage.clear();
  setViewport(1280);
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
});

describe("PdfDrawer on a wide viewport", () => {
  it("opens as a non-modal panel docked beside the case at half width", async () => {
    const w = await openDrawer();
    const dialog = w.get("dialog");
    expect(dialog.attributes("data-mode")).toBe("docked");
    expect(dialog.attributes("open")).toBeDefined();
    expect((dialog.element as HTMLElement).dataset.modal).toBeUndefined();
    expect(lastDock(w)).toBe(640);
    const handle = w.get('[role="separator"]');
    expect(handle.attributes("aria-orientation")).toBe("vertical");
    expect(handle.attributes("aria-valuenow")).toBe("50");
    expect(handle.attributes("aria-valuemax")).toBe("80");
    expect(handle.attributes("tabindex")).toBe("0");
  });

  it("resizes by keyboard and remembers the width", async () => {
    const w = await openDrawer();
    const handle = w.get('[role="separator"]');
    await handle.trigger("keydown", { key: "ArrowLeft" });
    expect(handle.attributes("aria-valuenow")).toBe("55");
    expect(lastDock(w)).toBe(704);
    await handle.trigger("keydown", { key: "End" });
    expect(handle.attributes("aria-valuenow")).toBe("80");
    await handle.trigger("keydown", { key: "Home" });
    expect(lastDock(w)).toBe(360);
    expect(Number(window.localStorage.getItem(STORAGE_KEY))).toBeCloseTo(360 / 1280, 3);
  });

  it("reopens at the remembered width", async () => {
    window.localStorage.setItem(STORAGE_KEY, "0.6");
    const w = await openDrawer();
    expect(lastDock(w)).toBe(768);
  });

  it("marks the matching width preset as pressed", async () => {
    const w = await openDrawer();
    const pressed = () =>
      w.findAll('[aria-label="Panel width"] button').map((b) => `${b.text()}:${b.attributes("aria-pressed")}`);
    expect(pressed()).toEqual(["Narrow:false", "Half:true", "Wide:false"]);
    await w.findAll('[aria-label="Panel width"] button')[2].trigger("click");
    expect(pressed()).toEqual(["Narrow:false", "Half:false", "Wide:true"]);
    expect(lastDock(w)).toBe(853);
  });

  it("closes on Escape from the page and reports it", async () => {
    const w = await openDrawer();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await nextTick();
    expect(w.get("dialog").attributes("open")).toBeUndefined();
    expect(w.emitted("close")).toHaveLength(1);
  });

  it("keeps the new-tab link", async () => {
    const w = await openDrawer();
    expect(w.get("a").attributes("href")).toBe("http://api.test/invoices/1/pdf");
    expect(w.get("a").attributes("target")).toBe("_blank");
  });
});

describe("PdfDrawer on a narrow viewport (phone, high zoom)", () => {
  it("opens full screen as a modal, with no resize handle", async () => {
    setViewport(800);
    const w = await openDrawer();
    const dialog = w.get("dialog");
    expect(dialog.attributes("data-mode")).toBe("fullscreen");
    expect((dialog.element as HTMLElement).dataset.modal).toBe("true");
    expect(w.find('[role="separator"]').exists()).toBe(false);
    expect(w.find('[aria-label="Panel width"]').exists()).toBe(false);
    expect(lastDock(w)).toBeNull();
    expect(w.get("a").text()).toBe("Open the PDF in a new tab");
  });

  it("switches mode when the window crosses the breakpoint, without closing", async () => {
    const w = await openDrawer();
    setViewport(700);
    window.dispatchEvent(new Event("resize"));
    await nextTick();
    await nextTick();
    const dialog = w.get("dialog");
    expect(dialog.attributes("data-mode")).toBe("fullscreen");
    expect(dialog.attributes("open")).toBeDefined();
    expect(w.emitted("close")).toBeUndefined();
    expect(lastDock(w)).toBeNull();
  });
});
