export function assertDemoSeedAllowed({
  nodeEnv = process.env.NODE_ENV,
  deploymentMode = process.env.DEPLOYMENT_MODE,
} = {}) {
  if (nodeEnv !== "development" || deploymentMode !== "demo") {
    throw new Error("Demo data can only be seeded in NODE_ENV=development with DEPLOYMENT_MODE=demo.");
  }
}
