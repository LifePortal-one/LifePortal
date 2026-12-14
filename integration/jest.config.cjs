/**
 * Integration tests (issue #22): the real API against a real MongoDB. Not part of `npm run
 * check`, which must stay fast and need no database. Run with `npm run test:integration`; see
 * `docs/runbooks/offline-sync.md`.
 *
 * Run one file at a time, but not with `--runInBand`: every file starts the API and leaves about 20 MB
 * behind, and with 90 of them one process ran out of memory. The script renews it past 1 GB (LP-441).
 */
module.exports = {
  displayName: 'integration',
  rootDir: '..',
  roots: ['<rootDir>/integration'],
  testMatch: ['<rootDir>/integration/**/*.integration.ts'],
  testEnvironment: 'node',
  transform: {
    '^.+\\.[tj]sx?$': ['ts-jest', { tsconfig: '<rootDir>/integration/tsconfig.json' }],
  },
  moduleNameMapper: {
    '^@life-portal/shared-types$': '<rootDir>/libs/shared/types/src/index.ts',
    '^@life-portal/shared-domain$': '<rootDir>/libs/shared/domain/src/index.ts',
  },
  moduleFileExtensions: ['ts', 'tsx', 'js', 'json'],
  testTimeout: 60_000,
};
