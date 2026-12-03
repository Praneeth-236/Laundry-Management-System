import mongoose from "mongoose";

export function liveness(_req, res) {
  res.status(200).json({ status: "ok" });
}

export function health(_req, res) {
  const databaseReady = mongoose.connection.readyState === 1;
  res.status(databaseReady ? 200 : 503).json({
    status: databaseReady ? "ok" : "degraded",
    database: databaseReady ? "connected" : "disconnected",
  });
}
