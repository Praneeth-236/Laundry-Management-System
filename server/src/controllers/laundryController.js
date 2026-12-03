import { Types } from "mongoose";
import { ClothingItem } from "../models/ClothingItem.js";
import { LaundryEvent } from "../models/LaundryEvent.js";
import { LaundrySession } from "../models/LaundrySession.js";
import { HandoffReview } from "../models/HandoffReview.js";
import { User } from "../models/User.js";
import { HttpError } from "../utils/httpError.js";
import { withTransaction } from "../utils/transactions.js";
import { objectIdSchema, sendLaundrySchema } from "../validation/schemas.js";

export async function getLaundryOverview(req, res) {
  const [user, availableItems, history, sessions] = await Promise.all([
    User.findById(req.session.userId).select("laundryDays").lean(),
    ClothingItem.find({ owner: req.session.userId, status: "available", archivedAt: null })
      .sort({ category: 1, name: 1 }).lean(),
    LaundryEvent.find({ owner: req.session.userId })
      .sort({ sentAt: -1 }).limit(100).populate("item", "name category").lean(),
    LaundrySession.find({ owner: req.session.userId })
      .sort({ startedAt: -1 }).limit(20).lean(),
  ]);
  const sessionEvents = sessions.length ? await LaundryEvent.find({
    owner: req.session.userId,
    session: { $in: sessions.map((session) => session._id) },
  }).populate("item", "name category").lean() : [];
  const eventsBySession = new Map();
  for (const event of sessionEvents) {
    const key = event.session.toString();
    eventsBySession.set(key, [...(eventsBySession.get(key) ?? []), event]);
  }
  const currentDay = new Intl.DateTimeFormat("en", { weekday: "long" }).format(new Date());
  res.json({
    laundryDays: user?.laundryDays ?? [],
    currentDay,
    canSubmit: Boolean(user?.laundryDays.includes(currentDay)),
    availableItems,
    history: history.filter((event) => event.item),
    sessions: sessions.map((session) => {
      const events = (eventsBySession.get(session._id.toString()) ?? []).filter((event) => event.item);
      return {
        _id: session._id,
        status: session.status,
        source: session.source,
        startedAt: session.startedAt,
        finishedAt: session.finishedAt,
        expectedItemCount: session.expectedItemCount,
        returnedCount: events.filter((event) => event.status === "returned").length,
        missingCount: events.filter((event) => event.status === "missing").length,
        unresolvedCount: events.filter((event) => ["pending", "needs_review"].includes(event.status)).length,
        events,
      };
    }),
  });
}

export async function sendToLaundry(req, res) {
  const parsed = sendLaundrySchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues.map((issue) => issue.message).join(" "), "INVALID_INPUT");
  }
  const itemIds = parsed.data.itemIds.map((id) => new Types.ObjectId(id));
  const handoffReviewId = parsed.data.handoffReviewId ? new Types.ObjectId(parsed.data.handoffReviewId) : null;
  const user = await User.findById(req.session.userId).select("laundryDays").lean();
  const currentDay = new Intl.DateTimeFormat("en", { weekday: "long" }).format(new Date());
  if (!user?.laundryDays.includes(currentDay)) {
    throw new HttpError(409, `Your laundry schedule does not allow submissions today (${currentDay}).`, "SCHEDULE_CLOSED");
  }

  const sentAt = new Date();
  await withTransaction(async (session) => {
    const handoffReview = handoffReviewId ? await HandoffReview.findOne({
      _id: handoffReviewId,
      owner: req.session.userId,
      status: "awaiting_confirmation",
      expiresAt: { $gt: sentAt },
    }).session(session) : null;
    if (handoffReviewId && !handoffReview) {
      throw new HttpError(409, "This photo review expired or was already used. Analyze the photos again or select items manually.", "HANDOFF_REVIEW_EXPIRED");
    }
    const available = await ClothingItem.find({
      _id: { $in: itemIds }, owner: req.session.userId, status: "available", archivedAt: null,
    }).select("_id").session(session).lean();
    if (available.length !== itemIds.length) {
      throw new HttpError(409, "One or more selected items are no longer available.", "ITEMS_CHANGED");
    }

    const returnSession = await LaundrySession.create([{
      owner: req.session.userId,
      source: handoffReviewId ? "photo_assisted" : "manual",
      handoffReview: handoffReviewId,
      expectedItemCount: itemIds.length,
      startedAt: sentAt,
    }], { session });
    const events = await LaundryEvent.insertMany(itemIds.map((itemId) => ({
      owner: req.session.userId,
      item: itemId,
      session: returnSession[0]._id,
      sentAt,
      status: "pending",
    })), { session, ordered: true });
    returnSession[0].events = events.map((event) => event._id);
    await returnSession[0].save({ session });

    const updated = await ClothingItem.updateMany(
      { _id: { $in: itemIds }, owner: req.session.userId, status: "available", archivedAt: null },
      { $set: { status: "in_laundry" } },
      { session },
    );
    if (updated.modifiedCount !== itemIds.length) {
      throw new HttpError(409, "The selected items changed while this request was being saved.", "ITEMS_CHANGED");
    }

    if (handoffReview) {
      handoffReview.status = "confirmed";
      handoffReview.selectedItemIds = itemIds;
      handoffReview.laundrySession = returnSession[0]._id;
      handoffReview.confirmedAt = sentAt;
      handoffReview.expiresAt = new Date(sentAt.getTime() + 90 * 24 * 60 * 60 * 1000);
      await handoffReview.save({ session });
    }
  });

  res.status(201).json({ message: `${itemIds.length} item(s) added to this laundry cycle.` });
}

