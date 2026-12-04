// After `vite build` (#59): every sample PDF in public/samples reached dist/samples intact,
// so the "Try one of these" links never point at a missing file.
import { readFileSync, readdirSync } from "node:fs";

const source = new URL("../public/samples/", import.meta.url);
const built = new URL("../dist/samples/", import.meta.url);
const names = readdirSync(source).filter((n) => n.endsWith(".pdf"));
if (names.length < 4) throw new Error(`expected the 4 sample PDFs, found ${names.length}`);
for (const name of names) {
  const bytes = readFileSync(new URL(name, built));
  if (!bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))) throw new Error(`${name} is not a PDF`);
  if (!bytes.equals(readFileSync(new URL(name, source)))) throw new Error(`${name} differs from its source`);
}
console.log(`samples: ${names.length} PDFs in dist/samples`);
