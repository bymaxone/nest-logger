/**
 * A route a module of this package keeps out of the HTTP access log.
 *
 * Layer: server, interfaces. The access-log middleware and the logging interceptor inject it
 * optionally; with no provider every request is logged as `http.excludePaths` says.
 */
export interface IAccessLogExclusion {
  /**
   * Whether this request writes no access entry.
   *
   * @param method - The request method.
   * @param path - The path as received, with its global prefix and without its query.
   * @returns `true` to write none.
   */
  excludes(method: string | undefined, path: string): boolean
}

/** The exclusions of an application. */
export interface IAccessLogExclusions extends IAccessLogExclusion {
  /**
   * Adds one. It applies to every request from then on.
   *
   * @param exclusion - What to keep out of the access log.
   */
  add(exclusion: IAccessLogExclusion): void
}
