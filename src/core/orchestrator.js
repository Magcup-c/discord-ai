import { getToolDefinitions, executeTool } from "./tool-registry.js";
import { callLLM } from "./llm-router.js";
import { recordUsage } from "../database/usage.js";

const MAX_TOOL_ROUNDS = 4;
const MAX_TOOL_CALLS = 6;
const MAX_REFERENCES = 8;
const MAX_REFERENCE_CHARS = 900;

function normalizeSearchSources(items) {
  if (!Array.isArray(items)) return [];
  return items.flatMap(item => {
    if (!item || typeof item.url !== "string") return [];
    try {
      const url = new URL(item.url);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return [];
      return [{
        title: String(item.title || url.hostname).replace(/[\r\n<>]/g, " ").slice(0, 100),
        url: url.toString()
      }];
    } catch {
      return [];
    }
  });
}

export function formatSearchReferences(items) {
  const sources = normalizeSearchSources(items).slice(0, MAX_REFERENCES);
  if (!sources.length) return "";
  const lines = [];
  let length = "\n\n**参考情報**".length;
  for (const [index, source] of sources.entries()) {
    const line = `[${index + 1}] ${source.title} — <${source.url}>`;
    if (length + line.length + 1 > MAX_REFERENCE_CHARS) break;
    lines.push(line);
    length += line.length + 1;
  }
  return lines.length ? "\n\n**参考情報**\n" + lines.join("\n") : "";
}

function appendSearchReferences(answer, sources, force = false) {
  const base = String(answer || "回答を生成できませんでした。");
  if (!force && !/\[\d+\]/.test(base)) return base.slice(0, 1900);
  const references = formatSearchReferences(sources);
  if (!references) return base.slice(0, 1900);
  const suffix = references;
  const budget = Math.max(100, 1900 - suffix.length);
  return base.slice(0, budget).trimEnd() + suffix;
}

async function callAndTrack({ env, messages, tools, context }) {
  const response = await callLLM({ env, messages, tools, model: context.model });
  if (context.userId && env.DB) {
    // Usage recording is best-effort: a failure here must never lose the answer.
    try {
      const usage = response.usage || {};
      await recordUsage(env.DB, {
        userId: context.userId,
        provider: (env.LLM_PROVIDER || "groq").toLowerCase(),
        model: response.model || context.model || env.GROQ_MODEL || env.OPENAI_COMPATIBLE_MODEL || "unknown",
        promptTokens: usage.prompt_tokens ?? usage.input_tokens ?? 0,
        completionTokens: usage.completion_tokens ?? usage.output_tokens ?? 0
      });
    } catch (error) {
      console.error("Could not record API usage:", error);
    }
  }
  return response;
}

// Classify an /ask failure into a user-facing, cause-specific message.
// Exported so it can be unit-tested without driving Discord or the LLM.
export function describeAskError(error) {
  const message = String(error?.message || "");
  const statusFromMessage = /status\s+(\d{3})/.exec(message)?.[1];
  const status = typeof error?.status === "number"
    ? error.status
    : statusFromMessage ? Number(statusFromMessage) : null;

  if (message.includes("LLM provider configuration is incomplete") || error?.code === "LLM_CONFIG_INCOMPLETE") {
    return "LLMの設定が不完全です。管理者に APIキー / モデル設定を確認してもらってください。";
  }
  if (status === 429) {
    return "AIサービスが混み合っています。少し待ってからもう一度お試しください。";
  }
  if (error?.name === "TimeoutError" || error?.code === "LLM_TIMEOUT" || /timed?\s?out/i.test(message)) {
    return "AIサービスへの接続に失敗しました。少し待ってからもう一度お試しください。";
  }
  if (status !== null && status >= 500 && status <= 599) {
    return "AIサービスへの接続に失敗しました。少し待ってからもう一度お試しください。";
  }
  if (message.includes("AI response is empty")) {
    return "AIからの応答が空でした。もう一度お試しください。";
  }
  return "質問の処理中にエラーが発生しました。もう一度お試しください。";
}

export async function runAgent({ env, messages, context = {} }) {
  const conversation = [...messages];
  const definitions = getToolDefinitions(context.allowedTools);
  const searchSources = normalizeSearchSources(context.initialSearchResults || []);
  let totalCalls = 0;
  let performedWebSearch = false;

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const response = await callAndTrack({ env, messages: conversation, tools: definitions, context });
    const assistant = response.choices?.[0]?.message;
    if (!assistant) throw new Error("AI response is empty");

    if (!assistant.tool_calls?.length) {
      return appendSearchReferences(assistant.content, searchSources, Boolean(context.alwaysIncludeReferences || performedWebSearch));
    }

    conversation.push(assistant);
    for (const toolCall of assistant.tool_calls) {
      const name = toolCall.function?.name;
      if (!toolCall.id) {
        console.error("Ignoring tool call without an ID");
        continue;
      }

      let result;
      if (totalCalls >= MAX_TOOL_CALLS) {
        result = { error: "この会話で実行できるツール呼び出し上限に達しました。" };
      } else {
        totalCalls += 1;
        try {
          if (!name) throw new Error("Malformed tool call");
          const args = JSON.parse(toolCall.function.arguments || "{}");
          result = await executeTool(name, args, context);
          if (name === "web_search" && Array.isArray(result?.results)) {
            performedWebSearch = true;
            const normalized = normalizeSearchSources(result.results)
              .slice(0, Math.max(0, MAX_REFERENCES - searchSources.length));
            const firstIndex = searchSources.length + 1;
            result = {
              ...result,
              results: result.results.slice(0, normalized.length).map((item, index) => ({
                ...item,
                citation_index: firstIndex + index
              }))
            };
            searchSources.push(...normalized);
          }
        } catch (error) {
          console.error(`Tool execution failed [${name || "unknown"}]:`, error);
          result = { error: name?.startsWith("gas_")
            ? "このツールを実行できませんでした。GASが接続されていない可能性があります。ウェブ検索が目的なら web_search を使ってください。"
            : "このツールを実行できませんでした。引数、権限、設定を確認してください。" };
        }
      }

      conversation.push({
        role: "tool",
        tool_call_id: toolCall.id,
        content: JSON.stringify(result).slice(0, 6000)
      });
    }
  }

  const finalResponse = await callAndTrack({
    env,
    messages: [
      ...conversation,
      { role: "system", content: "これ以上ツールを呼び出さず、取得済みの情報だけで回答してください。検索結果を使った場合は本文中に[1]の形式で出典番号を付け、裏付けのない主張には付けないでください。" }
    ],
    context
  });
  return appendSearchReferences(
    finalResponse.choices?.[0]?.message?.content || "回答を生成できませんでした。",
    searchSources,
    Boolean(context.alwaysIncludeReferences || performedWebSearch)
  );
}
