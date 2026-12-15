import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const help = (name: string) => readFileSync(join(__dirname, "../../../docs/help", name), "utf8");

describe("Shopify shipping confirmation email help", () => {
  it("sales-channels.md says Shopify emails the buyer, with tracking if entered", () => {
    expect(help("sales-channels.md")).toMatch(/Shopify emails the buyer its shipping confirmation, with the tracking number and carrier if you entered them/);
  });
  it("shopify-test-guide.md step 6 says Shopify emails the buyer", () => {
    const guide = help("shopify-test-guide.md");
    const step = guide.slice(guide.indexOf("Check in Shopify"), guide.indexOf("## 7."));
    expect(step).toMatch(/Shopify also emails the buyer its shipping confirmation, with the tracking if you entered it/);
  });
});
