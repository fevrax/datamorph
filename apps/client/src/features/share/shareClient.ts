import { Code, ConnectError, createClient } from "@connectrpc/connect";
import {
  createApiTransport,
  MetaService,
  ShareService,
  ShareTTL,
} from "@datamorph/api";
import {
  decryptSnapshot,
  deriveKeys,
  encryptSnapshot,
  formatFragment,
  generateCredentials,
  hashToken,
  MAX_CONTENT_BYTES,
  MAX_TITLE_POINTS,
  parseFragment,
  type Snapshot,
} from "@datamorph/share-crypto";
import { fetchShare } from "@/platform";
import { removeShare, saveShare, type ShareRecord } from "./shareStore";

const ttls: Partial<Record<ShareTTL, number>> = {
  [ShareTTL.SHARE_TTL_1H]: 3_600_000,
  [ShareTTL.SHARE_TTL_1D]: 86_400_000,
  [ShareTTL.SHARE_TTL_7D]: 604_800_000,
  [ShareTTL.SHARE_TTL_30D]: 2_592_000_000,
};

export function shareServices(site: string, fetchOverride?: typeof fetch) {
  const transport = createApiTransport({
    baseUrl: site,
    fetch: fetchOverride ?? fetchShare,
    debug: import.meta.env.DEV,
  });
  return {
    shares: createClient(ShareService, transport),
    meta: createClient(MetaService, transport),
  };
}

export function probeShareSite(site: string, signal?: AbortSignal) {
  return shareServices(site).meta.getServerInfo(
    {},
    { signal, timeoutMs: 6000 },
  );
}

type PendingShare = Extract<ShareRecord, { state: "pending" }>;

export async function submitPending(
  record: PendingShare,
): Promise<ShareRecord> {
  const client = shareServices(record.site).shares;
  const upload = () => client.createShare(record.request, { timeoutMs: 8000 });
  const response = await upload().catch((error: unknown) => {
    const code = ConnectError.from(error).code;
    if (
      code !== Code.DeadlineExceeded &&
      code !== Code.Unavailable &&
      code !== Code.Unknown
    )
      throw error;
    return upload();
  });
  if (!response.expiresAt) throw new Error("Missing share expiry");
  const active: ShareRecord = {
    id: record.id,
    title: record.title,
    site: record.site,
    link: record.link,
    createdAt: record.createdAt,
    revokeToken: record.revokeToken,
    state: "active",
    expiresAt:
      Number(response.expiresAt.seconds) * 1000 +
      Math.floor(response.expiresAt.nanos / 1_000_000),
  };
  await saveShare(active);
  return active;
}

export async function createShare(
  snapshot: Snapshot,
  site: string,
  ttl: ShareTTL,
  maxCiphertext: number,
  password?: string,
) {
  if ([...snapshot.title].length > MAX_TITLE_POINTS)
    throw new RangeError("title");
  if (new TextEncoder().encode(snapshot.content).length > MAX_CONTENT_BYTES)
    throw new RangeError("content");
  const lifetime = ttls[ttl];
  if (!lifetime) throw new RangeError("ttl");
  const { id, linkKey, revokeToken } = generateCredentials();
  const { contentKey, accessToken } = await deriveKeys(id, linkKey, password);
  const ciphertext = encryptSnapshot(snapshot, contentKey);
  if (ciphertext.length > maxCiphertext) throw new RangeError("ciphertext");
  const fragment = formatFragment(id, linkKey, password !== undefined);
  const createdAt = Date.now();
  const record: PendingShare = {
    id: fragment.slice(1).split(".")[0],
    title: snapshot.title,
    site,
    link: `${site}/s/${fragment}`,
    createdAt,
    expiresAt: createdAt + lifetime,
    revokeToken,
    state: "pending",
    request: {
      id,
      ciphertext,
      accessHash: hashToken(accessToken),
      revokeHash: hashToken(revokeToken),
      ttl,
    },
  };
  await saveShare(record);
  return submitPending(record);
}

export interface ReadShareResult {
  snapshot: Snapshot;
  expiresAt?: number;
}

export class ShareDecryptError extends Error {
  readonly cause?: unknown;

  constructor(cause?: unknown) {
    super("Failed to decrypt share snapshot");
    this.name = "ShareDecryptError";
    this.cause = cause;
  }
}

export async function readShareSnapshot(
  id: Uint8Array,
  linkKey: Uint8Array,
  site: string,
  password?: string,
  signal?: AbortSignal,
): Promise<ReadShareResult> {
  const { contentKey, accessToken } = await deriveKeys(id, linkKey, password);
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
  const response = await shareServices(site).shares.readShare(
    { id, accessToken },
    { signal, timeoutMs: 12_000 },
  );
  let snapshot: Snapshot;
  try {
    snapshot = decryptSnapshot(response.ciphertext, contentKey);
  } catch (cause) {
    throw new ShareDecryptError(cause);
  }
  const expires = response.expiresAt;
  const expiresAt = expires
    ? Number(expires.seconds) * 1000 + Math.trunc(expires.nanos / 1_000_000)
    : undefined;
  return { snapshot, expiresAt };
}

export async function revokeShare(record: ShareRecord) {
  const { id } = parseFragment(new URL(record.link).hash);
  await shareServices(record.site).shares.revokeShare(
    { id, revokeToken: record.revokeToken },
    { timeoutMs: 8000 },
  );
  await removeShare(record.id);
}
