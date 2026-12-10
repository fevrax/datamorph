import { AppError, ErrorReason } from "@datamorph/api";
import { parseFragment, type Snapshot } from "@datamorph/share-crypto";
import type { EditorSettings, TabItem } from "@/store/useTabStore";
import { DATA_FORMATS, isDefaultDocumentName } from "@/utils/dataFormats";

export type ParsedShareLocation =
  | {
      valid: true;
      id: Uint8Array;
      linkKey: Uint8Array;
      shareId: string;
      passwordProtected: boolean;
      rawHash: string;
    }
  | {
      valid: false;
      rawHash: string;
    };

export function isSharePathname(pathname: string): boolean {
  return pathname === "/s" || pathname === "/s/";
}

export function parseShareLocation(location: {
  pathname: string;
  hash: string;
}): ParsedShareLocation | null {
  if (!isSharePathname(location.pathname)) {
    return null;
  }
  try {
    const parsed = parseFragment(location.hash);
    const shareId = location.hash.slice(1).split(".")[0];
    return {
      valid: true,
      id: parsed.id,
      linkKey: parsed.linkKey,
      shareId,
      passwordProtected: parsed.passwordProtected,
      rawHash: location.hash,
    };
  } catch {
    return {
      valid: false,
      rawHash: location.hash,
    };
  }
}

export function resolveSharedTabTitle(rawTitle?: string): string | undefined {
  if (!rawTitle) return undefined;
  const cleaned = rawTitle
    .replace(/[^\P{Cc}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || isDefaultDocumentName(cleaned)) {
    return undefined;
  }
  return cleaned;
}

export function resolveSharedEditorSettings(
  language?: string,
): Partial<EditorSettings> | undefined {
  const normalized = language?.trim().toLowerCase();
  if (!normalized) return undefined;
  const matched = DATA_FORMATS.find((format) => format.id === normalized);
  if (!matched) return undefined;
  return {
    language: matched.id,
    languageMode: "manual",
  };
}

export type ShareReadErrorKind =
  | "wrong_password"
  | "invalid_link"
  | "unavailable"
  | "rate_limited"
  | "decrypt"
  | "network";

export interface ClassifiedShareReadError {
  kind: ShareReadErrorKind;
  retryable: boolean;
  hideForm: boolean;
  retryAfterSeconds?: number;
}

export function classifyShareReadError(
  error: unknown,
  passwordProtected: boolean,
): ClassifiedShareReadError {
  if (error instanceof Error && error.name === "ShareDecryptError") {
    return {
      kind: "decrypt",
      retryable: false,
      hideForm: true,
    };
  }
  const appError = AppError.from(error);
  switch (appError.reason) {
    case ErrorReason.SHARE_ACCESS_DENIED:
      return {
        kind: passwordProtected ? "wrong_password" : "invalid_link",
        retryable: passwordProtected,
        hideForm: !passwordProtected,
      };
    case ErrorReason.SHARE_NOT_FOUND:
    case ErrorReason.SHARE_DISABLED:
      return {
        kind: "unavailable",
        retryable: false,
        hideForm: true,
      };
    case ErrorReason.RATE_LIMITED: {
      const seconds = Number(appError.metadata.retry_after_seconds);
      return {
        kind: "rate_limited",
        retryable: true,
        hideForm: false,
        retryAfterSeconds:
          Number.isFinite(seconds) && seconds > 0 ? seconds : 1,
      };
    }
    default:
      return {
        kind: "network",
        retryable: true,
        hideForm: false,
      };
  }
}

export interface SharedTabStoreAdapter {
  tabs: readonly Pick<
    TabItem,
    "key" | "kind" | "title" | "content" | "extraData"
  >[];
  addTab: (
    title?: string,
    content?: string,
    extraData?: Record<string, unknown>,
    editorSettings?: Partial<EditorSettings>,
  ) => string;
  setActiveTab: (key: string) => void;
}

export interface OpenSharedSnapshotInput {
  shareId: string;
  site: string;
  snapshot: Snapshot;
  expiresAt?: number;
}

export interface OpenSharedSnapshotOutcome {
  outcome: "created" | "focused";
  tabKey: string;
}

export function openSharedSnapshotInStore(
  store: SharedTabStoreAdapter,
  { shareId, site, snapshot, expiresAt }: OpenSharedSnapshotInput,
): OpenSharedSnapshotOutcome {
  const existing = store.tabs.find(
    (tab) =>
      tab.kind === "document" &&
      tab.extraData?.shareId === shareId &&
      tab.extraData?.shareSite === site &&
      tab.content === snapshot.content,
  );
  if (existing) {
    store.setActiveTab(existing.key);
    return {
      outcome: "focused",
      tabKey: existing.key,
    };
  }

  const title = resolveSharedTabTitle(snapshot.title);
  const editorSettings = resolveSharedEditorSettings(snapshot.language);
  const extraData: Record<string, unknown> = {
    shareId,
    shareSite: site,
    ...(expiresAt !== undefined ? { shareExpiresAt: expiresAt } : {}),
  };
  const tabKey = store.addTab(
    title,
    snapshot.content,
    extraData,
    editorSettings,
  );
  return {
    outcome: "created",
    tabKey,
  };
}
