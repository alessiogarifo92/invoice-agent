import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import ShareApp from "./ShareApp.vue";

// jsdom's <dialog> may lack showModal/close: a minimal stand-in that fires "close".
beforeAll(() => {
  const proto = HTMLDialogElement.prototype;
  proto.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  proto.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});

let wrapper: VueWrapper;

function stub(name: "share" | "canShare" | "clipboard", value: unknown): void {
  Object.defineProperty(navigator, name, { configurable: true, value });
}

async function openPage(): Promise<VueWrapper> {
  wrapper = mount(ShareApp, { attachTo: document.body });
  await wrapper.get("[data-testid=share-row]").trigger("click");
  return wrapper;
}

function button(label: string) {
  return wrapper.findAll("dialog button").find((b) => b.text() === label);
}

const notice = () => wrapper.get("[data-testid=share-notice]").text();

afterEach(() => {
  wrapper.unmount();
  for (const name of ["share", "canShare", "clipboard"] as const) stub(name, undefined);
});

describe("ShareApp", () => {
  it("opens from the row, and closing returns the focus to it", async () => {
    const w = await openPage();
    expect(w.get("[data-testid=share-row]").text()).toContain("Share invoice-agent");
    expect(w.get("dialog").attributes("open")).toBeDefined();
    await w.get("[aria-label=Close]").trigger("click");
    expect(w.get("dialog").attributes("open")).toBeUndefined();
    expect(document.activeElement).toBe(w.get("[data-testid=share-row]").element);
  });

  it("makes Copy link the main action without a share sheet", async () => {
    await openPage();
    expect(button("Share")).toBeUndefined();
    expect(button("Copy link")?.classes()).toContain("share-btn-main");
  });

  it("opens one share sheet at a time and stays silent when it is cancelled", async () => {
    let cancel: (reason: unknown) => void = () => {};
    const share = vi.fn(() => new Promise<void>((_, reject) => (cancel = reject)));
    stub("share", share);
    await openPage();
    await button("Share")?.trigger("click");
    await button("Share")?.trigger("click");
    expect(share).toHaveBeenCalledTimes(1);
    cancel(new DOMException("", "AbortError"));
    await flushPromises();
    expect(notice()).toBe("");
    await button("Share")?.trigger("click");
    expect(share).toHaveBeenCalledTimes(2);
  });

  it("points to Copy link when the share sheet fails", async () => {
    stub("share", vi.fn().mockRejectedValue(new DOMException("", "NotAllowedError")));
    await openPage();
    await button("Share")?.trigger("click");
    await flushPromises();
    expect(notice()).toContain("Copy the link instead");
  });

  it("confirms the copy, and forgets it when reopened", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stub("clipboard", { writeText });
    const w = await openPage();
    await button("Copy link")?.trigger("click");
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith(window.location.origin);
    expect(notice()).toBe("Link copied");
    await w.get("[aria-label=Close]").trigger("click");
    await w.get("[data-testid=share-row]").trigger("click");
    expect(notice()).toBe("");
  });

  it("shows and selects the whole link when the copy fails", async () => {
    stub("clipboard", { writeText: vi.fn().mockRejectedValue(new Error("denied")) });
    const w = await openPage();
    await button("Copy link")?.trigger("click");
    await flushPromises();
    expect(notice()).toContain("Couldn't copy");
    expect(w.get("[data-testid=share-link]").text()).toBe(window.location.origin);
    expect(window.getSelection()?.toString()).toBe(window.location.origin);
  });
});
