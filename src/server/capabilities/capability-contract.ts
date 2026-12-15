/**
 * The capability contract this package writes against, declared locally.
 *
 * Layer: server. `@bymax-one/nest-core` finds a contributor by a metadata key and reads the plain
 * data it returns, so the shape and the key are restated here instead of imported: the package keeps
 * zero runtime dependencies on core. A spec compares each value with the real contract.
 */

/** The revision of the contract the contribution is written against. */
export const CAPABILITY_CONTRACT_VERSION = 1

/** The metadata key under which a provider announces that it contributes capabilities. */
export const CAPABILITY_CONTRIBUTOR_METADATA = 'bymax-one:capability-contributor'

/** One feature of this package and whether the deployment has it switched on. */
export interface ILoggerCapabilityEntry {
  /** A constant dotted name. */
  readonly name: string
  /** Whether the feature is on in this deployment. */
  readonly isEnabled: boolean
  /** Whether the public capability document may carry the entry. */
  readonly isPublic?: boolean
}

/** What this package says about itself to `@bymax-one/nest-core`. */
export interface ILoggerCapabilityContribution {
  /** The contract revision. */
  readonly contractVersion: typeof CAPABILITY_CONTRACT_VERSION
  /** The package name. */
  readonly package: string
  /** The package version. */
  readonly version: string
  /** One entry per name in {@link BYMAX_LOGGER_CAPABILITIES}. */
  readonly capabilities: readonly ILoggerCapabilityEntry[]
}

/** The closed list of names this package may contribute. */
export const BYMAX_LOGGER_CAPABILITIES = Object.freeze([
  'logger',
  'logger.http',
  'logger.exceptions',
  'logger.otel',
  'logger.destinations',
  'logger.ingest',
  'logger.admin',
  'logger.metrics'
] as const)
