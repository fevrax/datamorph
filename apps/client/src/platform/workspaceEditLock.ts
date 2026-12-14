let workspaceLocked = false;
const listeners = new Set<(locked: boolean) => void>();

export const isWorkspaceLocked = () => workspaceLocked;

export function setWorkspaceLocked(locked: boolean) {
  workspaceLocked = locked;
  listeners.forEach((listener) => listener(locked));
}

export function subscribeWorkspaceLock(listener: (locked: boolean) => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
