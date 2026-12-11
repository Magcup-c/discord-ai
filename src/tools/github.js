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

async function githubApi(token, path) {
  const response = await fetch(`${GITHUB_API_BASE}${path}`, {
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "user-agent": "discord-ai"
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error("GitHubの認証に失敗しました。再接続してください。");
    }
    if (response.status === 404) {
      throw new Error("指定したGitHubの対象が見つかりませんでした。");
    }
    if (response.status === 429) {
      throw new Error("GitHub APIの利用上限に達しました。少し待ってください。");
    }
    throw new Error(`GitHub APIへのリクエストに失敗しました (${response.status})`);
  }
  return data;
}

async function getToken(context) {
  requireUserContext(context);
  return getGitHubAccessToken(context.env.DB, context.env, context.userId);
}

export async function searchGitHubRepos(args, context) {
  const query = validateQuery(args?.query);
  const token = await getToken(context);
  const data = await githubApi(token, `/search/repositories?q=${encodeURIComponent(query)}&per_page=5`);
  return {
    results: (data.items || []).map((item) => ({
      name: item.name,
      full_name: item.full_name,
      description: item.description || "",
      stars: item.stargazers_count ?? 0,
      url: item.html_url
    }))
  };
}

export async function searchGitHubIssues(args, context) {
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
  return {
    results: (data.items || []).map((item) => ({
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
