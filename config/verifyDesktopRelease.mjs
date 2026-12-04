import {
  createDraft,
  listReleases,
  sourceMarker,
} from "./desktopReleaseGitHub.mjs";

export function verifyRelease(_, { nextRelease, env }) {
  if (
    nextRelease.version !== env.RELEASE_VERSION ||
    nextRelease.gitHead !== env.RELEASE_SHA
  ) {
    throw new Error("Release plan changed during packaging");
  }
}

export function prepare(_, { nextRelease, env }) {
  const { gitTag, notes } = nextRelease;
  const existing = listReleases().find(
    (release) => release.tag_name === gitTag,
  );
  if (!existing) {
    createDraft(gitTag, env.RELEASE_SHA, notes);
  } else if (
    !existing.draft ||
    !existing.body?.startsWith(sourceMarker(env.RELEASE_SHA))
  ) {
    throw new Error(`Release ${gitTag} already exists for another publication`);
  }
}
