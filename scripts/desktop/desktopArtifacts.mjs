import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const bundles = {
  "aarch64-apple-darwin": { dmg: "dmg" },
  "x86_64-apple-darwin": { dmg: "dmg" },
  "aarch64-pc-windows-msvc": { nsis: "exe" },
  "x86_64-pc-windows-msvc": { nsis: "exe" },
  "x86_64-unknown-linux-gnu": { appimage: "AppImage", deb: "deb", rpm: "rpm" },
};

export function desktopAssetNames(version, target) {
  return Object.values(bundles[target]).map(
    (ext) => `Datamorph_${version}_${target}.${ext}`,
  );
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

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [command, argument] = process.argv.slice(2);
  const version = process.env.APP_VERSION || "0.0.0";
  if (!/^\d+\.\d+\.\d+$/.test(version))
    throw new Error("Invalid desktop version");

  if (command === "configure") {
    const path = "apps/desktop/src-tauri/tauri.conf.json";
    const config = JSON.parse(readFileSync(path, "utf8"));
    config.version = version;
    writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`);
  } else if (command === "stage" && Object.hasOwn(bundles, argument)) {
    const output = "desktop-assets";
    mkdirSync(output, { recursive: true });
    for (const [bundle, extension] of Object.entries(bundles[argument])) {
      const directory = join(
        "apps/desktop/src-tauri/target",
        argument,
        "release/bundle",
        bundle,
      );
      const matches = readdirSync(directory).filter((name) =>
        name.endsWith(`.${extension}`),
      );
      if (matches.length !== 1 || !statSync(join(directory, matches[0])).size) {
        throw new Error(`Expected one nonempty .${extension} in ${directory}`);
      }
      copyFileSync(
        join(directory, matches[0]),
        join(output, `Datamorph_${version}_${argument}.${extension}`),
      );
    }
  } else {
    throw new Error("Expected configure or stage <target>");
  }
}
