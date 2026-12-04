// evals/results.json, bundled at build time (#74): the nightly evaluation writes it, a merged
// results PR changes it, and the next build of the site shows it. Outside src/, so the Vite
// dev server allows ../evals (vite.config.ts) and the Docker build copies it (Dockerfile).
import data from "../../../evals/results.json";

import type { Results } from "./evaluation";

const resultsFile = data as unknown as Results;
export default resultsFile;
