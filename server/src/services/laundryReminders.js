import { ReminderOutbox } from "../models/ReminderOutbox.js";
import { User } from "../models/User.js";
import { emailService } from "./email.js";

const minuteMs = 60_000;
const claimLeaseMs = 60_000;
const maxAttempts = 5;

export function getLocalReminderSlot(now, timezone) {
  let parts;
  try {
    parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      weekday: "long",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
  } catch {
    return null;
  }
  const local = Object.fromEntries(parts.filter(({ type }) => type !== "literal").map(({ type, value }) => [type, value]));
  const localMinutes = Number(local.hour) * 60 + Number(local.minute);
  if (localMinutes < 17 * 60 + 30 || localMinutes >= 18 * 60) return null;
  return {
    weekday: local.weekday,
    localDate: `${local.year}-${local.month}-${local.day}`,
  };
}

export function createLaundryReminderWorker({
  UserModel = User,
  OutboxModel = ReminderOutbox,
  mailer = emailService,
  clock = () => new Date(),
  logger = console,
} = {}) {
  let activeRun = null;

  async function enqueueDueReminders(now = clock()) {
    if (!mailer.enabled) return 0;
    const residents = await UserModel.find({
      laundryRemindersEnabled: true,
      email: { $type: "string" },
      emailVerifiedAt: { $type: "date" },
    }).select("laundryDays timezone").lean();
    const candidates = [];
    for (const resident of residents) {
      const slot = getLocalReminderSlot(now, resident.timezone || "UTC");
      if (!slot || !resident.laundryDays?.includes(slot.weekday)) continue;
      candidates.push({
        owner: resident._id,
        localDate: slot.localDate,
        reminderType: "laundry_day",
        dueAt: now,
        nextAttemptAt: now,
      });
    }
    if (!candidates.length) return 0;
    try {
      const inserted = await OutboxModel.insertMany(candidates, { ordered: false });
      return inserted.length;
    } catch (error) {
      if (error?.code !== 11000 && !error?.writeErrors?.every((writeError) => writeError.code === 11000)) throw error;
      return error.insertedDocs?.length ?? 0;
    }
  }

  async function deliverOne(now = clock()) {
    const job = await OutboxModel.findOneAndUpdate({
      dueAt: { $lte: now },
      attempts: { $lt: maxAttempts },
      $or: [
        { status: "pending", nextAttemptAt: { $lte: now } },
        { status: "sending", leaseUntil: { $lte: now } },
      ],
    }, {
      $set: { status: "sending", leaseUntil: new Date(now.getTime() + claimLeaseMs) },
      $inc: { attempts: 1 },
    }, { new: true, sort: { dueAt: 1, createdAt: 1 } });
    if (!job) return false;

    try {
      const resident = await UserModel.findOne({
        _id: job.owner,
        laundryRemindersEnabled: true,
        email: { $type: "string" },
        emailVerifiedAt: { $type: "date" },
      }).select("username email laundryDays timezone").lean();
      if (!resident || !resident.laundryDays?.length) {
        await OutboxModel.updateOne({ _id: job._id, status: "sending" }, { $set: { status: "cancelled", leaseUntil: null } });
        return true;
      }
      // A user's schedule or timezone can change after a job is queued. Recheck
      // the weekday using the stored local date before delivery.
      const weekday = new Intl.DateTimeFormat("en", { timeZone: "UTC", weekday: "long" }).format(new Date(`${job.localDate}T12:00:00Z`));
      if (!resident.laundryDays.includes(weekday)) {
        await OutboxModel.updateOne({ _id: job._id, status: "sending" }, { $set: { status: "cancelled", leaseUntil: null } });
        return true;
      }
      await mailer.sendLaundryReminder({ email: resident.email, username: resident.username, localDate: job.localDate });
      await OutboxModel.updateOne({ _id: job._id, status: "sending" }, {
        $set: { status: "sent", sentAt: now, leaseUntil: null },
      });
    } catch (error) {
      const exhausted = job.attempts >= maxAttempts;
      const backoffMs = Math.min(60 * minuteMs, 2 ** Math.max(0, job.attempts - 1) * minuteMs);
      await OutboxModel.updateOne({ _id: job._id, status: "sending" }, {
        $set: {
          status: exhausted ? "failed" : "pending",
          leaseUntil: null,
          nextAttemptAt: new Date(now.getTime() + backoffMs),
        },
      });
      logger.error("Laundry reminder delivery failed.", { reminderId: job._id.toString(), attempt: job.attempts });
    }
    return true;
  }

  function runOnce() {
    if (activeRun) return activeRun;
    activeRun = (async () => {
      try {
        if (!mailer.enabled) return;
        const now = clock();
        await OutboxModel.updateMany({ status: "sending", attempts: { $gte: maxAttempts }, leaseUntil: { $lte: now } }, { $set: { status: "failed", leaseUntil: null } });
        await enqueueDueReminders(now);
        for (let index = 0; index < 20 && await deliverOne(now); index += 1) { /* bounded batch */ }
      } catch (error) {
        logger.error("Laundry reminder worker tick failed.", { name: error?.name });
      } finally {
        activeRun = null;
      }
    })();
    return activeRun;
  }

  return Object.freeze({ enqueueDueReminders, deliverOne, runOnce });
}

export function startLaundryReminderWorker({ intervalMs = minuteMs, ...options } = {}) {
  const worker = createLaundryReminderWorker(options);
  let activeTick = Promise.resolve();
  const tick = () => { activeTick = worker.runOnce(); return activeTick; };
  const timer = setInterval(() => { void tick(); }, intervalMs);
  timer.unref?.();
  return Object.freeze({ worker, runOnce: tick, stop: () => clearInterval(timer), drain: () => activeTick });
}
