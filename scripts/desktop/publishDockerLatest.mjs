import { execFileSync } from "node:child_process";
import { listReleases, shouldPublishLatest } from "./desktopReleaseGitHub.mjs";

const { RELEASE_VERSION, IMAGE_DIGEST } = process.env;
if (!/^\d+\.\d+\.\d+$/.test(RELEASE_VERSION) || !/^sha256:[a-f0-9]{64}$/.test(IMAGE_DIGEST)) {
  throw new Error("Missing or invalid Docker release version or image digest");
}

const releases = listReleases();
const release = releases.find(({ tag_name }) => tag_name === `v${RELEASE_VERSION}`);
if (!release || release.draft || release.prerelease || !shouldPublishLatest(releases, RELEASE_VERSION)) {
  console.log(`Skipping Docker latest for v${RELEASE_VERSION}. It is no longer the current stable release.`);
} else {
  const image = "fevrax/datamorph";
  execFileSync("docker", [
    "buildx", "imagetools", "create", "--tag", `${image}:latest`, `${image}@${IMAGE_DIGEST}`,
  ], { stdio: "inherit" });
}
