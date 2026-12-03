import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: './test/global-setup.ts',
    // The integration tests share one test database, so files run one at a time.
    fileParallelism: false,
  },
});
