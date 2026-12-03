import { ClothingItem } from "../models/ClothingItem.js";
import { HandoffReview } from "../models/HandoffReview.js";
import { photoStorage } from "../services/photoStorage.js";
import { geminiVision } from "../services/vision.js";
import { normalizeVisionImage } from "../services/geminiVision.js";
import { HttpError } from "../utils/httpError.js";

const imageSignatures = {
  "image/jpeg": Buffer.from([0xff, 0xd8, 0xff]),
  "image/png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  "image/webp": Buffer.from("RIFF"),
};
const reviewLifetimeMs = 30 * 60 * 1000;

async function streamToBuffer(stream, maxBytes = 5 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    const value = Buffer.from(chunk);
    size += value.length;
    if (size > maxBytes) return null;
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

function validateUpload(file) {
  const signature = imageSignatures[file.mimetype];
  const prefix = file.buffer.subarray(0, signature?.length ?? 0);
  if (!signature || !prefix.equals(signature) || (file.mimetype === "image/webp" && file.buffer.subarray(8, 12).toString("ascii") !== "WEBP")) {
    throw new HttpError(400, "Use a valid PNG, JPEG, or WebP photo.", "INVALID_IMAGE");
  }
}

export async function getVisionAvailability(_req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.json({ photoAssist: geminiVision.enabled, provider: geminiVision.enabled ? "google-gemini" : null });
}

export async function previewPhotoHandoff(req, res) {
  if (!geminiVision.enabled) throw new HttpError(503, "Photo assist is not configured. You can still select laundry items manually.", "VISION_NOT_CONFIGURED");
  if (req.body.photoConsent !== "true") throw new HttpError(400, "Confirm the photo-processing notice before requesting suggestions.", "PHOTO_CONSENT_REQUIRED");
  if (!Array.isArray(req.files) || req.files.length < 1 || req.files.length > 5) {
    throw new HttpError(400, "Choose between one and five laundry photos.", "INVALID_PHOTO_SET");
  }
  req.files.forEach(validateUpload);

  const availableItems = await ClothingItem.find({ owner: req.session.userId, status: "available", archivedAt: null })
    .sort({ category: 1, name: 1 }).limit(100).lean();
  if (!availableItems.length) throw new HttpError(409, "Add items to your closet before using photo assist.", "CLOSET_EMPTY");

  const referenceItems = [];
  for (const item of availableItems) {
    if (!item.photoKey || referenceItems.length >= 20) continue;
    const storedPhoto = await photoStorage.get(item.photoKey);
    if (!storedPhoto) continue;
    if (storedPhoto.contentLength > 5 * 1024 * 1024) continue;
    const original = await streamToBuffer(storedPhoto.body);
    if (!original) continue;
    referenceItems.push({ ...item, photoBuffer: await normalizeVisionImage(original) });
  }

  let analysis;
  try {
    analysis = await geminiVision.analyzeLaundryPhotos({
      handoffPhotos: req.files.map((file) => ({ buffer: file.buffer, contentType: file.mimetype })),
      closetItems: availableItems.map((item) => ({
        ...item,
        photoBuffer: referenceItems.find((reference) => reference._id.toString() === item._id.toString())?.photoBuffer,
      })),
    });
  } catch (error) {
    if (error?.code === "VISION_PROVIDER_ERROR") {
      throw new HttpError(503, "Photo suggestions are temporarily unavailable. Choose items manually and try again later.", "VISION_PROVIDER_UNAVAILABLE");
    }
    throw new HttpError(503, "Photo suggestions could not be prepared. Choose items manually and try again.", "VISION_ANALYSIS_FAILED");
  }

  const createdAt = new Date();
  const review = await HandoffReview.create({
    owner: req.session.userId,
    provider: "google-gemini",
    model: analysis.model,
    photoHashes: analysis.photoHashes,
    consentedAt: createdAt,
    suggestions: analysis.garments,
    expiresAt: new Date(createdAt.getTime() + reviewLifetimeMs),
  });
  res.status(201).json({
    handoffReviewId: review._id,
    expiresAt: review.expiresAt,
    suggestions: review.suggestions,
    manualReviewRequired: true,
  });
}
