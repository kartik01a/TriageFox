import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { generateCrispLinkCode, hashCrispLinkCode, normalizeCrispLinkCode } from "./crisp";

describe("Crisp link codes", () => {
  it("look like TF-XXXX-XXXX without easily confused characters", () => {
    for (let i = 0; i < 200; i++) {
      const code = generateCrispLinkCode((n) => randomBytes(n));
      expect(code).toMatch(/^TF-[A-HJ-KM-NP-Z2-9]{4}-[A-HJ-KM-NP-Z2-9]{4}$/);
      expect(normalizeCrispLinkCode(code)).toBe(code.replace(/^TF-|-/g, ""));
    }
  });

  it("accept however the owner pastes them, and nothing else", () => {
    expect(normalizeCrispLinkCode(" tf-abcd-ef23 ")).toBe("ABCDEF23");
    expect(normalizeCrispLinkCode("ABCD EF23")).toBe("ABCDEF23");
    expect(normalizeCrispLinkCode("TFABCDEF23")).toBe("ABCDEF23");
    expect(normalizeCrispLinkCode("TF-ABCD-EF2")).toBeNull();
    expect(normalizeCrispLinkCode("TF-ABCD-EF20")).toBeNull(); // 0 is not in the alphabet
    expect(normalizeCrispLinkCode(undefined)).toBeNull();
    expect(normalizeCrispLinkCode(12345678)).toBeNull();
  });

  it("are stored as a hash", () => {
    expect(hashCrispLinkCode("ABCDEF23")).toMatch(/^[0-9a-f]{64}$/);
    expect(hashCrispLinkCode("ABCDEF23")).not.toBe(hashCrispLinkCode("ABCDEF24"));
  });
});
