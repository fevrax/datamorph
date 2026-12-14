import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { createReadStream, mkdtempSync, readFileSync, writeFileSync, rmSync, chmodSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { assetName, updateTargets } from "./desktopArtifacts.mjs";

const target = process.argv[2];
if (!Object.hasOwn(updateTargets, target)) throw new Error("Expected the native Rust target");
const windows = process.platform === "win32";
const mac = process.platform === "darwin";
const [platform, extension] = updateTargets[target];
const from = "92.0.0";
const to = "92.0.1";
const scratch = mkdtempSync(join(realpathSync(tmpdir()), "datamorph-updater-smoke-"));
const privateKey = join(scratch, "smoke.key");
const configPath = "apps/desktop/src-tauri/tauri.conf.json";
const mainPath = "apps/client/src/main.tsx";
const clientPath = "apps/client/src/platform/updaterSmokeClient.ts";
const oldConfig = readFileSync(configPath);
const oldMain = readFileSync(mainPath, "utf8");
const cli = fileURLToPath(import.meta.resolve("@tauri-apps/cli/tauri.js"));
const asset = assetName(to, target, extension);
const assetPath = join(scratch, asset);
const checkout = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
let scenario;
let signature;
let slowChecks = 0;
let receiveResult;
const observedResult = new Promise((resolve) => { receiveResult = resolve; });
const server = createServer(async (request, response) => {
  response.setHeader("Access-Control-Allow-Origin", "*");
  if (request.method === "POST") {
    let text = "";
    for await (const chunk of request) text += chunk;
    if (request.url === "/scenario") scenario = text;
    else if (request.url === "/phase") console.log(text);
    else if (request.url === "/result") receiveResult(text);
    else { response.writeHead(404).end(); return; }
    response.end("ok");
    return;
  }
  if (request.url === "/latest.json") {
    console.log(`Checking test scenario: ${scenario}`);
    if (scenario === "missing") { response.writeHead(404).end(); return; }
    if (scenario === "slow") slowChecks++;
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({
      version: scenario === "downgrade" ? "91.0.0" : scenario === "prerelease" ? "93.0.0-beta.1" : to,
      notes: "Isolated signed updater smoke test",
      platforms: {
        [scenario === "wrong-platform" ? "darwin-other" : platform]: {
          signature, url: `http://127.0.0.1:${server.address().port}/${asset}`,
        },
      },
    }));
  } else if (request.url === `/${asset}`) {
    if (scenario === "slow") {
      response.setHeader("Content-Length", statSync(assetPath).size);
      response.write(Buffer.alloc(64 * 1024, "x"));
      return;
    }
    if (scenario === "tampered") {
      response.end("this is not the signed installer");
      return;
    }
    response.setHeader("Content-Length", statSync(assetPath).size);
    createReadStream(assetPath).pipe(response);
  } else {
    response.writeHead(404).end();
  }
});

function node(args, env = process.env, cwd = process.cwd()) {
  execFileSync(process.execPath, args, { cwd, env, stdio: "inherit" });
}

function build(version, port) {
  writeFileSync(configPath, oldConfig);
  const env = {
    ...process.env,
    CARGO_TARGET_DIR: resolve("apps/desktop/src-tauri/target"),
    DESKTOP_UPDATER_TEST_PORT: String(port),
    DESKTOP_UPDATER_PUBLIC_KEY: readFileSync(`${privateKey}.pub`, "utf8").trim(),
    DESKTOP_ASSETS_DIR: scratch,
    APP_VERSION: version,
    APP_COMMIT_SHA: checkout,
    APPIMAGE_EXTRACT_AND_RUN: "1",
    RELEASE_SIGNING: "false",
  };
  node(["scripts/desktop/desktopArtifacts.mjs", "configure"], env);
  if (mac) node(["scripts/desktop/packageMac.mjs", target], env);
  else node([cli, "build", "--debug", "--target", target, "--bundles", windows ? "nsis" : "appimage"], env, resolve("apps/desktop"));
  node(["scripts/desktop/desktopArtifacts.mjs", "stage", target], env);
}

let app;
let timer;
let fixtureCreated = false;
try {
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const { port } = server.address();
  const fixture = readFileSync("scripts/desktop/updaterSmokeClient.ts", "utf8")
    .replace("__TEST_PORT__", port).replace("__TEST_TAB__", `updater-smoke-${port}.json`)
    .replace("__TEST_ARCH__", target.split("-")[0]);
  writeFileSync(clientPath, fixture, { flag: "wx" });
  fixtureCreated = true;
  writeFileSync(mainPath, `import { runUpdaterSmoke } from "@/platform/updaterSmokeClient";\n${oldMain.replace("void startApp().catch(", "void startApp().then(runUpdaterSmoke).catch(")}`);
  execFileSync(process.execPath, [cli, "signer", "generate", "--ci", "--password", "", "--write-keys", privateKey], { stdio: "pipe" });
  build(to, port);
  execFileSync(process.execPath, [cli, "signer", "sign", "--password", "", "--private-key-path", privateKey, "--app-version", to, assetPath], { stdio: "pipe" });
  signature = readFileSync(`${assetPath}.sig`, "utf8").trim();
  build(from, port);
  const initial = join(scratch, assetName(from, target, extension));
  let executable = initial;
  if (mac) {
    const mount = mkdtempSync(join(scratch, "dmg-"));
    execFileSync("hdiutil", ["attach", join(scratch, assetName(from, target, "dmg")), "-readonly", "-nobrowse", "-mountpoint", mount]);
    try {
      execFileSync("ditto", [join(mount, "Datamorph Updater Test.app"), join(scratch, "Datamorph Updater Test.app")]);
    } finally {
      execFileSync("hdiutil", ["detach", mount]);
    }
    executable = join(scratch, "Datamorph Updater Test.app", "Contents", "MacOS", "datamorph");
  } else if (windows) {
    const installation = join(scratch, "installed");
    execFileSync(initial, ["/S", `/D=${installation}`], { windowsVerbatimArguments: true, timeout: 120_000 });
    executable = join(installation, "datamorph.exe");
  } else {
    chmodSync(executable, 0o755);
  }
  app = spawn(executable, [], {
    env: { ...process.env, APPIMAGE_EXTRACT_AND_RUN: "1", WEBKIT_DISABLE_COMPOSITING_MODE: "1" },
    stdio: "inherit",
  });
  const result = await Promise.race([
    observedResult,
    new Promise((resolve) => { timer = setTimeout(() => resolve("FAIL: restart did not report within 180 seconds"), 180_000); }),
    new Promise((resolve) => { app.once("error", (error) => resolve(`FAIL: ${error}`)); }),
  ]);
  console.log(result);
  if (!result.startsWith("PASS:") || slowChecks !== 1) {
    throw new Error(`Desktop upgrade failed (${slowChecks} requests for the shared check)`);
  }
} finally {
  clearTimeout(timer);
  app?.kill();
  server.closeAllConnections();
  server.close();
  writeFileSync(mainPath, oldMain);
  writeFileSync(configPath, oldConfig);
  if (fixtureCreated) rmSync(clientPath, { force: true });
  // The restarted GUI may still be releasing its executable on Windows.
  rmSync(scratch, { force: true, recursive: true, maxRetries: 8, retryDelay: 250 });
}
