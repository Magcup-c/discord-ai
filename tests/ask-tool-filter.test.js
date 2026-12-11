import test from "node:test";
import assert from "node:assert/strict";
import { filterAskTools } from "../src/discord/commands.js";

const ALLOWED_TOOLS = [
  "get_weather", "web_search", "calculate", "google_search",
  "github_search_repos", "github_search_issues",
  "percentage", "statistics", "unit_convert", "json_format",
  "json_validate", "csv_parse", "csv_to_json", "date_difference",
  "gas_sheets_read", "gas_sheets_search", "gas_sheets_info",
  "gas_drive_search", "gas_drive_info", "gas_drive_read",
  "gas_calendar_list", "gas_calendar_search"
];

test("filterAskTools hides GAS and Google tools when not connected", () => {
  const result = filterAskTools(ALLOWED_TOOLS, { hasGas: false, hasGoogle: false });
  assert.ok(!result.some((name) => name.startsWith("gas_")));
  assert.ok(!result.includes("google_search"));
  assert.ok(result.includes("web_search"));
});

test("filterAskTools keeps all tools when GAS and Google are connected", () => {
  const result = filterAskTools(ALLOWED_TOOLS, { hasGas: true, hasGoogle: true, hasGitHub: true });
  assert.deepEqual([...result].sort(), [...ALLOWED_TOOLS].sort());
});

test("filterAskTools hides GitHub tools when GitHub is not connected", () => {
  const result = filterAskTools(ALLOWED_TOOLS, { hasGas: true, hasGoogle: true, hasGitHub: false });
  assert.ok(!result.includes("github_search_repos"));
  assert.ok(!result.includes("github_search_issues"));
  assert.ok(result.includes("web_search"));
});

test("filterAskTools keeps GitHub tools when GitHub is connected", () => {
  const result = filterAskTools(ALLOWED_TOOLS, { hasGas: false, hasGoogle: false, hasGitHub: true });
  assert.ok(result.includes("github_search_repos"));
  assert.ok(result.includes("github_search_issues"));
  assert.ok(!result.includes("google_search"));
});

test("filterAskTools keeps built-in tools when GAS is not connected", () => {
  const result = filterAskTools(ALLOWED_TOOLS, { hasGas: false, hasGoogle: false });
  assert.ok(result.includes("get_weather"));
  assert.ok(result.includes("calculate"));
  assert.ok(result.includes("web_search"));
});
