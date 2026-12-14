/**
 * Init-health record shared by the destination registry and the write fan-out.
 *
 * Layer: server/services — an internal (NOT exported) NestJS provider holding
 * one fact per destination: did its `onInit()` succeed?
 *
 * It exists because of an ordering constraint. `pino.multistream` is wired by a
 * `useFactory` while NestJS assembles the DI graph — strictly before
 * `DestinationRegistry.onModuleInit` discovers which sinks came up — so the
 * fan-out cannot be built from the surviving set. Rebuilding it afterwards would
 * need `multistream.remove()`, which exists at runtime but is absent from Pino's
 * published `MultiStreamRes` typings and is keyed by an internal stream id; a
 * correctness fix does not get to depend on an undocumented API. The streams stay
 * and consult this record instead.
 *
 * Two behaviours fall out of it: a failed sink stops receiving writes, and if
 * EVERY sink failed one is elected to rescue the entry as raw NDJSON on stdout,
 * so a misconfiguration degrades instead of going silent.
 */
import { Injectable } from '@nestjs/common'

import { RESERVED_LOG_KEYS } from '../../shared/constants/reserved-log-keys.constants'
import type { LogLevel } from '../../shared/types/log-level.type'
import { LOG_LEVEL_PRIORITY } from '../constants/log-levels.constants'
import type { ILogDestination } from '../interfaces/log-destination.interface'
import type {
  DeliveryState,
  ILoggerObservability,
  TruncationReason
} from '../interfaces/logger-observability.interface'
import { capturedSet } from '../utils/captured-builtins.util'
import {
  reportDestinationFailure,
  safeDestinationName
} from '../utils/report-destination-failure.util'

/**
 * Tracks which destinations initialized, and which one speaks when none did.
 *
 * @example
 *   // Written by DestinationRegistry during onModuleInit, read by the
 *   // Writable wrapper in destinationToStream on every entry.
 *   health.markFailed(destination, 'info')
 *   health.isFailed(destination)     // true  → not a live sink
 *   health.shouldRescue(destination) // true  → and nothing else survived
 */
/** The least time between two overflow reports for one destination, in milliseconds. */
export const DROP_REPORT_INTERVAL_MS = 10_000

/** What is kept per destination for a report that is windowed: all of it, and what is not yet said. */
interface WindowedCount {
  total: number
  unreported: number
  lastReportAt: number | undefined
}

/**
 * Count one event for a destination and say whether a report is due: on the first event, and then
 * at most once every {@link DROP_REPORT_INTERVAL_MS}.
 *
 * @returns The events since the last report, this one included, when one is due, else `undefined`.
 */
function countInWindow(
  records: Map<ILogDestination, WindowedCount>,
  destination: ILogDestination,
  now: number
): number | undefined {
  const record = records.get(destination) ?? { total: 0, unreported: 0, lastReportAt: undefined }
  records.set(destination, record)
  record.total += 1
  record.unreported += 1
  if (record.lastReportAt !== undefined && now - record.lastReportAt < DROP_REPORT_INTERVAL_MS) {
    return undefined
  }
  record.lastReportAt = now
  const due = record.unreported
  record.unreported = 0
  return due
}

@Injectable()
export class DestinationHealth implements ILoggerObservability {
  /** How many fields were cut or replaced for the entry-size ceiling, and for the string limit. */
  private entrySizeTruncations = 0
  private stringLengthTruncations = 0

  /** Destinations whose `onInit()` rejected. Identity-keyed, not name-keyed. */
  private readonly failed = capturedSet<ILogDestination>()

  /**
   * Destinations that initialized, each with its effective level as an index into
   * {@link LOG_LEVEL_PRIORITY}.
   *
   * Keyed by identity rather than reduced to a flag or a minimum, because the
   * question a buffering destination asks is "did SOMEONE ELSE receive what I
   * received?" — and a minimum cannot exclude the asker. A destination that is
   * itself the only healthy sink would otherwise be told its held entries were
   * delivered elsewhere, and discard its only copies.
   *
   * The level matters for the same reason it does everywhere here: `pino.multistream`
   * filters per stream, so "alive" and "received what I received" are different
   * facts.
   */
  private readonly healthy = new Map<ILogDestination, number>()

