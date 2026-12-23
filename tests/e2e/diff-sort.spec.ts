import { expect, test, type Page } from "@playwright/test";

test.use({ channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL });

const left = '{"z":900719925474099312345,"a":[3,1,{"z":2,"a":1}]}';
const right = '{"y":2,"b":1}';
const names = [
  "双栏字段升序",
  "双栏字段降序",
  "左边字段升序",
  "左边字段降序",
  "右边字段升序",
  "右边字段降序",
];
const unsupported = [
  "压缩",
  "字段升序",
  "字段降序",
  "转义",
  "删除转义",
  "删除注释",
  "清空",
  "格式化",
  "复制",
  "分享",
];

async function setSides(page: Page, original: string, modified: string) {
  await page.evaluate(
    async ({ original, modified }) => {
      const path = "/src/store/useTabStore.ts";
      const { useTabStore } = await import(path);
      const state = useTabStore.getState();
      state.updateTabContent(state.activeTabKey, original);
      state.setTabModifiedValue(state.activeTabKey, modified);
      state.setView(state.activeTabKey, "diff");
    },
    { original, modified },
  );
  await expect(page.locator(".monaco-diff-editor")).toBeVisible();
}
async function ready(page: Page) {
  await page.goto("/");
  await expect(page.locator(".monaco-editor").first()).toBeVisible();
  await setSides(page, left, right);
}
async function values(page: Page) {
  return page.evaluate(async () => {
    const path = "/src/store/useTabStore.ts";
    const { useTabStore } = await import(path);
    const tab = useTabStore.getState().activeTab();
    return [tab.content, tab.diffModifiedValue];
  });
}
async function languages(page: Page) {
  return page.evaluate(async () => {
    const path = "/src/components/monacoEditor/decorations/decorationInit.ts";
    const { initMonacoGlobally } = await import(path);
    const monaco = await initMonacoGlobally();
    return monaco.editor
      .getModels()
      .filter((model) => model.uri.scheme === "datamorph")
      .map((model) => model.getLanguageId());
  });
}
async function choose(page: Page, language: string) {
  await page.getByRole("button", { name: "选择语言", exact: true }).click();
  await page
    .getByRole("menuitemradio", { name: language, exact: true })
    .click();
}
async function openSort(page: Page, label = "字段排序", more = "更多文档操作") {
  const trigger = page.getByRole("button", { name: label, exact: true });
  if (await trigger.isVisible()) await trigger.click();
  else {
    await page.getByRole("button", { name: more, exact: true }).click();
    await page.getByRole("menuitem", { name: label, exact: true }).click();
  }
  return page.getByRole("menu", { name: label, exact: true });
}
async function sort(page: Page, option: string) {
  await (await openSort(page))
    .getByRole("menuitem", { name: option, exact: true })
    .click();
}
function compact(value: string | undefined) {
  return value?.replace(/\s/g, "");
}

test("diff sorts both or either side, preserves precision and arrays, and hides single-document actions", async ({
  page,
}) => {
  await ready(page);
  await expect.poll(() => languages(page)).toEqual(["json", "json"]);
  const actions = page.getByRole("group", { name: "文档操作" });
  const menu = await openSort(page);
  for (const name of names)
    await expect(
      menu.getByRole("menuitem", { name, exact: true }),
    ).toBeEnabled();
  await menu.getByRole("menuitem", { name: names[0], exact: true }).click();
  const ascLeft = '{"a":[3,1,{"a":1,"z":2}],"z":900719925474099312345}';
  const ascRight = '{"b":1,"y":2}';
  await expect
    .poll(async () => (await values(page)).map(compact))
    .toEqual([ascLeft, ascRight]);
  await sort(page, names[3]);
  await expect
    .poll(async () => (await values(page)).map(compact))
    .toEqual([left, ascRight]);
  await sort(page, names[5]);
  await expect
    .poll(async () => (await values(page)).map(compact))
    .toEqual([left, right]);
  await sort(page, names[0]);
  await expect
    .poll(async () => (await values(page)).map(compact))
    .toEqual([ascLeft, ascRight]);
  await sort(page, names[1]);
  await expect
    .poll(async () => (await values(page)).map(compact))
    .toEqual([left, right]);
  for (const name of unsupported)
    await expect(
      actions.getByRole("button", { name, exact: true, includeHidden: true }),
    ).toHaveCount(0);
  for (const name of ["AI 助手", "下载", "历史", "编辑器设置"])
    await expect(
      actions.getByRole("button", { name, exact: true }),
    ).toBeVisible();
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  const codeSort = actions.getByRole("button", {
    name: "字段升序",
    exact: true,
  });
  if (await codeSort.isVisible()) await codeSort.click();
  else {
    await actions
      .getByRole("button", { name: "更多文档操作", exact: true })
      .click();
    await page.getByRole("menuitem", { name: "字段升序", exact: true }).click();
  }
  await expect
    .poll(async () => (await values(page)).map(compact))
    .toEqual([ascLeft, right]);
});

