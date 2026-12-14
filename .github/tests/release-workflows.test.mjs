// Offline checks: semantic-release writes only to a temporary local Git remote.
// Run: node --test .github/tests/release-workflows.test.mjs
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { createHash } from 'node:crypto';
import { findTaggedDraft, finishDesktopRelease, shouldPublishLatest, sourceMarker, sourceTagCommit, verifyRemoteReleaseTag } from '../../scripts/desktop/desktopReleaseGitHub.mjs';
import test from 'node:test';
import yaml from 'js-yaml';
import { assetName, desktopAssetNames, updateTargets, validateDesktopAssets, verifyDesktopRelease, verifyDesktopTarget } from '../../scripts/desktop/desktopArtifacts.mjs';
import { prepare, verifyRelease } from '../../scripts/desktop/verifyDesktopRelease.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const release = yaml.load(read('.github/workflows/release.yaml'));
const docker = yaml.load(read('.github/workflows/docker.yaml'));
const require = createRequire(import.meta.resolve('semantic-release'));
const { cosmiconfig } = require('cosmiconfig');
const config = await cosmiconfig('release').search(root);
const analyzerEntry = config.config.plugins.find((plugin) =>
  (Array.isArray(plugin) ? plugin[0] : plugin) === '@semantic-release/commit-analyzer');
const { analyzeCommits } = await import(require.resolve('@semantic-release/commit-analyzer'));
const analyzerOptions = Array.isArray(analyzerEntry) ? analyzerEntry[1] : {};

const cases = [
  ['scoped feature', ['feat(editor): add view'], 'minor'],
  ['scoped fix', ['fix(parser): handle null'], 'patch'],
  ['breaking footer', ['chore: replace API\n\nBREAKING CHANGE: remove old API'], 'major'],
  ['feature before final docs commit', ['feat(editor): add view', 'docs: describe view'], 'minor'],
  ['no release', ['docs: clarify help', 'chore: tidy files'], null],
  ['release commit', ['chore(release): 1.2.3 [skip ci]'], null],
  ['shell metacharacters remain data', ['fix(parser): handle "quotes" $(exit 99) `exit 99`'], 'patch'],
  // The effective Angular preset does not interpret a bare ! as a breaking change.
  ['bare bang follows existing config', ['feat(api)!: replace API'], null],
];
for (const [name, messages, expected] of cases) {
  test(`effective analyzer: ${name}`, async () => {
    assert.equal(await analyzeCommits(analyzerOptions, {
      cwd: root,
      commits: messages.map((message, index) => ({ message, hash: String(index) })),
      logger: { log() {} },
    }), expected);
  });
}

test('config discovery uses the single .releaserc.json', () => {
  assert.equal(config.filepath, `${root}.releaserc.json`);
});

const desktop = yaml.load(read('.github/workflows/desktop.yaml'));

