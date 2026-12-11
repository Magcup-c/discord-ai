import test from "node:test";
import assert from "node:assert/strict";
import "../src/tools/index.js";
import { getToolDefinitions, executeTool } from "../src/core/tool-registry.js";
import { classifyGitHubApiError, isPrivateGitHubItem } from "../src/tools/github.js";
import { getGitHubAccessToken } from "../src/integrations/github-oauth.js";
import { encryptSecret, decryptSecret } from "../src/integrations/crypto.js";

const GITHUB_TOOLS = ["github_search_repos", "github_search_issues"];

// Dummy 32-byte key for tests only. Never a real secret.
const TEST_KEY = Buffer.from(new Uint8Array(32)).toString("base64");
const testEnv = { OAUTH_TOKEN_ENCRYPTION_KEY: TEST_KEY };

const unconnectedDb = {
  prepare: () => ({ bind: () => ({ first: async () => null }) })
};

function tokenDb(connection, onUpdate) {
  return {
    prepare: (sql) => ({
      bind: (...args) => ({
        first: async () => connection,
        run: async () => {
          if (String(sql).includes("UPDATE oauth_connections")) onUpdate?.({ sql, args });
          return {};
        }
      })
    })
  };
}

async function connectedDb() {
  const accessCiphertext = await encryptSecret("test-token", testEnv);
  return tokenDb({ access_token_ciphertext: accessCiphertext, refresh_token_ciphertext: null, expires_at: null });
}

test("all GitHub tools are registered", () => {
  const names = getToolDefinitions(GITHUB_TOOLS).map(item => item.function.name);
  assert.deepEqual(names.sort(), [...GITHUB_TOOLS].sort());
});

test("GitHub tool schemas reject empty queries", async () => {
  await assert.rejects(
    executeTool("github_search_repos", { query: "" }, { allowedTools: GITHUB_TOOLS }),
    /too short/
  );
});

test("GitHub tool schemas reject unknown arguments", async () => {
  await assert.rejects(
    executeTool("github_search_repos", { query: "muse", arbitraryUrl: "https://example.com" }, { allowedTools: GITHUB_TOOLS }),
    /not allowed/
  );
});

test("GitHub tools are blocked when not allowlisted", async () => {
  await assert.rejects(
    executeTool("github_search_repos", { query: "muse" }, { allowedTools: [] }),
    /permission denied/
  );
});

test("GitHub tool requires user context before contacting a connection", async () => {
  await assert.rejects(
    executeTool("github_search_repos", { query: "muse" }, { allowedTools: GITHUB_TOOLS }),
    /ユーザー情報/
  );
});

test("GitHub tool reports not-connected when no GitHub connection exists", async () => {
  await assert.rejects(
    executeTool("github_search_repos", { query: "muse" }, {
      allowedTools: GITHUB_TOOLS,
      userId: "123",
      env: { DB: unconnectedDb }
    }),
    /GitHubが接続されていません/
  );
});

test("isPrivateGitHubItem detects private repositories and issues", () => {
  assert.equal(isPrivateGitHubItem({ private: true }), true);
  assert.equal(isPrivateGitHubItem({ repository: { private: true } }), true);
  assert.equal(isPrivateGitHubItem({ private: false }), false);
  assert.equal(isPrivateGitHubItem({}), false);
  assert.equal(isPrivateGitHubItem(null), false);
});

