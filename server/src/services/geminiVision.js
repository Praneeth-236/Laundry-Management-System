import { createHash } from "node:crypto";
import sharp from "sharp";
import { z } from "zod";

const responseSchema = {
  type: "object",
  properties: {
    garments: {
      type: "array",
      items: {
        type: "object",
        properties: {
          description: { type: "string" },
          category: { type: "string" },
          box_2d: { type: "array", items: { type: "integer" } },
          candidate_refs: { type: "array", items: { type: "string" } },
          confidence_band: { type: "string", enum: ["high", "medium", "low"] },
          review_reason: { type: "string" },
        },
        required: ["description", "category", "box_2d", "candidate_refs", "confidence_band", "review_reason"],
      },
    },
  },
  required: ["garments"],
};

const modelResponseSchema = z.object({
  garments: z.array(z.object({
    description: z.string().trim().min(1).max(160),
    category: z.string().trim().min(1).max(32),
    box_2d: z.array(z.number().int().min(0).max(1000)).length(4),
    candidate_refs: z.array(z.string().regex(/^C\d{1,3}$/)).max(20),
    confidence_band: z.enum(["high", "medium", "low"]),
    review_reason: z.string().trim().min(1).max(240),
  }).strict()).max(50),
}).strict();

function promptForCloset(closetItems, referencedItems) {
  const allCloset = closetItems.map((item, index) => `- C${index + 1}: ${item.name} (${item.category})`).join("\n");
  const photoReferences = referencedItems.map(({ item, reference }) => `- ${reference}: ${item.name} (${item.category})`).join("\n");
  return `You are a laundry intake assistant. Detect clearly visible individual garments in the new laundry photos, then suggest which personal closet items they could be. Do not claim certainty and do not invent item IDs.\n\nCloset items and their exact IDs:\n${allCloset || "(empty)"}\n\nCloset photo reference labels (compare visually when present):\n${photoReferences || "(no closet reference photos)"}\n\nReturn a JSON object with a garments array. For each distinct visible garment, include: a short visual description; the closest broad category; box_2d as [ymin,xmin,ymax,xmax] normalized 0-1000 for the NEW laundry photo where it appears; candidate_refs containing only the closet IDs above that plausibly match (it may be empty); confidence_band as a rough, uncalibrated high/medium/low review hint; and review_reason explaining uncertainty in plain language. If clothes overlap too much to distinguish, say so in review_reason and do not guess a unique match. The model cannot prove physical presence. The resident must review and confirm all selected items. No garment should be silently added to laundry.`;
}

export async function normalizeVisionImage(buffer, sharpImpl = sharp) {
  return sharpImpl(buffer, { limitInputPixels: 20_000_000 })
    .rotate()
    .resize({ width: 768, height: 768, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 72, mozjpeg: true })
    .toBuffer();
}

export function createGeminiVisionService({ apiKey, model = "gemini-3.8-flash", fetchImpl = fetch, sharpImpl = sharp, timeoutMs = 30_000 } = {}) {
  const enabled = Boolean(apiKey);

  return Object.freeze({
    enabled,
    model,
    async analyzeLaundryPhotos({ handoffPhotos, closetItems }) {
      if (!enabled) throw new Error("Vision provider is not configured.");
      if (!handoffPhotos.length) throw new TypeError("At least one laundry photo is required.");

      const referenceItems = closetItems.slice(0, 100).filter((item) => item.photoBuffer).slice(0, 20).map((item) => ({
        item,
        reference: `C${closetItems.indexOf(item) + 1}`,
      }));
      const consideredItems = closetItems.slice(0, 100);
      const input = [{ type: "text", text: promptForCloset(consideredItems, referenceItems) }];
      for (const [index, photo] of handoffPhotos.entries()) {
        input.push({ type: "text", text: `New laundry photo A${index + 1}:` });
        const image = await normalizeVisionImage(photo.buffer, sharpImpl);
        input.push({ type: "image", data: image.toString("base64"), mime_type: "image/jpeg" });
      }
      for (const { item, reference } of referenceItems) {
        input.push({ type: "text", text: `Closet reference ${reference}: ${item.name}, ${item.category}.` });
        const image = await normalizeVisionImage(item.photoBuffer, sharpImpl);
        input.push({ type: "image", data: image.toString("base64"), mime_type: "image/jpeg" });
      }

      const response = await fetchImpl("https://generativelanguage.googleapis.com/v1beta/interactions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
          "Api-Revision": "2026-05-20",
        },
        body: JSON.stringify({
          model,
          input,
          response_format: { type: "text", mime_type: "application/json", schema: responseSchema },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        const error = new Error("The vision provider could not analyze these photos.");
        error.code = "VISION_PROVIDER_ERROR";
        error.status = response.status;
        throw error;
      }
      const payload = await response.json();
      const rawText = payload?.output_text;
      if (typeof rawText !== "string") throw new Error("The vision provider returned no structured result.");
      const parsed = modelResponseSchema.parse(JSON.parse(rawText));
      const idsByReference = new Map(consideredItems.map((item, index) => [`C${index + 1}`, item._id.toString()]));
      const allowedIds = new Set(consideredItems.map((item) => item._id.toString()));
      const garments = parsed.garments.map((garment) => ({
        description: garment.description,
        category: garment.category,
        box2d: garment.box_2d,
        candidateItemIds: [...new Set(garment.candidate_refs.map((reference) => idsByReference.get(reference)).filter((id) => id && allowedIds.has(id)))],
        confidenceBand: garment.confidence_band,
        reviewReason: garment.review_reason,
      }));
      return {
        model: payload?.model ?? model,
        garments,
        photoHashes: handoffPhotos.map(({ buffer }) => createHash("sha256").update(buffer).digest("hex")),
      };
    },
  });
}