  /**
   * Destinations whose `write()` threw or rejected at least once.
   *
   * Init health says a sink is LIVE; it does not say the sink accepted anything.
   * A destination that throws on write is reported and skipped per entry, so
   * inferring delivery from level alone would credit it with entries it dropped.
   * Uncertainty drains, so any write failure disqualifies it as proof of delivery
   * for the whole window — coarser than per-entry tracking, and wrong only in the
   * direction that duplicates rather than loses.
   */
  private readonly writeFailed = capturedSet<ILogDestination>()

  /**
   * In-flight asynchronous writes per destination.
   *
   * A rejected async write is only recorded when its promise settles, and the
   * registry can compute readiness while one is still pending — so "no failure
   * recorded" is not "every write landed". A destination with anything in flight
   * is UNPROVEN rather than trusted: counting it as delivery would let a
   * buffering sink discard its copy moments before the pending write rejects.
   *
   * A counter rather than a flag because writes overlap; it returns to zero only
   * when the last one settles.
   */
  private readonly pendingWrites = new Map<ILogDestination, number>()

  /** The `Writable` that fronts each destination, whose buffer is the queue of entries it holds. */
  private readonly streams = new Map<ILogDestination, { readonly queuedBytes: number }>()

  /** Entries dropped for want of queue room, per destination, and when the last one was reported. */
  private readonly drops = new Map<ILogDestination, WindowedCount>()

  /** Writes a destination refused, per destination, and when the last one was reported. */
  private readonly writeFailures = new Map<ILogDestination, WindowedCount>()

  /** The last usable drop count each destination reported of itself. */
  private readonly ownDrops = new Map<ILogDestination, number>()

  /** The destinations whose drop count was already reported as unusable. */
  private readonly unusableDropCounts = capturedSet<ILogDestination>()

  /** The failed destination designated to rescue entries, if any. */
  private rescuer: ILogDestination | undefined

  /**
   * The rescuer's severity index within {@link LOG_LEVEL_PRIORITY}. Starts above
   * every real level so the first `markFailed` always wins the comparison.
   */
  private rescuerLevel = Number.POSITIVE_INFINITY

  /**
   * Record that a destination's `write()` threw or rejected.
   *
   * Called from the fan-out's failure path, which already reports the entry as
   * dropped. This is what stops {@link deliveredByHealthySink} from crediting a
   * throwing sink with entries it never accepted.
   *
   * @param destination - The destination whose write failed.
   */
  markWriteFailed(destination: ILogDestination): void {
    this.writeFailed.add(destination)
  }

  /**
   * Record one entry dropped because the destination's queue was full, and say whether the drop is
   * due a report.
   *
   * A report is due on the first drop and then at most once every {@link DROP_REPORT_INTERVAL_MS},
   * so a sustained overflow costs one stderr line per window and not one per entry.
   *
   * @param destination - The destination whose queue was full.
   * @param now - A monotonic reading in milliseconds (`performance.now()`).
   * @returns The number of drops since the last report when one is due, otherwise `undefined`.
   */
  recordDrop(destination: ILogDestination, now: number): number | undefined {
    // An entry the destination was not given is one it did not deliver, as with a write that threw.
    this.writeFailed.add(destination)
    return countInWindow(this.drops, destination, now)
  }

  /**
   * Record one write the destination refused (it threw or rejected), and say whether the failure is
   * due a report.
   *
   * The destination is marked as having failed a write at once, as {@link markWriteFailed} does; only
   * the report is windowed, in the same way as {@link recordDrop}: the first failure is due at once
   * and then at most once every {@link DROP_REPORT_INTERVAL_MS}, so a destination that refuses every
   * entry costs one stderr line per window and not one per entry.
   *
   * @param destination - The destination whose write failed.
   * @param now - A monotonic reading in milliseconds (`performance.now()`).
   * @returns The number of failures since the last report, this one included, when one is due,
   *   otherwise `undefined`.
   */
  recordWriteFailure(destination: ILogDestination, now: number): number | undefined {
    this.writeFailed.add(destination)
    return countInWindow(this.writeFailures, destination, now)
  }

