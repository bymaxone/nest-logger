/**
 * The mounted ingest route, registered only with `controller: true`.
 *
 * Layer: ingest, http. It reads and answers the request itself and never throws, so no filter or
 * interceptor of the host formats the input back. Its path is applied at registration.
 */
import type { ServerResponse } from 'node:http'

import { Controller, Inject, Post, Req, Res, VERSION_NEUTRAL } from '@nestjs/common'

import { BYMAX_LOGGER_INGEST_OPTIONS } from '../ingest.constants'
import type { ResolvedLoggerIngestOptions } from '../interfaces/ingest-options.interface'
import type { BrowserIngestResult } from '../interfaces/ingest.interface'
import { BrowserIngestService } from '../services/browser-ingest.service'
import { readBody } from './read-body'
import type { IngestRequest } from './read-body'
import { toHttpAnswer } from './to-http-answer'

/** `POST <path>`, anonymous and rate limited. */
export class BrowserIngestController {
  /** The path of the last registration, which is the one NestJS mounts. */
  static mountedAt: string | undefined

  /**
   * Mounts the route at `path`, for every version of the application.
   *
   * @param path - The path, without the global prefix.
   */
  static mountAt(path: string): void {
    Controller({ path, version: VERSION_NEUTRAL })(BrowserIngestController)
    BrowserIngestController.mountedAt = path
  }

  constructor(
    @Inject(BrowserIngestService) private readonly service: BrowserIngestService,
    @Inject(BYMAX_LOGGER_INGEST_OPTIONS) private readonly options: ResolvedLoggerIngestOptions
  ) {}

  @Post()
  async receive(@Req() req: IngestRequest, @Res() res: ServerResponse): Promise<void> {
    try {
      const { status, headers } = toHttpAnswer(await this.handle(req))
      res.statusCode = status
      // What is left of a refused body is not waited for.
      if (status === 413) res.setHeader('Connection', 'close')
      for (const [name, value] of Object.entries(headers)) res.setHeader(name, value)
    } catch {
      res.statusCode = 500
    }
    res.end()
  }

  private async handle(req: IngestRequest): Promise<BrowserIngestResult> {
    const { headers } = req
    const admission = await this.service.admit(
      {
        ip: req.ip ?? req.socket.remoteAddress ?? '',
        userAgent: headers['user-agent'],
        origin: headers.origin,
        secFetchSite: headers['sec-fetch-site'] as string | undefined,
        host: req.host ?? headers.host ?? ''
      },
      headers['content-type']
    )
    if ('outcome' in admission) {
      req.resume()
      return admission
    }
    const { body, bytes } = await readBody(req, this.options.maxBodyBytes)
    return this.service.receive(admission, body, bytes)
  }
}
