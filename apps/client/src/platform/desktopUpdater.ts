import { Channel, invoke } from "@tauri-apps/api/core";

export interface UpdateEnvironment {
  version: string;
  os: "macos" | "windows" | "linux";
  arch: string;
  mode: "native" | "manual" | "development";
}

export interface DesktopRelease {
  status: "available" | "current" | "ahead";
  version: string;
  notes?: string;
}

export interface DownloadProgress {
  downloaded: number;
  total?: number;
}

export const desktopUpdater = {
  environment: () => invoke<UpdateEnvironment>("desktop_update_environment"),
  check: () => invoke<DesktopRelease>("desktop_update_check"),
  download: (report: (progress: DownloadProgress) => void) => {
    const progress = new Channel<DownloadProgress>();
    progress.onmessage = report;
    return invoke<boolean>("desktop_update_download", { progress });
  },
  cancel: () => invoke<void>("desktop_update_cancel"),
  install: () => invoke<void>("desktop_update_install"),
};
