// Offline checks for GitHub Actions CI workflow triggers, paths, concurrency, and gating.
// Run: node --test .github/tests/ci-workflows.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import yaml from 'js-yaml';

const root = fileURLToPath(new URL('../../', import.meta.url));
const workflowDir = new URL('../workflows/', import.meta.url);
const readWorkflow = (name) => yaml.load(readFileSync(new URL(name, workflowDir), 'utf8'));

test('all workflow YAML files parse cleanly and Share E2E workflow is removed', () => {
  const files = readdirSync(workflowDir).filter((name) => /\.ya?ml$/.test(name)).sort();
  assert.ok(!existsSync(`${root}.github/workflows/e2e.yaml`));
  assert.deepEqual(files, [
    'client.yaml',
    'contract.yaml',
    'desktop-pr.yaml',
    'desktop-target.yaml',
    'desktop.yaml',
    'docker.yaml',
    'release.yaml',
    'server.yaml',
  ]);
  for (const file of files) {
    const parsed = readWorkflow(file);
    assert.equal(typeof parsed, 'object', `${file} should parse as an object`);
    assert.ok(parsed.jobs && Object.keys(parsed.jobs).length > 0, `${file} should define jobs`);
  }
});

test('desktop PRs build exactly two release targets, without scheduling upgrade/restore or passing release secrets', () => {
  const pr = readWorkflow('desktop-pr.yaml');
  const full = readWorkflow('desktop.yaml');
  const target = readWorkflow('desktop-target.yaml');
  assert.deepEqual(Object.keys(pr.on), ['pull_request']);
  assert.deepEqual(pr.on.pull_request.branches, ['main']);
  assert.deepEqual(Object.keys(pr.jobs), ['package']);
  assert.deepEqual(pr.jobs.package.strategy.matrix.include, [
    { runner: 'macos-15-intel', target: 'aarch64-apple-darwin' },
    { runner: 'windows-2022', target: 'x86_64-pc-windows-msvc' },
  ]);
  for (const row of pr.jobs.package.strategy.matrix.include) {
    assert.deepEqual(full.jobs.package.strategy.matrix.include.find((x) => x.target === row.target), row);
  }
  for (const workflow of [pr, full]) {
    assert.equal(workflow.jobs.package.uses, './.github/workflows/desktop-target.yaml');
    assert.equal(workflow.jobs.package.with.runner, '${{ matrix.runner }}');
    assert.equal(workflow.jobs.package.with.target, '${{ matrix.target }}');
    assert.equal(workflow.permissions.contents, 'read');
  }
  assert.equal(pr.jobs.package.secrets, undefined);
  assert.equal(pr.jobs.package.with.version, undefined);
  assert.equal(pr.concurrency['cancel-in-progress'], true);
  assert.match(pr.concurrency.group, /pull_request.number/);
  for (const path of ['apps/desktop/**', 'apps/client/**', 'packages/**', 'package.json',
    'pnpm-lock.yaml', 'pnpm-workspace.yaml', '.npmrc', 'scripts/desktop/**',
    '.github/workflows/desktop-target.yaml', '.github/workflows/desktop-pr.yaml']) {
    assert.ok(pr.on.pull_request.paths.includes(path), path);
  }
  assert.deepEqual(Object.keys(target.on), ['workflow_call']);
  assert.equal(target.permissions.contents, 'read');
  assert.equal(target.jobs.build['runs-on'], '${{ inputs.runner }}');
  assert.equal(target.jobs.build.env.DESKTOP_TARGET, '${{ inputs.target }}');
  assert.equal(target.on.workflow_call.secrets.TAURI_SIGNING_PRIVATE_KEY.required, false);
  const steps = target.jobs.build.steps;
  const isolated = steps.find((step) => step.name === 'Sign and verify isolated update');
  assert.equal(isolated.if, "inputs.version == ''");
  assert.ok(!JSON.stringify(isolated).includes('secrets.'));
  const production = steps.find((step) => step.name === 'Sign and verify release update');
  assert.equal(production.if, "inputs.version != ''");
  assert.match(production.env.TAURI_SIGNING_PRIVATE_KEY, /secrets\.TAURI_SIGNING_PRIVATE_KEY/);
});

test('Client builds web and uTools while native packaging builds the desktop frontend', () => {
  const clientSteps = readWorkflow('client.yaml').jobs.client.steps;
  const clientCommands = clientSteps.map((step) => step.run ?? '').join('\n');
  assert.match(clientCommands, /pnpm -r build/);
  assert.match(clientCommands, /pnpm build:utools/);
  assert.match(clientCommands, /dist\/manifest\.webmanifest/);
  assert.match(clientCommands, /cmp apps\/client\/dist-utools\/plugin\.json/);
  assert.doesNotMatch(clientCommands, /desktopBuild\.mjs|build:desktop|dist-desktop/);

  const desktopConfig = JSON.parse(readFileSync(`${root}apps/desktop/src-tauri/tauri.conf.json`, 'utf8'));
  assert.equal(desktopConfig.build.beforeBuildCommand, 'pnpm build:desktop');
  assert.equal(readWorkflow('desktop-pr.yaml').jobs.package.uses, './.github/workflows/desktop-target.yaml');
});

