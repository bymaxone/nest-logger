/**
 * Pins the local copy of the capability contract against the real one in `@bymax-one/nest-core`
 * (a development dependency only): the metadata key, the contract version, the shape of the
 * contribution in both directions, the name rule, and the markers the optional modules share by
 * registry key with the base module.
 *
 * Layer: server, tests. No application is booted.
 */
import {
  BYMAX_CAPABILITY_CONTRACT_VERSION,
  BYMAX_CAPABILITY_CONTRIBUTOR_METADATA
} from '@bymax-one/nest-core/capabilities'
import type { CapabilityContribution, CapabilityEntry } from '@bymax-one/nest-core/capabilities'

import { ADMIN_CAPABILITY_MARKER as ADMIN_MODULE_MARKER } from '../../admin/capability-marker'
import { INGEST_CAPABILITY_MARKER as INGEST_MODULE_MARKER } from '../../ingest/capability-marker'
import {
  METRICS_CAPABILITY_MARKER as METRICS_MODULE_MARKER,
  METRICS_CLASS_METADATA as METRICS_MODULE_CLASS_METADATA
} from '../../observability/capability-marker'

import {
  BYMAX_LOGGER_CAPABILITIES,
  CAPABILITY_CONTRACT_VERSION,
  CAPABILITY_CONTRIBUTOR_METADATA
} from './capability-contract'
import type { ILoggerCapabilityContribution, ILoggerCapabilityEntry } from './capability-contract'
import {
  ADMIN_CAPABILITY_MARKER,
  INGEST_CAPABILITY_MARKER,
  METRICS_CAPABILITY_MARKER,
  METRICS_CLASS_METADATA
} from './capability-markers'

/** True only when the two types are identical, not merely assignable in both directions. */
type IsSameType<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

/** The rule the contract states for a name. */
const NAME_RULE = /^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)*$/

describe('the local capability contract', () => {
  it('uses the metadata key and the revision of the real contract', () => {
    expect(CAPABILITY_CONTRIBUTOR_METADATA).toBe(BYMAX_CAPABILITY_CONTRIBUTOR_METADATA)
    expect(CAPABILITY_CONTRACT_VERSION).toBe(BYMAX_CAPABILITY_CONTRACT_VERSION)
  })

  it('has a contribution shape the real contract accepts, and the reverse', () => {
    const local: ILoggerCapabilityContribution = {
      contractVersion: CAPABILITY_CONTRACT_VERSION,
      package: 'p',
      version: '1',
      capabilities: [{ name: 'logger', isEnabled: true, isPublic: false }]
    }
    const real: CapabilityContribution = local
    const back: ILoggerCapabilityContribution = real
    expect(back).toBe(local)
  })

  it('has the same type as the real contribution, so a field the core drops or adds fails to compile', () => {
    const sameContribution: IsSameType<ILoggerCapabilityContribution, CapabilityContribution> = true
    const sameEntry: IsSameType<ILoggerCapabilityEntry, CapabilityEntry> = true
    expect([sameContribution, sameEntry]).toEqual([true, true])
  })

  it('declares at most 50 names, each within the rule, 64 characters, and unique', () => {
    expect(BYMAX_LOGGER_CAPABILITIES.length).toBeLessThanOrEqual(50)
    expect(new Set(BYMAX_LOGGER_CAPABILITIES).size).toBe(BYMAX_LOGGER_CAPABILITIES.length)
    for (const name of BYMAX_LOGGER_CAPABILITIES) {
      expect(name).toMatch(NAME_RULE)
      expect(name.length).toBeLessThanOrEqual(64)
      expect(name.split('.')[0]).toBe('logger')
    }
  })

  it('freezes the list of names', () => {
    expect(Object.isFrozen(BYMAX_LOGGER_CAPABILITIES)).toBe(true)
  })

  it('shares each marker with its module by registry key', () => {
    expect(INGEST_CAPABILITY_MARKER).toBe(INGEST_MODULE_MARKER)
    expect(ADMIN_CAPABILITY_MARKER).toBe(ADMIN_MODULE_MARKER)
    expect(METRICS_CAPABILITY_MARKER).toBe(METRICS_MODULE_MARKER)
    expect(METRICS_CLASS_METADATA).toBe(METRICS_MODULE_CLASS_METADATA)
    expect(new Set([INGEST_MODULE_MARKER, ADMIN_MODULE_MARKER, METRICS_MODULE_MARKER]).size).toBe(3)
  })
})
