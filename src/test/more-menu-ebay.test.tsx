import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * eBay lives in the top bar's "More" menu and opens the Coolerup Browser on
 * ebay.com. It was dropped once by accident, so pin it here.
 */
describe("More menu", () => {
  it("keeps the eBay tab wired to the browser", () => {
    const indexTsx = readFileSync(resolve(process.cwd(), "src/routes/index.tsx"), "utf8");

    expect(indexTsx).toContain('key: "ebay"');
    expect(indexTsx).toContain('label: "eBay"');
    expect(indexTsx).toContain('search: { url: "https://www.ebay.com" }');
  });
});
