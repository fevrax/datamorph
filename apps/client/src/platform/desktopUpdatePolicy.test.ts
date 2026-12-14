import assert from "node:assert/strict";
import test from "node:test";
import { StorageManager } from "../lib/storage/StorageManager";
import type { DownloadProgress } from "./desktopUpdater";

test("desktop scheduler, preferences, shared download and localized confirmation stay in sync", async (t) => {
  const broadcast = Object.getOwnPropertyDescriptor(
    globalThis,
    "BroadcastChannel",
  );
  Reflect.deleteProperty(globalThis, "BroadcastChannel");
  t.after(() => {
    if (broadcast)
      Object.defineProperty(globalThis, "BroadcastChannel", broadcast);
  });
  // The installed Node type definitions predate the Node 22 options object.
  const enableTimers = t.mock.timers.enable.bind(
    t.mock.timers,
  ) as unknown as (options: {
    apis: Array<"setTimeout" | "Date">;
    now: number;
  }) => void;
  enableTimers({
    apis: ["setTimeout", "Date"],
    now: Date.UTC(2026, 1, 1),
  });
  const { desktopUpdater } = await import("./desktopUpdater");
  const { useSettingsStore } = await import("../store/useSettingsStore");
  const { useTabStore } = await import("../store/useTabStore");
  const {
    checkDesktopUpdate,
    confirmDesktopInstallation,
    deferDesktopUpdate,
    downloadDesktopUpdate,
    isUpdateDeferred,
    startDesktopUpdateSchedule,
    useUpdateStore,
  } = await import("../store/useUpdateStore");
  const { desktopUpdateMenuPresentation } = await import(
    "./desktopUpdateMenuLabel"
  );
  let finishDownload!: (ready: boolean) => void;
  let cancelDialog!: (label: string) => void;
  let confirmStarted!: () => void;
  let checks = 0;
  let downloads = 0;
  let checkFails = false;
  const navigator = { onLine: false, language: "en" };
  const window = Object.assign(new EventTarget(), {
    __TAURI_INTERNALS__: {
      invoke: async (command: string) => {
        assert.equal(command, "plugin:dialog|message");
        return new Promise<string>((resolve) => {
          cancelDialog = resolve;
          confirmStarted();
        });
      },
    },
  });
  const globals = Object.fromEntries(
    ["window", "navigator"].map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  let stop: (() => void) | undefined;
  t.after(() => {
    stop?.();
    for (const [key, descriptor] of Object.entries(globals)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  Object.defineProperties(globalThis, {
    window: { value: window, configurable: true },
    navigator: { value: navigator, configurable: true },
  });
  t.mock.method(StorageManager.prototype, "get", async () => ({
    locale: "en",
    autoCheckDesktopUpdates: true,
  }));
  t.mock.method(StorageManager.prototype, "set", async () => {});
  t.mock.method(desktopUpdater, "environment", async () => ({
    version: "1.0.0",
    os: "macos",
    arch: "aarch64",
    mode: "native",
  }));
  t.mock.method(desktopUpdater, "check", async () => {
    checks++;
    if (checkFails) throw "network";
    return { status: "available", version: "1.1.0" };
  });
  t.mock.method(
    desktopUpdater,
    "download",
    (report: (progress: DownloadProgress) => void) => {
      downloads++;
      report({ downloaded: 65, total: 100 });
      return new Promise<boolean>((resolve) => {
        finishDownload = resolve;
      });
    },
  );
  const settle = async () => {
    for (let pass = 0; pass < 20; pass++) await Promise.resolve();
  };
  await useSettingsStore.getState().syncSettingsStore();
  useTabStore.setState({ hydrated: true });
  stop = startDesktopUpdateSchedule();
  t.mock.timers.tick(4999);
  assert.equal(checks, 0);
  t.mock.timers.tick(1);
  await settle();
  assert.equal(checks, 0);
  navigator.onLine = true;
  window.dispatchEvent(new Event("online"));
  window.dispatchEvent(new Event("online"));
  await settle();
  assert.equal(checks, 1);
  assert.equal(downloads, 0);
  window.dispatchEvent(new Event("online"));
  await settle();
  assert.equal(checks, 1);

  deferDesktopUpdate(false);
  const now = Date.now();
  assert.ok(isUpdateDeferred("1.1.0", now + 24 * 60 * 60_000 - 1));
  assert.ok(!isUpdateDeferred("1.1.0", now + 24 * 60 * 60_000));
  deferDesktopUpdate(true);
  assert.equal(desktopUpdateMenuPresentation().label, "Check for Updates…");
  await Promise.all([checkDesktopUpdate(), checkDesktopUpdate()]);
  assert.equal(checks, 2);
  assert.ok(!isUpdateDeferred("1.1.0", now));
  assert.equal(desktopUpdateMenuPresentation().label, "Download Update…");

  useSettingsStore.setState({
    autoCheckDesktopUpdates: false,
    autoDownloadDesktopUpdates: true,
  });
  assert.equal(downloads, 0);
  useSettingsStore.setState({ autoCheckDesktopUpdates: true });
  await downloadDesktopUpdate();
  assert.equal(downloads, 1);
  assert.deepEqual(desktopUpdateMenuPresentation(), {
    label: "Downloading Update (65%)",
    enabled: false,
  });
  await useSettingsStore.getState().setInterfaceLocale("zh-CN");
  assert.deepEqual(desktopUpdateMenuPresentation(), {
    label: "正在下载更新（65%）",
    enabled: false,
  });
  finishDownload(true);
  await settle();

  const before = desktopUpdateMenuPresentation();
  assert.ok(before.enabled);
  const openingDialog = new Promise<void>((resolve) => {
    confirmStarted = resolve;
  });
  const confirming = confirmDesktopInstallation();
  await openingDialog;
  assert.deepEqual(desktopUpdateMenuPresentation(), {
    label: before.label,
    enabled: false,
  });
  await useSettingsStore.getState().setInterfaceLocale("en");
  assert.deepEqual(desktopUpdateMenuPresentation(), {
    label: "Install Update and Restart…",
    enabled: false,
  });
  cancelDialog("取消");
  await confirming;
  assert.deepEqual(desktopUpdateMenuPresentation(), {
    label: "Install Update and Restart…",
    enabled: true,
  });

  checkFails = true;
  useUpdateStore.setState({ stage: "idle" });
  t.mock.timers.tick(6 * 60 * 60_000);
  await settle();
  assert.equal(checks, 3);
  assert.equal(useUpdateStore.getState().error, undefined);
  await checkDesktopUpdate();
  assert.equal(useUpdateStore.getState().error, "network");
});
