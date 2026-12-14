import { flushSettingsStore } from "./useSettingsStore";
import { flushTabStore, useTabStore } from "./useTabStore";

export async function flushAllStores({
  throwOnError = false,
} = {}): Promise<void> {
  if (!throwOnError) {
    await Promise.all([flushSettingsStore(), flushTabStore()]);
    return;
  }
  await useTabStore.getState().syncTabStore();
  await flushTabStore({ throwOnError });
  const workspace = useTabStore.getState();
  await flushSettingsStore({ throwOnError });
  const latest = useTabStore.getState();
  if (
    latest.tabs !== workspace.tabs ||
    latest.activeTabKey !== workspace.activeTabKey ||
    latest.nextKey !== workspace.nextKey
  ) {
    throw new Error("Workspace changed while saving settings");
  }
}
