import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { expect, test, type Page } from "@playwright/test";

const createPath = "**/api/datamorph.share.v1.ShareService/CreateShare";

async function openShareDialog(page: Page) {
  await expect(async () => {
    await page.getByRole("tab", { selected: true }).click({ button: "right" });
    const item = page.getByRole("menuitem", { name: "分享文档" });
    if (!(await item.isVisible())) await page.keyboard.press("Escape");
    await expect(item).toBeVisible({ timeout: 400 });
  }).toPass({ timeout: 10_000 });
  await page.getByRole("menuitem", { name: "分享文档" }).click();
  return page.getByRole("dialog", { name: "分享文档" });
}

async function toolbarActionLabels(page: Page): Promise<string[]> {
  const actions = page.getByRole("group", { name: "文档操作", exact: true });
  return actions
    .locator('[aria-hidden="true"] button')
    .evaluateAll((buttons) =>
      buttons.map((button) => button.textContent?.trim() ?? "").filter(Boolean),
    );
}

async function clickToolbarShare(page: Page) {
  const actions = page.getByRole("group", { name: "文档操作", exact: true });
  await expect(
    actions.getByRole("button", {
      name: "分享",
      exact: true,
      includeHidden: true,
    }),
  ).not.toHaveCount(0);
  const direct = actions.getByRole("button", { name: "分享", exact: true });
  if (await direct.isVisible()) {
    await direct.click();
    return;
  }
  await actions
    .getByRole("button", { name: "更多文档操作", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "分享", exact: true }).click();
}

async function readActiveEditorContent(page: Page): Promise<string> {
  return page.evaluate(() => {
    const monacoRef = (
      window as Window & {
        monaco?: {
          editor: {
            getEditors: () => { getValue: () => string }[];
          };
        };
      }
    ).monaco;
    const editor = monacoRef?.editor.getEditors()[0];
    if (editor) return editor.getValue();
    return "";
  });
}

async function waitForEditorValue(page: Page, expected: string) {
  await expect
    .poll(async () => {
      const value = await readActiveEditorContent(page);
      if (value) return value;
      return (
        (await page
          .locator(".monaco-editor .view-lines")
          .first()
          .innerText()) ?? ""
      );
    })
    .toContain(expected);
}

