import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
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
const python = process.env.DMGBUILD_PYTHON ?? "python3";
try {
  execFileSync(python, ["-m", "dmgbuild", "--help"]);
} catch (error) {
  throw new Error("Install the DMG dependencies from scripts/desktop/macos/requirements.txt before packaging", { cause: error });
}
const targetDir = resolve("apps/desktop/src-tauri/target");
const { productName } = JSON.parse(readFileSync("apps/desktop/src-tauri/tauri.conf.json", "utf8"));
const appName = `${productName}.app`;
process.env.CARGO_TARGET_DIR = targetDir;
const flags = process.env.DESKTOP_UPDATER_TEST_PORT ? ["--debug"] : [];
run("pnpm", ["tauri", "build", "--target", target, "--bundles", "app", ...flags]);
const bundle = join(targetDir, target, flags.length ? "debug/bundle" : "release/bundle");
const output = join(bundle, "dmg");
const executable = join(bundle, "macos", appName, "Contents/MacOS/datamorph");
const expectedArch = target.startsWith("aarch64") ? "arm64" : "x86_64";
const actualArch = execFileSync("lipo", ["-archs", executable], {
  encoding: "utf8",
}).trim();
if (actualArch !== expectedArch) {
  throw new Error(`Expected ${expectedArch} executable, got ${actualArch}`);
}
mkdirSync(output, { recursive: true });
const staging = mkdtempSync(join(output, ".datamorph-dmg-"));
try {
  const app = join(staging, appName);
  run("ditto", [join(bundle, "macos", appName), app]);
  if (!process.env.APPLE_SIGNING_IDENTITY && !process.env.APPLE_CERTIFICATE) {
    run("codesign", ["--force", "--sign", "-", app]);
  }
  run("codesign", ["--verify", "--strict", app]);
  const actualVersion = execFileSync("/usr/libexec/PlistBuddy", [
    "-c", "Print CFBundleShortVersionString", join(app, "Contents/Info.plist"),
  ], { encoding: "utf8" }).trim();
  if (process.env.APP_VERSION && actualVersion !== process.env.APP_VERSION) {
    throw new Error(`Expected app version ${process.env.APP_VERSION}, got ${actualVersion}`);
  }
  const archive = join(staging, "Datamorph.app.tar.gz");
  // The updater strips the leading app directory from every entry. macOS tar
  // otherwise emits a top-level AppleDouble sidecar that cannot be installed.
  run("tar", ["--disable-copyfile", "-czf", archive, "-C", staging, appName]);
  // Read the raw member names without macOS tar's AppleDouble processing.
  const listMembers = [
    "import sys, tarfile",
    "with tarfile.open(sys.argv[1], 'r:gz') as archive:",
    "    for member in archive:",
    "        print(member.name)",
  ].join("\n");
  const entries = execFileSync(python, ["-c", listMembers, archive], { encoding: "utf8" }).trim().split("\n");
  if (!entries.includes(`${appName}/Contents/MacOS/datamorph`) || entries.some((entry) =>
    (entry !== appName && !entry.startsWith(`${appName}/`)) ||
    entry.split("/").some((part) => part.startsWith("._")),
  )) {
    throw new Error("The updater archive must contain only the signed application tree");
  }
  const image = join(staging, "Datamorph.dmg");
  run(python, [
    "-m", "dmgbuild",
    "-s", "scripts/desktop/macos/dmg.py",
    "-D", `app=${app}`,
    "Datamorph", image,
  ]);
  renameSync(archive, join(bundle, "macos/Datamorph.app.tar.gz"));
  renameSync(image, join(output, "Datamorph.dmg"));
} finally {
  rmSync(staging, { recursive: true, force: true });
}
