import { expect, test, type Page } from "@playwright/test";

test.use({ channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL });

async function setActiveContent(page: Page, content: string) {
  await page.evaluate(async (text) => {
    const path = "/src/store/useTabStore.ts";
    const { useTabStore } = await import(path);
    const state = useTabStore.getState();
    state.updateTabContent(state.activeTabKey, text);
  }, content);
}

test("default tabs use sequential New Tab {n} names, persist across reload, migrate legacy untitled tabs, and reset on close-all", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".monaco-editor").first()).toBeVisible();

  await expect(
    page.getByRole("tab", { name: "New Tab 1", exact: true }),
  ).toHaveAttribute("aria-selected", "true");

  await page.getByRole("button", { name: "新建文档", exact: true }).click();
  await expect(
    page.getByRole("tab", { name: "New Tab 2", exact: true }),
  ).toHaveAttribute("aria-selected", "true");

  // Imported files keep their filename and do not skip the default sequence.
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({
      name: "opened.json",
      mimeType: "application/json",
      buffer: Buffer.from('{"opened":true}'),
    });
  await expect(
    page.getByRole("tab", { name: "opened.json", exact: true }),
  ).toHaveAttribute("aria-selected", "true");

  await page.getByRole("button", { name: "新建文档", exact: true }).click();
  await expect(
    page.getByRole("tab", { name: "New Tab 3", exact: true }),
  ).toHaveAttribute("aria-selected", "true");

  // Wait for persistence then reload and confirm numbering continues cleanly.
  await expect(
    page.getByRole("button", { name: "已保存", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(page.locator(".monaco-editor").first()).toBeVisible();

  await expect(
    page.getByRole("tab", { name: "New Tab 1", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("tab", { name: "New Tab 2", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("tab", { name: "opened.json", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("tab", { name: "New Tab 3", exact: true }),
  ).toHaveAttribute("aria-selected", "true");

  await page.getByRole("button", { name: "新建文档", exact: true }).click();
  await expect(
    page.getByRole("tab", { name: "New Tab 4", exact: true }),
  ).toHaveAttribute("aria-selected", "true");

  // Closing all tabs via context menu resets to New Tab 1.
  await page
    .getByRole("tab", { name: "New Tab 4", exact: true })
    .click({ button: "right" });
  await page
    .getByRole("menuitem", { name: "关闭全部标签", exact: true })
    .click();
  await expect(
    page.getByRole("tab", { name: "New Tab 1", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tablist").getByRole("tab")).toHaveCount(1);

  // Seed legacy "未命名" tabs in IndexedDB and verify clean migration to New Tab 1 / New Tab 2.
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("datamorph");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction("workspace_v2", "readwrite");
        const store = tx.objectStore("workspace_v2");
        store.clear();
        store.put(2, "schema");
        store.put(
          { activeTabKey: "legacy-1", order: ["legacy-1", "legacy-2"] },
          "workspace",
        );
        for (const id of ["legacy-1", "legacy-2"]) {
          store.put(
            {
              key: id,
              uuid: id,
              title: "未命名",
              kind: "document",
              content: "",
              byteLength: 0,
              revision: 1,
              view: "code",
              closable: true,
              updatedAt: Date.now(),
              toolState: {},
              editorSettings: { language: "json", fontSize: 14, indentSize: 4 },
            },
            "document:" + id,
          );
          store.put([], "history:" + id);
        }
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
      };
    });
  });
  await page.reload();
  await expect(page.locator(".monaco-editor").first()).toBeVisible();
  await expect(
    page.getByRole("tab", { name: "New Tab 1", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("tab", { name: "New Tab 2", exact: true }),
  ).toBeVisible();
});

test("AI auto tab naming is disabled by default, persists in settings, names default tabs, and respects manual names", async ({
  page,
}) => {
  const aiCalls: Array<{ url: string; body: string }> = [];
  let failAI = false;
  let nextTitle = "用户订单列表";

  await page.route("**/api/ai/v1/models", async (route) => {
    if (failAI) {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "unavailable" } }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: [{ id: "mock-model" }] }),
    });
  });

  await page.route("**/api/ai/v1/chat/completions", async (route) => {
    const body = route.request().postData() || "";
    aiCalls.push({ url: route.request().url(), body });
    if (failAI) {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "unavailable" } }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        choices: [{ message: { role: "assistant", content: nextTitle } }],
      }),
    });
  });

  await page.goto("/");
  await expect(page.locator(".monaco-editor").first()).toBeVisible();

  // Disabled by default: pasting JSON does NOT trigger any AI request.
  await setActiveContent(
    page,
    '{"orders":[{"id":1001,"customer":"Ada","total":199}]}',
  );
  await page.waitForTimeout(1600);
  expect(aiCalls).toHaveLength(0);
  await expect(
    page.getByRole("tab", { name: "New Tab 1", exact: true }),
  ).toBeVisible();

  // Navigate to Settings -> AI Assistant and check switch defaults to OFF.
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await expect(page.getByRole("heading", { name: "通用设置" })).toBeVisible();
  await page.getByRole("button", { name: "AI 助手", exact: true }).click();
  await expect(page.getByRole("heading", { name: "AI 设置" })).toBeVisible();
  const toggle = page.getByRole("switch", {
    name: "AI 自动命名标签",
    exact: true,
  });
  await expect(toggle).toHaveAttribute("aria-checked", "false");

  // Turn switch ON -> persists and automatically names the populated active tab.
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect.poll(() => aiCalls.length).toBe(1);
  expect(aiCalls[0].body).toContain("orders");

  // Wait for debounced settings persistence (1s), reload, and confirm toggle stays ON.
  await page.waitForTimeout(1200);
  await page.reload();
  await expect(page.getByRole("heading", { name: "通用设置" })).toBeVisible();
  await page.getByRole("button", { name: "AI 助手", exact: true }).click();
  await expect(page.getByRole("heading", { name: "AI 设置" })).toBeVisible();
  await expect(
    page.getByRole("switch", { name: "AI 自动命名标签", exact: true }),
  ).toHaveAttribute("aria-checked", "true");

  // Return to editor: tab was renamed, language auto-detection still active, download adds .json.
  await page.getByRole("button", { name: "编辑器", exact: true }).click();
  await expect(
    page.getByRole("tab", { name: "用户订单列表", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByRole("button", { name: "选择语言", exact: true }),
  ).toHaveText("自动 · JSON");

  const downloadPromise = page.waitForEvent("download");
  const downloadButton = page.getByRole("button", {
    name: "下载",
    exact: true,
  });
  if (await downloadButton.count()) await downloadButton.click();
  else {
    await page
      .getByRole("button", { name: "更多文档操作", exact: true })
      .click();
    await page.getByRole("menuitem", { name: "下载", exact: true }).click();
  }
  expect((await downloadPromise).suggestedFilename()).toBe("用户订单列表.json");

  // Subsequent edit on already auto-named tab does NOT trigger another AI call.
  await setActiveContent(
    page,
    '{"orders":[{"id":1001,"customer":"Ada","total":299}]}',
  );
  await page.waitForTimeout(1600);
  expect(aiCalls).toHaveLength(1);

  // Imported file is never renamed by AI.
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({
      name: "manual-import.json",
      mimeType: "application/json",
      buffer: Buffer.from('{"service":"inventory","items":[1,2,3]}'),
    });
  await page.waitForTimeout(1600);
  expect(aiCalls).toHaveLength(1);
  await expect(
    page.getByRole("tab", { name: "manual-import.json", exact: true }),
  ).toBeVisible();

  // Manual rename during in-flight AI request prevents AI from overwriting user's name.
  nextTitle = "AI 覆盖标题";
  let releaseDelayed!: () => void;
  const waitGate = new Promise<void>((resolve) => {
    releaseDelayed = resolve;
  });
  await page.unroute("**/api/ai/v1/chat/completions");
  await page.route("**/api/ai/v1/chat/completions", async (route) => {
    aiCalls.push({
      url: route.request().url(),
      body: route.request().postData() || "",
    });
    if (failAI) {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "unavailable" } }),
      });
      return;
    }
    await waitGate;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        choices: [{ message: { role: "assistant", content: nextTitle } }],
      }),
    });
  });

  await page.getByRole("button", { name: "新建文档", exact: true }).click();
  await expect(
    page.getByRole("tab", { name: "New Tab 2", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await setActiveContent(
    page,
    '{"database":{"host":"db.internal","port":5432}}',
  );
  await expect.poll(() => aiCalls.length).toBe(2);

  await page.getByRole("tab", { name: "New Tab 2", exact: true }).dblclick();
  await page.getByLabel("文件名称").fill("prod-db.json");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(
    page.getByRole("tab", { name: "prod-db.json", exact: true }),
  ).toBeVisible();
  releaseDelayed();
  await page.waitForTimeout(300);
  await expect(
    page.getByRole("tab", { name: "prod-db.json", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("tab", { name: "AI 覆盖标题", exact: true }),
  ).toHaveCount(0);

  // Silent failure on API 503 leaves default tab title intact without error toasts.
  failAI = true;
  await page.getByRole("button", { name: "新建文档", exact: true }).click();
  await expect(
    page.getByRole("tab", { name: "New Tab 3", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await setActiveContent(page, '{"metrics":{"latencyMs":42,"errors":0}}');
  await expect.poll(() => aiCalls.length).toBe(3);
  await page.waitForTimeout(300);
  await expect(
    page.getByRole("tab", { name: "New Tab 3", exact: true }),
  ).toBeVisible();
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
});

test("AI auto tab naming animates active and background tabs while waiting, respects reduced motion, and settles cleanly", async ({
  page,
}) => {
  type PendingRequest = {
    resolve: (result: { status: number; title?: string }) => void;
  };
  const pending: PendingRequest[] = [];

  await page.route("**/api/ai/v1/models", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: [{ id: "mock-model" }] }),
    });
  });

  await page.route("**/api/ai/v1/chat/completions", async (route) => {
    const decision = await new Promise<{ status: number; title?: string }>(
      (resolve) => {
        pending.push({ resolve });
      },
    );
    if (decision.status !== 200) {
      await route.fulfill({
        status: decision.status,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "unavailable" } }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        choices: [
          { message: { role: "assistant", content: decision.title ?? "" } },
        ],
      }),
    });
  });

  await page.goto("/");
  await expect(page.locator(".monaco-editor").first()).toBeVisible();

  await page.evaluate(async () => {
    const path = "/src/store/useSettingsStore.ts";
    const { useSettingsStore } = await import(path);
    useSettingsStore.getState().setAiAutoTabNamingEnabled(true);
  });

  // 1. Active tab enters animated waiting state while AI request is in flight.
  await setActiveContent(
    page,
    '{"payment":{"event":"charge.succeeded","amount":19800,"currency":"CNY"}}',
  );
  await expect.poll(() => pending.length).toBe(1);

  const tab1Button = page.getByRole("tab", { name: "New Tab 1", exact: true });
  const tab1Wrapper = page.locator(".workspace-tab").filter({
    has: tab1Button,
  });

  await expect(tab1Wrapper).toHaveAttribute("data-ai-naming", "true");
  await expect(tab1Wrapper).toHaveAttribute("data-active", "true");
  await expect(tab1Wrapper).toHaveAttribute("title", "AI 正在生成标签名称...");
  await expect(tab1Button).toHaveAttribute("aria-busy", "true");
  await expect(tab1Wrapper.locator(".workspace-tab-ai-sparkle")).toBeVisible();
  await expect(
    tab1Wrapper.locator(".workspace-tab-ai-dots > span"),
  ).toHaveCount(3);

  const runningAnimations = await tab1Wrapper.evaluate((el) => {
    const before = getComputedStyle(el, "::before");
    const after = getComputedStyle(el, "::after");
    const sparkle = el.querySelector(".workspace-tab-ai-sparkle");
    const title = el.querySelector(".workspace-tab-title-naming");
    const dot = el.querySelector(".workspace-tab-ai-dots > span");
    return {
      bar: before.animationName,
      sheen: after.animationName,
      sparkle: sparkle ? getComputedStyle(sparkle).animationName : null,
      title: title ? getComputedStyle(title).animationName : null,
      dot: dot ? getComputedStyle(dot).animationName : null,
    };
  });
  expect(runningAnimations).toEqual({
    bar: "tabAiBarSweep",
    sheen: "tabAiSheenSweep",
    sparkle: "tabAiSparkleTwinkle",
    title: "tabAiTextShimmer",
    dot: "tabAiDotWave",
  });

  // Resolving AI response applies title, clears waiting animation, and plays brief reveal.
  pending.shift()!.resolve({ status: 200, title: "支付回调日志" });

  const namedTab1 = page.getByRole("tab", {
    name: "支付回调日志",
    exact: true,
  });
  const namedTab1Wrapper = page
    .locator(".workspace-tab")
    .filter({ has: namedTab1 });
  await expect(namedTab1).toHaveAttribute("aria-selected", "true");
  await expect(namedTab1).not.toHaveAttribute("aria-busy", "true");
  await expect(namedTab1Wrapper).not.toHaveAttribute("data-ai-naming", "true");
  await expect(namedTab1Wrapper.locator(".workspace-tab-ai-dots")).toHaveCount(
    0,
  );
  await expect(namedTab1Wrapper).toHaveAttribute(
    "data-ai-named-reveal",
    "true",
  );
  await expect(namedTab1Wrapper).not.toHaveAttribute(
    "data-ai-named-reveal",
    "true",
  );

  // 2. Switching away keeps waiting animation active on the background tab only.
  await page.getByRole("button", { name: "新建文档", exact: true }).click();
  await expect(
    page.getByRole("tab", { name: "New Tab 2", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await setActiveContent(
    page,
    '{"warehouse":{"region":"ap-east","skuCount":412,"threshold":10}}',
  );
  await expect.poll(() => pending.length).toBe(1);

  await namedTab1.click();
  await expect(namedTab1).toHaveAttribute("aria-selected", "true");

  const tab2Button = page.getByRole("tab", { name: "New Tab 2", exact: true });
  const tab2Wrapper = page
    .locator(".workspace-tab")
    .filter({ has: tab2Button });
  await expect(tab2Wrapper).toHaveAttribute("data-active", "false");
  await expect(tab2Wrapper).toHaveAttribute("data-ai-naming", "true");
  await expect(namedTab1Wrapper).not.toHaveAttribute("data-ai-naming", "true");

  // 3. Reduced motion keeps legible solid text and disables continuous animations.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const reducedState = await tab2Wrapper.evaluate((el) => {
    const before = getComputedStyle(el, "::before");
    const sparkle = el.querySelector(".workspace-tab-ai-sparkle");
    const title = el.querySelector(".workspace-tab-title-naming");
    return {
      barAnimation: before.animationName,
      sparkleAnimation: sparkle
        ? getComputedStyle(sparkle).animationName
        : null,
      titleAnimation: title ? getComputedStyle(title).animationName : null,
      titleBackground: title ? getComputedStyle(title).backgroundImage : null,
      titleColor: title ? getComputedStyle(title).color : null,
    };
  });
  expect(reducedState.barAnimation).toBe("none");
  expect(reducedState.sparkleAnimation).toBe("none");
  expect(reducedState.titleAnimation).toBe("none");
  expect(reducedState.titleBackground).toBe("none");
  expect(reducedState.titleColor).not.toBe("rgba(0, 0, 0, 0)");

  await page.emulateMedia({ reducedMotion: "no-preference" });
  pending.shift()!.resolve({ status: 200, title: "仓库库存配置" });
  await expect(
    page.getByRole("tab", { name: "仓库库存配置", exact: true }),
  ).toBeVisible();
  await expect(
    page.locator(".workspace-tab").filter({
      has: page.getByRole("tab", { name: "仓库库存配置", exact: true }),
    }),
  ).not.toHaveAttribute("data-ai-naming", "true");

  // 4. Failed AI request clears waiting state cleanly without triggering reveal.
  await page.getByRole("button", { name: "新建文档", exact: true }).click();
  await expect(
    page.getByRole("tab", { name: "New Tab 3", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await setActiveContent(
    page,
    '{"alerts":[{"service":"gateway","severity":"warning"}]}',
  );
  await expect.poll(() => pending.length).toBe(1);

  const tab3Wrapper = page.locator(".workspace-tab").filter({
    has: page.getByRole("tab", { name: "New Tab 3", exact: true }),
  });
  await expect(tab3Wrapper).toHaveAttribute("data-ai-naming", "true");
  pending.shift()!.resolve({ status: 503 });
  await expect(tab3Wrapper).not.toHaveAttribute("data-ai-naming", "true");
  await expect(tab3Wrapper).not.toHaveAttribute("data-ai-named-reveal", "true");
});
