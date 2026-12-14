import { expect, test } from "@playwright/test";

test("formatting that returns after the update locks editing leaves the Monaco model and tab unchanged", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const postMessage = Worker.prototype.postMessage;
    const control = {
      release: undefined as (() => void) | undefined,
      responded: false,
    };
    Object.defineProperty(window, "formatWorkerControl", { value: control });
    Worker.prototype.postMessage = function (message: unknown, options?: StructuredSerializeOptions) {
      if ((message as { input?: { action?: string } })?.input?.action === "format" && !control.release) {
        control.release = () => {
          this.addEventListener("message", () => { control.responded = true; }, { once: true });
          postMessage.call(this, message, options);
        };
        return;
      }
      postMessage.call(this, message, options);
    };
  });
  await page.goto("/");
  const input = page.locator(".monaco-editor textarea.inputarea").first();
  await input.focus();
  const original = '{"example":true}';
  await page.keyboard.insertText(original);
  await page.getByRole("button", { name: "格式化", exact: true }).first().click();
  await expect.poll(() => page.evaluate(() =>
    Boolean((window as unknown as { formatWorkerControl: { release?: () => void } }).formatWorkerControl.release),
  )).toBe(true);
  await page.evaluate(async () => {
    const lockPath = "/src/platform/workspaceEditLock.ts";
    const { setWorkspaceLocked } = await import(lockPath);
    setWorkspaceLocked(true);
    (window as unknown as { formatWorkerControl: { release: () => void } }).formatWorkerControl.release();
  });
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { formatWorkerControl: { responded: boolean } }).formatWorkerControl.responded,
  )).toBe(true);
  const readContent = () => page.evaluate(async () => {
    const tabPath = "/src/store/useTabStore.ts";
    const { useTabStore } = await import(tabPath);
    return useTabStore.getState().activeTab().content;
  });
  expect(await readContent()).toBe(original);
  await expect(page.locator(".monaco-editor .view-line")).toHaveCount(1);
  await page.evaluate(async () => {
    const lockPath = "/src/platform/workspaceEditLock.ts";
    const { setWorkspaceLocked } = await import(lockPath);
    setWorkspaceLocked(false);
  });
  await page.getByRole("button", { name: "格式化", exact: true }).first().click();
  await expect.poll(readContent).toBe('{\n    "example": true\n}');
});
