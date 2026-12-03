import test from "node:test";
import assert from "node:assert/strict";
import { User } from "../src/models/User.js";

test("a verified Google account can be represented without a local password hash", async () => {
  const user = new User({
    username: "g123456789012",
    usernameNormalized: "g123456789012",
    email: "resident@example.test",
    emailNormalized: "resident@example.test",
    emailVerifiedAt: new Date(),
    googleSubject: "google-subject-123",
  });

  await user.validate();
  assert.equal(user.passwordHash, undefined);
  assert.ok(User.schema.indexes().some(([keys, options]) => keys.googleSubject === 1 && options.unique && options.sparse));
});
