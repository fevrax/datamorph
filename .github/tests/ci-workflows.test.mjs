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

test('desktop installers and upgrade checks are available outside regular PR runs', () => {
  const desktop = readWorkflow('desktop.yaml');
  assert.deepEqual(Object.keys(desktop.on).sort(), ['workflow_call', 'workflow_dispatch']);
  assert.equal(desktop.on.push, undefined);
  assert.ok(desktop.on.workflow_call);
  assert.ok('workflow_dispatch' in desktop.on);
  assert.equal(desktop.permissions.contents, 'read');
  assert.equal(desktop.concurrency['cancel-in-progress'], false);
  assert.equal(desktop.jobs['upgrade-smoke'].strategy.matrix.include.length, 3);
  const steps = desktop.jobs.package.steps;
  const test = steps.find((step) => step.name === 'Sign and verify isolated update');
  const production = steps.find((step) => step.name === 'Sign and verify release update');
  assert.equal(test.if, "inputs.version == ''");
  assert.ok(!JSON.stringify(test).includes('secrets.'));
  assert.equal(production.if, "inputs.version != ''");
  assert.match(production.env.TAURI_SIGNING_PRIVATE_KEY, /secrets\.TAURI_SIGNING_PRIVATE_KEY/);
});

test('Client builds and checks desktop frontend without packaging native installers', () => {
  const client = readWorkflow('client.yaml');
  assert.ok(client.on.pull_request.paths.includes('apps/desktop/**'));
  const commands = client.jobs.client.steps.map((step) => step.run ?? '').join('\n');
  assert.match(commands, /pnpm -r build/);
  assert.match(commands, /desktopBuild\.mjs build/);
  assert.match(commands, /pnpm build:utools/);
  assert.match(commands, /test -s apps\/client\/dist-desktop\/index\.html/);
  assert.doesNotMatch(commands, /tauri build|package:mac/);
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
