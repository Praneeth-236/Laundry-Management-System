import test from "node:test";
import assert from "node:assert/strict";
import { createGoogleIdentityService } from "../src/services/googleIdentity.js";

function fakeClient(payload = {}) {
  return {
    authorizationOptions: null,
    tokenOptions: null,
    verificationOptions: null,
    async generateCodeVerifierAsync() {
      return { codeVerifier: "random-code-verifier", codeChallenge: "sha256-code-challenge" };
    },
    generateAuthUrl(options) {
      this.authorizationOptions = options;
      return "https://accounts.google.com/o/oauth2/v2/auth";
    },
    async getToken(options) {
      this.tokenOptions = options;
      return { tokens: { id_token: "signed-id-token" } };
    },
    async verifyIdToken(options) {
      this.verificationOptions = options;
      return { getPayload: () => ({
        sub: "google-subject-123",
        email: "resident@example.test",
        email_verified: true,
        nonce: "nonce-value",
        ...payload,
      }) };
    },
  };
}

test("Google sign-in is disabled until both OAuth credentials are configured", async () => {
  const service = createGoogleIdentityService({ publicAppUrl: "https://washday.example" });
  assert.equal(service.enabled, false);
  await assert.rejects(service.authorizationRequest({ state: "s", nonce: "n" }), /not configured/);
});

test("Google OAuth requests only identity scopes and binds callback state and nonce", async () => {
  const client = fakeClient();
  const service = createGoogleIdentityService({
    clientId: "washday-client-id",
    clientSecret: "server-only-secret",
    publicAppUrl: "https://washday.example",
    client,
  });

  const authorization = await service.authorizationRequest({ state: "state-value", nonce: "nonce-value" });
  assert.deepEqual(client.authorizationOptions.scope, ["openid", "email", "profile"]);
  assert.equal(client.authorizationOptions.code_challenge_method, "S256");
  assert.equal(client.authorizationOptions.code_challenge, "sha256-code-challenge");
  assert.deepEqual(authorization, { url: "https://accounts.google.com/o/oauth2/v2/auth", codeVerifier: "random-code-verifier" });
  assert.equal(client.authorizationOptions.state, "state-value");
  assert.equal(client.authorizationOptions.nonce, "nonce-value");
  assert.equal(client.authorizationOptions.redirect_uri, "https://washday.example/api/auth/google/callback");
  assert.equal(client.authorizationOptions.access_type, "online");

  const identity = await service.verifyAuthorizationCode("authorization-code", "nonce-value", "random-code-verifier");
  assert.deepEqual(client.tokenOptions, { code: "authorization-code", codeVerifier: "random-code-verifier", redirect_uri: "https://washday.example/api/auth/google/callback" });
  assert.deepEqual(client.verificationOptions, { idToken: "signed-id-token", audience: "washday-client-id" });
  assert.deepEqual(identity, { subject: "google-subject-123", email: "resident@example.test" });
});

test("Google identity rejects unverified emails and mismatched OIDC nonces", async () => {
  const unverified = createGoogleIdentityService({
    clientId: "client",
    clientSecret: "secret",
    publicAppUrl: "https://washday.example",
    client: fakeClient({ email_verified: false }),
  });
  await assert.rejects(unverified.verifyAuthorizationCode("code", "nonce-value", "verifier"), /claims did not pass validation/);

  const wrongNonce = createGoogleIdentityService({
    clientId: "client",
    clientSecret: "secret",
    publicAppUrl: "https://washday.example",
    client: fakeClient({ nonce: "attacker-nonce" }),
  });
  await assert.rejects(wrongNonce.verifyAuthorizationCode("code", "nonce-value", "verifier"), /claims did not pass validation/);
});
