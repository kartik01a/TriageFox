import { describe, expect, it } from "vitest";
import {
  decryptHookSecret,
  encryptHookSecret,
  generateHookSecretsKey,
  SealedSecretError,
} from "./index";

const binding = { orgId: "org_1", recordId: "conn_1", purpose: "connection.hookSecret" };

describe("hook secrets (ADR 0018)", () => {
  it("round-trips, and each encryption differs", () => {
    const key = generateHookSecretsKey();
    const a = encryptHookSecret("whsec-123", binding, key);
    expect(a).not.toContain("whsec");
    expect(a).not.toBe(encryptHookSecret("whsec-123", binding, key));
    expect(decryptHookSecret(a, binding, key)).toBe("whsec-123");
  });

  it("refuses another row, another key, a tampered value and a bad key", () => {
    const key = generateHookSecretsKey();
    const v = encryptHookSecret("s", binding, key);
    expect(() => decryptHookSecret(v, { ...binding, recordId: "conn_2" }, key)).toThrow(
      SealedSecretError,
    );
    expect(() => decryptHookSecret(v, binding, generateHookSecretsKey())).toThrow(
      SealedSecretError,
    );
    expect(() => decryptHookSecret(`${v.slice(0, -2)}AA`, binding, key)).toThrow(SealedSecretError);
    expect(() => encryptHookSecret("s", binding, "short")).toThrow(/32 bytes/);
  });
});
