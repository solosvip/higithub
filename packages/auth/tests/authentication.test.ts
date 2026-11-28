import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import {
  createGitHubOAuthClient,
  openAuthentication,
  type Authentication,
  type AuthenticationOptions,
} from "../index.ts";

const redirectUri = "https://app.example.com/auth/callback";
const githubUser = {
  id: 1,
  login: "owner",
  name: "Owner",
  avatarUrl: "https://avatars.example.com/owner",
};
const accessToken = "test-access-token";
const options: AuthenticationOptions = {
  databasePath: ":memory:",
  allowedLogin: " Owner ",
  sessionSecret: "auth-test-session-secret-at-least-32-characters",
  githubOAuth: {
    authorizationUrl: createGitHubOAuthClient({
      clientId: "test-client",
      clientSecret: "unused",
    }).authorizationUrl,
    exchangeCode: async () => ({ accessToken }),
    getUser: async () => githubUser,
  },
};

function openTestAuth(
  t: TestContext,
  overrides?: Partial<AuthenticationOptions>
) {
  const auth = openAuthentication({ ...options, ...overrides });
  t.after(() => auth.close());
  return auth;
}

function loginAttempt(auth: Authentication) {
  const url = auth.beginLogin(redirectUri);
  const state = url.searchParams.get("state");
  assert.ok(state);
  return { code: "test-code", state, redirectUri, secureCookie: true };
}

test("拒绝空白站主账号和过短的会话密钥", () => {
  assert.throws(
    () => openAuthentication({ ...options, allowedLogin: " " }),
    /GITHUB_ALLOWED_LOGIN 不能为空/
  );
  assert.throws(
    () => openAuthentication({ ...options, sessionSecret: "x".repeat(31) }),
    /SESSION_SECRET 至少需要 32 个字符/
  );
});

test("OAuth 回调签发会话，登出后不能再使用该会话", async (t) => {
  const auth = openTestAuth(t);
  const result = await auth.completeLogin(loginAttempt(auth));
  assert.equal(result.ok, true);
  const user = { ...githubUser, accessToken };
  assert.deepEqual(result.user, user);
  assert.match(result.sessionCookie, /^hotgithub_session=[\w-]+;/u);
  for (const attribute of ["HttpOnly", "SameSite=Lax", "Path=/", "Secure"]) {
    assert.ok(result.sessionCookie.split("; ").includes(attribute));
  }
  const cookie = result.sessionCookie.split(";")[0];
  assert.deepEqual(auth.getUser(cookie), user);
  assert.deepEqual(auth.getServiceUser(githubUser.id), user);
  assert.equal(auth.getServiceUser(githubUser.id + 1), null);
  assert.equal(auth.getUser(undefined), null);
  assert.match(auth.logout(cookie, true), /Max-Age=0/);
  assert.equal(auth.getUser(cookie), null);
  assert.equal(auth.getServiceUser(githubUser.id), null);
});

test("OAuth state 只能使用一次，签发的会话过期后失效", async (t) => {
  let now = 0;
  const auth = openTestAuth(t, { now: () => now });
  const attempt = loginAttempt(auth);
  const result = await auth.completeLogin(attempt);
  assert.equal(result.ok, true);
  assert.deepEqual(await auth.completeLogin(attempt), {
    ok: false,
    reason: "invalid_state",
  });
  now += 30 * 24 * 60 * 60 * 1_000 + 1;
  assert.equal(auth.getUser(result.sessionCookie.split(";")[0]), null);
  assert.equal(auth.getServiceUser(githubUser.id), null);
});

test("过期的 OAuth state 无法签发会话", async (t) => {
  let now = 0;
  const auth = openTestAuth(t, { now: () => now });
  const attempt = loginAttempt(auth);
  now += 10 * 60 * 1_000 + 1;
  assert.deepEqual(await auth.completeLogin(attempt), {
    ok: false,
    reason: "invalid_state",
  });
  assert.equal(auth.getServiceUser(), null);
});

test("准入拒绝和 GitHub 换取令牌失败时均不签发会话", async (t) => {
  const denied = openTestAuth(t, { authorizeLogin: () => false });
  assert.deepEqual(await denied.completeLogin(loginAttempt(denied)), {
    ok: false,
    reason: "forbidden",
  });
  assert.equal(denied.getServiceUser(), null);

  const unavailable = openTestAuth(t, {
    githubOAuth: {
      ...options.githubOAuth,
      exchangeCode: async () => {
        throw new Error("GitHub unavailable");
      },
    },
  });
  assert.deepEqual(await unavailable.completeLogin(loginAttempt(unavailable)), {
    ok: false,
    reason: "github_unavailable",
  });
  assert.equal(unavailable.getServiceUser(), null);
});

test("AI 配置校验必填项，后续可沿用该用户的密钥", (t) => {
  const auth = openTestAuth(t);
  const configuration = { baseUrl: "https://ai.example.com/v1", model: "demo" };
  assert.throws(
    () => auth.saveAiConfiguration("owner", { ...configuration, model: " " }),
    /接口地址和模型不能为空/
  );
  assert.throws(
    () => auth.saveAiConfiguration("owner", configuration),
    /首次配置必须填写 API 密钥/
  );
  auth.saveAiConfiguration("owner", { ...configuration, apiKey: "test-key" });
  auth.saveAiConfiguration("owner", { ...configuration, model: "updated" });
  assert.deepEqual(auth.getAiConfiguration("owner"), {
    ...configuration,
    model: "updated",
    apiKey: "test-key",
  });
  assert.equal(auth.getAiConfiguration("another-user"), null);
});

test("生图并发数必须是 1 到 8 的整数，非法修改保留原配置", (t) => {
  const auth = openTestAuth(t);
  const configuration = {
    baseUrl: "https://images.example.com/v1",
    model: "demo",
    apiKey: "test-key",
    concurrency: 8,
  };
  auth.saveImageConfiguration("owner", configuration);
  for (const concurrency of [0, 1.5, 9]) {
    assert.throws(
      () =>
        auth.saveImageConfiguration("owner", { ...configuration, concurrency }),
      /同时生成的数量要在 1 到 8 之间/
    );
  }
  assert.deepEqual(auth.getImageConfiguration("owner"), configuration);
});
