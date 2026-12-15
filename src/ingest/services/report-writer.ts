/**
 * Turns an accepted report into one log entry of the application's logger.
 *
 * Layer: ingest, services. The message and the log key are constants: text from a browser is only
 * ever the value of a field under `browser`, on one line and scrubbed. Redaction, the size bounds
 * and every destination then apply as to any entry.
 */
import {
  isAcceptableCorrelationId,
  isValidTraceId,
  RESERVED_LOG_KEYS
} from '@bymax-one/nest-logger'
import type {
  ClientContractViolationReport,
  ClientErrorReport,
  ClientReport,
  ClientReportBatch,
  ClientWebVitalReport,
  PinoLoggerService
} from '@bymax-one/nest-logger'

import { INGEST_LIMITS } from '../ingest.constants'
import type { BrowserIngestCaller } from '../interfaces/ingest.interface'
import { cleanLine, cleanStack } from '../utils/clean-text'

/** What every report of one batch is logged with. */
export interface ReportContext {
  readonly batch: ClientReportBatch
  readonly userAgent: string | undefined
  readonly caller: BrowserIngestCaller | undefined
}

/** The identifiers of a report that pass their rules; the others are left out. */
function correlation(report: ClientReport, censor: string): Record<string, string> {
  const fields: Record<string, string> = {}
  if (report.kind === 'web_vital') return fields
  const { requestId, traceId } = report
  if (isAcceptableCorrelationId(requestId)) fields['requestId'] = cleanLine(requestId, censor)
  if (traceId !== undefined && isValidTraceId(traceId)) fields['traceId'] = traceId
  return fields
}

/** Writes accepted reports. */
export class ReportWriter {
  constructor(
    private readonly logger: PinoLoggerService,
    private readonly censor: string
  ) {}

  write(report: ClientReport, context: ReportContext): void {
    switch (report.kind) {
      case 'error':
        this.error(report, context)
        return
      case 'contract_violation':
        this.violation(report, context)
        return
      default:
        this.vital(report, context)
    }
  }

  private error(report: ClientErrorReport, context: ReportContext): void {
    const stack =
      report.stack === undefined ? undefined : cleanStack(report.stack, this.censor, INGEST_LIMITS)
    const meta = this.meta(report, context, {
      name: this.line(report.name),
      message: this.line(report.message),
      handled: report.handled,
      ...(stack && { stack: stack.stack }),
      ...(stack?.truncated && { stackTruncated: true })
    })
    const userId = context.caller?.userId
    const key = RESERVED_LOG_KEYS.BROWSER_ERROR_REPORTED
    if (report.handled) {
      this.logger.warnStructured(key, 'Browser error reported', userId, meta)
      return
    }
    // The error the logger records is a carrier with no stack: the stack of this process would
    // point at the ingest, and the browser's is under `browser.stack`.
    const carrier = new Error('Browser error reported')
    Reflect.deleteProperty(carrier, 'stack')
    this.logger.errorStructured(key, carrier, userId, meta)
  }

  private violation(report: ClientContractViolationReport, context: ReportContext): void {
    const { pointer, expected, received, status } = report
    this.logger.warnStructured(
      RESERVED_LOG_KEYS.BROWSER_CONTRACT_VIOLATED,
      'Browser reported a response outside its contract',
      context.caller?.userId,
      this.meta(report, context, {
        method: report.method,
        endpoint: this.line(report.endpoint),
        problem: report.problem,
        ...(status !== undefined && { status }),
        ...(pointer !== undefined && { pointer: this.line(pointer) }),
        ...(expected !== undefined && { expected: this.line(expected) }),
        ...(received !== undefined && { received: this.line(received) })
      })
    )
  }

  private vital(report: ClientWebVitalReport, context: ReportContext): void {
    this.logger.info(
      RESERVED_LOG_KEYS.BROWSER_VITAL_MEASURED,
      'Browser web vital measured',
      context.caller?.userId,
      this.meta(report, context, {
        name: report.name,
        value: report.value,
        ...(report.navigationType && { navigationType: report.navigationType })
      })
    )
  }

  private line(value: string): string {
    return cleanLine(value, this.censor)
  }

  private meta(
    report: ClientReport,
    { batch, userAgent, caller }: ReportContext,
    fields: Record<string, unknown>
  ): Record<string, unknown> {
    const tenantId = caller?.tenantId
    return {
      browser: {
        release: this.line(batch.release),
        ...(batch.app !== undefined && { app: this.line(batch.app) }),
        route: this.line(report.route),
        ...(userAgent !== undefined && {
          userAgent: this.line(userAgent).slice(0, INGEST_LIMITS.userAgentLength)
        }),
        occurredAt: report.occurredAt,
        authenticated: caller?.userId !== undefined,
        ...fields,
        ...correlation(report, this.censor)
      },
      ...(tenantId !== undefined && { tenantId })
    }
  }
}