  /**
   * Record one field cut or replaced for a size bound.
   *
   * @param reason - Which bound: the entry-size ceiling or the string limit.
   */
  recordTruncation(reason: TruncationReason): void {
    if (reason === 'max_entry_size') this.entrySizeTruncations += 1
    else this.stringLengthTruncations += 1
  }

  /** @inheritDoc */
  truncatedTotal(reason: TruncationReason): number {
    return reason === 'max_entry_size' ? this.entrySizeTruncations : this.stringLengthTruncations
  }

  /** @inheritDoc */
  destinationErrorTotal(): number {
    let total = 0
    for (const count of this.writeFailures.values()) total += count.total
    return total
  }

  /** @inheritDoc */
  destinationDroppedTotal(): number {
    let total = 0
    for (const destination of [...this.healthy.keys(), ...this.failed]) {
      total += this.ownDropCount(destination)
    }
    return total
  }

  /**
   * The entries a destination says it dropped. A report that cannot be used (a throw, something
   * that is not a number from zero to `Number.MAX_SAFE_INTEGER`, or one below the last) keeps the
   * last usable value, so the total never goes down, and is reported on `process.stderr` once per
   * destination.
   *
   * @param destination - The destination to ask.
   * @returns The last usable count, `0` when there was none.
   */
  private ownDropCount(destination: ILogDestination): number {
    const last = this.ownDrops.get(destination) ?? 0
    let problem = 'droppedTotal() returned a value that is not a safe count or went down'
    try {
      const read = destination.droppedTotal
      if (read === undefined) return last
      const count: unknown = read.call(destination)
      if (typeof count === 'number' && count >= last && count <= Number.MAX_SAFE_INTEGER) {
        this.ownDrops.set(destination, count)
        return count
      }
    } catch {
      // The thrown value is the destination's text and is not written.
      problem = 'droppedTotal() threw'
    }
    if (!this.unusableDropCounts.has(destination)) {
      this.unusableDropCounts.add(destination)
      reportDestinationFailure(
        RESERVED_LOG_KEYS.LOGGER_DESTINATION_DROP_COUNT_INVALID,
        safeDestinationName(destination),
        new Error(problem),
        "A log destination's drop count could not be used; its last usable value is kept"
      )
    }
    return last
  }

  /** @inheritDoc */
  deliveryState(): DeliveryState {
    return {
      destinations: this.healthy.size + this.failed.size,
      failedInit: this.failed.size,
      writeFailing: this.writeFailed.size,
      hasHealthySink: this.healthy.size > 0
    }
  }

  /**
   * How many writes a destination has refused since startup.
   *
   * @param destination - The destination to ask about.
   * @returns The count, `0` when none.
   */
  failedWriteTotal(destination: ILogDestination): number {
    return this.writeFailures.get(destination)?.total ?? 0
  }

  /**
   * How many entries a destination has had dropped for want of queue room.
   *
   * @param destination - The destination to ask about.
   * @returns The count since startup, `0` when none.
   */
  droppedTotal(destination: ILogDestination): number {
    return this.drops.get(destination)?.total ?? 0
  }

  /**
   * Record the stream that fronts a destination, whose buffer is the queue of entries it holds.
   *
   * @param destination - The destination.
   * @param stream - Its `Writable` adapter, read only for the bytes it holds queued.
   */
  registerStream(destination: ILogDestination, stream: { readonly queuedBytes: number }): void {
    this.streams.set(destination, stream)
  }

  /**
   * How much a destination still holds: the size of what Pino has written to its stream and the
   * destination has not yet taken, the write in flight included. Zero means nothing is queued.
   *
   * @param destination - The destination to ask about.
   * @returns The queued size in bytes of NDJSON, `0` for a
   *   destination whose stream is not known.
   */
  queuedSize(destination: ILogDestination): number {
    return this.streams.get(destination)?.queuedBytes ?? 0
  }

  /**
   * Record that an asynchronous write to a destination has started.
   *
   * @param destination - The destination being written to.
   */
  markWritePending(destination: ILogDestination): void {
    this.pendingWrites.set(destination, (this.pendingWrites.get(destination) ?? 0) + 1)
  }

