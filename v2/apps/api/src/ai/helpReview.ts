import { createHash } from "node:crypto";
import { HELP_PAGES, readWiki } from "./help";
import { HELP_CARDS } from "./helpCards";
import { SCREEN_GUIDES } from "./screenGuides";

/** Help pages that quick answers or screen guides copy their wording from. */
export function sourcePages(): (typeof HELP_PAGES)[number][] {
  const used = new Set<string>([...HELP_CARDS.map((card) => card.source), ...SCREEN_GUIDES.map((guide) => guide.source)]);
  return HELP_PAGES.filter((page) => used.has(page));
}

/** A short fingerprint of a help page, recorded when its quick answers were last reviewed. */
export function pageFingerprint(page: (typeof HELP_PAGES)[number]): string {
  return createHash("sha256").update(readWiki(page).replace(/\r\n/g, "\n")).digest("hex").slice(0, 16);
}

export function fingerprints(): Record<string, string> {
  return Object.fromEntries(sourcePages().map((page) => [page, pageFingerprint(page)]));
}
