import { expect, test, type Page } from "@playwright/test";

test.use({ channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL });

const input = (page: Page) =>
  page.locator(".monaco-editor textarea.inputarea").first();
const toggle = (page: Page) =>
  page.getByRole("switch", { name: "首次粘贴自动格式化" });
const compact = '{"nested":{"id":9007199254740993}}';
const formatted =
  '{\n    "nested": {\n        "id": 9007199254740993\n    }\n}';

async function paste(page: Page, text: string) {
  await page.evaluate((text) => navigator.clipboard.writeText(text), text);
  await input(page).focus();
  await page.keyboard.press("ControlOrMeta+V");
}

async function content(page: Page) {
  return page.evaluate(async () => {
    const path = "/src/store/useTabStore.ts";
    const { useTabStore } = await import(path);
    return useTabStore.getState().activeTab()?.content;
  });
}

// Wait for the actual worker response before asserting that no edit was applied.
async function settled(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const path = "/src/workers/client.ts";
        const { getPendingScopes } = await import(path);
        return getPendingScopes().some((scope: string) =>
          scope.endsWith(":firstPaste"),
        );
      }),
    )
    .toBe(false);
}

test.beforeEach(async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await expect(input(page)).toBeFocused();
});

test("an empty document formats a clipboard paste; undo, replacement and later pastes preserve raw text", async ({
  page,
}) => {
  await paste(page, compact);
  await expect.poll(() => content(page)).toBe(formatted);
  await page.keyboard.press("ControlOrMeta+Z");
  await expect.poll(() => content(page)).toBe(compact);

  await page.keyboard.press("ControlOrMeta+A");
  const replacement = '{"other":[1,2]}';
  await paste(page, replacement);
  await settled(page);
  expect(await content(page)).toBe(replacement);
  await page.keyboard.press("ControlOrMeta+End");
  await paste(page, "   ");
  await settled(page);
  expect(await content(page)).toBe(replacement + "   ");
});

test("the first-paste switch defaults on, persists when disabled and leaves manual formatting available", async ({
  page,
}) => {
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await expect(toggle(page)).toBeChecked();
  await toggle(page).click();
  await expect(toggle(page)).not.toBeChecked();
  // The app debounces settings writes. Wait for the persisted preference, not a timer.
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const path = "/src/lib/storage/StorageManager.ts";
        const { StorageManager } = await import(path);
        return (await new StorageManager().get("settings"))?.formatOnFirstPaste;
      }),
    )
    .toBe(false);
  await page.reload();
  await expect(toggle(page)).not.toBeChecked();
  await page.getByRole("button", { name: "编辑器", exact: true }).click();
  await paste(page, compact);
  await settled(page);
  expect(await content(page)).toBe(compact);
  await page.getByRole("button", { name: "格式化", exact: true }).click();
  await expect.poll(() => content(page)).toBe(formatted);
});

test("invalid JSON, ordinary typing and edits made before the paste worker returns are not rewritten", async ({
  page,
}) => {
  const invalid = '{"x":1,}';
  await paste(page, invalid);
  await settled(page);
  expect(await content(page)).toBe(invalid);
  await page.getByRole("button", { name: "新建文档", exact: true }).click();
  await page.keyboard.insertText(compact);
  await settled(page);
  expect(await content(page)).toBe(compact);
  await page.getByRole("button", { name: "新建文档", exact: true }).click();
  await expect(input(page)).toBeFocused();
  await page.evaluate(async (text) => {
    const path = "/src/components/monacoEditor/decorations/decorationInit.ts";
    const { initMonacoGlobally } = await import(path);
    const editor = (await initMonacoGlobally()).editor.getEditors()[0];
    editor.trigger("keyboard", "paste", { text });
    editor.trigger("keyboard", "type", { text: "!" });
  }, compact);
  await settled(page);
  expect(await content(page)).toBe(compact + "!");
});
