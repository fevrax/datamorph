// Copied into the client only when building the isolated smoke-test application.
import { getCurrentWindow } from "@tauri-apps/api/window";
import { desktopUpdater } from "@/platform/desktopUpdater";
import { installDesktopUpdate, saveBeforeUpdate } from "@/platform/installDesktopUpdate";
import { isWorkspaceLocked } from "@/platform/workspaceEditLock";
import { t } from "@/i18n";
import { useOpenAIConfigStore } from "@/store/useOpenAIConfigStore";
import { useSettingsStore } from "@/store/useSettingsStore";
import { useTabStore } from "@/store/useTabStore";
import { LATEST_RELEASE_API_URL, releaseUrl } from "@/utils/appVersion";
import {
  cancelDesktopDownload,
  checkDesktopUpdate,
  downloadDesktopUpdate,
  useUpdateStore,
} from "@/store/useUpdateStore";

const endpoint = "http://127.0.0.1:__TEST_PORT__";
const documentContent = '{"updatedWorkspace":"save immediately before native installation"}';
const tabName = "__TEST_TAB__";

async function report(path: string, message: string) {
  const response = await fetch(`${endpoint}/${path}`, { method: "POST", body: message });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
}

function expect(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
}

async function waitForProgress() {
  const limit = Date.now() + 10_000;
  while (!useUpdateStore.getState().progress?.downloaded) {
    if (Date.now() > limit) throw new Error("No bytes reported during the controlled download");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function waitFor(condition: () => boolean, message: string) {
  const deadline = Date.now() + 10_000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(message);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function verifyManualPackage() {
  const originalFetch = window.fetch;
  window.fetch = (input, init) => {
    if (String(input) === LATEST_RELEASE_API_URL) {
      return Promise.resolve(new Response(JSON.stringify({ tag_name: "v92.0.1", draft: false, prerelease: false })));
    }
    return originalFetch(input, init);
  };
  useSettingsStore.setState({ autoCheckDesktopUpdates: false });
  await checkDesktopUpdate();
  expect(useUpdateStore.getState().stage === "available", "The manual package did not find the stable release");
  await downloadDesktopUpdate();
  expect(useUpdateStore.getState().stage === "available", "The manual package started a native update");
  window.location.hash = "/settings?section=about";
  await waitFor(() => Array.from(document.querySelectorAll<HTMLAnchorElement>("a")).some(
    (link) => link.textContent?.trim() === t("手动下载安装包") && link.href === releaseUrl("92.0.1"),
  ), "About did not show the manual download link");
  await report("result", "PASS: manual update mode found the stable release and linked to the installer");
  await getCurrentWindow().destroy();
}

async function verifyLinuxMonacoShortcuts() {
  const tabs = useTabStore.getState();
  const sample = "keyboard_fixture";
  const key = tabs.addTab(`shortcut-${tabName}`, sample);
  const content = () => useTabStore.getState().getTabByKey(key)?.content;
  const input = () => document.querySelector<HTMLTextAreaElement>(".monaco-editor textarea.inputarea");
  await waitFor(() => Boolean(input()) && Boolean(document.querySelector(".monaco-editor .view-lines")?.textContent?.includes(sample)),
    "Monaco textbox did not mount");
  input()?.focus();
  await report("keys", "copy-paste");
  await waitFor(() => content() === sample.repeat(2), "Native select all, copy and paste did not reach Monaco");
  await report("keys", "undo");
  await waitFor(() => content() === sample, "Native undo did not reach Monaco");
  await report("keys", "settings");
  await waitFor(() => window.location.hash.startsWith("#/settings"), "The native Settings accelerator did not navigate");
  await report("phase", "PASS: X11 keyboard events exercised Monaco select all, copy, paste and undo, and the native Settings accelerator");
}

export async function runUpdaterSmoke() {
  const workspace = useTabStore.getState();
  const settings = useSettingsStore.getState();
  await workspace.syncTabStore();
  const runtime = await desktopUpdater.environment();
  try {
    expect(runtime.arch === "__TEST_ARCH__", `Unexpected runtime architecture ${runtime.arch}`);
    if (runtime.os === "linux" && runtime.mode === "manual") {
      expect(runtime.version === "92.0.0", "Unexpected manual package version");
      await verifyManualPackage();
      return;
    }
    expect(runtime.mode === "native", `Expected native updater, got ${runtime.mode}`);
    if (runtime.version === "92.0.1") {
      expect(useTabStore.getState().tabs.some((tab) => tab.title === tabName && tab.content === documentContent), "Missing latest tab after restarting");
      expect(useSettingsStore.getState().locale === "zh-CN", "Language setting was not restored");
      expect(!useSettingsStore.getState().autoCheckDesktopUpdates, "Update preference was not restored");
      expect(useOpenAIConfigStore.getState().customRoute.apiKey === "isolated-smoke-fixture", "Test AI configuration was not restored");
      expect(useOpenAIConfigStore.getState().routeEnabled.custom, "The last AI route toggle was not restored");
      await report("result", `PASS: installed 92.0.1 (${runtime.os}/${runtime.arch}), restarted and restored latest tab, language, update preferences and test AI configuration`);
      await getCurrentWindow().destroy();
      return;
    }
    expect(runtime.version === "92.0.0", `Unexpected initial version ${runtime.version}`);
    useSettingsStore.setState({ autoCheckDesktopUpdates: false });
    await settings.setInterfaceLocale("en");
    if (runtime.os === "linux") await verifyLinuxMonacoShortcuts();
    for (const scenario of ["downgrade", "prerelease", "wrong-platform", "missing"]) {
      await report("scenario", scenario);
      await checkDesktopUpdate();
      const result = useUpdateStore.getState();
      expect(result.stage === (scenario === "downgrade" ? "ahead" : "error"), `Unexpected result for ${scenario}: ${result.stage} (${result.error ?? result.release?.version ?? "no release"})`);
    }
    await report("scenario", "slow");
    await Promise.all([checkDesktopUpdate(), checkDesktopUpdate()]);
    expect(useUpdateStore.getState().stage === "available", "The signed update was not found");
    const downloading = downloadDesktopUpdate();
    await waitForProgress();
    await settings.setInterfaceLocale("zh-CN");
    expect(useUpdateStore.getState().stage === "downloading" && useUpdateStore.getState().progress?.downloaded, "Language change interrupted download");
    await cancelDesktopDownload();
    await downloading;
    expect(useUpdateStore.getState().stage === "available", "Cancel did not return to the available update");

    await report("scenario", "tampered");
    await downloadDesktopUpdate();
    expect(useUpdateStore.getState().error === "signature", "Tampered bytes were not rejected by signature verification");
    await report("scenario", "valid");
    await downloadDesktopUpdate();
    expect(useUpdateStore.getState().stage === "ready", "Verified update is not ready");
    await saveBeforeUpdate(() => new Promise(() => {}), 10).then(
      () => { throw new Error("A stalled save should time out"); },
      (error) => expect(error === "save-timeout", `Unexpected save timeout result: ${error}`),
    );

    const key = workspace.addTab(tabName, "provisional content");
    useSettingsStore.setState({ persistentDataEnabled: false });
    const discarded = await installDesktopUpdate(() => {}, async (description) => {
      expect(description.includes("导出"), "The confirmation omitted the workspace export instruction");
      return false;
    });
    expect(!discarded && !isWorkspaceLocked(), "Cancelling the discard confirmation should leave editing available");
    useSettingsStore.setState({ persistentDataEnabled: true });

    const flushConfig = useOpenAIConfigStore.getState().flushConfig;
    useOpenAIConfigStore.setState({ flushConfig: async () => { throw new Error("Simulated settings write failure"); } });
    await installDesktopUpdate(() => {}, async () => true).then(
      () => { throw new Error("The installer ran despite a failed save"); },
      (error) => expect(error === "save" && !isWorkspaceLocked(), "Installation did not return to an editable state"),
    );
    useOpenAIConfigStore.setState({ flushConfig });
    useOpenAIConfigStore.getState().updateCustomRouteConfig({ apiKey: "isolated-smoke-fixture" });
    useOpenAIConfigStore.getState().updateRouteEnabled("custom", false);
    useOpenAIConfigStore.getState().updateRouteEnabled("custom", true);
    await report("phase", "Passed native check, platform/version rejection, progress, cancel, signature rejection and retry. Installing now.");
    workspace.updateTabContent(key, documentContent);
    await installDesktopUpdate(() => {}, async () => true);
  } catch (error) {
    await report("result", `FAIL: ${String(error)}`);
    await getCurrentWindow().destroy();
  }
}
