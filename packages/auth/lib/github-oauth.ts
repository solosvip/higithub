// 和 GitHub 授权接口打交道：授权地址、换令牌、取账号资料
import type { GitHubOAuth } from "./types.ts";

export function createGitHubOAuthClient(input: {
  clientId: string;
  clientSecret: string;
}): GitHubOAuth {
  return {
    authorizationUrl({ state, codeChallenge, redirectUri }) {
      const url = new URL("https://github.com/login/oauth/authorize");
      url.searchParams.set("client_id", input.clientId);
      url.searchParams.set("redirect_uri", redirectUri);
      url.searchParams.set("scope", "read:user");
      url.searchParams.set("state", state);
      url.searchParams.set("code_challenge", codeChallenge);
      url.searchParams.set("code_challenge_method", "S256");
      return url;
    },

    async exchangeCode({ code, codeVerifier, redirectUri }) {
      const response = await fetch(
        "https://github.com/login/oauth/access_token",
        {
          method: "POST",
          headers: {
            accept: "application/json",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            client_id: input.clientId,
            client_secret: input.clientSecret,
            code,
            code_verifier: codeVerifier,
            redirect_uri: redirectUri,
          }),
          signal: AbortSignal.timeout(15_000),
        }
      );
      const body = (await response.json()) as {
        access_token?: string;
        error?: string;
      };
      if (!response.ok || !body.access_token || body.error) {
        throw new Error("GitHub OAuth 换取令牌失败");
      }
      return { accessToken: body.access_token };
    },

    async getUser(accessToken) {
      const response = await fetch("https://api.github.com/user", {
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${accessToken}`,
          "user-agent": "HiGitHub",
          "x-github-api-version": "2022-11-28",
        },
        signal: AbortSignal.timeout(15_000),
      });
      const body = (await response.json()) as {
        id?: number;
        login?: string;
        name?: string | null;
        avatar_url?: string;
      };
      if (
        !response.ok ||
        typeof body.id !== "number" ||
        !body.login ||
        !body.avatar_url
      ) {
        throw new Error("GitHub 用户校验失败");
      }
      return {
        id: body.id,
        login: body.login,
        name: body.name ?? null,
        avatarUrl: body.avatar_url,
      };
    },
  };
}
