import { describe, expect, it } from "vitest";

import { DEFAULT_API_URL, resolveApiUrl } from "./config";

describe("resolveApiUrl", () => {
  it("prefers the runtime config written by the container", () => {
    expect(resolveApiUrl({ apiUrl: "https://api.cluster.test" }, "https://build.test")).toBe(
      "https://api.cluster.test",
    );
  });

  it("falls back to the build-time VITE_API_URL when there is no runtime config (Pages)", () => {
    expect(resolveApiUrl(undefined, "https://build.test")).toBe("https://build.test");
  });

  it("falls back when the runtime config is the shipped empty default", () => {
    expect(resolveApiUrl({}, "https://build.test")).toBe("https://build.test");
  });

  it.each([[""], ["   "], [42], [null]])("ignores a runtime apiUrl of %j", (apiUrl) => {
    expect(resolveApiUrl({ apiUrl } as never, "https://build.test")).toBe("https://build.test");
  });

  it("trims the runtime value", () => {
    expect(resolveApiUrl({ apiUrl: " https://api.cluster.test " }, undefined)).toBe(
      "https://api.cluster.test",
    );
  });

  it("uses the compose stack's API when neither is set", () => {
    expect(resolveApiUrl(undefined, undefined)).toBe(DEFAULT_API_URL);
    expect(DEFAULT_API_URL).toBe("http://localhost:8000");
  });
});
