import mongoose from "mongoose";

const garmentSuggestionSchema = new mongoose.Schema({
  description: { type: String, required: true, maxlength: 160 },
  category: { type: String, required: true, maxlength: 32 },
  box2d: { type: [Number], required: true, validate: (value) => value.length === 4 },
  candidateItemIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "ClothingItem" }],
  confidenceBand: { type: String, enum: ["high", "medium", "low"], required: true },
  reviewReason: { type: String, required: true, maxlength: 240 },
}, { _id: false });

const handoffReviewSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  provider: { type: String, enum: ["google-gemini"], required: true },
  model: { type: String, required: true, maxlength: 80 },
  photoHashes: [{ type: String, match: /^[a-f0-9]{64}$/ }],
  consentedAt: { type: Date, required: true },
  suggestions: { type: [garmentSuggestionSchema], default: [] },
  status: { type: String, enum: ["awaiting_confirmation", "confirmed", "abandoned"], default: "awaiting_confirmation" },
  selectedItemIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "ClothingItem" }],
  laundrySession: { type: mongoose.Schema.Types.ObjectId, ref: "LaundrySession", default: null },
  expiresAt: { type: Date, required: true },
  confirmedAt: { type: Date, default: null },
}, { timestamps: true });

handoffReviewSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
handoffReviewSchema.index({ owner: 1, createdAt: -1 });

export const HandoffReview = mongoose.model("HandoffReview", handoffReviewSchema);
