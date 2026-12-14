import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";

const gh = (args) => execFileSync("gh", args, { encoding: "utf8" });
export const sourceMarker = (sha) => `<!-- datamorph-source: ${sha} -->`;

export function hasReleaseSource(release, sha) {
  return Boolean(
    release &&
    !release.prerelease &&
    release.target_commitish === sha &&
    release.body?.split(/\r?\n/, 1)[0] === sourceMarker(sha),
  );
}

export function sourceTagCommit(tag, sha, cwd) {
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  if (git("tag", "--list", tag) !== tag) return;
  const [commit, ...parents] = git("rev-list", "--parents", "-n", "1", `refs/tags/${tag}`).split(" ");
  if (commit === sha) return commit;
  if (
    parents.length === 1 &&
    parents[0] === sha &&
    git("show", "-s", "--format=%s", commit) === `chore(release): ${tag.slice(1)} [skip ci]` &&
    // The configured changelog plugin is the only preparation step that changes files.
    /^[AM]\tCHANGELOG\.md$/.test(
      git("diff-tree", "--no-commit-id", "--name-status", "--no-renames", "-r", sha, commit),
    )
  ) return commit;
}

export function shouldPublishLatest(releases, version) {
  return !releases.some((entry) =>
    !entry.draft &&
    !entry.prerelease &&
    /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(entry.tag_name) &&
    entry.tag_name.slice(1).localeCompare(version, "en", { numeric: true }) > 0
  );
}

export function findTaggedDraft(releases, sha, matchesTag = sourceTagCommit) {
  return releases.find(
    (release) =>
      release.draft &&
      /^v\d+\.\d+\.\d+$/.test(release.tag_name) &&
      hasReleaseSource(release, sha) &&
      matchesTag(release.tag_name, sha),
  );
}

export function listReleases() {
  return JSON.parse(
    gh([
      "api",
      "--paginate",
      "--slurp",
      "repos/{owner}/{repo}/releases?per_page=100",
    ]),
  ).flat();
}

const draftFields = (sha, notes) => [
  "-f",
  `target_commitish=${sha}`,
  "-f",
  `body=${sourceMarker(sha)}\n\n${notes}`,
];

export function createDraft(tag, sha, notes) {
  gh([
    "api",
    "--method",
    "POST",
    "repos/{owner}/{repo}/releases",
    "-f",
    `tag_name=${tag}`,
    "-f",
    `name=${tag}`,
    "-F",
    "draft=true",
    ...draftFields(sha, notes),
  ]);
}

export function updateDraft(id, sha, notes) {
  gh([
    "api",
    "--method",
    "PATCH",
    `repos/{owner}/{repo}/releases/${id}`,
    ...draftFields(sha, notes),
  ]);
}

export function remoteTagExists(tag) {
  return Boolean(
    execFileSync(
      "git",
      ["ls-remote", "--tags", "--refs", "origin", `refs/tags/${tag}`],
      {
        encoding: "utf8",
      },
    ).trim(),
  );
}

export function verifyRemoteReleaseTag(tag, expectedCommit, cwd) {
  const ref = `refs/tags/${tag}`;
  const peeledRef = `${ref}^{}`;
  const rows = execFileSync(
    "git",
    ["ls-remote", "--tags", "origin", ref, peeledRef],
    { cwd, encoding: "utf8" },
  ).trimEnd().split("\n");
  const refs = new Map(rows.map((row) => {
    const [object, name] = row.split("\t");
    return [name, object];
  }));
  const remoteCommit = refs.get(peeledRef) ?? refs.get(ref);
  if (!expectedCommit || remoteCommit !== expectedCommit) {
    throw new Error(`Remote tag ${tag} resolves to ${remoteCommit ?? "no commit"}. Expected ${expectedCommit}`);
  }
}

export const githubRelease = {
  verifyTag: verifyRemoteReleaseTag,
  assets: (id) =>
    JSON.parse(
      gh([
        "api",
        "--paginate",
        "--slurp",
        `repos/{owner}/{repo}/releases/${id}/assets?per_page=100`,
      ]),
    ).flat(),
  upload: (tag, path) => gh(["release", "upload", tag, path, "--clobber"]),
  publish: (id, makeLatest) =>
    gh([
      "api",
      "--method",
      "PATCH",
      `repos/{owner}/{repo}/releases/${id}`,
      "-F",
      "draft=false",
      "-f",
      `make_latest=${makeLatest}`,
    ]),
};

export async function finishDesktopRelease(api, release, paths, tagCommit, makeLatest = true) {
  const expected = paths.map((path) => ({
    path,
    name: basename(path),
    digest: `sha256:${createHash("sha256").update(readFileSync(path)).digest("hex")}`,
  }));
  const complete = (assets, file) =>
    assets.some(
      (asset) =>
        asset.name === file.name &&
        asset.state === "uploaded" &&
        asset.size > 0 &&
        asset.digest === file.digest,
    );
  let assets = await api.assets(release.id);
  if (release.draft) {
    for (const file of expected) {
      if (!complete(assets, file)) {
        await api.verifyTag(release.tag_name, tagCommit);
        await api.upload(release.tag_name, file.path);
      }
    }
    assets = await api.assets(release.id);
  }
  const missing = expected.filter((file) => !complete(assets, file));
  if (missing.length)
    throw new Error(
      `Incomplete release: ${missing.map(({ name }) => name).join(", ")}`,
    );
  await api.verifyTag(release.tag_name, tagCommit);
  if (release.draft) await api.publish(release.id, makeLatest);
}
