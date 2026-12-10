interface UtoolsHost {
  shellOpenExternal?: (url: string) => void;
  copyText?: (text: string) => void;
  readText?: () => string;
}

export function getUtoolsHost(): UtoolsHost | undefined {
  return typeof window === "undefined"
    ? undefined
    : (window as Window & { utools?: UtoolsHost }).utools;
}