test("GitHub repo search excludes private repositories by default", async () => {
  const db = await connectedDb();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    headers: new Headers(),
    json: async () => ({
      items: [
        { name: "public-repo", full_name: "octo/public-repo", description: "public", stargazers_count: 3, html_url: "https://github.com/octo/public-repo", private: false },
        { name: "private-repo", full_name: "octo/private-repo", description: "private", stargazers_count: 0, html_url: "https://github.com/octo/private-repo", private: true }
      ]
    })
  });
  try {
    const result = await executeTool("github_search_repos", { query: "repo" }, {
      allowedTools: GITHUB_TOOLS,
      userId: "123",
      env: { DB: db, ...testEnv }
    });
    assert.deepEqual(result.results.map((item) => item.full_name), ["octo/public-repo"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("GitHub issue search excludes issues in private repositories by default", async () => {
  const db = await connectedDb();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => ({
    ok: true,
    status: 200,
    headers: new Headers(),
    json: async () => {
      if (String(url).includes("/search/issues")) {
        return {
          items: [
            { title: "Public issue", number: 1, state: "open", html_url: "https://github.com/octo/public-repo/issues/1", repository_url: "https://api.github.com/repos/octo/public-repo" },
            { title: "Private issue", number: 2, state: "open", html_url: "https://github.com/octo/private-repo/issues/2", repository_url: "https://api.github.com/repos/octo/private-repo" },
            { title: "Unknown repo issue", number: 3, state: "open", html_url: "https://github.com/octo/unknown/issues/3" }
          ]
        };
      }
      if (String(url).includes("/repos/octo/private-repo")) return { private: true };
      if (String(url).includes("/repos/octo/public-repo")) return { private: false };
      return { private: true };
    }
  });
  try {
    const result = await executeTool("github_search_issues", { query: "bug" }, {
      allowedTools: GITHUB_TOOLS,
      userId: "123",
      env: { DB: db, ...testEnv }
    });
    assert.deepEqual(result.results.map((item) => item.number), [1]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("classifyGitHubApiError distinguishes auth, rate limit, forbidden, not found and 429", () => {
  assert.equal(classifyGitHubApiError(401, {}, null).message, "GitHubの認証に失敗しました。再接続してください。");
  assert.equal(
    classifyGitHubApiError(403, {}, new Headers({ "x-ratelimit-remaining": "0" })).message,
    "GitHub APIの利用上限に達しました。しばらく待ってからもう一度お試しください。再接続では直りません。"
  );
  assert.equal(
    classifyGitHubApiError(403, {}, { "x-ratelimit-remaining": "0" }).message,
    "GitHub APIの利用上限に達しました。しばらく待ってからもう一度お試しください。再接続では直りません。"
  );
  assert.equal(
    classifyGitHubApiError(403, { message: "API rate limit exceeded for user ID 1." }, {}).message,
    "GitHub APIの利用上限に達しました。しばらく待ってからもう一度お試しください。再接続では直りません。"
  );
  assert.equal(classifyGitHubApiError(403, { message: "Forbidden" }, {}).message, "GitHubへのアクセスが拒否されました。権限を確認してください。");
  assert.equal(classifyGitHubApiError(404, {}, null).message, "指定したGitHubの対象が見つかりませんでした。");
  assert.equal(classifyGitHubApiError(429, {}, null).message, "GitHub APIの利用上限に達しました。少し待ってください。");
  assert.equal(classifyGitHubApiError(500, {}, null).message, "GitHub APIへのリクエストに失敗しました (500)");
});

test("getGitHubAccessToken refreshes an expired token when a refresh token is stored", async () => {
  const accessCiphertext = await encryptSecret("old-token", testEnv);
  const refreshCiphertext = await encryptSecret("stored-refresh-token", testEnv);
  const updates = [];
  const db = tokenDb({
    access_token_ciphertext: accessCiphertext,
    refresh_token_ciphertext: refreshCiphertext,
    expires_at: new Date(Date.now() - 1000).toISOString()
  }, (update) => updates.push(update));
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), "https://github.com/login/oauth/access_token");
    assert.equal(init?.method, "POST");
    const body = new URLSearchParams(init?.body);
    assert.equal(body.get("grant_type"), "refresh_token");
    assert.equal(body.get("refresh_token"), "stored-refresh-token");
    return {
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({ access_token: "new-token", refresh_token: "new-refresh-token", expires_in: 3600 })
    };
  };
  try {
    const token = await getGitHubAccessToken(db, testEnv, "123");
    assert.equal(token, "new-token");
    assert.equal(updates.length, 1);
    assert.equal(await decryptSecret(updates[0].args[0], testEnv), "new-token");
    assert.equal(await decryptSecret(updates[0].args[1], testEnv), "new-refresh-token");
    assert.ok(Date.parse(updates[0].args[2]) > Date.now());
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("getGitHubAccessToken throws a reconnect error when expired without a refresh token", async () => {
  const accessCiphertext = await encryptSecret("old-token", testEnv);
  const db = tokenDb({
    access_token_ciphertext: accessCiphertext,
    refresh_token_ciphertext: null,
    expires_at: new Date(Date.now() - 1000).toISOString()
  });
  await assert.rejects(
    getGitHubAccessToken(db, testEnv, "123"),
    /GitHubのトークンの有効期限が切れました/
  );
});

test("getGitHubAccessToken returns the stored token when it is still valid or has no expiry", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("fetch must not be called"); };
  try {
    const validCiphertext = await encryptSecret("valid-token", testEnv);
    const validDb = tokenDb({
      access_token_ciphertext: validCiphertext,
      refresh_token_ciphertext: null,
      expires_at: new Date(Date.now() + 3600_000).toISOString()
    });
    assert.equal(await getGitHubAccessToken(validDb, testEnv, "123"), "valid-token");

    const noExpiryCiphertext = await encryptSecret("no-expiry-token", testEnv);
    const noExpiryDb = tokenDb({
      access_token_ciphertext: noExpiryCiphertext,
      refresh_token_ciphertext: null,
      expires_at: null
    });
    assert.equal(await getGitHubAccessToken(noExpiryDb, testEnv, "123"), "no-expiry-token");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
