/**
 * Run after reviewing the quick answers (src/ai/helpCards.ts) and screen guides (src/ai/screenGuides.ts)
 * against a changed help page: records each source page's fingerprint so help-cards.test.ts passes again.
 *   npm run help:stamp -w @pi/api
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fingerprints } from "../src/ai/helpReview";

const file = resolve(import.meta.dirname, "../test/help-reviewed.json");
writeFileSync(file, `${JSON.stringify(fingerprints(), null, 2)}\n`);
console.log(`Recorded the reviewed help pages in ${file}`);
