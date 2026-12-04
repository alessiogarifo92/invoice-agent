import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";

import ActionPill from "./ActionPill.vue";

describe("ActionPill", () => {
  it("puts a hidden clock before the word of a paused case", () => {
    const wrapper = mount(ActionPill, { props: { action: null, fallback: "Paused", paused: true } });
    const clock = wrapper.get("[data-testid=pill-clock]");
    expect(clock.attributes("aria-hidden")).toBe("true");
    expect(wrapper.text()).toBe("Paused");
  });

  it("has no clock otherwise, or once an action is proposed", () => {
    expect(mount(ActionPill, { props: { action: null, fallback: "Failed" } }).find("svg").exists()).toBe(false);
    expect(mount(ActionPill, { props: { action: "block", paused: true } }).find("svg").exists()).toBe(false);
  });
});
