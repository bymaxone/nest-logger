/**
 * The version of this package, written into the bundle by the build.
 *
 * Layer: server. tsup replaces `__PACKAGE_VERSION__` with the manifest's version, so nothing reads
 * a file at runtime; outside a build, such as under the unit tests, the name is not defined.
 */

declare const __PACKAGE_VERSION__: string | undefined

/** The package version, or `0.0.0` when the code runs without the build's replacement. */
export const PACKAGE_VERSION: string =
  typeof __PACKAGE_VERSION__ === 'string' ? __PACKAGE_VERSION__ : '0.0.0'
