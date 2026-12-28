import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Many tests start real shells, Git and servers. A busy Windows machine needs longer than 5 s.
    testTimeout: 20_000,
    hookTimeout: 30_000,
    // Not split into projects: folders listed there would ignore the limits above.
    include: ['{apps,packages}/**/tests/**/*.test.ts'],
  },
});
