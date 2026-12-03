import test from "node:test";
import assert from "node:assert/strict";
import { assertDemoSeedAllowed } from "../src/utils/demoSeed.js";

test("demo seeding is allowed only for development demo mode", () => {
  assert.doesNotThrow(() => assertDemoSeedAllowed({ nodeEnv: "development", deploymentMode: "demo" }));
});

test("demo seeding refuses production configuration", () => {
  assert.throws(
    () => assertDemoSeedAllowed({ nodeEnv: "production", deploymentMode: "demo" }),
    /only be seeded in NODE_ENV=development/,
  );
  assert.throws(
    () => assertDemoSeedAllowed({ nodeEnv: "development", deploymentMode: "production" }),
    /only be seeded in NODE_ENV=development/,
  );
});
