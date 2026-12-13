/**
 * The HTTP logging defaults that are also reported outside the server, so both read one value.
 *
 * Layer: server, constants.
 */

/** Whether the module mounts the HTTP interceptor and filter when the options do not say. */
export const DEFAULT_HTTP_ENABLED = false

/** The request paths left out of HTTP logging when the options do not say. */
export const DEFAULT_EXCLUDE_PATHS: RegExp[] = [
  /^\/health$/,
  /^\/health\/live$/,
  /^\/health\/ready$/,
  /^\/metrics$/
]
