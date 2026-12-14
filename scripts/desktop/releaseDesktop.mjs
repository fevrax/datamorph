import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import semanticRelease from "semantic-release";
import { sha256, verifyDesktopRelease } from "./desktopArtifacts.mjs";
import {
  findTaggedDraft,
  finishDesktopRelease,
  githubRelease,
  listReleases,
  sourceMarker,
} from "./desktopReleaseGitHub.mjs";

const { GITHUB_OUTPUT, RELEASE_VERSION, RELEASE_SHA } = process.env;
const validVersion = (value) => /^\d+\.\d+\.\d+$/.test(value);
const validSha = (value) => /^[a-f0-9]{40}$/.test(value);
const output = (text) => appendFileSync(GITHUB_OUTPUT, text);
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

function tagExists(tag) {
  return git("tag", "--list", tag) === tag;
}

if (process.argv[2] === "plan") {
  const sha = git("rev-parse", "HEAD");
  const existing = findTaggedDraft(listReleases(), sha, tagExists);
  if (existing) {
    output(`version=${existing.tag_name.slice(1)}\nsha=${sha}\n`);
  } else {
    const result = await semanticRelease({ dryRun: true });
    const next = result?.nextRelease;
    if (next && (!validVersion(next.version) || !validSha(next.gitHead))) {
      throw new Error("Unexpected release version or SHA");
    }
    if (next) output(`version=${next.version}\nsha=${next.gitHead}\n`);
  }
} else if (process.argv[2] === "publish") {
  if (!validVersion(RELEASE_VERSION) || !validSha(RELEASE_SHA)) {
    throw new Error("Missing or invalid release plan");
  }
  const directory = resolve("desktop-assets");
  if (git("rev-parse", "HEAD") !== RELEASE_SHA) {
    throw new Error("Release checkout does not match the planned source");
  }
  const { names, platforms } = verifyDesktopRelease(
    directory, RELEASE_VERSION, RELEASE_SHA, process.env.DESKTOP_UPDATER_PUBLIC_KEY,
  );

  const tag = `v${RELEASE_VERSION}`;
  const findRelease = () =>
    listReleases().find((release) => release.tag_name === tag);
  if (!tagExists(tag)) {
    const release = JSON.parse(readFileSync(".releaserc.json", "utf8"));
    const plugins = release.plugins.filter(
      (plugin) => plugin !== "@semantic-release/github",
    );
    // Record the source and release notes before semantic-release pushes the tag.
    plugins.unshift("./scripts/desktop/verifyDesktopRelease.mjs");
    const result = await semanticRelease({ plugins });
    if (!result?.nextRelease || !tagExists(tag)) {
      throw new Error("The planned release tag was not created");
    }
  }
  const release = findRelease();
  const marker = sourceMarker(RELEASE_SHA);
  if (
    !release?.body?.startsWith(marker) ||
    release.target_commitish !== RELEASE_SHA ||
    release.prerelease ||
    git("rev-list", "-n", "1", tag) !== RELEASE_SHA
  ) {
    throw new Error(`Release ${tag} does not match the planned source`);
  }
  const manifest = {
    version: RELEASE_VERSION,
    notes: release.body.slice(marker.length).trim(),
    pub_date: new Date(release.created_at).toISOString(),
    source_sha: RELEASE_SHA,
    platforms,
  };
  writeFileSync(resolve(directory, "latest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  const assets = [...names, "latest.json"].sort();
  const sums = assets.map((name) => `${sha256(resolve(directory, name))}  ${name}\n`).join("");
  writeFileSync(resolve(directory, "SHA256SUMS"), sums);
  await finishDesktopRelease(
    githubRelease,
    release,
    [...assets, "SHA256SUMS"].map((name) => resolve(directory, name)),
    !listReleases().some((entry) =>
      !entry.draft && !entry.prerelease && /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(entry.tag_name) &&
      entry.tag_name.slice(1).localeCompare(RELEASE_VERSION, "en", { numeric: true }) > 0,
    ),
  );
  output(`published=true\nversion=${RELEASE_VERSION}\nsha=${RELEASE_SHA}\n`);
} else {
  throw new Error("Expected plan or publish");
}
