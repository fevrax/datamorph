import assert from "node:assert/strict";
import test from "node:test";
import { Code, ConnectError } from "@connectrpc/connect";
import { ErrorDetailSchema, ErrorReason } from "@datamorph/api";
import { formatFragment, generateCredentials } from "@datamorph/share-crypto";
import type { EditorSettings, TabItem } from "@/store/useTabStore";
import {
  formatDefaultTabName,
  nextDefaultTabNumber,
} from "@/utils/dataFormats";
import { ShareDecryptError } from "./shareClient";
import {
  classifyShareReadError,
  isSharePathname,
  openSharedSnapshotInStore,
  parseShareLocation,
  resolveSharedEditorSettings,
  resolveSharedTabTitle,
  type SharedTabStoreAdapter,
} from "./shareLink";

function makeConnectAppError(
  code: Code,
  reason: ErrorReason,
  metadata: Record<string, string> = {},
) {
  return new ConnectError("share error", code, undefined, [
    {
      desc: ErrorDetailSchema,
      value: { reason, metadata },
    },
  ]);
}

function createFakeTabStore(initialTabs: { title: string; content: string }[]) {
  let seq = 1;
  let nextKey = 1;
  const tabs: (Pick<
    TabItem,
    "key" | "kind" | "title" | "content" | "extraData"
  > & {
    editorSettings: Partial<EditorSettings>;
  })[] = initialTabs.map((item) => ({
    key: `tab-${seq++}`,
    kind: "document",
    title: item.title,
    content: item.content,
    editorSettings: { language: "json", languageMode: "auto" },
  }));
  nextKey = nextDefaultTabNumber(tabs, nextKey);
  let activeTabKey = tabs[0]?.key ?? "";

  const store: SharedTabStoreAdapter & {
    getTabs: () => typeof tabs;
    getActiveTabKey: () => string;
  } = {
    get tabs() {
      return tabs;
    },
    addTab(title, content = "", extraData, editorSettings) {
      const explicitTitle = title?.trim() || undefined;
      const index = explicitTitle
        ? undefined
        : nextDefaultTabNumber(tabs, nextKey);
      const key = `tab-${seq++}`;
      tabs.push({
        key,
        kind: "document",
        title: explicitTitle ?? formatDefaultTabName(index!),
        content,
        extraData,
        editorSettings: {
          language: "json",
          languageMode: "auto",
          ...editorSettings,
        },
      });
      activeTabKey = key;
      nextKey =
        index !== undefined ? index + 1 : nextDefaultTabNumber(tabs, nextKey);
      return key;
    },
    setActiveTab(key) {
      if (tabs.some((tab) => tab.key === key)) activeTabKey = key;
    },
    getTabs: () => tabs,
    getActiveTabKey: () => activeTabKey,
  };
  return store;
}

test("parseShareLocation matches /s and /s/ with valid and invalid fragments", () => {
  const { id, linkKey } = generateCredentials();
  const publicFragment = formatFragment(id, linkKey, false);
  const protectedFragment = formatFragment(id, linkKey, true);

  assert.equal(isSharePathname("/"), false);
  assert.equal(isSharePathname("/s/extra"), false);
  assert.equal(isSharePathname("/s"), true);
  assert.equal(isSharePathname("/s/"), true);

  assert.equal(
    parseShareLocation({ pathname: "/", hash: publicFragment }),
    null,
  );
  assert.equal(parseShareLocation({ pathname: "/settings", hash: "" }), null);

  for (const pathname of ["/s", "/s/"]) {
    const parsed = parseShareLocation({ pathname, hash: publicFragment });
    assert.ok(parsed?.valid);
    assert.deepEqual(parsed.id, id);
    assert.deepEqual(parsed.linkKey, linkKey);
    assert.equal(parsed.passwordProtected, false);
    assert.equal(parsed.shareId, publicFragment.slice(1).split(".")[0]);

    const protectedParsed = parseShareLocation({
      pathname,
      hash: protectedFragment,
    });
    assert.ok(protectedParsed?.valid);
    assert.equal(protectedParsed.passwordProtected, true);
  }

  for (const badHash of [
    "",
    "#",
    "#not-a-valid-fragment",
    `${publicFragment}.x`,
  ]) {
    const parsed = parseShareLocation({ pathname: "/s/", hash: badHash });
    assert.deepEqual(parsed, { valid: false, rawHash: badHash });
  }
});

test("resolveSharedTabTitle preserves meaningful titles and falls back for default or blank titles", () => {
  assert.equal(resolveSharedTabTitle("用户与文章数据"), "用户与文章数据");
  assert.equal(resolveSharedTabTitle("  config.yaml  "), "config.yaml");
  assert.equal(resolveSharedTabTitle("line1\n\tline2"), "line1 line2");

  for (const fallback of [
    undefined,
    "",
    "   ",
    "New Tab 1",
    "New Tab 12",
    "未命名",
    "未命名.json",
    "Untitled",
  ]) {
    assert.equal(resolveSharedTabTitle(fallback), undefined);
  }
});

