import {
  decryptSecret,
  encryptSecret,
  pkceChallenge,
  randomBase64Url,
  sha256Hex
} from "./crypto.js";

const GITHUB_AUTH_ENDPOINT = "https://github.com/login/oauth/authorize";
const GITHUB_TOKEN_ENDPOINT = "https://github.com/login/oauth/access_token";
const GITHUB_USER_ENDPOINT = "https://api.github.com/user";
// NOTE: GitHub OAuth Apps have no read-only `repo` scope. `repo` grants
// read+write in the classic OAuth scope model, so this codebase only ever
// calls read-only GitHub API endpoints and implements no write operation.
const GITHUB_SCOPES = ["repo", "read:user"];

function requireGitHubConfig(env) {
  for (const key of ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "GITHUB_REDIRECT_URI", "OAUTH_TOKEN_ENCRYPTION_KEY"]) {
    if (!env[key]) throw new Error(`Missing OAuth configuration: ${key}`);
  }
}

export async function createGitHubAuthorizationUrl(db, env, userId) {
  if (!db || !userId) throw new Error("Database or Discord user is unavailable");
  requireGitHubConfig(env);

  const state = randomBase64Url(32);
  const verifier = randomBase64Url(32);
  const challenge = await pkceChallenge(verifier);
  const stateHash = await sha256Hex(state);
  const verifierCiphertext = await encryptSecret(verifier, env);

  await db.prepare("INSERT OR IGNORE INTO users (user_id) VALUES (?)").bind(userId).run();

  await db.prepare(
    `INSERT INTO oauth_states
      (state_hash, user_id, provider, code_verifier_ciphertext, expires_at)
     VALUES (?, ?, 'github', ?, datetime('now', '+10 minutes'))`
  ).bind(stateHash, userId, verifierCiphertext).run();

  const url = new URL(GITHUB_AUTH_ENDPOINT);
  url.search = new URLSearchParams({
    client_id: env.GITHUB_CLIENT_ID,
    redirect_uri: env.GITHUB_REDIRECT_URI,
    scope: GITHUB_SCOPES.join(" "),
    state,
    code_challenge: challenge,
    code_challenge_method: "S256"
  }).toString();
  return url.toString();
}

async function consumeOAuthState(db, state) {
  const stateHash = await sha256Hex(state);
  return db.prepare(
    `UPDATE oauth_states
       SET consumed_at = CURRENT_TIMESTAMP
     WHERE state_hash = ?
       AND provider = 'github'
       AND consumed_at IS NULL
       AND expires_at > CURRENT_TIMESTAMP
     RETURNING user_id, code_verifier_ciphertext`
  ).bind(stateHash).first();
}

async function exchangeAuthorizationCode(env, code, verifier) {
  const response = await fetch(GITHUB_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({
      client_id: env.GITHUB_CLIENT_ID,
      client_secret: env.GITHUB_CLIENT_SECRET,
      code,
      redirect_uri: env.GITHUB_REDIRECT_URI,
      code_verifier: verifier
    })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) {
    throw new Error(`GitHub token exchange failed (${response.status})`);
  }
  return data;
}

async function fetchGitHubIdentity(accessToken) {
  const response = await fetch(GITHUB_USER_ENDPOINT, {
    headers: {
      authorization: `Bearer ${accessToken}`,
      accept: "application/vnd.github+json",
      "user-agent": "discord-ai"
    }
  });
  if (!response.ok) throw new Error(`GitHub user lookup failed (${response.status})`);
  const data = await response.json();
  if (!data.id || !data.login) throw new Error("GitHub account identity is missing");
  return {
    subject: String(data.id),
    login: String(data.login),
    email: data.email ? String(data.email).slice(0, 254) : null
  };
}

export async function handleGitHubOAuthCallback(request, env) {
  requireGitHubConfig(env);
  const url = new URL(request.url);
  const state = url.searchParams.get("state");
  const code = url.searchParams.get("code");
  const providerError = url.searchParams.get("error");

  if (!state || state.length > 256) {
    return new Response("OAuth state is missing or invalid. Return to Discord and try /connect again.", { status: 400 });
  }

  const pending = await consumeOAuthState(env.DB, state);
  if (!pending) {
    return new Response("This authorization link is expired or has already been used. Return to Discord and try /connect again.", { status: 400 });
  }
  if (providerError || !code || code.length > 2048) {
    return new Response("GitHub authorization was not completed. You can close this page and try again in Discord.", { status: 400 });
  }

  try {
    const verifier = await decryptSecret(pending.code_verifier_ciphertext, env);
    const tokens = await exchangeAuthorizationCode(env, code, verifier);
    const identity = await fetchGitHubIdentity(tokens.access_token);

    const accessCiphertext = await encryptSecret(tokens.access_token, env);
    // GitHub OAuth tokens do not carry a refresh token or an expiry in the
    // usual case, so expires_at stays NULL (the column is nullable).
    await env.DB.prepare(
      `INSERT INTO oauth_connections
        (user_id, provider, provider_subject, email, access_token_ciphertext,
         refresh_token_ciphertext, expires_at, scopes, created_at, updated_at)
       VALUES (?, 'github', ?, ?, ?, NULL, NULL, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
       ON CONFLICT(user_id, provider) DO UPDATE SET
         provider_subject = excluded.provider_subject,
         email = excluded.email,
         access_token_ciphertext = excluded.access_token_ciphertext,
         refresh_token_ciphertext = NULL,
         expires_at = NULL,
         scopes = excluded.scopes,
         updated_at = CURRENT_TIMESTAMP`
    ).bind(
      pending.user_id,
      identity.subject,
      identity.email,
      accessCiphertext,
      JSON.stringify(GITHUB_SCOPES)
    ).run();

    return new Response(
      "GitHubアカウントの連携が完了しました。Discordに戻り、/connections で確認できます。",
      { status: 200, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } }
    );
  } catch (error) {
    console.error("GitHub OAuth callback failed:", error);
    return new Response(
      "GitHubアカウントを連携できませんでした。Discordに戻って設定を確認してください。",
      { status: 500, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } }
    );
  }
}

export async function getGitHubAccessToken(db, env, userId) {
  if (!db || !userId) throw new Error("User context is required");
  const connection = await db.prepare(
    "SELECT access_token_ciphertext FROM oauth_connections WHERE user_id = ? AND provider = 'github'"
  ).bind(userId).first();
  if (!connection) throw new Error("GitHubが接続されていません。/github connect で接続してください。");
  return decryptSecret(connection.access_token_ciphertext, env);
}

export async function getGitHubIdentity(db, env, userId) {
  const token = await getGitHubAccessToken(db, env, userId);
  return fetchGitHubIdentity(token);
}

export async function disconnectGitHub(db, userId) {
  if (!db || !userId) return false;
  // GitHub has no general OAuth-token revocation endpoint for this flow,
  // so disconnecting deletes the stored token from D1 only. The user can
  // also revoke the authorization at GitHub Settings > Applications.
  const result = await db.prepare(
    "DELETE FROM oauth_connections WHERE user_id = ? AND provider = 'github'"
  ).bind(userId).run();
  return Number(result.meta?.changes || 0) > 0;
}
