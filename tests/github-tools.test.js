import test from "node:test";
import assert from "node:assert/strict";
import "../src/tools/index.js";
import { getToolDefinitions, executeTool } from "../src/core/tool-registry.js";

const GITHUB_TOOLS = ["github_search_repos", "github_search_issues"];

const unconnectedDb = {
  prepare: () => ({ bind: () => ({ first: async () => null }) })
};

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
