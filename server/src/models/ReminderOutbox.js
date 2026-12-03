import mongoose from "mongoose";

const reminderOutboxSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  localDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  reminderType: { type: String, enum: ["laundry_day"], required: true },
  dueAt: { type: Date, required: true },
  status: { type: String, enum: ["pending", "sending", "sent", "cancelled", "failed"], default: "pending" },
  attempts: { type: Number, default: 0 },
  nextAttemptAt: { type: Date, default: Date.now },
  leaseUntil: { type: Date, default: null },
  sentAt: { type: Date, default: null },
}, { timestamps: true });

reminderOutboxSchema.index({ owner: 1, localDate: 1, reminderType: 1 }, { unique: true });
reminderOutboxSchema.index({ status: 1, nextAttemptAt: 1, leaseUntil: 1, dueAt: 1 });
reminderOutboxSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

export const ReminderOutbox = mongoose.model("ReminderOutbox", reminderOutboxSchema);
