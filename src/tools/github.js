import { getGitHubAccessToken } from "../integrations/github-oauth.js";

const GITHUB_API_BASE = "https://api.github.com";

function validateQuery(query) {
  if (typeof query !== "string" || !query.trim()) {
    throw new Error("GitHubの検索キーワードを指定してください。");
  }
  if (query.trim().length > 200) {
    throw new Error("GitHubの検索キーワードは200文字以内にしてください。");
  }
  return query.trim();
}

function requireUserContext(context) {
  if (!context?.userId || !context?.env?.DB) {
    throw new Error("GitHubを利用するユーザー情報がありません。");
  }
}

export function isPrivateGitHubItem(item) {
  return item?.private === true || item?.repository?.private === true;
}

function getHeaderValue(headers, name) {
  if (!headers) return undefined;
  if (typeof headers.get === "function") {
    try {
      const value = headers.get(name);
      return value === null ? undefined : value;
    } catch {
      return undefined;
    }
  }
  if (typeof headers === "object") {
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() === name.toLowerCase()) return value;
    }
  }
  return undefined;
}

export function classifyGitHubApiError(status, data, headers) {
  if (status === 401) {
    return new Error("GitHubの認証に失敗しました。再接続してください。");
  }
  if (status === 403) {
    const remaining = getHeaderValue(headers, "x-ratelimit-remaining");
    const message = typeof data?.message === "string" ? data.message : "";
    if ((remaining !== undefined && String(remaining) === "0") || /rate limit/i.test(message)) {
      return new Error("GitHub APIの利用上限に達しました。しばらく待ってからもう一度お試しください。再接続では直りません。");
    }
    return new Error("GitHubへのアクセスが拒否されました。権限を確認してください。");
  }
  if (status === 404) {
    return new Error("指定したGitHubの対象が見つかりませんでした。");
  }
  if (status === 429) {
    return new Error("GitHub APIの利用上限に達しました。少し待ってください。");
  }
  return new Error(`GitHub APIへのリクエストに失敗しました (${status})`);
}

async function githubApi(token, path) {
  const url = path.startsWith("http://") || path.startsWith("https://")
    ? path
    : `${GITHUB_API_BASE}${path}`;
  const response = await fetch(url, {
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "user-agent": "discord-ai"
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw classifyGitHubApiError(response.status, data, response.headers);
  }
  return data;
}

async function getToken(context) {
  requireUserContext(context);
  return getGitHubAccessToken(context.env.DB, context.env, context.userId);
}

export async function searchGitHubRepos(args, context, options = {}) {
  const query = validateQuery(args?.query);
  const token = await getToken(context);
  const data = await githubApi(token, `/search/repositories?q=${encodeURIComponent(query)}&per_page=5`);
  const items = (data.items || []).filter((item) => options.includePrivate === true || item.private !== true);
  return {
    results: items.map((item) => ({
      name: item.name,
      full_name: item.full_name,
      description: item.description || "",
      stars: item.stargazers_count ?? 0,
      url: item.html_url
    }))
  };
}

export async function searchGitHubIssues(args, context, options = {}) {
  const query = validateQuery(args?.query);
  let q = query;
  if (args?.repo !== undefined && args.repo !== null && args.repo !== "") {
    if (typeof args.repo !== "string" || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(args.repo.trim())) {
      throw new Error("repo は owner/repo の形式で指定してください。");
    }
    q = `${query} repo:${args.repo.trim()}`;
  }
  const token = await getToken(context);
  const data = await githubApi(token, `/search/issues?q=${encodeURIComponent(q)}&per_page=5`);
  let items = (data.items || []).filter((item) => options.includePrivate === true || !isPrivateGitHubItem(item));
  if (options.includePrivate !== true) {
    // Search results do not reliably carry the repository visibility, so
    // confirm each remaining repository directly. Fail closed: an item
    // without a repository URL, or whose repository cannot be confirmed
    // as public, is dropped.
    const checked = await Promise.all(items.map(async (item) => {
      if (!item.repository_url) return null;
      try {
        const repository = await githubApi(token, item.repository_url);
        return repository?.private === true ? null : item;
      } catch {
        return null;
      }
    }));
    items = checked.filter((item) => item !== null);
  }
  return {
    results: items.map((item) => ({
      title: item.title,
      number: item.number,
      state: item.state,
      url: item.html_url,
      repo: String(item.repository_url || "").replace("https://api.github.com/repos/", "")
    }))
  };
}

export async function listGitHubRepos(args, context) {
  const token = await getToken(context);
  const data = await githubApi(token, "/user/repos?per_page=10&sort=updated");
  return {
    results: (Array.isArray(data) ? data : []).map((item) => ({
      name: item.name,
      full_name: item.full_name,
      description: item.description || "",
      url: item.html_url
    }))
  };
}
