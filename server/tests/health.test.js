import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { health, liveness } from "../src/controllers/healthController.js";

function responseRecorder() {
  return {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test("liveness remains healthy without a database connection", () => {
  const response = responseRecorder();
  liveness({}, response);
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body, { status: "ok" });
});

test("readiness returns unavailable when MongoDB is disconnected", () => {
  assert.notEqual(mongoose.connection.readyState, 1);
  const response = responseRecorder();
  health({}, response);
  assert.equal(response.statusCode, 503);
  assert.deepEqual(response.body, { status: "degraded", database: "disconnected" });
});
