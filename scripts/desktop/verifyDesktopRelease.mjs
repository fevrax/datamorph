import {
  createDraft,
  hasReleaseSource,
  listReleases,
  remoteTagExists,
  updateDraft,
} from "./desktopReleaseGitHub.mjs";

export function verifyRelease(_, { nextRelease, env }) {
  if (
    nextRelease.version !== env.RELEASE_VERSION ||
    nextRelease.gitHead !== env.RELEASE_SHA
  ) {
    throw new Error("Release plan changed during packaging");
  }
}

export function prepare(
  _,
  { nextRelease, env },
  api = { listReleases, createDraft, updateDraft, remoteTagExists },
) {
  const { gitTag, notes } = nextRelease;
  const sha = env.RELEASE_SHA;
  const existing = api
    .listReleases()
    .find((release) => release.tag_name === gitTag);
  if (!existing) {
    api.createDraft(gitTag, sha, notes);
    return;
  }
  if (existing.draft && hasReleaseSource(existing, sha)) return;

  // A draft left before the tag was pushed can be reused for a newer source.
  // Check the remote in case a tag was created after checkout.
  const managedDraft =
    existing.draft &&
    !existing.prerelease &&
    /^<!-- datamorph-source: [a-f0-9]{40} -->(?:\r?\n|$)/.test(
      existing.body ?? "",
    );
  if (!managedDraft || api.remoteTagExists(gitTag)) {
    throw new Error(`Release ${gitTag} already exists for another publication`);
  }
  api.updateDraft(existing.id, sha, notes);
}
