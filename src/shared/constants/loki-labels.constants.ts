/**
 * Loki stream label names shared by the destination that writes a stream and the reader that
 * selects it. They live in one module because a write under labels the reader does not know is
 * accepted with `204` and then never found.
 *
 * Layer: shared/constants — zero dependencies.
 */

/**
 * Stream label holding the service name. Same name Loki gives `service.name` on its OTLP path, so a
 * stream written by a collector and one written by this library select alike.
 */
export const LOKI_SERVICE_LABEL = 'service_name'

/** Stream label holding the deployment environment (Loki's name for `deployment.environment`). */
export const LOKI_DEPLOYMENT_LABEL = 'deployment_environment'

/**
 * Stream label holding the entry level. A level filter must select on this label: a label matcher
 * reads an index, while parsing every line to compare its level reads the whole window.
 */
export const LOKI_LEVEL_LABEL = 'level'

/** Level label value for an entry that carries no level. */
export const LOKI_LEVEL_UNKNOWN = 'unknown'

/** Level label value for a line that is not an entry this library's serializer produced. */
export const LOKI_LEVEL_UNPARSED = 'unparsed'

/**
 * Every stream label this library writes: service, deployment, level. All low cardinality. A
 * request id, a trace id, a user id, a path or a tenant is never a label; it stays in the line.
 */
export const LOKI_STREAM_LABELS: readonly string[] = Object.freeze([
  LOKI_SERVICE_LABEL,
  LOKI_DEPLOYMENT_LABEL,
  LOKI_LEVEL_LABEL
])
