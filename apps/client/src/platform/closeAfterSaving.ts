export function createCloseHandler(
  save: () => Promise<void>,
  close: () => Promise<void>,
  report: (reason: "timeout" | "error", error?: unknown) => void,
  timeoutMs = 1500,
) {
  let closing = false;
  return async () => {
    if (closing) return false;
    closing = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const saved = await Promise.race([
        save().then(() => true),
        new Promise<false>((resolve) => {
          timer = setTimeout(() => resolve(false), timeoutMs);
        }),
      ]);
      if (saved) {
        await close();
        return true;
      }
      report("timeout");
    } catch (error) {
      report("error", error);
    } finally {
      clearTimeout(timer);
      closing = false;
    }
    return false;
  };
}
