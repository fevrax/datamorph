export function verifyRelease(_, { nextRelease, env }) {
  if (
    nextRelease.version !== env.RELEASE_VERSION ||
    nextRelease.gitHead !== env.RELEASE_SHA
  ) {
    throw new Error("Release plan changed during packaging");
  }
}
