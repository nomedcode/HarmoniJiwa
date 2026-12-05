import { defineConfig } from "vitest/config";

// Runs against a real Amplify backend (local stack or a deployed preview):
//   AMPLIFY_BACKEND_URL=... AMPLIFY_BACKEND_PUBLISHABLE_KEY=... npm run test:integration
// Every test user it creates is deleted in afterAll, with their rows.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: "node",
    include: ["tests/integration/**/*.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
