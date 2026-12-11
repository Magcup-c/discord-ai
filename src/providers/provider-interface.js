const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);
const RETRY_DELAY_MS = 1000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorWithStatus(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function isRetryable(error) {
  if (error?.name === "TimeoutError") return true;
  return typeof error?.status === "number" && RETRYABLE_STATUSES.has(error.status);
}

async function doRequest({ baseUrl, apiKey, model, messages, tools = [], timeoutMs }) {
  const endpoint = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model,
        messages,
        ...(tools.length ? { tools, tool_choice: "auto" } : {}),
        max_completion_tokens: 1500,
        temperature: 0.7
      }),
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (error) {
    // AbortSignal.timeout() surfaces as a TimeoutError; keep its name so
    // callers can tell a timeout apart from other fetch failures.
    if (error?.name === "TimeoutError") throw error;
    throw errorWithStatus(`LLM provider request failed: ${error?.message || "network error"}`, null);
  }

  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error("LLM provider error:", response.status, result?.error?.message || "unknown");
    throw errorWithStatus(`LLM provider request failed with status ${response.status}`, response.status);
  }
  return result;
}

export async function requestChatCompletion({
  baseUrl,
  apiKey,
  model,
  messages,
  tools = [],
  timeoutMs = 20000
}) {
  if (!baseUrl || !apiKey || !model) {
    const error = new Error("LLM provider configuration is incomplete");
    error.code = "LLM_CONFIG_INCOMPLETE";
    throw error;
  }

  // Retry once, after 1s, for rate limits / transient upstream failures /
  // timeouts. Configuration errors are never retried (they fail above).
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await doRequest({ baseUrl, apiKey, model, messages, tools, timeoutMs });
    } catch (error) {
      lastError = error;
      if (attempt === 0 && isRetryable(error)) {
        await sleep(RETRY_DELAY_MS);
        continue;
      }
      throw error;
    }
  }
  throw lastError;
}