test("resolveSharedEditorSettings honors valid DataFormat values and falls back for unknown languages", () => {
  assert.deepEqual(resolveSharedEditorSettings("yaml"), {
    language: "yaml",
    languageMode: "manual",
  });
  assert.deepEqual(resolveSharedEditorSettings(" JSON "), {
    language: "json",
    languageMode: "manual",
  });
  assert.deepEqual(resolveSharedEditorSettings("proto"), {
    language: "proto",
    languageMode: "manual",
  });
  assert.equal(resolveSharedEditorSettings(""), undefined);
  assert.equal(resolveSharedEditorSettings("unknown-lang"), undefined);
});

test("classifyShareReadError categorizes decryption, auth, expiry, rate limit, and network errors", () => {
  assert.deepEqual(
    classifyShareReadError(new ShareDecryptError(new Error("bad tag")), false),
    { kind: "decrypt", retryable: false, hideForm: true },
  );
  assert.deepEqual(
    classifyShareReadError(
      makeConnectAppError(
        Code.PermissionDenied,
        ErrorReason.SHARE_ACCESS_DENIED,
      ),
      true,
    ),
    { kind: "wrong_password", retryable: true, hideForm: false },
  );
  assert.deepEqual(
    classifyShareReadError(
      makeConnectAppError(
        Code.PermissionDenied,
        ErrorReason.SHARE_ACCESS_DENIED,
      ),
      false,
    ),
    { kind: "invalid_link", retryable: false, hideForm: true },
  );
  assert.deepEqual(
    classifyShareReadError(
      makeConnectAppError(Code.NotFound, ErrorReason.SHARE_NOT_FOUND),
      true,
    ),
    { kind: "unavailable", retryable: false, hideForm: true },
  );
  assert.deepEqual(
    classifyShareReadError(
      makeConnectAppError(Code.Unavailable, ErrorReason.SHARE_DISABLED),
      false,
    ),
    { kind: "unavailable", retryable: false, hideForm: true },
  );
  assert.deepEqual(
    classifyShareReadError(
      makeConnectAppError(Code.ResourceExhausted, ErrorReason.RATE_LIMITED, {
        retry_after_seconds: "15",
      }),
      true,
    ),
    {
      kind: "rate_limited",
      retryable: true,
      hideForm: false,
      retryAfterSeconds: 15,
    },
  );
  assert.deepEqual(classifyShareReadError(new Error("offline"), false), {
    kind: "network",
    retryable: true,
    hideForm: false,
  });
});

test("openSharedSnapshotInStore preserves existing tabs, deduplicates unmodified reopens, and protects local edits", () => {
  const store = createFakeTabStore([
    { title: "New Tab 1", content: '{"local":true}' },
  ]);

  const first = openSharedSnapshotInStore(store, {
    shareId: "share-abc",
    site: "https://data.ssooai.com",
    snapshot: {
      title: "New Tab 1",
      content: "name: datamorph\nversion: 1\n",
      language: "yaml",
    },
    expiresAt: 1_800_000_000_000,
  });

  assert.equal(first.outcome, "created");
  assert.equal(store.getTabs().length, 2);
  assert.equal(store.getTabs()[0].content, '{"local":true}');
  assert.equal(store.getTabs()[1].title, "New Tab 2");
  assert.equal(store.getTabs()[1].content, "name: datamorph\nversion: 1\n");
  assert.deepEqual(store.getTabs()[1].editorSettings, {
    language: "yaml",
    languageMode: "manual",
  });
  assert.deepEqual(store.getTabs()[1].extraData, {
    shareId: "share-abc",
    shareSite: "https://data.ssooai.com",
    shareExpiresAt: 1_800_000_000_000,
  });
  assert.equal(store.getActiveTabKey(), first.tabKey);

  // Switch back to first tab and reopen the same unmodified share: focuses instead of duplicating.
  store.setActiveTab(store.getTabs()[0].key);
  const reopened = openSharedSnapshotInStore(store, {
    shareId: "share-abc",
    site: "https://data.ssooai.com",
    snapshot: {
      title: "New Tab 1",
      content: "name: datamorph\nversion: 1\n",
      language: "yaml",
    },
  });
  assert.deepEqual(reopened, { outcome: "focused", tabKey: first.tabKey });
  assert.equal(store.getTabs().length, 2);
  assert.equal(store.getActiveTabKey(), first.tabKey);

  // If the user modifies the opened shared tab, reopening preserves local edits and adds a new tab.
  store.getTabs()[1].content = "name: edited-locally\n";
  const afterEdit = openSharedSnapshotInStore(store, {
    shareId: "share-abc",
    site: "https://data.ssooai.com",
    snapshot: {
      title: "配置快照",
      content: "name: datamorph\nversion: 1\n",
      language: "yaml",
    },
  });
  assert.equal(afterEdit.outcome, "created");
  assert.notEqual(afterEdit.tabKey, first.tabKey);
  assert.equal(store.getTabs().length, 3);
  assert.equal(store.getTabs()[1].content, "name: edited-locally\n");
  assert.equal(store.getTabs()[2].title, "配置快照");
  assert.equal(store.getActiveTabKey(), afterEdit.tabKey);
});
