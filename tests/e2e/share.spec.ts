import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { expect, test } from "@playwright/test";

const createPath = "**/api/datamorph.share.v1.ShareService/CreateShare";

test("shares an encrypted snapshot, replays a lost response and revokes the saved link", async ({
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

  await expect(async () => {
    await page.getByRole("tab", { selected: true }).click({ button: "right" });
    const item = page.getByRole("menuitem", { name: "分享文档" });
    if (!(await item.isVisible())) await page.keyboard.press("Escape");
    await expect(item).toBeVisible({ timeout: 400 });
  }).toPass({ timeout: 10_000 });
  await page.getByRole("menuitem", { name: "分享文档" }).click();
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
  await page.keyboard.insertText('{"note":"后来修改"}');
  const viewer = await context.newPage();
  await viewer.goto(link);
  await viewer.getByLabel("分享密码").fill("错误密码");
  await viewer.getByRole("button", { name: "查看文档" }).click();
  await expect(viewer.getByRole("status")).toHaveText("密码错误，请重试。");
  await expect(viewer.locator("#content")).toBeHidden();
  await viewer.getByLabel("分享密码").fill("文档检验");
  await viewer.getByRole("button", { name: "查看文档" }).click();
  await expect(viewer.locator("#content")).toHaveText(snapshot);

  await page.reload();
  await page.getByRole("button", { name: "导入与新建" }).click();
  await page.getByRole("menuitem", { name: "我的分享" }).click();
  await page.getByRole("button", { name: "撤销分享" }).click();
  await expect(page.getByText("暂无本地分享记录。")).toBeVisible();
  await viewer.reload();
  await viewer.getByLabel("分享密码").fill("文档检验");
  await viewer.getByRole("button", { name: "查看文档" }).click();
  await expect(viewer.getByRole("status")).toHaveText("此分享已失效。");
});

test("the service worker does not substitute the editor for offline share or API navigation", async ({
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
  for (const path of [
    "/s/",
    "/api/datamorph.meta.v1.MetaService/GetServerInfo",
  ]) {
    await expect(page.goto(path)).rejects.toThrow(
      /ERR_INTERNET_DISCONNECTED|ERR_FAILED/,
    );
  }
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

  await selectSite(original);
  await page.getByRole("button", { name: "分享文档", exact: true }).click();
  await page.getByRole("button", { name: "创建分享" }).click();
  const link = await page.getByLabel("分享链接").inputValue();
  expect(new URL(link).origin).toBe(original);
  await page.keyboard.press("Escape");
  await selectSite(replacement);
  await expect(
    page.getByRole("button", { name: "分享文档", exact: true }),
  ).toHaveCount(0);

  const viewer = await context.newPage();
  await viewer.goto(link);
  await expect(viewer.locator("#document")).toBeVisible();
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
  await viewer.reload();
  await expect(viewer.getByRole("status")).toHaveText("此分享已失效。");
});
