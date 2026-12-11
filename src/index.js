import "./tools/index.js";
import { handleInteraction } from "./discord/interactions.js";
import { handleGoogleOAuthCallback } from "./integrations/google-oauth.js";
import { handleGitHubOAuthCallback } from "./integrations/github-oauth.js";
import { handleD1EncryptionMigration } from "./database/encryption-migration.js";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return new Response("ok", {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" }
      });
    }

    if (url.pathname === "/admin/encrypt-d1") {
      return handleD1EncryptionMigration(request, env);
    }

    if (url.pathname === "/oauth/github/callback") {
      if (request.method !== "GET") {
        return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });
      }
      return handleGitHubOAuthCallback(request, env);
    }

    if (url.pathname === "/oauth/google/callback") {
      if (request.method !== "GET") {
        return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });
      }
      return handleGoogleOAuthCallback(request, env);
    }

    if (url.pathname !== "/interactions") {
      return new Response("Not found", { status: 404 });
    }

    if (request.method !== "POST") {
      return new Response("Method not allowed", {
        status: 405,
        headers: { Allow: "POST" }
      });
    }

    return handleInteraction(request, env, ctx);
  }
};
