/**
 * Public barrel of the `@bymax-one/nest-logger/loki` subpath: the destination that ships entries to
 * Grafana Loki. It imports nothing outside this package and needs no peer beyond the main entry's.
 *
 * @layer public-api
 */
export { LokiDestination } from './loki.destination'
export type { LokiDestinationOptions, LokiFetch } from './loki.destination'
