import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { createGeminiVisionService } from "../src/services/geminiVision.js";

const imageBuffer = await sharp({ create: { width: 32, height: 24, channels: 3, background: "#315b7d" } }).png().toBuffer();

test("vision service stays disabled unless a server API key is configured", async () => {
  const service = createGeminiVisionService({ apiKey: "" });
  assert.equal(service.enabled, false);
  await assert.rejects(service.analyzeLaundryPhotos({ handoffPhotos: [{ buffer: imageBuffer }], closetItems: [] }), /not configured/);
});

test("vision service sends compressed images and maps only known closet references", async () => {
  let request;
  const service = createGeminiVisionService({
    apiKey: "server-only-test-key",
    model: "gemini-test-vision",
    fetchImpl: async (url, options) => {
      request = { url, options, body: JSON.parse(options.body) };
      return {
        ok: true,
        json: async () => ({
          model: "gemini-test-vision",
          output_text: JSON.stringify({ garments: [{
            description: "Blue short-sleeve shirt",
            category: "T-shirt",
            box_2d: [100, 120, 800, 850],
            candidate_refs: ["C1", "C999"],
            confidence_band: "medium",
            review_reason: "The print pattern is not clearly visible.",
          }] }),
        }),
      };
    },
  });
  const closetItem = { _id: "closet-item-1", name: "Blue graphic tee", category: "T-shirt", photoBuffer: imageBuffer };

  const result = await service.analyzeLaundryPhotos({
    handoffPhotos: [{ buffer: imageBuffer, contentType: "image/png" }],
    closetItems: [closetItem],
  });

  assert.equal(request.url, "https://generativelanguage.googleapis.com/v1beta/interactions");
  assert.equal(request.options.headers["x-goog-api-key"], "server-only-test-key");
  assert.equal(request.body.model, "gemini-test-vision");
  const uploadedImage = Buffer.from(request.body.input.find((part) => part.type === "image").data, "base64");
  assert.equal((await sharp(uploadedImage).metadata()).format, "jpeg");
  assert.deepEqual(result.garments[0].candidateItemIds, ["closet-item-1"]);
  assert.equal(result.garments[0].confidenceBand, "medium");
  assert.match(result.photoHashes[0], /^[a-f\d]{64}$/);
});

test("vision service rejects malformed structured model output", async () => {
  const service = createGeminiVisionService({
    apiKey: "server-only-test-key",
    fetchImpl: async () => ({ ok: true, json: async () => ({ output_text: "not json" }) }),
  });
  await assert.rejects(service.analyzeLaundryPhotos({ handoffPhotos: [{ buffer: imageBuffer }], closetItems: [] }));
});

test("vision service maps provider failures without exposing provider response bodies", async () => {
  const service = createGeminiVisionService({
    apiKey: "server-only-test-key",
    fetchImpl: async () => ({ ok: false, status: 429, text: async () => "sensitive provider body" }),
  });
  await assert.rejects(service.analyzeLaundryPhotos({ handoffPhotos: [{ buffer: imageBuffer }], closetItems: [] }), (error) => {
    assert.equal(error.code, "VISION_PROVIDER_ERROR");
    assert.equal(error.status, 429);
    assert.equal(error.message.includes("sensitive provider body"), false);
    return true;
  });
});
