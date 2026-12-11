import test from "node:test";
import assert from "node:assert/strict";
import { describeAskError } from "../src/core/orchestrator.js";

test("describeAskError classifies incomplete LLM configuration", () => {
  const error = new Error("LLM provider configuration is incomplete");
  error.code = "LLM_CONFIG_INCOMPLETE";
  assert.equal(
    describeAskError(error),
    "LLMの設定が不完全です。管理者に APIキー / モデル設定を確認してもらってください。"
  );
});

test("describeAskError classifies rate limiting (429)", () => {
  const error = new Error("LLM provider request failed with status 429");
  error.status = 429;
  assert.equal(
    describeAskError(error),
    "AIサービスが混み合っています。少し待ってからもう一度お試しください。"
  );
});

test("describeAskError classifies a 429 from the message alone", () => {
  assert.equal(
    describeAskError(new Error("LLM provider request failed with status 429")),
    "AIサービスが混み合っています。少し待ってからもう一度お試しください。"
  );
});

test("describeAskError classifies 5xx failures", () => {
  const error = new Error("LLM provider request failed with status 503");
  error.status = 503;
  assert.equal(
    describeAskError(error),
    "AIサービスへの接続に失敗しました。少し待ってからもう一度お試しください。"
  );
  assert.equal(
    describeAskError(new Error("LLM provider request failed with status 500")),
    "AIサービスへの接続に失敗しました。少し待ってからもう一度お試しください。"
  );
});

test("describeAskError classifies timeouts", () => {
  const timeout = new Error("The operation timed out");
  timeout.name = "TimeoutError";
  assert.equal(
    describeAskError(timeout),
    "AIサービスへの接続に失敗しました。少し待ってからもう一度お試しください。"
  );
  assert.equal(
    describeAskError(new Error("request timed out")),
    "AIサービスへの接続に失敗しました。少し待ってからもう一度お試しください。"
  );
});

test("describeAskError classifies an empty AI response", () => {
  assert.equal(
    describeAskError(new Error("AI response is empty")),
    "AIからの応答が空でした。もう一度お試しください。"
  );
});

test("describeAskError falls back to a generic message for other errors", () => {
  assert.equal(
    describeAskError(new Error("something unexpected happened")),
    "質問の処理中にエラーが発生しました。もう一度お試しください。"
  );
  // The old generic wording must not leak into /ask answers.
  assert.ok(!describeAskError(new Error("boom")).includes("設定とAPI接続を確認"));
});
