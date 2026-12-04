import { flushSettingsStore } from "./useSettingsStore";
import { flushTabStore } from "./useTabStore";

export async function flushAllStores({
  throwOnError = false,
} = {}): Promise<void> {
  await Promise.all([flushSettingsStore(), flushTabStore({ throwOnError })]);
}
