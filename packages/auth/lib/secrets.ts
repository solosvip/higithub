// 散列、加解密，和会话 cookie 的读写
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

export const SESSION_COOKIE = "hotgithub_session";

export function hash(value: string): string {
  return createHash("sha256").update(value).digest("base64url");
}

export function encrypt(value: string, key: Buffer): string {
  const initializationVector = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, initializationVector);
  const ciphertext = Buffer.concat([
    cipher.update(value, "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([
    initializationVector,
    cipher.getAuthTag(),
    ciphertext,
  ]).toString("base64url");
}

export function decrypt(value: string, key: Buffer): string {
  const bytes = Buffer.from(value, "base64url");
  const initializationVector = bytes.subarray(0, 12);
  const authenticationTag = bytes.subarray(12, 28);
  const ciphertext = bytes.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", key, initializationVector);
  decipher.setAuthTag(authenticationTag);
  return (
    decipher.update(ciphertext, undefined, "utf8") + decipher.final("utf8")
  );
}

export function readCookie(
  cookieHeader: string | undefined,
  cookieName: string
): string | null {
  if (!cookieHeader) return null;
  for (const item of cookieHeader.split(";")) {
    const [name, ...valueParts] = item.trim().split("=");
    if (name === cookieName) return valueParts.join("=");
  }
  return null;
}

export function serializeSessionCookie(
  value: string,
  secure: boolean,
  lifetimeMs: number
): string {
  const attributes = [
    `${SESSION_COOKIE}=${value}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${Math.floor(lifetimeMs / 1_000)}`,
  ];
  if (secure) attributes.push("Secure");
  return attributes.join("; ");
}
