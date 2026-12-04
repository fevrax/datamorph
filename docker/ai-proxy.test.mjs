import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

function withConfig(run) {
  const directory = mkdtempSync(join(tmpdir(), "datamorph-proxy-"));
  const path = join(directory, "ai-proxy.conf");
  const env = {
    PATH: process.env.PATH,
    AI_PROXY_CONFIG_PATH: path,
    OPENAI_BASE_URL: "https://example.com/v1",
  };
  try {
    run(path, env);
  } finally {
    rmSync(directory, { recursive: true });
  }
}

const script = new URL("./40-ai-proxy.sh", import.meta.url).pathname;

test("unconfigured site fails closed and replaces an old key on restart", () => {
  withConfig((path, env) => {
    execFileSync("sh", [script], {
      env: { ...env, OPENAI_API_KEY: "test-only-key" },
    });
    execFileSync("sh", [script], { env: { ...env, OPENAI_MODELS: "gpt-4o" } });
    const config = readFileSync(path, "utf8");
    assert.match(config, /return 503/);
    assert.doesNotMatch(config, /test-only-key|proxy_pass|gpt-4o/);
  });
});

test("only responses, chat and models are proxied with server credentials and limits", () => {
  withConfig((path, env) => {
    execFileSync("sh", [script], {
      env: {
        ...env,
        OPENAI_API_KEY: "test-only-key",
        OPENAI_BASE_URL: "https://example.com/v2/",
        OPENAI_MODELS: " , \t, ",
      },
    });
    const config = readFileSync(path, "utf8");
    assert.equal((config.match(/proxy_pass /g) || []).length, 3);
    assert.match(config, /location = \/api\/ai\/v1\/responses \{/);
    assert.match(config, /https:\/\/example\.com\/v2\/responses;/);
    assert.match(config, /https:\/\/example\.com\/v2\/chat\/completions;/);
    assert.match(config, /https:\/\/example\.com\/v2\/models;/);
    assert.match(
      config,
      /proxy_set_header Authorization "Bearer test-only-key";/,
    );
    assert.match(config, /limit_req zone=ai_requests burst=3 nodelay;/);
    assert.match(config, /limit_conn ai_connections 2/);
    assert.match(config, /client_max_body_size 1m;/);
    assert.match(config, /proxy_ssl_verify on/);
    assert.match(config, /proxy_ssl_verify_depth 5/);
    assert.match(config, /proxy_buffering off/);
    assert.match(config, /proxy_ignore_client_abort off/);
    assert.match(config, /\$request_method != POST/);
    assert.match(config, /\$request_method != GET/);
    assert.match(config, /return 503/);
    assert.equal(statSync(path).mode & 0o777, 0o600);
  });
});

test("configured models replace only the model-list proxy", () => {
  withConfig((path, env) => {
    execFileSync("sh", [script], {
      env: {
        ...env,
        OPENAI_API_KEY: "test-only-key",
        OPENAI_MODELS: " gpt-4o-mini, org/model:v2@fp+4 ,gpt-4o-mini, ",
      },
    });
    const config = readFileSync(path, "utf8");
    const modelsLocation = config.slice(
      config.indexOf("location = /api/ai/v1/models"),
    );
    assert.match(config, /proxy_pass https:\/\/example\.com\/v1\/responses;/);
    assert.match(
      config,
      /proxy_pass https:\/\/example\.com\/v1\/chat\/completions;/,
    );
    assert.doesNotMatch(modelsLocation, /proxy_pass|test-only-key/);
    assert.match(modelsLocation, /\$request_method != GET/);
    assert.match(modelsLocation, /\$http_sec_fetch_site = cross-site/);
    assert.match(modelsLocation, /default_type application\/json;/);
    assert.match(modelsLocation, /Cache-Control "no-store"/);
    assert.deepEqual(
      JSON.parse(modelsLocation.match(/return 200 '([^']+)';/)[1]),
      {
        object: "list",
        data: ["gpt-4o-mini", "org/model:v2@fp+4"].map((id) => ({
          id,
          object: "model",
          created: 0,
          owned_by: "site",
        })),
      },
    );
  });
});

test("invalid site AI configuration cannot inject nginx directives", () => {
  for (const invalid of [
    { OPENAI_API_KEY: 'key"; return 200; #' },
    { OPENAI_API_KEY: "key\nheader" },
    { OPENAI_BASE_URL: "https://example.com;/v1" },
    { OPENAI_BASE_URL: "https://$http_host/v1" },
    { OPENAI_BASE_URL: "https://example.com/v1;" },
    { OPENAI_BASE_URL: "http://example.com/v1" },
    { OPENAI_MODELS: "valid,model'; return 200; #" },
    { OPENAI_MODELS: "valid,$http_host" },
  ]) {
    withConfig((path, env) => {
      const result = spawnSync("sh", [script], {
        env: { ...env, OPENAI_API_KEY: "test-only-key", ...invalid },
      });
      assert.notEqual(result.status, 0);
      assert.doesNotMatch(readFileSync(path, "utf8"), /proxy_pass/);
    });
  }
});
