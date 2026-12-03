import test from "node:test";
import assert from "node:assert/strict";

process.env.NODE_ENV = "test";
process.env.SESSION_SECRET = "google-auth-controller-test-session-secret-012345";
const { createGoogleAuthController } = await import("../src/controllers/googleAuthController.js");

function response() {
  return {
    headers: {},
    redirectTo: null,
    setHeader(name, value) { this.headers[name] = value; },
    json(value) { this.body = value; },
    redirect(url) { this.redirectTo = url; },
  };
}

function session() {
  return { save(callback) { callback(null); } };
}

function createUserModel() {
  const users = [];
  class FakeUser {
    constructor(values) {
      Object.assign(this, values);
      this._id = "google-user-1";
    }
    async save() { users.push(this); }
    static findOne(filter) {
      let result;
      if (filter.googleSubject) result = users.find((user) => user.googleSubject === filter.googleSubject);
      else if (filter.emailNormalized) result = users.find((user) => user.emailNormalized === filter.emailNormalized);
      else if (filter.$or) result = users.find((user) => filter.$or.some((query) => Object.entries(query).every(([key, value]) => user[key] === value)));
      return { select: async () => result ?? null };
    }
    static all() { return users; }
  }
  return FakeUser;
}

test("OAuth callback requires the stored state before creating a user or session", async () => {
  let verificationCalls = 0;
  let sessionRotations = 0;
  const controller = createGoogleAuthController({
    identityService: {
      enabled: true,
      async authorizationRequest() { return { url: "https://accounts.google.com/authorize", codeVerifier: "verifier" }; },
      async verifyAuthorizationCode() { verificationCalls += 1; return { subject: "sub", email: "person@example.test" }; },
    },
    UserModel: createUserModel(),
    rotate: async () => { sessionRotations += 1; },
    publicAppUrl: "https://washday.example",
  });
  const req = { session: session(), query: {} };
  const startResponse = response();
  await controller.beginGoogleSignIn(req, startResponse);

  assert.equal(startResponse.redirectTo, "https://accounts.google.com/authorize");
  assert.match(req.session.googleOAuth.state, /^[A-Za-z0-9_-]{43}$/);
  assert.match(req.session.googleOAuth.nonce, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(req.session.googleOAuth.codeVerifier, "verifier");

  req.query = { code: "authorization-code", state: "wrong-state-".padEnd(43, "x") };
  const callbackResponse = response();
  await controller.completeGoogleSignIn(req, callbackResponse);

  assert.equal(verificationCalls, 0);
  assert.equal(sessionRotations, 0);
  assert.equal(new URL(callbackResponse.redirectTo).searchParams.get("error"), "google_signin_failed");
});

test("valid OAuth callback creates a verified account and rotates the session", async () => {
  const model = createUserModel();
  let verifiedWith;
  let rotatedWith;
  const controller = createGoogleAuthController({
    identityService: {
      enabled: true,
      async authorizationRequest() { return { url: "https://accounts.google.com/authorize", codeVerifier: "pkce-verifier" }; },
      async verifyAuthorizationCode(...args) { verifiedWith = args; return { subject: "google-subject-123456789012", email: "resident@example.test" }; },
    },
    UserModel: model,
    rotate: async (...args) => { rotatedWith = args.slice(1); },
    publicAppUrl: "https://washday.example",
  });
  const req = { session: session(), query: {} };
  await controller.beginGoogleSignIn(req, response());
  const pending = { ...req.session.googleOAuth };
  req.query = { code: "authorization-code", state: pending.state };
  const callbackResponse = response();
  await controller.completeGoogleSignIn(req, callbackResponse);

  assert.deepEqual(verifiedWith, ["authorization-code", pending.nonce, "pkce-verifier"]);
  assert.deepEqual(rotatedWith, ["google-user-1", "google"]);
  assert.equal(model.all().length, 1);
  assert.equal(model.all()[0].emailVerifiedAt instanceof Date, true);
  assert.equal(model.all()[0].passwordHash, undefined);
  assert.equal(callbackResponse.redirectTo, "https://washday.example/dashboard");
});
