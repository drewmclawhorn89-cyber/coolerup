import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("More menu", () => {
  it("does not include the removed eBay tab", () => {
    const indexTsx = readFileSync(resolve(process.cwd(), "src/routes/index.tsx"), "utf8");

    expect(indexTsx).not.toContain('key: "ebay"');
    expect(indexTsx).not.toContain('label: "eBay"');
  });
});
