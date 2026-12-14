import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { updaterPublicKey, verifyUpdaterSignature } from "./updaterSignature.mjs";

const bundles = {
  "aarch64-apple-darwin": { dmg: "dmg", macos: "app.tar.gz" },
  "x86_64-apple-darwin": { dmg: "dmg", macos: "app.tar.gz" },
  "aarch64-pc-windows-msvc": { nsis: "exe" },
  "x86_64-pc-windows-msvc": { nsis: "exe" },
  "x86_64-unknown-linux-gnu": { appimage: "AppImage", deb: "deb", rpm: "rpm" },
};

export const updateTargets = {
  "aarch64-apple-darwin": ["darwin-aarch64", "app.tar.gz"],
  "x86_64-apple-darwin": ["darwin-x86_64", "app.tar.gz"],
  "aarch64-pc-windows-msvc": ["windows-aarch64-nsis", "exe"],
  "x86_64-pc-windows-msvc": ["windows-x86_64-nsis", "exe"],
  "x86_64-unknown-linux-gnu": ["linux-x86_64-appimage", "AppImage"],
};
export const assetName = (version, target, ext) => `Datamorph_${version}_${target}.${ext}`;
export const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const receiptName = (target) => `receipt-${target}.json`;

function verifyWindowsExecutable(target, profile) {
  const exe = readFileSync(join("apps/desktop/src-tauri/target", target, profile, "datamorph.exe"));
  const pe = exe.readUInt32LE(0x3c);
  const expectedMachine = target.startsWith("aarch64") ? 0xaa64 : 0x8664;
  if (
    exe.toString("ascii", 0, 2) !== "MZ" ||
    exe.toString("ascii", pe, pe + 4) !== "PE\0\0" ||
    exe.readUInt16LE(pe + 4) !== expectedMachine
  ) throw new Error(`Windows application machine does not match ${target}`);
}

function verifyLinuxPackage(path, extension, version) {
  const query = (command, args) => execFileSync(command, args, { encoding: "utf8" }).trim();
  if (extension === "AppImage") {
    const header = readFileSync(path).subarray(0, 20);
    if (
      header.toString("hex", 0, 6) !== "7f454c460201" ||
      header.toString("hex", 8, 11) !== "414902" ||
      header.readUInt16LE(18) !== 0x3e
    ) throw new Error(`Expected a Linux x64 AppImage at ${path}`);
  } else if (extension === "deb") {
    if (query("dpkg-deb", ["-f", path, "Version"]) !== version ||
        query("dpkg-deb", ["-f", path, "Architecture"]) !== "amd64") {
      throw new Error(`DEB version or architecture mismatch at ${path}`);
    }
  } else if (query("rpm", ["-qp", "--qf", "%{VERSION} %{ARCH}", path]) !== `${version} x86_64`) {
    throw new Error(`RPM version or architecture mismatch at ${path}`);
  }
}

export function desktopAssetNames(version, target) {
  const installerNames = Object.values(bundles[target]).map((ext) => assetName(version, target, ext));
  return [...installerNames, `${assetName(version, target, updateTargets[target][1])}.sig`];
}

export function validateDesktopAssets(directory, version) {
  const names = Object.keys(bundles).flatMap((target) =>
    desktopAssetNames(version, target),
  );
  for (const name of names) {
    const file = statSync(join(directory, name), { throwIfNoEntry: false });
    if (!file?.isFile() || !file.size)
      throw new Error(`Missing or empty installer: ${name}`);
  }
  return names.sort();
}

export function verifyDesktopTarget(directory, version, sha, target, publicKey) {
  const files = Object.fromEntries(
    desktopAssetNames(version, target).map((name) => [name, sha256(join(directory, name))]),
  );
  const [platform, extension] = updateTargets[target];
  const name = assetName(version, target, extension);
  const signature = readFileSync(join(directory, `${name}.sig`), "utf8").trim();
  verifyUpdaterSignature(join(directory, name), signature, publicKey, version);
  return { receipt: { version, sha, target, files }, platform, name, signature };
}

