import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // why: what a page reads next waits on a service and on the trigger of the other page, which a busy machine
    // takes more than the defaults of five seconds a test and one second a poll for.
    testTimeout: 30_000,
    expect: { poll: { timeout: 10_000 } },
  },
});
