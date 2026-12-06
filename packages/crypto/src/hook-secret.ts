import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { type Binding, SealedSecretError } from "./index";

/**
 * Webhook signing secrets of sources that sign per webhook (Chatwoot, ADR 0018), encrypted with
 * `HOOK_SECRETS_KEY` (AES-256-GCM). Unlike sealed secrets the web app can open these: it must verify each
 * hook's signature. That is acceptable because a hook is only a signal; conversations are always re-read
 * with the sealed, worker-only access token. The binding is authenticated, so a value copied into another
 * row does not open.
 */
const PREFIX = "h1:";

function keyFrom(b64: string): Buffer {
  const key = Buffer.from(b64, "base64url");
  if (key.length !== 32)
    throw new SealedSecretError("HOOK_SECRETS_KEY must be 32 bytes (base64url)");
  return key;
}

const aad = (b: Binding) => Buffer.from(`${b.orgId}|${b.recordId}|${b.purpose}`);

export function generateHookSecretsKey(): string {
  return randomBytes(32).toString("base64url");
}

export function encryptHookSecret(plaintext: string, binding: Binding, keyB64: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFrom(keyB64), iv);
  cipher.setAAD(aad(binding));
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), ct]).toString("base64url");
}

export function decryptHookSecret(value: string, binding: Binding, keyB64: string): string {
  if (!value.startsWith(PREFIX)) throw new SealedSecretError("Not an encrypted hook secret");
  const raw = Buffer.from(value.slice(PREFIX.length), "base64url");
  if (raw.length < 29) throw new SealedSecretError("Encrypted hook secret is too short");
  try {
    const decipher = createDecipheriv("aes-256-gcm", keyFrom(keyB64), raw.subarray(0, 12));
    decipher.setAAD(aad(binding));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    throw new SealedSecretError("Hook secret could not be opened (wrong key or binding)");
  }
}
