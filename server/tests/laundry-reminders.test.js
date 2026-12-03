import test from "node:test";
import assert from "node:assert/strict";
process.env.NODE_ENV = "test";
process.env.SESSION_SECRET = "laundry-reminder-tests-session-secret-0123456789";
const { createLaundryReminderWorker, getLocalReminderSlot } = await import("../src/services/laundryReminders.js");

function query(value) {
  return { select() { return this; }, lean() { return Promise.resolve(value); } };
}

test("reminder slot follows local time and weekday across UTC offsets", () => {
  const india = getLocalReminderSlot(new Date("2026-12-01T12:00:00.000Z"), "Asia/Kolkata");
  assert.deepEqual(india, { weekday: "Tuesday", localDate: "2026-12-01" });

  const losAngeles = getLocalReminderSlot(new Date("2026-12-02T01:30:00.000Z"), "America/Los_Angeles");
  assert.deepEqual(losAngeles, { weekday: "Tuesday", localDate: "2026-12-01" });
  assert.equal(getLocalReminderSlot(new Date("2026-12-01T11:59:00.000Z"), "Asia/Kolkata"), null);
  assert.equal(getLocalReminderSlot(new Date("2026-12-01T12:30:00.000Z"), "Invalid/Timezone"), null);
});

test("local reminder slots stay at 5:30 PM across daylight-saving changes", () => {
  assert.deepEqual(getLocalReminderSlot(new Date("2026-03-08T01:30:00.000Z"), "America/Los_Angeles"), {
    weekday: "Saturday", localDate: "2026-03-07",
  });
  assert.deepEqual(getLocalReminderSlot(new Date("2026-03-09T00:30:00.000Z"), "America/Los_Angeles"), {
    weekday: "Sunday", localDate: "2026-03-08",
  });
  assert.deepEqual(getLocalReminderSlot(new Date("2026-11-02T01:30:00.000Z"), "America/Los_Angeles"), {
    weekday: "Sunday", localDate: "2026-11-01",
  });
});

test("worker enqueues only opted-in residents whose local laundry day has arrived", async () => {
  const jobs = [];
  const residents = [
    { _id: "india-tuesday", timezone: "Asia/Kolkata", laundryDays: ["Tuesday"] },
    { _id: "wrong-day", timezone: "Asia/Kolkata", laundryDays: ["Wednesday"] },
    { _id: "la-tuesday", timezone: "America/Los_Angeles", laundryDays: ["Tuesday"] },
  ];
  const worker = createLaundryReminderWorker({
    UserModel: { find: () => query(residents) },
    OutboxModel: { insertMany: async (records) => { jobs.push(...records); return records; } },
    mailer: { enabled: true },
    clock: () => new Date("2026-12-01T12:00:00.000Z"),
  });

  const inserted = await worker.enqueueDueReminders();
  assert.equal(inserted, 1);
  assert.equal(jobs[0].owner, "india-tuesday");
  assert.equal(jobs[0].localDate, "2026-12-01");
  assert.equal(jobs[0].reminderType, "laundry_day");
});

test("worker sends a reminder and records its delivery", async () => {
  const updates = [];
  const sent = [];
  const at = new Date("2026-12-01T12:00:00.000Z");
  const job = { _id: { toString: () => "reminder-1" }, owner: "resident-1", localDate: "2026-12-01", attempts: 1 };
  const worker = createLaundryReminderWorker({
    UserModel: { findOne: () => query({ username: "mira", email: "mira@example.test", laundryDays: ["Tuesday"] }) },
    OutboxModel: {
      findOneAndUpdate: async () => job,
      updateOne: async (...args) => updates.push(args),
    },
    mailer: { enabled: true, sendLaundryReminder: async (message) => sent.push(message) },
    clock: () => at,
  });

  assert.equal(await worker.deliverOne(), true);
  assert.deepEqual(sent, [{ email: "mira@example.test", username: "mira", localDate: "2026-12-01" }]);
  assert.equal(updates[0][1].$set.status, "sent");
  assert.equal(updates[0][1].$set.sentAt, at);
});

test("worker cancels a queued reminder after the resident pauses reminders", async () => {
  const updates = [];
  const worker = createLaundryReminderWorker({
    UserModel: { findOne: () => query(null) },
    OutboxModel: {
      findOneAndUpdate: async () => ({ _id: { toString: () => "reminder-2" }, attempts: 1 }),
      updateOne: async (...args) => updates.push(args),
    },
    mailer: { enabled: true, sendLaundryReminder: async () => assert.fail("cancelled reminders must not send") },
  });

  assert.equal(await worker.deliverOne(new Date("2026-12-01T12:00:00.000Z")), true);
  assert.equal(updates[0][1].$set.status, "cancelled");
});

test("worker retries failures with bounded backoff without logging message content", async () => {
  const updates = [];
  const logs = [];
  const at = new Date("2026-12-01T12:00:00.000Z");
  const worker = createLaundryReminderWorker({
    UserModel: { findOne: () => query({ username: "mira", email: "mira@example.test", laundryDays: ["Tuesday"] }) },
    OutboxModel: {
      findOneAndUpdate: async () => ({ _id: { toString: () => "reminder-3" }, owner: "resident-1", localDate: "2026-12-01", attempts: 2 }),
      updateOne: async (...args) => updates.push(args),
    },
    mailer: { enabled: true, sendLaundryReminder: async () => { throw new Error("private provider response"); } },
    clock: () => at,
    logger: { error: (...args) => logs.push(args) },
  });

  assert.equal(await worker.deliverOne(), true);
  assert.equal(updates[0][1].$set.status, "pending");
  assert.equal(updates[0][1].$set.nextAttemptAt.getTime(), at.getTime() + 2 * 60_000);
  assert.equal(logs.length, 1);
  assert.equal(JSON.stringify(logs).includes("private provider response"), false);
});
