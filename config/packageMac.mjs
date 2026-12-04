import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

if (process.platform !== "darwin")
  throw new Error("DMG packaging requires macOS");

const run = (command, args) =>
  execFileSync(command, args, { stdio: "inherit" });
const target = `${process.arch === "arm64" ? "aarch64" : "x86_64"}-apple-darwin`;
const targetDir = resolve("src-tauri/target");
process.env.CARGO_TARGET_DIR = targetDir;
run("pnpm", ["tauri", "build", "--target", target, "--bundles", "app"]);
const bundle = join(targetDir, target, "release/bundle");
const output = join(bundle, "dmg");
const staging = mkdtempSync(join(tmpdir(), "datamorph-dmg-"));
try {
  mkdirSync(output, { recursive: true });
  run("ditto", [
    join(bundle, "macos/Datamorph.app"),
    join(staging, "Datamorph.app"),
  ]);
  symlinkSync("/Applications", join(staging, "Applications"));
  run("hdiutil", [
    "create",
    "-ov",
    "-srcfolder",
    staging,
    "-volname",
    "Datamorph",
    "-format",
    "UDZO",
    join(output, "Datamorph.dmg"),
  ]);
} finally {
  rmSync(staging, { recursive: true, force: true });
}
