import mongoose from "mongoose";

const laundrySessionSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  source: { type: String, enum: ["manual", "photo_assisted"], default: "manual", required: true },
  handoffReview: { type: mongoose.Schema.Types.ObjectId, ref: "HandoffReview", default: null },
  events: [{ type: mongoose.Schema.Types.ObjectId, ref: "LaundryEvent", required: true }],
  expectedItemCount: { type: Number, required: true, min: 1, max: 100 },
  status: { type: String, enum: ["in_progress", "completed"], default: "in_progress", required: true },
  startedAt: { type: Date, required: true, default: Date.now },
  finishedAt: { type: Date, default: null },
}, { timestamps: true });

laundrySessionSchema.index({ owner: 1, startedAt: -1 });

export const LaundrySession = mongoose.model("LaundrySession", laundrySessionSchema);
