import { create } from "zustand";
import {
  desktopUpdater,
  type DesktopRelease,
  type DownloadProgress,
  type UpdateEnvironment,
} from "@/platform/desktopUpdater";
import { installDesktopUpdate } from "@/platform/installDesktopUpdate";
import {
  createReleaseChecker,
  ReleaseCheckError,
} from "@/services/releaseChecker";
import { compareReleaseVersions } from "@/utils/appVersion";
import { useSettingsStore } from "./useSettingsStore";

type Stage =
  | "idle"
  | "checking"
  | "current"
  | "ahead"
  | "available"
  | "downloading"
  | "ready"
  | "confirming"
  | "saving"
  | "installing"
  | "error";

interface UpdateState {
  environment?: UpdateEnvironment;
  stage: Stage;
  release?: DesktopRelease;
  progress?: DownloadProgress;
  error?: string;
  dismissed?: string;
  cancelling: boolean;
  remindAt: number;
}

export const useUpdateStore = create<UpdateState>(() => ({
  stage: "idle",
  cancelling: false,
  remindAt: Date.now(),
}));

const update = useUpdateStore.setState;
const state = useUpdateStore.getState;
const settings = useSettingsStore.getState;
const manualChecker = createReleaseChecker({ cacheTtlMs: 0 });
const CHECK_INTERVAL = 6 * 60 * 60 * 1000;
const REMINDER_INTERVAL = 24 * 60 * 60 * 1000;
let lastAttempt: number | undefined;
let manualRequested = false;
let environmentRequest: Promise<UpdateEnvironment> | undefined;

function environment() {
  return (environmentRequest ??= desktopUpdater
    .environment()
    .then((environment) => {
      update({ environment });
      return environment;
    })
    .catch((error) => {
      environmentRequest = undefined;
      throw error;
    }));
}

export function updateError(error: unknown): string {
  if (error instanceof ReleaseCheckError) return error.kind;
  return typeof error === "string" ? error : "unknown";
}

export function isUpdateBusy(stage: Stage): boolean {
  return [
    "checking",
    "downloading",
    "confirming",
    "saving",
    "installing",
  ].includes(stage);
}

export function isUpdateDeferred(version: string, now: number): boolean {
  const { ignoredDesktopUpdate, desktopUpdateReminder } = settings();
  return (
    ignoredDesktopUpdate === version ||
    (desktopUpdateReminder?.version === version &&
      desktopUpdateReminder.until > now)
  );
}

export async function checkDesktopUpdate(manual = true): Promise<void> {
  const previous = state();
  if (previous.stage === "checking") {
    manualRequested ||= manual;
    return;
  }
  if (isUpdateBusy(previous.stage) || previous.stage === "ready") return;
  if (!manual && (!settings().autoCheckDesktopUpdates || !navigator.onLine))
    return;
  manualRequested = manual;
  update({ stage: "checking", error: undefined });
  try {
    const settingsReady = await settings()
      .syncSettingsStore()
      .then(
        () => true,
        () => false,
      );
    if (
      !manualRequested &&
      (!settingsReady || !settings().autoCheckDesktopUpdates)
    ) {
      update({ stage: previous.stage, error: previous.error });
      return;
    }
    const info = await environment();
    if (info.mode === "development") {
      update({ stage: "idle" });
      return;
    }
    if (!navigator.onLine) throw "offline";
    lastAttempt = Date.now();
    let release: DesktopRelease;
    if (info.mode === "native") {
      release = await desktopUpdater.check();
    } else {
      const { version } = await manualChecker.check();
      const comparison = compareReleaseVersions(info.version, version);
      release = {
        version,
        status:
          comparison === "newer"
            ? "available"
            : comparison === "ahead"
              ? "ahead"
              : "current",
      };
    }
    const checkedAt = Date.now();
    const { ignoredDesktopUpdate, desktopUpdateReminder } = settings();
    if (settingsReady)
      useSettingsStore.setState({
        desktopUpdateCheckedAt: checkedAt,
        ignoredDesktopUpdate:
          manualRequested || ignoredDesktopUpdate !== release.version
            ? undefined
            : ignoredDesktopUpdate,
        desktopUpdateReminder:
          manualRequested || desktopUpdateReminder?.version !== release.version
            ? undefined
            : desktopUpdateReminder,
      });
    update({
      stage: release.status,
      release,
      dismissed:
        manualRequested || previous.release?.version !== release.version
          ? undefined
          : previous.dismissed,
      remindAt: checkedAt,
    });
    if (settingsReady) autoDownload();
  } catch (error) {
    if (manualRequested) {
      update({ stage: "error", release: undefined, error: updateError(error) });
    } else {
      update({
        stage: previous.stage,
        release: previous.release,
        error: previous.error,
      });
    }
  }
}

