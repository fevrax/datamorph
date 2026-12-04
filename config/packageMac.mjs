import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

if (process.platform !== "darwin")
  throw new Error("DMG packaging requires macOS");

const run = (command, args) =>
  execFileSync(command, args, { stdio: "inherit" });
const target =
  process.argv[2] ??
  `${process.arch === "arm64" ? "aarch64" : "x86_64"}-apple-darwin`;
if (!/^(aarch64|x86_64)-apple-darwin$/.test(target))
  throw new Error(`Unsupported macOS target: ${target}`);
const targetDir = resolve("src-tauri/target");
process.env.CARGO_TARGET_DIR = targetDir;
run("pnpm", ["tauri", "build", "--target", target, "--bundles", "app"]);
const bundle = join(targetDir, target, "release/bundle");
const output = join(bundle, "dmg");
const executable = join(bundle, "macos/Datamorph.app/Contents/MacOS/datamorph");
const expectedArch = target.startsWith("aarch64") ? "arm64" : "x86_64";
const actualArch = execFileSync("lipo", ["-archs", executable], {
  encoding: "utf8",
}).trim();
if (actualArch !== expectedArch) {
  throw new Error(`Expected ${expectedArch} executable, got ${actualArch}`);
}
const staging = mkdtempSync(join(tmpdir(), "datamorph-dmg-"));
try {
  mkdirSync(output, { recursive: true });
  const app = join(staging, "Datamorph.app");
  run("ditto", [join(bundle, "macos/Datamorph.app"), app]);
  if (!process.env.APPLE_SIGNING_IDENTITY && !process.env.APPLE_CERTIFICATE) {
    run("codesign", ["--force", "--sign", "-", app]);
  }
  run("codesign", ["--verify", "--strict", app]);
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
