import { readFileSync } from 'node:fs'

import { defineConfig } from 'tsup'

/** The manifest's version, written into the server bundle for the capability contribution. */
const PACKAGE_VERSION = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string })
  .version

export default defineConfig([
  // Server entry (main) — NestJS module + Pino integration
  {
    entry: { 'server/index': 'src/server/index.ts' },
    define: { __PACKAGE_VERSION__: JSON.stringify(PACKAGE_VERSION) },
    format: ['esm'],
    // Injects an `import.meta.url`-derived `__filename`/`__dirname` into the ESM
    // output. `otel-detector` resolves the optional `@opentelemetry/api` peer by
    // walking up from THIS MODULE's path, which is how Node resolution is
    // defined; without the shim that path is unknowable in the `.mjs` bundle and
    // the resolver would fall back to `process.cwd()` — the very assumption the
    // detector exists to stop relying on.
    shims: true,
    dts: true,
    tsconfig: 'tsconfig.build.json',
    outDir: 'dist',
    outExtension: () => ({ js: '.mjs' }),
    external: [/^@nestjs\//, 'reflect-metadata', 'pino', 'pino-pretty', '@opentelemetry/api'],
    target: 'node26',
    clean: false,
    splitting: false,
    treeshake: true,
    sourcemap: false
  },
  // Shared entry — types + constants (zero deps)
  {
    entry: { 'shared/index': 'src/shared/index.ts' },
    format: ['esm'],
    // Injects an `import.meta.url`-derived `__filename`/`__dirname` into the ESM
    // output. `otel-detector` resolves the optional `@opentelemetry/api` peer by
    // walking up from THIS MODULE's path, which is how Node resolution is
    // defined; without the shim that path is unknowable in the `.mjs` bundle and
    // the resolver would fall back to `process.cwd()` — the very assumption the
    // detector exists to stop relying on.
    shims: true,
    dts: true,
    tsconfig: 'tsconfig.build.json',
    outDir: 'dist',
    outExtension: () => ({ js: '.mjs' }),
    target: 'node26',
    clean: false,
    splitting: false,
    treeshake: true,
    sourcemap: false
  },
  // Observability entry — the Prometheus counters and the health indicator. It reads the logger
  // through the package name, which stays EXTERNAL: bundling the main entry here would give the host
  // a second copy of the module, with its own providers. `@bymax-one/nest-core` and `@prometheus-io/client` are
  // optional peers, imported only when a host imports this subpath.
  {
    entry: { 'observability/index': 'src/observability/index.ts' },
    format: ['esm'],
    dts: true,
    tsconfig: 'tsconfig.build.json',
    outDir: 'dist',
    outExtension: () => ({ js: '.mjs' }),
    external: [
      /^@nestjs\//,
      'reflect-metadata',
      '@bymax-one/nest-logger',
      /^@bymax-one\/nest-core(\/.*)?$/,
      '@prometheus-io/client'
    ],
    target: 'node26',
    clean: false,
    splitting: false,
    treeshake: true,
    sourcemap: false
  },
  // Loki entry — the destination that ships entries to Grafana Loki. It needs no peer of its own: it
  // sends with the global `fetch`, and reads the logger types only.
  {
    entry: { 'loki/index': 'src/loki/index.ts' },
    format: ['esm'],
    dts: true,
    tsconfig: 'tsconfig.build.json',
    outDir: 'dist',
    outExtension: () => ({ js: '.mjs' }),
    external: [/^@nestjs\//, 'reflect-metadata', '@bymax-one/nest-logger'],
    target: 'node26',
    clean: false,
    splitting: false,
    treeshake: true,
    sourcemap: false
  },
  // Admin entry — the read-only log query module. It needs the Nest peers and the global `fetch` only.
  {
    entry: { 'admin/index': 'src/admin/index.ts' },
    format: ['esm'],
    dts: true,
    tsconfig: 'tsconfig.build.json',
    outDir: 'dist',
    outExtension: () => ({ js: '.mjs' }),
    external: [/^@nestjs\//, 'reflect-metadata', 'rxjs', '@bymax-one/nest-logger'],
    target: 'node26',
    clean: false,
    splitting: false,
    treeshake: true,
    sourcemap: false
  },
  {
    entry: { 'ingest/index': 'src/ingest/index.ts' },
    format: ['esm'],
    dts: true,
    tsconfig: 'tsconfig.build.json',
    outDir: 'dist',
    outExtension: () => ({ js: '.mjs' }),
    external: [/^@nestjs\//, 'reflect-metadata', 'rxjs', '@bymax-one/nest-logger'],
    target: 'node26',
    clean: false,
    splitting: false,
    treeshake: true,
    sourcemap: false
  },
  // Browser entry — the reporter a page runs. It must not need Node: no externals, nothing injected,
  // and a gate fails the build when the file imports anything or names a Node global.
  {
    entry: { 'browser/index': 'src/browser/index.ts' },
    format: ['esm'],
    platform: 'browser',
    dts: true,
    tsconfig: 'tsconfig.browser.build.json',
    outDir: 'dist',
    outExtension: () => ({ js: '.mjs' }),
    target: 'es2022',
    minify: true,
    clean: false,
    splitting: false,
    treeshake: true,
    sourcemap: false
  }
])
