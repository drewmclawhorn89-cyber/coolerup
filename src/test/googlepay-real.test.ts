import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guards for the "real Google Pay" requirement.
 *
 * The old build shipped a placeholder gateway and a hand-rolled card form, so
 * a buyer could "pay" with any made-up number. These tests keep both from
 * coming back: the only cards that can be used are the ones in the buyer's
 * Google Wallet.
 */

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      if (entry === "node_modules" || entry === "dist") continue;
      out.push(...walkFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

const root = resolve(process.cwd());
const sourceFiles = walkFiles(join(root, "src")).filter(
  (file) => !file.includes(`${join("src", "test")}`),
);

describe("Google Pay is wired to a real merchant", () => {
  it("never falls back to the placeholder example gateway", () => {
    for (const file of sourceFiles) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toContain("exampleGatewayMerchantId");
      expect(text, file).not.toMatch(/gateway:\s*["']example["']/);
    }
  });

  it("asks Google only for cards already in the wallet", () => {
    const client = readFileSync(join(root, "src", "lib", "googlepay.ts"), "utf8");
    expect(client).toContain("existingPaymentMethodRequired: true");
    expect(client).not.toContain("existingPaymentMethodRequired: false");
  });

  it("has no hand-typed card entry form anywhere", () => {
    for (const file of sourceFiles) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toContain('autoComplete="cc-number"');
      expect(text, file).not.toContain("Card number");
    }
  });

  it("has no PaymentMethodForm component", () => {
    const components = readdirSync(join(root, "src", "components"));
    expect(components).not.toContain("PaymentMethodForm.tsx");
  });
});