test('desktop matrix stages all seven installers, both macOS archives and five updater signatures', () => {
  const targets = desktop.jobs.package.strategy.matrix.include.map(({ target }) => target);
  assert.equal(new Set(targets).size, 5);
  const version = '1.2.3';
  const names = targets.flatMap((target) => desktopAssetNames(version, target)).sort();
  assert.equal(names.length, 14);
  const directory = mkdtempSync(join(tmpdir(), 'datamorph-assets-'));
  try {
    assert.throws(() => validateDesktopAssets(directory, version), /Missing or empty/);
    for (const name of names) writeFileSync(join(directory, name), 'installer');
    assert.deepEqual(validateDesktopAssets(directory, version), names);
    writeFileSync(join(directory, names[0]), '');
    assert.throws(() => validateDesktopAssets(directory, version), /Missing or empty/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  assert.deepEqual(release.jobs.release.needs, ['plan', 'desktop']);
  assert.equal(release.jobs.desktop.uses, './.github/workflows/desktop.yaml');
  assert.equal(release.jobs.desktop.if, "needs.plan.outputs.version != ''");
  assert.deepEqual(release.jobs.desktop.with, {
    version: '${{ needs.plan.outputs.version }}',
    sha: '${{ needs.plan.outputs.sha }}',
  });
  assert.equal(desktop.permissions.contents, 'read');
  assert.deepEqual(desktop.on.pull_request.branches, ['main']);
  assert.ok(desktop.on.workflow_call);
  assert.ok('workflow_dispatch' in desktop.on);
  assert.equal(desktop.concurrency['cancel-in-progress'], "${{ github.event_name == 'pull_request' }}");
});

test('signed assets bind the exact version, target, digest and source before publication', () => {
  const directory = mkdtempSync(join(tmpdir(), 'datamorph-signing-'));
  const version = '1.2.3';
  const sha = 'a'.repeat(40);
  const cli = fileURLToPath(import.meta.resolve('@tauri-apps/cli/tauri.js'));
  const key = join(directory, 'test.key');
  const signer = (...args) => execFileSync(process.execPath, [cli, 'signer', ...args], { stdio: 'pipe' });
  try {
    signer('generate', '--ci', '--password', '', '--write-keys', key);
    const publicKey = readFileSync(`${key}.pub`, 'utf8').trim();
    for (const [target, [, extension]] of Object.entries(updateTargets)) {
      const name = assetName(version, target, extension);
      for (const installer of desktopAssetNames(version, target).filter((file) => !file.endsWith('.sig'))) {
        writeFileSync(join(directory, installer), `test asset ${installer}`);
      }
      signer('sign', '--password', '', '--private-key-path', key, '--app-version', version, join(directory, name));
      const { receipt } = verifyDesktopTarget(directory, version, sha, target, publicKey);
      writeFileSync(join(directory, `receipt-${target}.json`), JSON.stringify(receipt));
    }
    const { names, platforms } = verifyDesktopRelease(directory, version, sha, publicKey);
    assert.equal(names.length, 14);
    assert.equal(Object.keys(platforms).length, 5);
    assert.match(platforms['linux-x86_64-appimage'].url, /\/v1\.2\.3\/Datamorph_1\.2\.3_x86_64-unknown-linux-gnu\.AppImage$/);
    assert.throws(() => verifyDesktopRelease(directory, version, 'b'.repeat(40), publicKey), /source/);
    assert.throws(() => verifyDesktopRelease(directory, version, sha, ''), /public key/);
    const intel = join(directory, assetName(version, 'x86_64-apple-darwin', 'app.tar.gz'));
    const arm = join(directory, assetName(version, 'aarch64-apple-darwin', 'app.tar.gz'));
    const signature = readFileSync(`${intel}.sig`);
    writeFileSync(`${intel}.sig`, readFileSync(`${arm}.sig`));
    assert.throws(() => verifyDesktopRelease(directory, version, sha, publicKey), /Invalid updater signature/);
    writeFileSync(`${intel}.sig`, signature);
    writeFileSync(intel, 'tampered asset');
    assert.throws(() => verifyDesktopRelease(directory, version, sha, publicKey), /Invalid updater signature/);
    rmSync(`${intel}.sig`);
    assert.throws(() => verifyDesktopRelease(directory, version, sha, publicKey), /Missing or empty/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('a changed version or source SHA aborts before semantic-release writes a tag', () => {
  const env = { RELEASE_VERSION: '1.2.3', RELEASE_SHA: 'a'.repeat(40) };
  const nextRelease = { version: env.RELEASE_VERSION, gitHead: env.RELEASE_SHA };
  assert.doesNotThrow(() => verifyRelease({}, { env, nextRelease }));
  for (const change of [{ version: '1.2.4' }, { gitHead: 'b'.repeat(40) }]) {
    assert.throws(() => verifyRelease({}, { env, nextRelease: { ...nextRelease, ...change } }), /plan changed/);
  }
});

test('semantic-release tags the changelog commit and recovery plans from the original source', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'datamorph-release-source-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const cwd = join(directory, 'checkout');
  const remote = join(directory, 'origin.git');
  const bin = join(directory, 'bin');
  mkdirSync(cwd);
  mkdirSync(bin);
  const env = {
    PATH: `${bin}:${process.env.PATH}`,
    GIT_CONFIG_GLOBAL: join(directory, 'gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
  };
  const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: 'pipe' }).trim();

  git('init', '--bare', '--initial-branch=main', remote);
  git('init', '--initial-branch=main');
  git('config', 'user.name', 'Release Test');
  git('config', 'user.email', 'release@example.test');
  git('remote', 'add', 'origin', remote);
  git('commit', '--allow-empty', '-m', 'chore: initialize');
  git('tag', 'v2.19.0');
  git('commit', '--allow-empty', '-m', 'feat(desktop): update signed installers');
  git('push', '--tags', 'origin', 'main');
  const sha = git('rev-parse', 'HEAD');
  const tag = 'v2.20.0';
  const plugins = config.config.plugins
    .filter((plugin) => plugin !== '@semantic-release/github')
    .map((plugin) => Array.isArray(plugin) ? [require.resolve(plugin[0]), plugin[1]] : require.resolve(plugin));
  const options = {
    ...config.config, ci: false, repositoryUrl: pathToFileURL(remote).href, plugins,
  };
  const published = spawnSync(process.execPath, [
    '--input-type=module', '--eval', `
      import semanticRelease from ${JSON.stringify(import.meta.resolve('semantic-release'))};
      const release = await semanticRelease(JSON.parse(process.argv[1]));
      if (release?.nextRelease?.gitTag !== process.argv[2]) process.exitCode = 1;
    `, JSON.stringify(options), tag,
  ], { cwd, env, encoding: 'utf8' });
  assert.equal(published.status, 0, `${published.stdout}\n${published.stderr}`);
  const tagged = git('rev-parse', `refs/tags/${tag}`);
  assert.notEqual(tagged, sha);
  assert.equal(git('rev-parse', `${tagged}^`), sha);
  assert.equal(git('diff-tree', '--no-commit-id', '--name-only', '-r', sha, tagged), 'CHANGELOG.md');
  assert.equal(git('ls-remote', 'origin', `refs/tags/${tag}`), `${tagged}\trefs/tags/${tag}`);
  const expectedCommit = sourceTagCommit(tag, sha, cwd);
  assert.equal(expectedCommit, tagged);

  const draft = {
    id: 42, tag_name: tag, draft: true, prerelease: false, assets: [],
    body: `${sourceMarker(sha)}\n\nRelease notes`, target_commitish: sha,
  };

  await t.test('release mutations require the same remotely resolved commit', async () => {
    const asset = join(directory, 'SHA256SUMS');
    writeFileSync(asset, 'release evidence');
    const contents = readFileSync(asset);
    const remoteTag = (revision) => git('push', '--force', 'origin', `${revision}:refs/tags/${tag}`);
    const release = { ...draft };
    let assets = [];
    let uploads = 0;
    const api = {
      assets: () => assets,
      verifyTag: (tag, commit) => {
        assert.equal(sourceTagCommit(tag, sha, cwd), expectedCommit);
        verifyRemoteReleaseTag(tag, commit, cwd);
      },
      upload: () => {
        uploads++;
        assets = [{
          name: basename(asset), state: 'uploaded', size: contents.length,
          digest: `sha256:${createHash('sha256').update(contents).digest('hex')}`,
        }];
      },
      publish: () => { release.draft = false; },
    };
    const finish = () => finishDesktopRelease(api, release, [asset], expectedCommit);
    await finish();
    assert.equal(uploads, 1);
    assert.equal(release.draft, false);

    release.draft = true;
    assets = [];
    remoteTag(sha);
    await assert.rejects(finish(), /Remote tag v2\.20\.0 resolves to/);
    assert.equal(uploads, 1);
    assert.equal(release.draft, true);

    remoteTag(tagged);
    const upload = api.upload;
    api.upload = () => {
      upload();
      remoteTag(sha);
    };
    await assert.rejects(finish(), /Remote tag v2\.20\.0 resolves to/);
    assert.equal(uploads, 2);
    assert.equal(assets.length, 1);
    assert.equal(release.draft, true);

    git('tag', '-a', 'annotated-release', tagged, '-m', 'Annotated release');
    remoteTag('refs/tags/annotated-release');
    await finish();
    assert.equal(uploads, 2);
    assert.equal(release.draft, false);
  });

  git('commit', '--allow-empty', '-m', 'ci(release): fix desktop publication');
  assert.notEqual(git('rev-parse', 'HEAD'), tagged);
  writeFileSync(join(bin, 'gh'), '#!/usr/bin/env node\nprocess.stdout.write(process.env.TEST_RELEASES);\n', { mode: 0o755 });
  const outputFile = join(directory, 'output');
  const script = fileURLToPath(new URL('../../scripts/desktop/releaseDesktop.mjs', import.meta.url));
  const plan = (draft) => {
    writeFileSync(outputFile, '');
    return spawnSync(process.execPath, [script, 'plan'], {
      cwd,
      env: {
        ...env,
        RELEASE_RESUME: 'true',
        RELEASE_VERSION: '2.20.0',
        RELEASE_SHA: sha,
        TEST_RELEASES: JSON.stringify([[draft]]),
        GITHUB_OUTPUT: outputFile,
      },
      encoding: 'utf8',
    });
  };
  const recovered = plan(draft);
  assert.equal(recovered.status, 0, recovered.stderr);
  assert.equal(readFileSync(outputFile, 'utf8'), `version=2.20.0\nsha=${sha}\n`);
  for (const change of [
    { draft: false }, { prerelease: true }, { target_commitish: tagged }, { body: sourceMarker(tagged) },
  ]) {
    const rejected = plan({ ...draft, ...change });
    assert.equal(rejected.status, 1, rejected.stderr);
    assert.match(rejected.stderr, /No tagged draft/);
    assert.equal(readFileSync(outputFile, 'utf8'), '');
  }

  git('tag', 'v2.20.1', sha);
  assert.equal(sourceTagCommit('v2.20.1', sha, cwd), sha);
  git('checkout', '--detach', sha);
  writeFileSync(join(cwd, 'app.js'), 'Unrelated source change');
  git('add', 'app.js');
  git('commit', '-m', 'chore(release): 2.20.0 [skip ci]');
  git('tag', '--force', tag);
  assert.equal(sourceTagCommit(tag, sha, cwd), undefined);
  assert.match(plan(draft).stderr, /No tagged draft/);
  git('checkout', '--detach', sha);
  git('cherry-pick', '--no-commit', tagged);
  git('commit', '-m', 'docs: update the changelog');
  git('tag', '--force', tag);
  assert.equal(sourceTagCommit(tag, sha, cwd), undefined);
  git('tag', '--force', tag, tagged);
  assert.equal(sourceTagCommit(tag, git('rev-parse', 'HEAD'), cwd), undefined);
  const offMain = plan(draft);
  assert.equal(offMain.status, 1, offMain.stderr);
  assert.equal(readFileSync(outputFile, 'utf8'), '');
});

test('workflow wiring requires a successful release and checks out its SHA', () => {
  assert.deepEqual(Object.keys(docker.on), ['workflow_call']);
  assert.deepEqual(release.on.push.branches, ['main']);
  assert.equal(release.concurrency.group, "${{ github.ref == 'refs/heads/main' && 'release-main' || github.run_id }}");
  assert.equal(release.concurrency['cancel-in-progress'], false);
  assert.equal(docker.concurrency, undefined);
  const call = release.jobs.docker;
  assert.equal(call.needs, 'release');
  assert.equal(call.if, "needs.release.outputs.published == 'true'");
  assert.equal(call.uses, './.github/workflows/docker.yaml');
  for (const field of ['sha', 'version']) {
    assert.equal(call.with[field], `\${{ needs.release.outputs.${field} }}`);
    assert.equal(release.jobs.release.outputs[field], `\${{ steps.release.outputs.${field} }}`);
    assert.equal(docker.on.workflow_call.inputs[field].required, true);
  }
  assert.equal(call.with.latest, undefined);
  assert.equal(release.jobs.release.outputs.latest, undefined);
  assert.equal(docker.on.workflow_call.inputs.latest, undefined);
  const steps = docker.jobs.push_to_registry.steps;
  const [source, tooling] = steps.filter((s) => s.uses?.startsWith('actions/checkout@'));
  assert.equal(source.with.ref, '${{ inputs.sha }}');
  assert.equal(tooling.with.ref, '${{ github.sha }}');
  const meta = steps.find((s) => s.id === 'meta');
  assert.equal(meta.with.tags, 'type=raw,value=${{ inputs.version }}');
  assert.equal(meta.with.flavor, 'latest=false');
  const push = steps.find((s) => s.uses?.startsWith('docker/build-push-action@'));
  assert.equal(push.with.tags, '${{ steps.meta.outputs.tags }}');
  assert.equal(push.with.context, source.with.path);
  const promote = steps.find((s) => s.run === 'node scripts/desktop/publishDockerLatest.mjs');
  assert.ok(steps.indexOf(push) < steps.indexOf(promote));
  assert.equal(promote['working-directory'], tooling.with.path);
  assert.equal(promote.env.IMAGE_DIGEST, '${{ steps.push.outputs.digest }}');
  assert.doesNotMatch(read('.github/workflows/docker.yaml') + read('.github/workflows/release.yaml'),
    /head_commit|git log|npx semantic-release/);
  assert.ok(release.jobs.release.steps.some((s) => s.run === 'pnpm install --frozen-lockfile'));
});

test('manual recovery runs on main and keeps the workflow and build revisions distinct', () => {
  assert.equal(release.jobs.plan.if, "github.ref == 'refs/heads/main'");
  assert.deepEqual(Object.keys(release.on.workflow_dispatch.inputs), ['version', 'source_sha']);
  for (const input of Object.values(release.on.workflow_dispatch.inputs)) {
    assert.equal(input.type, 'string');
    assert.equal(input.required, true);
  }
  const plan = release.jobs.plan.steps.find((step) => step.id === 'plan');
  const publish = release.jobs.release.steps.find((step) => step.id === 'release');
  assert.equal(plan.env.RELEASE_VERSION, '${{ inputs.version }}');
  assert.equal(plan.env.RELEASE_SHA, '${{ inputs.source_sha }}');
  assert.equal(plan.env.RELEASE_RESUME, "${{ github.event_name == 'workflow_dispatch' }}");
  assert.equal(publish.env.RELEASE_RESUME, plan.env.RELEASE_RESUME);
  assert.equal(publish.env.RELEASE_VERSION, '${{ needs.plan.outputs.version }}');
  assert.equal(publish.env.RELEASE_SHA, '${{ needs.plan.outputs.sha }}');
  assert.equal(release.jobs.release.steps[0].with.ref,
    "${{ github.event_name == 'workflow_dispatch' && github.sha || needs.plan.outputs.sha }}");
});

test('publishing a tagged draft after a newer release preserves GitHub latest', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'datamorph-late-release-'));
  const asset = join(directory, 'SHA256SUMS');
  writeFileSync(asset, 'release evidence');
  const releases = [
    { id: 9, tag_name: 'v2.9.0', draft: true, prerelease: false },
    { id: 10, tag_name: 'v2.10.0', draft: true, prerelease: false },
    { id: 20, tag_name: 'v3.0.0-rc.1', draft: false, prerelease: true },
  ];
  let githubLatest;
  const api = {
    assets: async () => [{
      name: 'SHA256SUMS', state: 'uploaded', size: readFileSync(asset).length,
      digest: `sha256:${createHash('sha256').update(readFileSync(asset)).digest('hex')}`,
    }],
    verifyTag: () => {},
    upload: () => assert.fail('The valid uploaded asset should be reused'),
    publish: (id, latest) => {
      const release = releases.find((entry) => entry.id === id);
      release.draft = false;
      if (latest) githubLatest = release.tag_name;
    },
  };
  try {
    for (const release of [releases[1], releases[0], releases[0]]) {
      const version = release.tag_name.slice(1);
      const latest = shouldPublishLatest(releases, version);
      await finishDesktopRelease(api, release, [asset], 'a'.repeat(40), latest);
    }
    assert.equal(githubLatest, 'v2.10.0');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('a Docker-only rerun ignores its stale latest output after a newer stable release', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'datamorph-docker-latest-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const pushes = join(directory, 'pushes');
  writeFileSync(pushes, '');
  writeFileSync(join(directory, 'gh'), '#!/usr/bin/env node\nprocess.stdout.write(process.env.TEST_RELEASES);\n', { mode: 0o755 });
  writeFileSync(join(directory, 'docker'), `#!/usr/bin/env node
if (process.env.TEST_DOCKER_FAIL === 'true') process.exit(1);
require('node:fs').appendFileSync(process.env.TEST_PUSHES, JSON.stringify(process.argv.slice(2)) + '\\n');
`, { mode: 0o755 });
  const script = fileURLToPath(new URL('../../scripts/desktop/publishDockerLatest.mjs', import.meta.url));
  const oldJob = { version: '2.20.0', latest: 'true', digest: `sha256:${'a'.repeat(64)}` };
  const newJob = { version: '2.21.0', latest: 'true', digest: `sha256:${'b'.repeat(64)}` };
  const releases = [{ tag_name: 'v2.20.0', draft: false, prerelease: false }];
  const promote = (job, fail = false) => spawnSync(process.execPath, [script], {
    env: {
      ...process.env,
      PATH: `${directory}:${process.env.PATH}`,
      RELEASE_VERSION: job.version,
      RELEASE_LATEST: job.latest,
      IMAGE_DIGEST: job.digest,
      TEST_RELEASES: JSON.stringify([releases]),
      TEST_DOCKER_FAIL: String(fail),
      TEST_PUSHES: pushes,
    },
    encoding: 'utf8',
  });

  const failed = promote(oldJob, true);
  assert.equal(failed.status, 1, failed.stderr);
  assert.match(failed.stderr, /docker buildx imagetools create/);
  assert.equal(readFileSync(pushes, 'utf8'), '');
  releases.push(
    { tag_name: 'v2.21.0', draft: false, prerelease: false },
    { tag_name: 'v2.22.0', draft: true, prerelease: false },
    { tag_name: 'v2.23.0', draft: false, prerelease: true },
  );
  const newer = promote(newJob);
  assert.equal(newer.status, 0, newer.stderr);
  const retry = promote(oldJob);
  assert.equal(retry.status, 0, retry.stderr);
  assert.match(retry.stdout, /Skipping Docker latest for v2\.20\.0/);
  assert.deepEqual(JSON.parse(readFileSync(pushes, 'utf8')), [
    'buildx', 'imagetools', 'create', '--tag', 'fevrax/datamorph:latest', `fevrax/datamorph@${newJob.digest}`,
  ]);
});

test('lockfile dependency specifiers match package.json', () => {
  const { importers } = yaml.load(read('pnpm-lock.yaml'));
  for (const [directory, locked] of Object.entries(importers)) {
    const pkg = JSON.parse(read(`${directory}/package.json`));
    for (const group of ['dependencies', 'devDependencies']) {
      const dependencies = pkg[group] ?? {};
      assert.deepEqual(Object.keys(locked[group] ?? {}).sort(), Object.keys(dependencies).sort());
      for (const [name, specifier] of Object.entries(dependencies)) {
        assert.equal(locked[group][name].specifier, specifier, `${directory}: ${name}`);
      }
    }
  }
});

test('Docker frontend build receives the same version and final SHA as the image tag', () => {
  const steps = docker.jobs.push_to_registry.steps;
  const build = steps.find((s) => s.uses?.startsWith('docker/build-push-action@'));
  const info = steps.find((s) => s.id === 'build_info');
  assert.ok(steps.indexOf(info) < steps.indexOf(build));
  assert.deepEqual(build.with['build-args'].trim().split('\n'), [
    'APP_VERSION=${{ inputs.version }}',
    'APP_COMMIT_SHA=${{ inputs.sha }}',
    'APP_BUILD_TIME=${{ steps.build_info.outputs.built_at }}',
  ]);
  const temporary = mkdtempSync(join(tmpdir(), 'datamorph-build-info-'));
  try {
    const outputFile = join(temporary, 'output');
    execFileSync('bash', ['-c', info.run], {
      env: { ...process.env, GITHUB_OUTPUT: outputFile },
    });
    const output = readFileSync(outputFile, 'utf8');
    assert.match(output, /^built_at=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\n$/);
    assert.ok(Number.isFinite(Date.parse(output.trim().slice('built_at='.length))));
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
  const builder = read('deploy/Dockerfile').split(' AS server')[0];
  for (const name of ['APP_VERSION', 'APP_COMMIT_SHA', 'APP_BUILD_TIME']) {
    assert.ok(builder.includes(`ARG ${name}\n`));
    assert.ok(builder.includes(`${name}="$${name}"`));
  }
  assert.match(builder, /RUN APP_VERSION=.*pnpm build/);
  assert.match(read('apps/client/vite.config.ts'), /__APP_BUILD_INFO__: JSON.stringify\(readAppBuildInfo\(process.env, command\)\)/);
});

test('a failed asset upload resumes the same draft and only publishes a complete release', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'datamorph-upload-'));
  try {
    const paths = ['arm.dmg', 'intel.dmg', 'SHA256SUMS'].map((name) => join(directory, name));
    for (const path of paths) writeFileSync(path, path);
    const sha = 'a'.repeat(40);
    const draft = { id: 42, tag_name: 'v1.2.3', draft: true, body: sourceMarker(sha), target_commitish: sha };
    assert.equal(findTaggedDraft([draft], sha, () => false), undefined);
    const uploaded = new Map();
    const attempts = [];
    let fail = true;
    const api = {
      verifyTag: (tag, commit) => {
        assert.equal(tag, draft.tag_name);
        assert.equal(commit, sha);
      },
      assets: async (id) => {
        assert.equal(id, draft.id);
        return [...uploaded.values()];
      },
      upload: async (tag, path) => {
        assert.equal(tag, draft.tag_name);
        const name = basename(path);
        attempts.push(name);
        if (fail && name === 'intel.dmg') throw new Error('upload interrupted');
        uploaded.set(name, {
          name, size: readFileSync(path).length, state: 'uploaded',
          digest: `sha256:${createHash('sha256').update(readFileSync(path)).digest('hex')}`,
        });
      },
      publish: async (id) => {
        assert.equal(id, draft.id);
        assert.equal(uploaded.size, paths.length);
        draft.draft = false;
      },
    };
    await assert.rejects(finishDesktopRelease(api, draft, paths, sha), /upload interrupted/);
    assert.equal(draft.draft, true);
    fail = false;
    const resumed = findTaggedDraft([draft], sha, (tag) => tag === draft.tag_name);
    assert.equal(resumed, draft);
    await finishDesktopRelease(api, resumed, paths, sha);
    assert.equal(draft.draft, false);
    assert.equal(findTaggedDraft([draft], sha, () => true), undefined);
    assert.deepEqual(attempts, ['arm.dmg', 'intel.dmg', 'intel.dmg', 'SHA256SUMS']);
    await finishDesktopRelease(api, draft, paths, sha);
    assert.equal(attempts.length, 4);
    uploaded.get('SHA256SUMS').digest = 'sha256:corrupted';
    await assert.rejects(finishDesktopRelease(api, draft, paths, sha), /Incomplete release: SHA256SUMS/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});


test('a managed draft left before tagging resumes the same version after main advances', () => {
  const tag = 'v1.2.3';
  const oldSha = 'a'.repeat(40);
  const newSha = 'b'.repeat(40);
  let draft;
  let tagged = false;
  const api = {
    listReleases: () => draft ? [draft] : [],
    createDraft: (gitTag, sha, notes) => {
      draft = { id: 42, tag_name: gitTag, draft: true };
      api.updateDraft(42, sha, notes);
    },
    updateDraft: (id, sha, notes) => {
      assert.equal(id, 42);
      Object.assign(draft, { body: `${sourceMarker(sha)}\n\n${notes}`, target_commitish: sha });
    },
    remoteTagExists: (gitTag) => {
      assert.equal(gitTag, tag);
      return tagged;
    },
  };
  const prepareSource = (sha, notes) => prepare({}, {
    nextRelease: { gitTag: tag, notes }, env: { RELEASE_SHA: sha },
  }, api);

  prepareSource(oldSha, 'Old notes');
  assert.equal(findTaggedDraft([draft], newSha, api.remoteTagExists), undefined);
  prepareSource(newSha, 'New notes');
  assert.equal(draft.id, 42);
  assert.equal(draft.target_commitish, newSha);
  assert.equal(draft.body, `${sourceMarker(newSha)}\n\nNew notes`);
  tagged = true;
  assert.equal(findTaggedDraft([draft], newSha, api.remoteTagExists), draft);
  assert.throws(() => prepareSource(oldSha, 'Do not change tagged drafts'), /another publication/);
  assert.equal(draft.target_commitish, newSha);

  tagged = false;
  draft.body = 'Manually created draft';
  assert.throws(() => prepareSource(newSha, 'Do not change manual drafts'), /another publication/);
  draft.body = sourceMarker(oldSha);
  draft.draft = false;
  assert.throws(() => prepareSource(newSha, 'Do not change public releases'), /another publication/);
});
