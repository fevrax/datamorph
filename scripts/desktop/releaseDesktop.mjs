import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import semanticRelease from "semantic-release";
import { validateDesktopAssets } from "./desktopArtifacts.mjs";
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
  const names = validateDesktopAssets(directory, RELEASE_VERSION);
  const sums = execFileSync("sha256sum", names, {
    cwd: directory,
    encoding: "utf8",
  });
  writeFileSync(resolve(directory, "SHA256SUMS"), sums);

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
  if (!release?.body?.startsWith(sourceMarker(RELEASE_SHA))) {
    throw new Error(`Release ${tag} does not match the planned source`);
  }
  await finishDesktopRelease(
    githubRelease,
    release,
    [...names, "SHA256SUMS"].map((name) => resolve(directory, name)),
  );
  output(`published=true\nversion=${RELEASE_VERSION}\nsha=${RELEASE_SHA}\n`);
} else {
  throw new Error("Expected plan or publish");
}
