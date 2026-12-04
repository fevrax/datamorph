import { getCurrentWindow } from "@tauri-apps/api/window";
import { flushAllStores } from "@/store/flushAllStores";

export async function registerDesktopLifecycle(): Promise<void> {
  const window = getCurrentWindow();
  let closing = false;
  await window.onCloseRequested(async (event) => {
    event.preventDefault();
    if (closing) return;
    closing = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        flushAllStores(),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 1500);
        }),
      ]);
    } catch (error) {
      console.error(error);
    } finally {
      clearTimeout(timer);
      try {
        await window.destroy();
      } finally {
        closing = false;
      }
    }
  });
}