export function verifyDesktopRelease(directory, version, sha, publicKey) {
  const names = validateDesktopAssets(directory, version);
  const platforms = {};
  for (const target of Object.keys(bundles)) {
    const { receipt, platform, name, signature } = verifyDesktopTarget(directory, version, sha, target, publicKey);
    const recorded = JSON.parse(readFileSync(join(directory, receiptName(target)), "utf8"));
    if (JSON.stringify(recorded) !== JSON.stringify(receipt)) {
      throw new Error(`Version, source or asset digest mismatch for ${target}`);
    }
    platforms[platform] = {
      url: `https://github.com/fevrax/datamorph/releases/download/v${version}/${name}`,
      signature,
    };
  }
  return { names, platforms };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [command, argument] = process.argv.slice(2);
  const version = process.env.APP_VERSION || "0.0.0";
  const publicKey = process.env.DESKTOP_UPDATER_PUBLIC_KEY?.trim();
  const sha = process.env.APP_COMMIT_SHA;
  const output = process.env.DESKTOP_ASSETS_DIR || "desktop-assets";
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version))
    throw new Error("Invalid desktop version");

  if (command === "configure") {
    const path = "apps/desktop/src-tauri/tauri.conf.json";
    const config = JSON.parse(readFileSync(path, "utf8"));
    config.version = version;
    if (publicKey || process.env.RELEASE_SIGNING === "true") {
      updaterPublicKey(publicKey);
      config.plugins.updater.pubkey = publicKey;
    }
    const testPort = process.env.DESKTOP_UPDATER_TEST_PORT;
    if (testPort) {
      if (process.env.RELEASE_SIGNING === "true" || !/^\d{4,5}$/.test(testPort)) {
        throw new Error("Invalid isolated updater test port");
      }
      if (!config.identifier.endsWith(".updatertest")) config.identifier += ".updatertest";
      config.productName = "Datamorph Updater Test";
      config.app.windows[0].title = config.productName;
      config.plugins.updater.endpoints = [`http://127.0.0.1:${testPort}/latest.json`];
      config.plugins.updater.dangerousInsecureTransportProtocol = true;
    }
    writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`);
  } else if (command === "stage" && Object.hasOwn(bundles, argument)) {
    mkdirSync(output, { recursive: true });
    const profile = process.env.DESKTOP_UPDATER_TEST_PORT ? "debug" : "release";
    if (argument.endsWith("windows-msvc")) verifyWindowsExecutable(argument, profile);
    for (const [bundle, extension] of Object.entries(bundles[argument])) {
      if (process.env.DESKTOP_UPDATER_TEST_PORT && ["deb", "rpm"].includes(bundle)) continue;
      const directory = join(
        "apps/desktop/src-tauri/target",
        argument,
        profile,
        "bundle",
        bundle,
      );
      const matches = readdirSync(directory).filter((name) =>
        name.endsWith(`.${extension}`) &&
        (!process.env.DESKTOP_UPDATER_TEST_PORT || ["dmg", "macos"].includes(bundle) || name.includes(`_${version}_`)),
      );
      if (matches.length !== 1 || !statSync(join(directory, matches[0])).size) {
        throw new Error(`Expected one nonempty .${extension} in ${directory}`);
      }
      const path = join(directory, matches[0]);
      if (argument.endsWith("linux-gnu")) verifyLinuxPackage(path, extension, version);
      copyFileSync(path, join(output, assetName(version, argument, extension)));
    }
  } else if (command === "sign" && Object.hasOwn(updateTargets, argument)) {
    if (!sha || execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim() !== sha) {
      throw new Error("Current checkout does not match the planned desktop source");
    }
    updaterPublicKey(publicKey);
    if (!process.env.TAURI_SIGNING_PRIVATE_KEY && !process.env.TAURI_SIGNING_PRIVATE_KEY_PATH) {
      throw new Error("Desktop updater signing key is missing");
    }
    const path = join(output, assetName(version, argument, updateTargets[argument][1]));
    try {
      execFileSync(
        process.execPath,
        [fileURLToPath(import.meta.resolve("@tauri-apps/cli/tauri.js")), "signer", "sign", "--app-version", version, path],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
    } catch {
      throw new Error(`Tauri could not sign the ${argument} update`);
    }
    const { receipt } = verifyDesktopTarget(output, version, sha, argument, publicKey);
    writeFileSync(join(output, receiptName(argument)), `${JSON.stringify(receipt)}\n`);
  } else {
    throw new Error("Expected configure, stage <target> or sign <target>");
  }
}
