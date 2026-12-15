import type { Config } from 'jest'

/**
 * Jest configuration for end-to-end tests.
 *
 * Lives separately from the unit-test config (`jest.config.ts`) so that the
 * coverage thresholds enforced for the unit suite never interfere with E2E
 * runs, and so that E2E specs can be discovered under `test/e2e/` rather than
 * inside `src/`.
 */
const config: Config = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: 'test/e2e',
  testMatch: ['**/*.e2e-spec.ts'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  // Binds each port-only `listen` of an e2e spec to 127.0.0.1: see the file header.
  setupFilesAfterEnv: ['<rootDir>/jest.loopback-listen.ts'],
  // Mirror the subpath aliases declared in tsconfig.json "paths" so e2e tests
  // and production code resolve the same module instance.
  moduleNameMapper: {
    '^@bymax-one/nest-logger$': '<rootDir>/../../src/server/index.ts',
    '^@bymax-one/nest-logger/shared$': '<rootDir>/../../src/shared/index.ts',
    '^@bymax-one/nest-logger/observability$': '<rootDir>/../../src/observability/index.ts',
    '^@bymax-one/nest-logger/loki$': '<rootDir>/../../src/loki/index.ts',
    '^@bymax-one/nest-logger/admin$': '<rootDir>/../../src/admin/index.ts',
    '^@bymax-one/nest-logger/ingest$': '<rootDir>/../../src/ingest/index.ts'
  },
  transform: {
    '^.+\\.ts$': [
      'ts-jest',
      {
        tsconfig: '<rootDir>/../../tsconfig.e2e.json'
      }
    ]
  },
  testTimeout: 30_000,
  clearMocks: true,
  restoreMocks: true,
  passWithNoTests: false
}

export default config
