import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "block" });

test("encoding editors work on cold start without external resources", async ({
  page,
  baseURL,
}) => {
  const app = new URL(baseURL!);
  const origin = app.origin;
  const monacoWorkers: { url: string; name: string }[] = [];
  const workerFailures: string[] = [];
  page.on("worker", (worker) => {
    void worker
      .evaluate(() => globalThis.name)
      .then((name) => monacoWorkers.push({ url: worker.url(), name }))
      .catch(() => {}); // A navigation can close the previous document's worker.
  });
  page.on("console", (message) => {
    if (/could not create web worker/i.test(message.text())) {
      workerFailures.push(message.text());
    }
  });
  const externalScripts: string[] = [];
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (new URL(request.url()).origin === origin) {
      await route.continue();
    } else {
      if (
        request.resourceType() === "script" ||
        /monaco|loader\.js/i.test(request.url())
      ) {
        externalScripts.push(request.url());
      }
      await route.abort();
    }
  });

  await page.goto(new URL("#/toolbox/encodingConverter", app).href);
  const plain = page.getByRole("textbox", { name: "原始文本", exact: true });
  const encoded = page.getByRole("textbox", {
    name: "Base64 内容",
    exact: true,
  });
  const panels = page.locator(".tool-editor-workspace [data-panel]");
  const plainLines = panels.first().locator(".view-lines");
  const encodedLines = panels.last().locator(".view-lines");

  await expect(plain).toBeFocused();
  await page.keyboard.insertText("Hello");
  await expect(encodedLines).toHaveText("SGVsbG8=");
  await encoded.focus();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText("V29ybGQ=");
  await expect(plainLines).toHaveText("World");

  await page.getByRole("button", { name: "清空原始文本" }).click();
  await expect(plain).toBeFocused();
  await expect(encodedLines).not.toContainText("V29ybGQ=");

  await page.goto(new URL("#/toolbox/protoSort", app).href);
  await expect(page.locator(".monaco-diff-editor").first()).toBeVisible();
  await expect(page.locator(".monaco-diff-editor .view-lines")).toHaveCount(2);
  await page.goto(app.href);
  await page.getByRole("button", { name: "编辑器", exact: true }).click();
  const main = page.locator(".monaco-editor textarea.inputarea").first();
  await main.focus();
  await page.keyboard.insertText('{"bundled":true}');
  await page.getByRole("button", { name: "格式化", exact: true }).click();
  await expect(page.locator(".view-lines").first()).toContainText(
    /"bundled":\s+true/,
  );

  await expect
    .poll(() =>
      monacoWorkers.some(
        (worker) =>
          worker.name === "datamorph-monaco-json" &&
          new URL(worker.url).origin === origin,
      ),
    )
    .toBe(true);
  expect(workerFailures).toEqual([]);
  expect(externalScripts).toEqual([]);
});