async function finishEvent(req, res, resultStatus) {
  const eventId = objectIdSchema.safeParse(req.params.eventId);
  if (!eventId.success) throw new HttpError(400, "Invalid laundry record.", "INVALID_ID");
  const returnedAt = resultStatus === "returned" ? new Date() : null;
  const lostAt = resultStatus === "missing" ? new Date() : null;

  await withTransaction(async (session) => {
    const event = await LaundryEvent.findOne({
      _id: eventId.data, owner: req.session.userId, status: { $in: ["pending", "needs_review"] },
    }).session(session);
    if (!event) throw new HttpError(404, "That laundry record is not pending.", "EVENT_NOT_FOUND");

    const itemStatus = resultStatus === "returned" ? "available" : "missing";
    const item = await ClothingItem.findOneAndUpdate(
      { _id: event.item, owner: req.session.userId, status: "in_laundry", archivedAt: null },
      { $set: {
        status: itemStatus,
        lastWashedAt: returnedAt,
        lostAt,
      } },
      { new: true, session },
    );
    if (!item) throw new HttpError(409, "The clothing item is no longer in this laundry cycle.", "INVALID_ITEM_STATE");

    event.status = resultStatus;
    event.returnedAt = returnedAt;
    await event.save({ session });
    if (event.session) {
      const unresolvedCount = await LaundryEvent.countDocuments({
        owner: req.session.userId,
        session: event.session,
        status: { $in: ["pending", "needs_review"] },
      }).session(session);
      if (unresolvedCount === 0) {
        await LaundrySession.updateOne(
          { _id: event.session, owner: req.session.userId, status: "in_progress" },
          { $set: { status: "completed", finishedAt: new Date() } },
          { session },
        );
      }
    }
  });

  res.json({ message: resultStatus === "returned" ? "Item marked as returned." : "Item marked missing." });
}

export async function markReturned(req, res) {
  await finishEvent(req, res, "returned");
}

export async function markMissingFromLaundry(req, res) {
  await finishEvent(req, res, "missing");
}

export async function markNeedsReview(req, res) {
  const eventId = objectIdSchema.safeParse(req.params.eventId);
  if (!eventId.success) throw new HttpError(400, "Invalid laundry record.", "INVALID_ID");
  const event = await LaundryEvent.findOneAndUpdate(
    { _id: eventId.data, owner: req.session.userId, status: "pending" },
    { $set: { status: "needs_review" } },
    { new: true },
  );
  if (!event) throw new HttpError(404, "That laundry record is not pending.", "EVENT_NOT_FOUND");
  res.json({ message: "This item is flagged for review and remains in your laundry count." });
}
