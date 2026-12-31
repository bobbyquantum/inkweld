import { defineConfig } from 'vitest/config';

/**
 * Vitest configuration for the `@inkweld/async` shared package.
 *
 * Tests live in `./test` and import the package's source directly via
 * relative paths so coverage is measured against `./src`. Coverage is
 * emitted as `lcov` for SonarCloud (see `sonar-project.properties`).
 */
export default defineConfig({
  test: {
    include: ['test/**/*.spec.ts'],
    environment: 'node',
    // One test checks that a page nobody needs any more can be collected.
    execArgv: ['--expose-gc'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.d.ts'],
      reporter: ['text', 'lcov', 'json-summary'],
      reportsDirectory: 'coverage',
      thresholds: {
        statements: 80,
        functions: 80,
        lines: 80,
        branches: 60,
      },
    },
  },
});
