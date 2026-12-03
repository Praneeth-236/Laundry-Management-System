import bcrypt from "bcryptjs";
import { env } from "../src/config/env.js";
import { connectDatabase, closeDatabase } from "../src/config/database.js";
import { ClothingItem } from "../src/models/ClothingItem.js";
import { User } from "../src/models/User.js";
import { assertDemoSeedAllowed } from "../src/utils/demoSeed.js";

assertDemoSeedAllowed({ nodeEnv: env.NODE_ENV, deploymentMode: env.DEPLOYMENT_MODE });

const demoAccount = {
  username: "demo_resident",
  usernameNormalized: "demo_resident",
  email: "demo_resident@example.test",
  emailNormalized: "demo_resident@example.test",
  laundryDays: ["Monday", "Thursday"],
  categories: ["Everyday", "Sportswear"],
};

const demoItems = [
  ["Blue hoodie", "Everyday"],
  ["White T-shirt", "Everyday"],
  ["Black track pants", "Sportswear"],
  ["Grey socks", "Everyday"],
];

try {
  await connectDatabase();
  const passwordHash = await bcrypt.hash("washday-demo-passphrase-2026", 12);
  const user = await User.findOneAndUpdate(
    { usernameNormalized: demoAccount.usernameNormalized },
    { $setOnInsert: { ...demoAccount, passwordHash } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );

  for (const [name, category] of demoItems) {
    await ClothingItem.updateOne(
      { owner: user._id, name, category },
      { $setOnInsert: { owner: user._id, name, category } },
      { upsert: true },
    );
  }

  console.info(`Demo account ready: ${demoAccount.username} / washday-demo-passphrase-2026`);
  console.info(`Seeded ${demoItems.length} fictional clothing items.`);
} finally {
  await closeDatabase();
}
