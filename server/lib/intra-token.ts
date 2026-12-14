import crypto from "node:crypto";

const ENCRYPTION_PURPOSE = "nexus-intra-jwt-v1";

let ephemeralKeyBytes: Buffer | null = null;

function getEncryptionKey(): Buffer {
  const configured =
    process.env.INTRA_TOKEN_ENCRYPTION_KEY?.trim() ||
    process.env.JWT_SECRET?.trim() ||
    process.env.MAP_SYNC_SECRET?.trim();

  if (configured) {
    return crypto
      .createHash("sha256")
      .update(`${ENCRYPTION_PURPOSE}:${configured}`)
      .digest();
  }

  if (!ephemeralKeyBytes) {
    ephemeralKeyBytes = crypto.randomBytes(32);
  }
  return ephemeralKeyBytes;
}

/**
 * Encrypts a Zone01 Intra JWT using AES-256-GCM authenticated encryption
 * so it can be persisted safely in PostgreSQL without storing plaintext tokens.
 */
export function sealIntraJwt(plaintextJwt: string): string {
  const clean = plaintextJwt.trim();
  if (!clean) {
    throw new Error("Cannot seal empty Intra JWT");
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(clean, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return `v1.${iv.toString("base64url")}.${authTag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

/**
 * Decrypts a sealed Intra JWT. Returns null if malformed or tampered.
 */
export function unsealIntraJwt(sealed: string | null | undefined): string | null {
  if (!sealed || typeof sealed !== "string") return null;
  const parts = sealed.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") return null;

  try {
    const iv = Buffer.from(parts[1], "base64url");
    const authTag = Buffer.from(parts[2], "base64url");
    const ciphertext = Buffer.from(parts[3], "base64url");
    const decipher = crypto.createDecipheriv("aes-256-gcm", getEncryptionKey(), iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
    const clean = decrypted.trim();
    return clean || null;
  } catch {
    return null;
  }
}

export function looksLikeZone01IntraJwt(token: string | null | undefined): boolean {
  if (!token || typeof token !== "string") return false;
  const trimmed = token.trim();
  const segments = trimmed.split(".");
  if (segments.length !== 3) return false;
  try {
    const payloadJson = Buffer.from(segments[1], "base64url").toString("utf8");
    const payload = JSON.parse(payloadJson) as Record<string, unknown>;
    // Zone01 Hasura JWTs include Hasura claims or sub/login claims without Nexus-only scope
    if (payload.scope === "nexus-map") return false;
    return Boolean(
      payload["https://hasura.io/jwt/claims"] ||
        payload.sub ||
        payload.login ||
        payload.userId
    );
  } catch {
    return false;
  }
}
