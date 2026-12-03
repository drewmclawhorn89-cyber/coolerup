import { describe, expect, it } from "vitest";
import { verificationInputError } from "./accountVerification";

describe("verification supporting evidence", () => {
  it("accepts an official https profile link and explanation", () => {
    expect(verificationInputError("https://example.com/creator", "This is my official public creator profile.")).toBeNull();
  });
  it("rejects unsafe link protocols", () => {
    expect(verificationInputError("javascript:alert(1)", "This is my official public creator profile.")).not.toBeNull();
  });
  it("rejects links containing login credentials", () => {
    expect(verificationInputError("https://user:password@example.com", "This is my official public creator profile.")).not.toBeNull();
  });
  it("requires a meaningful explanation", () => {
    expect(verificationInputError("https://example.com", "Hi")).not.toBeNull();
  });
});