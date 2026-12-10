import { gcm } from "@noble/ciphers/aes.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { pbkdf2Async } from "@noble/hashes/pbkdf2.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes, randomBytes } from "@noble/hashes/utils.js";
import { Gunzip, gzipSync } from "fflate";

export interface Snapshot {
  title: string;
  content: string;
  language: string;
}

const encoder = new TextEncoder();
const maxJSONBytes = 7 * 1024 * 1024;
export const MAX_CONTENT_BYTES = 1024 * 1024;
export const MAX_TITLE_POINTS = 200;

export const hashToken = sha256;

export function generateCredentials() {
  return {
    id: randomBytes(16),
    linkKey: randomBytes(32),
    revokeToken: randomBytes(32),
  };
}

function encode(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function decode(text: string, length: number): Uint8Array {
  if (
    !/^[A-Za-z0-9_-]+$/.test(text) ||
    text.length !== Math.ceil((length * 4) / 3)
  ) {
    throw new Error("Invalid share link");
  }
  const bytes = Uint8Array.from(
    atob(text.replace(/-/g, "+").replace(/_/g, "/")),
    (c) => c.charCodeAt(0),
  );
  if (bytes.length !== length || encode(bytes) !== text)
    throw new Error("Invalid share link");
  return bytes;
}

export function formatFragment(
  id: Uint8Array,
  linkKey: Uint8Array,
  passwordProtected: boolean,
): string {
  if (id.length !== 16 || linkKey.length !== 32)
    throw new Error("Invalid share credentials");
  return `#${encode(id)}.${encode(linkKey)}${passwordProtected ? ".p" : ""}`;
}

export function parseFragment(fragment: string) {
  if (!fragment.startsWith("#") || fragment.length > 69)
    throw new Error("Invalid share link");
  const parts = fragment.slice(1).split(".");
  if (parts.length !== 2 && (parts.length !== 3 || parts[2] !== "p"))
    throw new Error("Invalid share link");
  return {
    id: decode(parts[0], 16),
    linkKey: decode(parts[1], 32),
    passwordProtected: parts.length === 3,
  };
}

export async function deriveKeys(
  id: Uint8Array,
  linkKey: Uint8Array,
  password?: string,
) {
  if (id.length !== 16 || linkKey.length !== 32)
    throw new Error("Invalid share credentials");
  const ikm =
    password === undefined
      ? linkKey
      : concatBytes(
          linkKey,
          await pbkdf2Async(sha256, encoder.encode(password), id, {
            c: 600_000,
            dkLen: 32,
          }),
        );
  return {
    contentKey: hkdf(
      sha256,
      ikm,
      undefined,
      encoder.encode("dm-share/v1/content"),
      32,
    ),
    accessToken: hkdf(
      sha256,
      ikm,
      undefined,
      encoder.encode("dm-share/v1/access"),
      32,
    ),
  };
}

export function encryptSnapshot(
  snapshot: Snapshot,
  contentKey: Uint8Array,
): Uint8Array {
  const nonce = randomBytes(12);
  const compressed = gzipSync(encoder.encode(JSON.stringify(snapshot)), {
    mtime: 0,
  });
  return concatBytes(
    Uint8Array.of(1),
    nonce,
    gcm(contentKey, nonce).encrypt(compressed),
  );
}

export function decryptSnapshot(
  envelope: Uint8Array,
  contentKey: Uint8Array,
): Snapshot {
  if (envelope.length < 29 || envelope[0] !== 1)
    throw new Error("Invalid share envelope");
  const compressed = gcm(contentKey, envelope.subarray(1, 13)).decrypt(
    envelope.subarray(13),
  );
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const chunks: string[] = [];
  let size = 0;
  const unzip = new Gunzip((data, final) => {
    size += data.length;
    if (size > maxJSONBytes) throw new Error("Share snapshot is too large");
    chunks.push(decoder.decode(data, { stream: !final }));
  });
  for (let offset = 0; offset < compressed.length; offset += 1024) {
    const end = Math.min(offset + 1024, compressed.length);
    unzip.push(compressed.subarray(offset, end), end === compressed.length);
  }
  const snapshot: unknown = JSON.parse(chunks.join(""));
  if (
    !snapshot ||
    typeof snapshot !== "object" ||
    !("title" in snapshot) ||
    typeof snapshot.title !== "string" ||
    [...snapshot.title].length > MAX_TITLE_POINTS ||
    !("content" in snapshot) ||
    typeof snapshot.content !== "string" ||
    encoder.encode(snapshot.content).length > MAX_CONTENT_BYTES ||
    !("language" in snapshot) ||
    typeof snapshot.language !== "string"
  )
    throw new Error("Invalid share snapshot");
  return {
    title: snapshot.title,
    content: snapshot.content,
    language: snapshot.language,
  };
}