test('full desktop validation remains available manually, with native upgrade/restore checks', () => {
  const full = readWorkflow('desktop.yaml');
  assert.deepEqual(Object.keys(full.on).sort(), ['workflow_call', 'workflow_dispatch']);
  assert.equal(full.jobs['upgrade-smoke'].if, "inputs.version == ''");
  assert.deepEqual(full.jobs['upgrade-smoke'].strategy.matrix.include.map((row) => row.target).sort(), [
    'x86_64-apple-darwin', 'x86_64-pc-windows-msvc', 'x86_64-unknown-linux-gnu',
  ]);
  assert.equal(full.jobs.package.with.version, '${{ inputs.version }}');
  assert.equal(full.jobs.package.with.sha, '${{ inputs.sha || github.sha }}');
  assert.equal(full.jobs.package.secrets.TAURI_SIGNING_PRIVATE_KEY, '${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}');
});

test('CI workflows avoid feature-branch push double runs and enforce paths, concurrency, and read permissions', () => {
  const client = readWorkflow('client.yaml');
  const server = readWorkflow('server.yaml');
  const contract = readWorkflow('contract.yaml');

  for (const [name, workflow] of [['client', client], ['server', server], ['contract', contract]]) {
    assert.equal(workflow.permissions?.contents, 'read', `${name}: minimal contents:read permission`);
    assert.ok(workflow.concurrency?.group, `${name}: concurrency group required`);
    assert.equal(
      workflow.concurrency?.['cancel-in-progress'],
      "${{ github.ref != 'refs/heads/main' }}",
      `${name}: cancel stale PR runs without cancelling main`,
    );
    assert.deepEqual(workflow.on.pull_request?.branches, ['main'], `${name}: PR target main`);
    assert.ok(
      Array.isArray(workflow.on.pull_request?.paths) && workflow.on.pull_request.paths.length > 0,
      `${name}: PR paths filter required`,
    );
  }

  // Client & Server only run push on main with matching path filters (never on feature branches).
  for (const [name, workflow] of [['client', client], ['server', server]]) {
    assert.deepEqual(workflow.on.push?.branches, ['main'], `${name}: push restricted to main`);
    assert.deepEqual(
      workflow.on.push?.paths,
      workflow.on.pull_request?.paths,
      `${name}: push and PR paths stay aligned`,
    );
  }

  // Client covers workflow regression tests whenever workflow files change.
  assert.ok(client.on.pull_request.paths.includes('.github/tests/**'));
  assert.ok(client.on.pull_request.paths.includes('.github/workflows/**'));

  // Contract runs only on pull_request (avoiding main-vs-main self-diff on push).
  assert.equal(contract.on.push, undefined);
  assert.ok(contract.on.pull_request.paths.includes('proto/**'));
  assert.ok(contract.on.pull_request.paths.includes('buf.yaml'));
  assert.ok(contract.on.pull_request.paths.includes('buf.gen.yaml'));
});

test('server workflow keeps full container tests and govulncheck active on PRs', () => {
  const server = readWorkflow('server.yaml');
  assert.ok('workflow_dispatch' in server.on);
  const steps = server.jobs.server.steps;

  const testStep = steps.find((step) => step.run?.includes('go test -race'));
  assert.ok(testStep, 'server workflow must run go test -race');
  assert.equal(testStep.env?.DATAMORPH_TEST_CONTAINERS, '1');
  assert.equal(testStep.if, undefined, 'container tests must remain enabled on PRs');

  const vulnStep = steps.find((step) => step.run?.includes('govulncheck'));
  assert.ok(vulnStep, 'server workflow must run govulncheck');
  assert.equal(vulnStep.if, undefined, 'govulncheck must remain enabled on PRs');
});

test('release plan job computes next version before gating tests and client build', () => {
  const release = readWorkflow('release.yaml');
  const steps = release.jobs.plan.steps;

  const planIndex = steps.findIndex((step) => step.id === 'plan');
  const testIndex = steps.findIndex((step) => step.run === 'pnpm test:regressions');
  const buildIndex = steps.findIndex((step) => step.run === 'pnpm build');

  assert.ok(planIndex >= 0, 'plan step must exist');
  assert.ok(testIndex > planIndex, 'test:regressions must run after release planning');
  assert.ok(buildIndex > planIndex, 'pnpm build must run after release planning');
  assert.equal(steps[testIndex].if, "steps.plan.outputs.version != ''");
  assert.equal(steps[buildIndex].if, "steps.plan.outputs.version != ''");
});
