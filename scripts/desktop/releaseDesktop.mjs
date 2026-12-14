import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import semanticRelease from "semantic-release";
import { sha256, verifyDesktopRelease } from "./desktopArtifacts.mjs";
import {
  findTaggedDraft,
  finishDesktopRelease,
  githubRelease,
  hasReleaseSource,
  listReleases,
  shouldPublishLatest,
  sourceMarker,
  tagMatchesSource,
} from "./desktopReleaseGitHub.mjs";

const { GITHUB_OUTPUT, RELEASE_VERSION, RELEASE_SHA, RELEASE_RESUME } = process.env;
const validVersion = (value) => /^\d+\.\d+\.\d+$/.test(value);
const validSha = (value) => /^[a-f0-9]{40}$/.test(value);
const output = (text) => appendFileSync(GITHUB_OUTPUT, text);
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const resuming = RELEASE_RESUME === "true";
const tag = `v${RELEASE_VERSION}`;

function tagExists(tag) {
  return git("tag", "--list", tag) === tag;
}

if (process.argv[2] === "plan") {
  if (resuming && (!validVersion(RELEASE_VERSION) || !validSha(RELEASE_SHA))) {
    throw new Error("Missing or invalid release recovery inputs");
  }
  const sha = resuming ? RELEASE_SHA : git("rev-parse", "HEAD");
  const releases = listReleases();
  const existing = findTaggedDraft(
    resuming ? releases.filter((release) => release.tag_name === tag) : releases,
    sha,
  );
  if (resuming) {
    if (!existing) throw new Error(`No tagged draft for ${tag} matches ${sha}`);
    git("merge-base", "--is-ancestor", `refs/tags/${tag}`, "HEAD");
  }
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
  if (!resuming && git("rev-parse", "HEAD") !== RELEASE_SHA) {
    throw new Error("Release checkout does not match the planned source");
  }
  const { names, platforms } = verifyDesktopRelease(
    directory, RELEASE_VERSION, RELEASE_SHA, process.env.DESKTOP_UPDATER_PUBLIC_KEY,
  );

  if (!tagExists(tag)) {
    if (resuming) throw new Error(`Recovery tag ${tag} is missing`);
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
  const release = listReleases().find((release) => release.tag_name === tag);
  const marker = sourceMarker(RELEASE_SHA);
  if (
    !hasReleaseSource(release, RELEASE_SHA) ||
    !tagMatchesSource(tag, RELEASE_SHA)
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
  const latest = shouldPublishLatest(listReleases(), RELEASE_VERSION);
  await finishDesktopRelease(
    githubRelease,
    release,
    [...assets, "SHA256SUMS"].map((name) => resolve(directory, name)),
    latest,
  );
  output(`published=true\nversion=${RELEASE_VERSION}\nsha=${RELEASE_SHA}\nlatest=${latest}\n`);
} else {
  throw new Error("Expected plan or publish");
}
