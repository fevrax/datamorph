import assert from "node:assert/strict";
import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  pbkdf2Sync,
} from "node:crypto";
import { test } from "node:test";
import { gzipSync, gunzipSync } from "node:zlib";
import {
  decryptSnapshot,
  deriveKeys,
  encryptSnapshot,
  formatFragment,
  generateCredentials,
  parseFragment,
} from "./index";

const snapshot = {
  title: "分享",
  content: "第一行\nsecond line",
  language: "plaintext",
};
const id = Uint8Array.from({ length: 16 }, (_, i) => i);
const linkKey = Uint8Array.from({ length: 32 }, (_, i) => 32 + i);

test("uses the same keys and wire format as Node crypto and zlib", async () => {
  for (const password of [undefined, "密码🔒"]) {
    const { contentKey, accessToken } = await deriveKeys(id, linkKey, password);
    const ikm =
      password === undefined
        ? linkKey
        : Buffer.concat([
            linkKey,
            pbkdf2Sync(password, id, 600_000, 32, "sha256"),
          ]);
    const referenceKey = Buffer.from(
      hkdfSync("sha256", ikm, "", "dm-share/v1/content", 32),
    );
    assert.deepEqual(Buffer.from(contentKey), referenceKey);
    assert.deepEqual(
      Buffer.from(accessToken),
      Buffer.from(hkdfSync("sha256", ikm, "", "dm-share/v1/access", 32)),
    );
    const nonce = Buffer.from("a0a1a2a3a4a5a6a7a8a9aaab", "hex");
    const cipher = createCipheriv("aes-256-gcm", referenceKey, nonce);
    const compressed = gzipSync(JSON.stringify(snapshot));
    const vector = Buffer.concat([
      Buffer.of(1),
      nonce,
      cipher.update(compressed),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
    assert.deepEqual(decryptSnapshot(vector, contentKey), snapshot);
    const output = encryptSnapshot(snapshot, contentKey);
    const decipher = createDecipheriv(
      "aes-256-gcm",
      referenceKey,
      output.subarray(1, 13),
    );
    decipher.setAuthTag(output.subarray(-16));
    assert.deepEqual(
      JSON.parse(
        gunzipSync(
          Buffer.concat([
            decipher.update(output.subarray(13, -16)),
            decipher.final(),
          ]),
        ).toString(),
      ),
      snapshot,
    );
    output[output.length - 1] ^= 1;
    assert.throws(() => decryptSnapshot(output, contentKey));
  }
});

test("supports an insecure browser context and documents at the byte limit", async () => {
  const original = globalThis.crypto;
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    value: { getRandomValues: original.getRandomValues.bind(original) },
  });
  try {
    const credentials = generateCredentials();
    const { contentKey } = await deriveKeys(
      credentials.id,
      credentials.linkKey,
    );
    for (const content of ["", "文".repeat(349_525) + "a"]) {
      const value = { ...snapshot, content };
      assert.deepEqual(
        decryptSnapshot(encryptSnapshot(value, contentKey), contentKey),
        value,
      );
    }
    const encrypted = encryptSnapshot(snapshot, contentKey);
    const wrong = await deriveKeys(
      credentials.id,
      credentials.linkKey,
      "wrong",
    );
    assert.throws(() => decryptSnapshot(encrypted, wrong.contentKey));
  } finally {
    Object.defineProperty(globalThis, "crypto", {
      configurable: true,
      value: original,
    });
  }
});

test("round trips canonical Base64URL link fragments", () => {
  assert.equal(
    formatFragment(id, linkKey, false),
    "#AAECAwQFBgcICQoLDA0ODw.ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8",
  );
  for (const passwordProtected of [false, true]) {
    assert.deepEqual(
      parseFragment(formatFragment(id, linkKey, passwordProtected)),
      { id, linkKey, passwordProtected },
    );
  }
  assert.throws(() => parseFragment(formatFragment(id, linkKey, false) + ".x"));
  assert.throws(() =>
    parseFragment(formatFragment(id, linkKey, false).replace("Dw.", "Dx.")),
  );
});