  /**
   * Record that an asynchronous write has settled, however it settled.
   *
   * Paired with {@link markWritePending} on both the fulfilled and rejected
   * paths — a counter that only decremented on success would never return to
   * zero for a failing sink, which is a different claim from the one this makes.
   *
   * @param destination - The destination whose write settled.
   */
  markWriteSettled(destination: ILogDestination): void {
    this.pendingWrites.set(destination, (this.pendingWrites.get(destination) ?? 1) - 1)
  }

  /**
   * Record that a destination initialized successfully.
   *
   * @param destination - The destination that initialized.
   * @param effectiveLevel - Its multistream level: `minLevel` when set, otherwise
   *   the module-wide `level`.
   */
  markHealthy(destination: ILogDestination, effectiveLevel: LogLevel): void {
    this.healthy.set(destination, LOG_LEVEL_PRIORITY.indexOf(effectiveLevel))
  }

  /**
   * Record that a destination failed to initialize, and re-elect the rescuer.
   *
   * The rescuer is the failed destination with the LOWEST effective level, ties
   * broken by registration order (the comparison is strict). Registration order
   * alone is deterministic but arbitrary: a `warn` sink registered before an
   * `info` one would rescue at `warn` and silently drop the `info` entries the
   * second was configured to receive, and swapping the array would change the
   * output for the same configuration. Electing by level rescues the UNION of
   * what the consumer asked to see.
   *
   * Inheriting a level filter at all is deliberate — `minLevel` is the consumer's
   * own instruction, so the rescue delivers what a working sink would have, never
   * more. The one entry that must never be filtered, the init failure itself, goes
   * straight to stderr, outside the multistream.
   *
   * @param destination - The destination whose `onInit()` rejected.
   * @param effectiveLevel - Its multistream level: `minLevel` when set, otherwise
   *   the module-wide `level`.
   */
  markFailed(destination: ILogDestination, effectiveLevel: LogLevel): void {
    this.failed.add(destination)
    // `LOG_LEVEL_PRIORITY` is ordered low → high severity, so its index IS the
    // comparison key. Used instead of indexing `PINO_LEVEL_NUMBERS` by the level
    // string: the two orderings are identical, and a lookup keyed by a value
    // rather than a literal is an object-injection sink the linter flags — which
    // it should, even when the type makes it safe here.
    const level = LOG_LEVEL_PRIORITY.indexOf(effectiveLevel)
    if (level < this.rescuerLevel) {
      this.rescuer = destination
      this.rescuerLevel = level
    }
  }

  /**
   * Whether a destination failed to initialize and must not receive writes.
   *
   * @param destination - The destination backing a fan-out stream.
   * @returns `true` when its `onInit()` rejected.
   */
  isFailed(destination: ILogDestination): boolean {
    return this.failed.has(destination)
  }

  /**
   * Whether this destination is the one that must write the entry as raw NDJSON
   * to stdout because NOTHING initialized.
   *
   * Exactly one failed destination can satisfy this, so N failed sinks rescue an
   * entry once rather than N times.
   *
   * @param destination - The destination backing a fan-out stream.
   * @returns `true` when no destination initialized and this one is the elected
   *   rescuer.
   */
  shouldRescue(destination: ILogDestination): boolean {
    return this.healthy.size === 0 && this.rescuer === destination
  }

  /**
   * Whether a LIVE sink received everything a destination at `effectiveLevel`
   * received — the question a destination holding pre-init entries actually has
   * before discarding them.
   *
   * Not "did any sink survive": `pino.multistream` filters per stream, so a
   * healthy `error` sink never saw the `info` entries a pretty sink at `info`
   * buffered. Discarding those because something else was alive would lose them,
   * which is the failure the buffer exists to prevent. A healthy sink whose level
   * is at or below this one accepted a superset, so those entries are delivered.
   *
   * @param effectiveLevel - The asking destination's multistream level.
   * @returns `true` when a live sink accepted everything this destination did.
   */
  deliveredByHealthySink(asking: ILogDestination, effectiveLevel: LogLevel): boolean {
    const level = LOG_LEVEL_PRIORITY.indexOf(effectiveLevel)
    for (const [destination, healthyLevel] of this.healthy) {
      const unproven =
        this.writeFailed.has(destination) || (this.pendingWrites.get(destination) ?? 0) > 0
      if (destination !== asking && !unproven && healthyLevel <= level) {
        return true
      }
    }
    return false
  }
}