test("diff language changes filter the same options on wide and narrow screens", async ({
  page,
}) => {
  await ready(page);
  await setSides(page, left, "hello = 'world'");
  await expect.poll(() => languages(page)).toEqual(["json", "toml"]);
  let menu = await openSort(page);
  await expect(menu.getByRole("menuitem")).toHaveText(names.slice(2, 4));
  await page.keyboard.press("Escape");
  await setSides(page, "{hello:'world'}", right);
  await expect.poll(() => languages(page)).toEqual(["json5", "json"]);
  menu = await openSort(page);
  await expect(menu.getByRole("menuitem")).toHaveText(names.slice(4));
  await page.keyboard.press("Escape");
  await choose(page, "JSON5");
  await expect.poll(() => languages(page)).toEqual(["json5", "json5"]);
  await expect(
    page.getByRole("button", {
      name: "字段排序",
      exact: true,
      includeHidden: true,
    }),
  ).toHaveCount(0);
  await choose(page, "JSON");
  await setSides(page, left, right);
  await expect.poll(() => languages(page)).toEqual(["json", "json"]);
  await page.setViewportSize({ width: 390, height: 844 });
  menu = await openSort(page);
  await expect(menu.getByRole("menuitem")).toHaveText(names);
  await page.keyboard.press("Escape");
  // Force the sort action itself into overflow, rather than only Download/History.
  await page.setViewportSize({ width: 240, height: 844 });
  await expect(
    page.getByRole("button", { name: "字段排序", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "更多文档操作", exact: true }).click();
  const more = page.getByRole("menu", { name: "更多文档操作", exact: true });
  for (const name of unsupported)
    await expect(more.getByRole("menuitem", { name, exact: true })).toHaveCount(
      0,
    );
  await more.getByRole("menuitem", { name: "字段排序", exact: true }).click();
  await page.getByRole("menuitem", { name: names[0], exact: true }).click();
  await expect
    .poll(async () => compact((await values(page))[1]))
    .toBe('{"b":1,"y":2}');
  await choose(page, "自动识别");
  await setSides(page, "hello = 'world'", "<hello>world</hello>");
  await expect.poll(() => languages(page)).toEqual(["toml", "xml"]);
  await page.getByRole("button", { name: "更多文档操作", exact: true }).click();
  await expect(
    more.getByRole("menuitem", { name: "字段排序", exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await setSides(page, left, right);
  await expect.poll(() => languages(page)).toEqual(["json", "json"]);
  await page.evaluate(async () => {
    const path = "/src/store/useSettingsStore.ts";
    const { useSettingsStore } = await import(path);
    useSettingsStore.getState().setInterfaceLocale("en");
  });
  menu = await openSort(page, "Sort keys", "More document actions");
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Sort both sides ascending",
    "Sort both sides descending",
    "Sort left keys ascending",
    "Sort left keys descending",
    "Sort right keys ascending",
    "Sort right keys descending",
  ]);
});

test("invalid JSON and pending sort results cannot overwrite edits", async ({
  page,
}) => {
  await ready(page);
  await choose(page, "JSON");
  await setSides(page, "{invalid", right);
  await sort(page, names[2]);
  await expect(page.getByText("处理失败", { exact: true })).toBeVisible();
  expect(await values(page)).toEqual(["{invalid", right]);
  await setSides(page, left, right);
  await page.evaluate(() => {
    const originalPost = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...args: any[]) {
      if (message?.input?.action === "sort") {
        const worker = this;
        setTimeout(() => originalPost.call(worker, message, ...args), 2000);
      } else originalPost.call(this, message, ...args);
    };
  });
  await sort(page, names[0]);
  await expect(
    page.getByRole("button", { name: "取消", exact: true }),
  ).toBeVisible();
  await setSides(page, '{"edited":true}', right);
  await expect(
    page.getByText("内容已变化，请重新执行", { exact: true }),
  ).toBeVisible();
  await expect
    .poll(async () => (await values(page)).map(compact))
    .toEqual(['{"edited":true}', '{"b":1,"y":2}']);
});
