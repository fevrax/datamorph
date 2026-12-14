declare const __BUILD_TARGET__: "web" | "desktop" | "utools";

export const buildTarget =
  typeof __BUILD_TARGET__ === "undefined" ? "web" : __BUILD_TARGET__;

export { getUtoolsHost } from "./utoolsHost";
export {
  fetchShare,
  openExternal,
  saveFile,
  readClipboardText,
  writeClipboardText,
  registerDesktopLifecycle,
  DesktopIntegration,
  DesktopUpdateAbout,
  DesktopRuntimeVersion,
} from "@platform-target";

export const isDesktopApp = buildTarget === "desktop";
export const isUtoolsAvailable =
  typeof window !== "undefined" && "utools" in window;
export const siteAIProxyAvailable = () =>
  buildTarget === "web" &&
  !isUtoolsAvailable &&
  typeof window !== "undefined" &&
  /^https?:$/.test(window.location.protocol);
