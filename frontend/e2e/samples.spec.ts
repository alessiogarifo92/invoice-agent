// Only synthetic data is served (#59): each sample PDF is a byte-identical copy of its seed.
import { readFileSync, readdirSync } from "node:fs";

import { expect, test } from "@playwright/test";

const PUBLIC = "public/samples";
const SEED = "../data/seed/invoices";

test("every served sample is a byte-identical copy of a synthetic seed", () => {
  const names = readdirSync(PUBLIC);
  expect(names).toHaveLength(4);
  for (const name of names) {
    expect(name).toMatch(/^INV-SEED-\d{3}\.pdf$/);
    expect(readFileSync(`${PUBLIC}/${name}`).equals(readFileSync(`${SEED}/${name}`)), name).toBe(true);
  }
});
