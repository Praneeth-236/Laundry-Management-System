import { app } from "./app.js";
import { closeDatabase, connectDatabase } from "./config/database.js";
import { env } from "./config/env.js";
import { startLaundryReminderWorker } from "./services/laundryReminders.js";

await connectDatabase();
const reminderWorker = startLaundryReminderWorker();
void reminderWorker.runOnce();
const server = app.listen(env.PORT, () => {
  console.info(`Laundry API listening on http://localhost:${env.PORT}`);
});
// Bound request lifetimes so a client cannot keep a deployment alive forever.
server.requestTimeout = 30_000;
server.headersTimeout = 35_000;

let isClosing = false;
async function shutdown(signal) {
  if (isClosing) return;
  isClosing = true;
  console.info(`${signal} received; closing the server.`);
  const forceClose = setTimeout(() => {
    console.error("Server shutdown exceeded 10 seconds; closing remaining connections.");
    server.closeIdleConnections?.();
    server.closeAllConnections?.();
  }, 10_000);
  forceClose.unref();
  server.close(async (error) => {
    clearTimeout(forceClose);
    reminderWorker.stop();
    await reminderWorker.drain();
    const results = await Promise.allSettled([closeDatabase(), app.locals.sessionStore.close()]);
    const failure = results.find((result) => result.status === "rejected");
    if (error || failure) {
      console.error("Server shutdown failed:", error ?? failure.reason);
      process.exitCode = 1;
    }
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
