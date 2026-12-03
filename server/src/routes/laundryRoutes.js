import { Router } from "express";
import { getLaundryOverview, markMissingFromLaundry, markNeedsReview, markReturned, sendToLaundry } from "../controllers/laundryController.js";
import { asyncRoute } from "../middleware/asyncRoute.js";
import { requireAuthentication } from "../middleware/authentication.js";
import { rateLimit } from "express-rate-limit";
import multer from "multer";
import { MongoRateLimitStore } from "../middleware/mongoRateLimitStore.js";
import { getVisionAvailability, previewPhotoHandoff } from "../controllers/handoffController.js";
import { HttpError } from "../utils/httpError.js";

export const laundryRoutes = Router();
const handoffUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 5, fields: 1, parts: 6, fieldSize: 8 * 1024 },
  fileFilter(_req, file, callback) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) {
      return callback(new HttpError(400, "Use PNG, JPEG, or WebP photos.", "INVALID_IMAGE"));
    }
    callback(null, true);
  },
});
const handoffVisionLimiter = rateLimit({
  store: new MongoRateLimitStore({ prefix: "washday:vision-handoffs:" }),
  windowMs: 24 * 60 * 60 * 1000,
  limit: 5,
  keyGenerator: (req) => req.session.userId,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "VISION_LIMIT", message: "You have used today's photo suggestions. Continue by selecting items manually." } },
});

laundryRoutes.use(requireAuthentication);
laundryRoutes.get("/vision", asyncRoute(getVisionAvailability));
laundryRoutes.post("/handoff-preview", handoffUpload.array("photos", 5), handoffVisionLimiter, asyncRoute(previewPhotoHandoff));
laundryRoutes.get("/", asyncRoute(getLaundryOverview));
laundryRoutes.post("/", asyncRoute(sendToLaundry));
laundryRoutes.post("/:eventId/return", asyncRoute(markReturned));
laundryRoutes.post("/:eventId/missing", asyncRoute(markMissingFromLaundry));
laundryRoutes.post("/:eventId/review", asyncRoute(markNeedsReview));
