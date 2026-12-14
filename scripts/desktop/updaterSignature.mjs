import { createHash, createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";

// Tauri stores a base64-encoded Minisign document. ED denotes the
// BLAKE2b-512 prehashed Ed25519 format used by `tauri signer sign`.
export function updaterPublicKey(encoded) {
  const document = Buffer.from(encoded ?? "", "base64").toString("utf8");
  const [, line] = document.trim().split(/\r?\n/);
  const packet = Buffer.from(line ?? "", "base64");
  if (packet.length !== 42 || packet.subarray(0, 2).toString() !== "Ed") {
    throw new Error("A valid Ed25519 desktop updater public key is required");
  }
  return {
    id: packet.subarray(2, 10),
    key: createPublicKey({
      key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), packet.subarray(10)]),
      format: "der",
      type: "spki",
    }),
  };
}

export function verifyUpdaterSignature(path, encoded, publicKey, version) {
  const { id, key } = updaterPublicKey(publicKey);
  const document = Buffer.from(encoded, "base64").toString("utf8");
  const [, line, comment, global] = document.trim().split(/\r?\n/);
  const packet = Buffer.from(line ?? "", "base64");
  const prefix = "trusted comment: ";
  const trusted = comment?.startsWith(prefix) && comment.slice(prefix.length);
  const fields = trusted ? trusted.split("\t") : [];
  const signature = packet.subarray(10);
  if (
    packet.length !== 74 ||
    packet.subarray(0, 2).toString() !== "ED" ||
    !packet.subarray(2, 10).equals(id) ||
    fields.filter((field) => field.startsWith("version:")).join() !== `version:${version}` ||
    fields.filter((field) => field.startsWith("file:")).join() !== `file:${basename(path)}` ||
    !verify(null, Buffer.concat([signature, Buffer.from(trusted)]), key, Buffer.from(global ?? "", "base64")) ||
    !verify(null, createHash("blake2b512").update(readFileSync(path)).digest(), key, signature)
  ) {
    throw new Error(`Invalid updater signature for ${basename(path)}`);
  }
}
