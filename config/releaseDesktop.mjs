import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import semanticRelease from "semantic-release";
import { validateDesktopAssets } from "./desktopArtifacts.mjs";

const { GITHUB_OUTPUT, RELEASE_VERSION, RELEASE_SHA } = process.env;
const validVersion = (value) => /^\d+\.\d+\.\d+$/.test(value);
const validSha = (value) => /^[a-f0-9]{40}$/.test(value);
const output = (text) => appendFileSync(GITHUB_OUTPUT, text);

if (process.argv[2] === "plan") {
  const result = await semanticRelease({ dryRun: true });
  const next = result?.nextRelease;
  if (next && (!validVersion(next.version) || !validSha(next.gitHead))) {
    throw new Error("Unexpected release version or SHA");
  }
  if (next) output(`version=${next.version}\nsha=${next.gitHead}\n`);
} else if (process.argv[2] === "publish") {
  if (!validVersion(RELEASE_VERSION) || !validSha(RELEASE_SHA)) {
    throw new Error("Missing or invalid release plan");
  }
  const directory = resolve("desktop-assets");
  const names = validateDesktopAssets(directory, RELEASE_VERSION);
  const sums = execFileSync("sha256sum", names, {
    cwd: directory,
    encoding: "utf8",
  });
  writeFileSync(resolve(directory, "SHA256SUMS"), sums);

  const { release } = JSON.parse(readFileSync("package.json", "utf8"));
  const plugins = release.plugins.map((plugin) =>
    plugin === "@semantic-release/github"
      ? [
          plugin,
          {
            assets: [...names, "SHA256SUMS"].map((name) =>
              resolve(directory, name),
            ),
          },
        ]
      : plugin,
  );
  // Guard against another release changing the plan before semantic-release writes a tag.
  plugins.unshift("./config/verifyDesktopRelease.mjs");
  const result = await semanticRelease({ plugins });
  if (!result?.nextRelease)
    throw new Error("The planned release was not published");
  output(`published=true\nversion=${RELEASE_VERSION}\nsha=${RELEASE_SHA}\n`);
} else {
  throw new Error("Expected plan or publish");
}
