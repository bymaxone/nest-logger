/**
 * The routes that write no access entry besides those of `http.excludePaths`.
 *
 * Layer: server, services.
 */
import { Injectable } from '@nestjs/common'

import type {
  IAccessLogExclusion,
  IAccessLogExclusions
} from '../interfaces/access-log-exclusion.interface'

/** The exclusions a module of this package adds once its route is known. */
@Injectable()
export class AccessLogExclusions implements IAccessLogExclusions {
  private readonly added: IAccessLogExclusion[] = []

  add(exclusion: IAccessLogExclusion): void {
    this.added.push(exclusion)
  }

  excludes(method: string | undefined, path: string): boolean {
    return this.added.some((exclusion) => exclusion.excludes(method, path))
  }
}
