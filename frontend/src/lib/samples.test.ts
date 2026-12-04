// The sample PDFs served by the app (#59) are exactly the four seeds the stories point to.
// Their bytes are compared with data/seed in e2e/samples.spec.ts (Node) and after every build.
import { describe, expect, it } from "vitest";

import { STORIES } from "./stories";

const served = Object.keys(import.meta.glob("../../public/samples/*", { query: "?url" }))
  .map((path) => path.split("/").pop())
  .sort();

describe("sample PDFs", () => {
  it("serves one PDF per story and nothing else", () => {
    expect(served).toEqual(STORIES.map((s) => `${s.seed}.pdf`).sort());
  });
});