test("shares an encrypted snapshot, replays a lost response, opens into an editor tab, and revokes the saved link", async ({
  page,
  context,
}) => {
  await page.goto("/");
  const editor = page.locator(".monaco-editor textarea.inputarea").first();
  await editor.focus();
  await page.keyboard.press("ControlOrMeta+a");
  const snapshot = '{"note":"最新内容"}';
  await page.keyboard.insertText(snapshot);

  const sent: Buffer[] = [];
  await page.route(createPath, async (route) => {
    const bytes = route.request().postDataBuffer();
    if (!bytes) throw new Error("missing share request body");
    sent.push(bytes);
    if (sent.length === 1) {
      const localStates = await page.evaluate(
        () =>
          new Promise<string[]>((resolve, reject) => {
            const open = indexedDB.open("datamorph-shares");
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
              const db = open.result;
              const request = db
                .transaction("shares")
                .objectStore("shares")
                .getAll();
              request.onerror = () => {
                db.close();
                reject(request.error);
              };
              request.onsuccess = () => {
                db.close();
                resolve(request.result.map((item) => item.state));
              };
            };
          }),
      );
      expect(localStates).toContain("pending");
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      await route.abort("failed");
      return;
    }
    await route.continue();
  });

  await openShareDialog(page);
  await page.getByLabel("需要密码").check();
  await page.getByLabel("分享密码").fill("文档检验");
  await page.getByRole("button", { name: "创建分享" }).click();
  const link = await page.getByLabel("分享链接").inputValue();
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
  expect(sent[0].includes(Buffer.from(snapshot))).toBe(false);
  expect(link).toMatch(/\/s\/#.+\.p$/);

  await page.keyboard.press("Escape");
  await editor.focus();
  await page.keyboard.press("ControlOrMeta+a");
  const modified = '{"note":"后来修改"}';
  await page.keyboard.insertText(modified);
  // Wait for auto-save of the existing tab before opening the share link in another page.
  await expect(page.getByText("已保存")).toBeVisible();

  const viewer = await context.newPage();
  const failedAssets: string[] = [];
  viewer.on("response", (response) => {
    if (
      response.status() >= 400 &&
      !response.url().includes("/api/datamorph.share.v1.ShareService/ReadShare")
    ) {
      failedAssets.push(`${response.status()} ${response.url()}`);
    }
  });
  await viewer.goto(link);
  const unlockDialog = viewer.getByRole("dialog", { name: "打开分享文档" });
  await expect(unlockDialog).toBeVisible();
  await unlockDialog.getByLabel("分享密码").fill("错误密码");
  await unlockDialog.getByRole("button", { name: "查看文档" }).click();
  await expect(unlockDialog.getByRole("status")).toHaveText(
    "密码错误，请重试。",
  );
  // Existing tab count stays untouched while locked (Radix modal marks #root aria-hidden).
  await expect(viewer.locator('[role="tab"]')).toHaveCount(1);

  await unlockDialog.getByLabel("分享密码").fill("文档检验");
  await unlockDialog.getByRole("button", { name: "查看文档" }).click();
  await expect(unlockDialog).toBeHidden();
  await expect(viewer).toHaveURL(/\/$/);
  await expect(
    viewer.getByRole("button", { name: "编辑器", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await expect(viewer.getByRole("tab")).toHaveCount(2);
  await waitForEditorValue(viewer, "最新内容");
  expect(failedAssets).toEqual([]);

  // Reloading after opening preserves the opened tab without creating duplicates.
  await viewer.reload();
  await expect(viewer.getByRole("tab")).toHaveCount(2);
  await waitForEditorValue(viewer, "最新内容");

  // Reopening the exact same unmodified share focuses the existing tab instead of duplicating.
  await viewer.goto(link);
  await expect(unlockDialog).toBeVisible();
  await unlockDialog.getByLabel("分享密码").fill("文档检验");
  await unlockDialog.getByRole("button", { name: "查看文档" }).click();
  await expect(unlockDialog).toBeHidden();
  await expect(viewer).toHaveURL(/\/$/);
  await expect(viewer.getByRole("tab")).toHaveCount(2);

  await page.reload();
  await page.getByRole("button", { name: "导入与新建" }).click();
  await page.getByRole("menuitem", { name: "我的分享" }).click();
  await page.getByRole("button", { name: "撤销分享" }).click();
  await expect(page.getByText("暂无本地分享记录。")).toBeVisible();

  await viewer.goto(link);
  await expect(unlockDialog).toBeVisible();
  await unlockDialog.getByLabel("分享密码").fill("文档检验");
  await unlockDialog.getByRole("button", { name: "查看文档" }).click();
  await expect(unlockDialog.getByRole("status")).toHaveText("此分享已失效。");
  await unlockDialog.getByRole("button", { name: "返回编辑器" }).click();
  await expect(unlockDialog).toBeHidden();
  await expect(viewer).toHaveURL(/\/$/);
  await expect(viewer.getByRole("tab")).toHaveCount(2);
});

test("the editor share dialog adapts to narrow screens and supports clipboard recovery", async ({
  page,
  context,
}, testInfo) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  const editor = page.locator(".monaco-editor textarea.inputarea").first();
  await editor.focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText('{"project":"Datamorph","status":"demo"}');
  const dialog = await openShareDialog(page);
  await dialog.getByRole("button", { name: "创建分享" }).click();
  const input = dialog.getByLabel("分享链接");
  const copy = dialog.getByRole("button", { name: "复制链接" });
  const expiry = dialog.getByText(/^到期时间/);
  await expect(input).toBeFocused();
  await expect(input).toHaveAttribute("readonly", "");
  const link = await input.inputValue();
  expect(link).toMatch(/\/s\/#.+/);
  const desktopInput = (await input.boundingBox())!;
  const desktopButton = (await copy.boundingBox())!;
  expect(desktopButton.x).toBeGreaterThan(desktopInput.x + desktopInput.width);
  expect(Math.abs(desktopButton.y - desktopInput.y)).toBeLessThan(4);

  await page.keyboard.press("Tab");
  await expect(copy).toBeFocused();
  await page.screenshot({
    path: testInfo.outputPath("share-dialog-desktop.png"),
  });
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("button", { name: "已复制" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);
  await expect(copy).toBeVisible();

  await page.setViewportSize({ width: 375, height: 667 });
  const mobileInput = (await input.boundingBox())!;
  const mobileButton = (await copy.boundingBox())!;
  expect(mobileButton.y).toBeGreaterThan(mobileInput.y + mobileInput.height);
  expect(mobileButton.x + mobileButton.width).toBeLessThan(375);
  expect((await expiry.boundingBox())!.y).toBeGreaterThan(
    mobileButton.y + mobileButton.height,
  );
  await page.screenshot({
    path: testInfo.outputPath("share-dialog-mobile.png"),
  });

  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => {
      throw new Error("Clipboard unavailable");
    };
    document.execCommand = () => false;
  });
  await copy.press("Enter");
  await expect(dialog.getByRole("status")).toHaveText("复制失败，请手动复制");
  await expect(copy).toBeVisible();
  await expect(input).toBeFocused();
  expect(
    await input.evaluate((el: HTMLInputElement) =>
      el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0),
    ),
  ).toBe(link);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("opens public /s/ and /s# links into new tabs while preserving existing tabs and handles invalid links", async ({
  page,
  browser,
  baseURL,
}) => {
  await page.goto("/");
  await page.getByRole("tab", { selected: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "重命名" }).click();
  const renameDialog = page.getByRole("dialog", { name: "重命名文件" });
  await renameDialog.getByLabel("文件名称").fill("共享配置.json");
  await renameDialog.getByRole("button", { name: "保存" }).click();

  const editor = page.locator(".monaco-editor textarea.inputarea").first();
  await editor.focus();
  await page.keyboard.press("ControlOrMeta+a");
  const sharedJson = '{"service":"datamorph","shared":true}';
  await page.keyboard.insertText(sharedJson);

  const actions = page.getByRole("group", { name: "文档操作", exact: true });
  await expect(
    actions.getByRole("button", {
      name: "分享",
      exact: true,
      includeHidden: true,
    }),
  ).not.toHaveCount(0);
  await expect(
    actions.getByRole("button", {
      name: "分享文档",
      exact: true,
      includeHidden: true,
    }),
  ).toHaveCount(0);
  const actionLabels = await toolbarActionLabels(page);
  const shareIndex = actionLabels.indexOf("分享");
  expect(shareIndex).toBeGreaterThan(-1);
  expect(actionLabels[shareIndex + 1]).toBe("下载");

  await clickToolbarShare(page);
  await page.getByRole("button", { name: "创建分享" }).click();
  const link = await page.getByLabel("分享链接").inputValue();
  expect(link).toMatch(/\/s\/#.+/);

  // Separate recipient context with pre-existing persisted local tab.
  const recipientContext = await browser.newContext({ baseURL });
  try {
    const recipient = await recipientContext.newPage();
    const assetFailures: string[] = [];
    recipient.on("response", (response) => {
      if (response.status() >= 400) {
        assetFailures.push(`${response.status()} ${response.url()}`);
      }
    });
    await recipient.goto("/");
    const recipientEditor = recipient
      .locator(".monaco-editor textarea.inputarea")
      .first();
    await recipientEditor.focus();
    await recipient.keyboard.press("ControlOrMeta+a");
    await recipient.keyboard.insertText('{"existing":"local-tab"}');
    await expect(recipient.getByText("已保存")).toBeVisible();

    // Switch to Toolbox so opening the share link must also switch back to the Editor workspace.
    await recipient
      .getByRole("button", { name: "工具箱", exact: true })
      .click();
    await expect(
      recipient.getByRole("button", { name: "工具箱", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await expect(recipient.getByRole("tab")).toHaveCount(2);
    await expect
      .poll(() =>
        recipient.evaluate(
          () =>
            new Promise<number>((resolve) => {
              const open = indexedDB.open("datamorph");
              open.onerror = () => resolve(0);
              open.onsuccess = () => {
                const db = open.result;
                if (!db.objectStoreNames.contains("workspace_v2")) {
                  db.close();
                  resolve(0);
                  return;
                }
                const req = db
                  .transaction("workspace_v2")
                  .objectStore("workspace_v2")
                  .get("workspace");
                req.onerror = () => {
                  db.close();
                  resolve(0);
                };
                req.onsuccess = () => {
                  db.close();
                  const meta = req.result as { order?: string[] } | undefined;
                  resolve(meta?.order?.length ?? 0);
                };
              };
            }),
        ),
      )
      .toBe(2);

    // Open using /s#<fragment> (without trailing slash) as well as verifying assets and new tab.
    const noSlashLink = link.replace("/s/#", "/s#");
    await recipient.goto(noSlashLink);
    await expect(recipient).toHaveURL(/\/$/);
    await expect(
      recipient.getByRole("button", { name: "编辑器", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await expect(recipient.getByRole("tab")).toHaveCount(3);
    await expect(recipient.getByRole("tab", { selected: true })).toContainText(
      "共享配置.json",
    );
    await waitForEditorValue(recipient, "datamorph");
    expect(assetFailures).toEqual([]);

    // Existing tab remains intact.
    await recipient.getByRole("tab").first().click();
    await waitForEditorValue(recipient, "local-tab");

    // Reloading preserves all tabs without duplication.
    await recipient.reload();
    await expect(recipient.getByRole("tab")).toHaveCount(3);

    // Invalid share link shows clear feedback without creating a broken tab or losing existing tabs.
    await recipient.goto("/s/#invalid-fragment");
    const errorDialog = recipient.getByRole("dialog", { name: "打开分享文档" });
    await expect(errorDialog).toBeVisible();
    await expect(errorDialog.getByRole("status")).toHaveText("分享链接无效。");
    await errorDialog.getByRole("button", { name: "返回编辑器" }).click();
    await expect(errorDialog).toBeHidden();
    await expect(recipient).toHaveURL(/\/$/);
    await expect(recipient.getByRole("tab")).toHaveCount(3);

    // Wrong-key link (tampered key fragment) shows clear feedback without corrupting existing tabs.
    const wrongKeyUrl = new URL(link);
    const [shareIdPart, fragmentKey] = wrongKeyUrl.hash.slice(1).split(".");
    const tamperedChar = fragmentKey[0] === "A" ? "B" : "A";
    wrongKeyUrl.hash = `#${shareIdPart}.${tamperedChar}${fragmentKey.slice(1)}`;
    await recipient.goto(wrongKeyUrl.toString());
    await expect(errorDialog).toBeVisible();
    await expect(errorDialog.getByRole("status")).toHaveText("分享链接无效。");
    await errorDialog.getByRole("button", { name: "返回编辑器" }).click();
    await expect(errorDialog).toBeHidden();
    await expect(recipient).toHaveURL(/\/$/);
    await expect(recipient.getByRole("tab")).toHaveCount(3);
  } finally {
    await recipientContext.close();
  }
});

test("the service worker does not substitute the editor for offline API navigation", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.evaluate(() =>
    navigator.serviceWorker.ready.then(() => undefined),
  );
  await page.reload();
  await expect
    .poll(() =>
      page.evaluate(() => Boolean(navigator.serviceWorker.controller)),
    )
    .toBe(true);
  await context.setOffline(true);
  await expect(
    page.goto("/api/datamorph.meta.v1.MetaService/GetServerInfo"),
  ).rejects.toThrow(/ERR_INTERNET_DISCONNECTED|ERR_FAILED/);
});

test("failed reads return typed errors without ciphertext or expiry", async ({
  request,
}) => {
  const service = "/api/datamorph.share.v1.ShareService/";
  const post = (method: string, data: object) =>
    request.post(service + method, {
      headers: {
        "Content-Type": "application/json",
        "Connect-Protocol-Version": "1",
      },
      data,
    });
  const { randomBytes, createHash } = await import("node:crypto");
  const id = randomBytes(16).toString("base64");
  const hash = (token: Buffer) =>
    createHash("sha256").update(token).digest("base64");
  const created = await post("CreateShare", {
    id,
    ciphertext: randomBytes(29).toString("base64"),
    accessHash: hash(randomBytes(32)),
    revokeHash: hash(randomBytes(32)),
    ttl: "SHARE_TTL_1H",
  });
  expect(created.status()).toBe(200);
  const accessToken = randomBytes(32).toString("base64");
  for (let attempt = 0; attempt < 6; attempt++) {
    const response = await post("ReadShare", { id, accessToken });
    expect(response.status()).toBe(attempt < 5 ? 403 : 429);
    expect(response.headers()["cache-control"]).toBe("no-store");
    const body = await response.json();
    expect(body).not.toHaveProperty("ciphertext");
    expect(body).not.toHaveProperty("expiresAt");
    if (attempt === 5)
      expect(Number(response.headers()["retry-after"])).toBeGreaterThan(0);
  }
});

type PreloadFetch = (
  url: string,
  method: string,
  headers: Record<string, string>,
  body: Uint8Array,
) => Promise<{ status: number; headers: string[]; body: Uint8Array }>;

test("the uTools preload keeps revocation on the original share site", async ({
  page,
  context,
  baseURL,
}) => {
  const original = new URL(baseURL!).origin;
  const replacement = "https://replacement.datamorph.test";
  const host: { datamorphShareFetch?: PreloadFetch } = {};
  const preload = new URL("../../apps/utools/preload.js", import.meta.url);
  runInNewContext(readFileSync(preload, "utf8"), {
    require: createRequire(import.meta.url),
    window: host,
    URL,
    Buffer,
  });
  const fetchFromPreload = host.datamorphShareFetch!;
  const sent: { url: URL; status?: number }[] = [];
  await page.exposeFunction(
    "testSharePreload",
    async (
      url: string,
      method: string,
      headers: Record<string, string>,
      body: number[],
    ) => {
      const parsed = new URL(url);
      const exchange: (typeof sent)[number] = { url: parsed };
      sent.push(exchange);
      if (parsed.origin !== original)
        throw new Error("Test only permits requests to its Datamorph server");
      const result = await fetchFromPreload(
        url,
        method,
        headers,
        Uint8Array.from(body),
      );
      exchange.status = result.status;
      return { ...result, body: Array.from(result.body) };
    },
  );
  await page.addInitScript(() => {
    Object.defineProperty(window, "utools", { value: { onPluginEnter() {} } });
    const bridge = window as Window & {
      testSharePreload: (
        ...args: unknown[]
      ) => Promise<{ status: number; headers: string[]; body: number[] }>;
    };
    Object.defineProperty(window, "datamorphShareFetch", {
      value: async (
        url: string,
        method: string,
        headers: Record<string, string>,
        body: Uint8Array,
      ) => {
        const result = await bridge.testSharePreload(
          url,
          method,
          headers,
          Array.from(body),
        );
        return { ...result, body: Uint8Array.from(result.body) };
      },
    });
  });
  await page.goto("/");

  async function selectSite(site: string) {
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page
      .getByRole("textbox", { name: "分享服务地址", exact: true })
      .fill(site);
    await page.getByRole("button", { name: "保存分享服务地址" }).click();
    await page.getByRole("button", { name: "编辑器", exact: true }).click();
  }

  const editor = page.locator(".monaco-editor textarea.inputarea").first();
  await editor.focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText('{"from":"utools-preload"}');

  await selectSite(original);
  await clickToolbarShare(page);
  await page.getByRole("button", { name: "创建分享" }).click();
  const link = await page.getByLabel("分享链接").inputValue();
  expect(new URL(link).origin).toBe(original);
  await page.keyboard.press("Escape");
  await selectSite(replacement);
  await expect(
    page
      .getByRole("group", { name: "文档操作", exact: true })
      .getByRole("button", {
        name: "分享",
        exact: true,
        includeHidden: true,
      }),
  ).toHaveCount(0);

  const viewer = await context.newPage();
  await viewer.goto(link);
  await expect(viewer).toHaveURL(/\/$/);
  await waitForEditorValue(viewer, "utools-preload");

  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("button", { name: "我的分享", exact: true }).click();
  await page.getByRole("button", { name: "撤销分享" }).click();
  await expect(page.getByText("暂无本地分享记录。")).toBeVisible();
  expect(
    sent.some(
      ({ url, status }) =>
        url.origin === original &&
        url.pathname.endsWith("/CreateShare") &&
        status === 200,
    ),
  ).toBe(true);
  expect(
    sent.some(
      ({ url }) =>
        url.origin === replacement && url.pathname.endsWith("/GetServerInfo"),
    ),
  ).toBe(true);
  expect(
    sent
      .filter(({ url }) => url.pathname.endsWith("/RevokeShare"))
      .map(({ url, status }) => [url.origin, status]),
  ).toEqual([[original, 200]]);

  await viewer.goto(link);
  const revokedDialog = viewer.getByRole("dialog", { name: "打开分享文档" });
  await expect(revokedDialog).toBeVisible();
  await expect(revokedDialog.getByRole("status")).toHaveText("此分享已失效。");
});
