import { flushSettingsStore } from "./useSettingsStore";
import { flushTabStore } from "./useTabStore";

export async function flushAllStores(): Promise<void> {
  await Promise.all([flushSettingsStore(), flushTabStore()]);
}