function autoDownload() {
  const { release, stage, environment: info, error } = state();
  const { autoCheckDesktopUpdates, autoDownloadDesktopUpdates } = settings();
  if (
    autoCheckDesktopUpdates &&
    autoDownloadDesktopUpdates &&
    navigator.onLine &&
    info?.mode === "native" &&
    stage === "available" &&
    release &&
    !error &&
    !isUpdateDeferred(release.version, Date.now())
  ) {
    void downloadDesktopUpdate();
  }
}

export async function downloadDesktopUpdate() {
  if (state().stage !== "available" || state().environment?.mode !== "native")
    return;
  update({
    stage: "downloading",
    progress: undefined,
    error: undefined,
    dismissed: undefined,
  });
  try {
    if (!navigator.onLine) throw "offline";
    const ready = await desktopUpdater.download((progress) =>
      update({ progress }),
    );
    update({ stage: ready ? "ready" : "available" });
  } catch (error) {
    update({ stage: "available", error: updateError(error) });
  } finally {
    update({ cancelling: false });
  }
}

export async function cancelDesktopDownload() {
  if (
    state().stage !== "downloading" ||
    state().cancelling ||
    !state().progress
  )
    return;
  update({ cancelling: true });
  try {
    await desktopUpdater.cancel();
  } catch (error) {
    update({ cancelling: false, error: updateError(error) });
  }
}

export async function confirmDesktopInstallation() {
  if (state().stage !== "ready") return;
  update({ stage: "confirming", error: undefined });
  try {
    if (!(await installDesktopUpdate((stage) => update({ stage })))) {
      update({ stage: "ready" });
    }
  } catch (error) {
    update({ stage: "ready", error: updateError(error), dismissed: undefined });
  }
}

export function dismissDesktopUpdate() {
  update({ dismissed: state().release?.version });
}

export function deferDesktopUpdate(ignore: boolean) {
  const version = state().release?.version;
  if (!version) return;
  if (ignore) {
    useSettingsStore.setState({ ignoredDesktopUpdate: version });
  } else {
    useSettingsStore.setState({
      desktopUpdateReminder: { version, until: Date.now() + REMINDER_INTERVAL },
    });
  }
  update({ dismissed: undefined });
}

export function startDesktopUpdateSchedule() {
  let startupElapsed = false;
  let reminder: ReturnType<typeof setTimeout> | undefined;
  let checkTimer: ReturnType<typeof setTimeout> | undefined;
  const checkIfDue = () => {
    const enabled = settings().autoCheckDesktopUpdates;
    clearTimeout(checkTimer);
    if (!startupElapsed || !enabled) return;
    const elapsed =
      lastAttempt === undefined ? CHECK_INTERVAL : Date.now() - lastAttempt;
    if (elapsed >= CHECK_INTERVAL && navigator.onLine)
      void checkDesktopUpdate(false);
    checkTimer = setTimeout(
      checkIfDue,
      elapsed >= CHECK_INTERVAL ? CHECK_INTERVAL : CHECK_INTERVAL - elapsed,
    );
  };
  const scheduleReminder = () => {
    clearTimeout(reminder);
    const until = settings().desktopUpdateReminder?.until;
    if (!until || until <= Date.now()) return;
    reminder = setTimeout(() => {
      update({ remindAt: Date.now() });
      autoDownload();
    }, until - Date.now());
  };
  const startup = setTimeout(() => {
    startupElapsed = true;
    checkIfDue();
  }, 5000);
  const unsubscribeCheck = useSettingsStore.subscribe(
    (s) => s.autoCheckDesktopUpdates,
    () => {
      checkIfDue();
      autoDownload();
    },
  );
  const unsubscribeDownload = useSettingsStore.subscribe(
    (s) => s.autoDownloadDesktopUpdates,
    autoDownload,
  );
  const unsubscribeReminder = useSettingsStore.subscribe(
    (s) => s.desktopUpdateReminder,
    scheduleReminder,
  );
  scheduleReminder();
  window.addEventListener("online", checkIfDue);
  void environment().catch(console.error);
  return () => {
    clearTimeout(startup);
    clearTimeout(reminder);
    clearTimeout(checkTimer);
    unsubscribeCheck();
    unsubscribeDownload();
    unsubscribeReminder();
    window.removeEventListener("online", checkIfDue);
  };
}
