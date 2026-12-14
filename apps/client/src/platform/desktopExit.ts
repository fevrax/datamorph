let exitPending = false;

// Closing and updating share ownership until the native exit takes over.
export function beginDesktopExit(): (() => void) | undefined {
  if (exitPending) return;
  exitPending = true;
  return () => {
    exitPending = false;
  };
}
