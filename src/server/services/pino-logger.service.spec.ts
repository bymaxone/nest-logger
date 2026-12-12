/**
 * Verifies PinoLoggerService passes structured and NestJS variadic calls to the matching Pino level,
 * keeps an Error passed to the log methods as err, escapes line breaks in messages given to
 * errorStructured, info, warnStructured, log and string error calls, and marks unreadable metadata.
 *
 * Layer: server/services, tests.
 */
import { runInNewContext } from 'node:vm'

import pino from 'pino'
import type { Logger } from 'pino'

import type { SanitizedError } from '../utils/sanitize-error.util'

import { PinoLoggerService } from './pino-logger.service'

describe('PinoLoggerService', () => {
  let rawLogger: Logger
  let service: PinoLoggerService

  beforeEach(() => {
    // A real but silent Pino instance lets us spy on the level methods without
    // fabricating a Logger mock (which would need an unsafe cast).
    rawLogger = pino({ enabled: false })
    service = new PinoLoggerService(rawLogger)
  })

  describe('structured API', () => {
    /*
     * info() must emit the logKey, userId, context, and merged metadata.
     */
    it('emits a structured info entry', () => {
      const spy = jest.spyOn(rawLogger, 'info')
      service.setContext('UserService')
      service.info('USER_CREATED', 'created', 'u_1', { plan: 'pro' })
      expect(spy).toHaveBeenCalledWith(
        { logKey: 'USER_CREATED', userId: 'u_1', context: 'UserService', plan: 'pro' },
        'created'
      )
    })

    /*
     * warnStructured() must route to Pino's warn level (covers the emitStructured
     * non-info branch).
     */
    it('emits a structured warn entry', () => {
      const spy = jest.spyOn(rawLogger, 'warn')
      service.warnStructured('QUOTA_NEAR_LIMIT', 'almost full')
      expect(spy).toHaveBeenCalledWith(
        { logKey: 'QUOTA_NEAR_LIMIT', userId: undefined, context: undefined },
        'almost full'
      )
    })

    /*
     * REGRESSION — the service hands Pino the RAW thrown value and lets the
     * configured `err` serializer own the shape. Pre-serializing here is what
     * let Pino's standard serializer re-derive `type` from the resulting plain
     * object's constructor and emit `"Object"` for every typed exception, and it
     * discarded the cause chain on the way. The emitted shape is asserted where
     * it is now produced, in `pino-factory.spec.ts`.
     */
    it('hands the raw error to Pino rather than a pre-serialized copy', () => {
      const spy = jest.spyOn(rawLogger, 'error')
      const error = new Error('boom')
      service.errorStructured('PAYMENT_FAILED', error, 'u_1', { amount: 10 })
      const [payload, message] = spy.mock.calls[0] ?? []
      expect(message).toBe('boom')
      expect(payload).toMatchObject({ logKey: 'PAYMENT_FAILED', userId: 'u_1', amount: 10 })
      expect((payload as Record<string, unknown>)['err']).toBe(error)
    })

    /*
     * serializeError must read `error.name`, not `error.constructor.name`: a
     * sanitized plain-object error carries its real class name on `name` while
     * `constructor.name` would be the unhelpful 'Object'. Pins the err.type source.
     */
    it('serializes err.type from error.name, not constructor.name', () => {
      const spy = jest.spyOn(rawLogger, 'error')
      // The runtime value is a SanitizedError plain object (from sanitizeError),
      // which structurally satisfies `Error` — exactly how HttpExceptionFilter
      // feeds errorStructured. No cast needed; constructor.name here is 'Object'.
      const sanitized: SanitizedError = {
        name: 'ForbiddenException',
        message: 'denied',
        stack: 'stack'
      }
      service.errorStructured('HTTP_EXCEPTION_HANDLED', sanitized)
      const [payload] = spy.mock.calls[0] ?? []
      // Handed through untouched. That the SERIALIZER then reports
      // `type: 'ForbiddenException'` rather than `'Object'` is the actual
      // regression, asserted end-to-end in `pino-factory.spec.ts`.
      expect((payload as Record<string, unknown>)['err']).toBe(sanitized)
    })

    /*
     * Reserved structured fields must win over caller metadata — a metadata key
     * like `logKey` must NOT clobber the value passed as the logKey argument
     * (log-integrity guard against metadata-first spread regressions).
     */
    it('does not let metadata override reserved info fields', () => {
      const spy = jest.spyOn(rawLogger, 'info')
      service.setContext('Real')
      service.info('REAL_KEY', 'msg', 'u_1', {
        logKey: 'EVIL',
        userId: 'EVIL',
        context: 'EVIL',
        extra: 1
      })
      expect(spy).toHaveBeenCalledWith(
        { logKey: 'REAL_KEY', userId: 'u_1', context: 'Real', extra: 1 },
        'msg'
      )
    })

    /*
     * The same guard must hold for errorStructured: metadata must not clobber
     * logKey / userId / context / err.
     */
    it('does not let metadata override reserved error fields', () => {
      const spy = jest.spyOn(rawLogger, 'error')
      service.errorStructured('REAL_ERR', new Error('boom'), 'u_1', { logKey: 'EVIL', err: 'EVIL' })
      const [payload] = spy.mock.calls[0] ?? []
      expect(payload).toMatchObject({ logKey: 'REAL_ERR', userId: 'u_1' })
      // `err` holds the real thrown value, not the caller's `'EVIL'` string.
      expect((payload as Record<string, unknown>)['err']).toBeInstanceOf(Error)
    })
  })

  describe('NestJS variadic API', () => {
    /*
     * log() routes to info with no context when none is supplied.
     */
    it('log() routes to info without a context', () => {
      const spy = jest.spyOn(rawLogger, 'info')
      service.log('hello')
      expect(spy).toHaveBeenCalledWith({ context: undefined }, 'hello')
    })

    /*
     * The last string param must be treated as the context (nest-pino heuristic).
     */
    it('treats the last string param as the context', () => {
      const spy = jest.spyOn(rawLogger, 'info')
      service.log('hello', 'AppController')
      expect(spy).toHaveBeenCalledWith({ context: 'AppController' }, 'hello')
    })

    /*
     * A non-string message must be coerced to a string (covers the String()
     * branch).
     */
    it('coerces a non-string message', () => {
      const spy = jest.spyOn(rawLogger, 'info')
      service.log(42)
      expect(spy).toHaveBeenCalledWith({ context: undefined }, '42')
    })

    /*
     * warn/debug/verbose/fatal must map to the correct Pino levels (verbose maps
     * to trace) — covers every switch arm.
     */
    it('maps warn/debug/verbose/fatal to the right levels', () => {
      const warnSpy = jest.spyOn(rawLogger, 'warn')
      const debugSpy = jest.spyOn(rawLogger, 'debug')
      const traceSpy = jest.spyOn(rawLogger, 'trace')
      const fatalSpy = jest.spyOn(rawLogger, 'fatal')
      service.warn('w')
      service.debug('d')
      service.verbose('v')
      service.fatal('f')
      expect(warnSpy).toHaveBeenCalledWith({ context: undefined }, 'w')
      expect(debugSpy).toHaveBeenCalledWith({ context: undefined }, 'd')
      expect(traceSpy).toHaveBeenCalledWith({ context: undefined }, 'v')
      expect(fatalSpy).toHaveBeenCalledWith({ context: undefined }, 'f')
    })

    /*
     * error(message, stack, context) must capture the stack and context from the
     * variadic params.
     */
    it('error() with string params captures stack and context', () => {
      const spy = jest.spyOn(rawLogger, 'error')
      service.error('failed', 'the-stack', 'PaymentController')
      expect(spy).toHaveBeenCalledWith(
        { context: 'PaymentController', stack: 'the-stack' },
        'failed'
      )
    })

    /*
     * The stack passed as the second argument is the string `error.stack` gave, and it can be
     * megabytes long when the error's name and message are themselves errors, so it is cut at the
     * same limit as every other stack the logger writes. A stack under the limit is written as given.
     */
    it('error() cuts a stack passed as a string at the stack limit', () => {
      const spy = jest.spyOn(rawLogger, 'error')
      service.error('failed', 'x'.repeat(3_000_000), 'Ctx')
      service.error('failed', 'short', 'Ctx')

      const cut = (spy.mock.calls[0]?.[0] as { stack: string }).stack
      expect(cut).toBe('x'.repeat(16_384) + '…[truncated]')
      expect(spy.mock.calls[1]?.[0]).toEqual({ context: 'Ctx', stack: 'short' })
    })

    /*
     * error(message) without extra params must not attach a stack.
     */
    it('error() without params attaches no stack', () => {
      const spy = jest.spyOn(rawLogger, 'error')
      service.error('failed')
      expect(spy).toHaveBeenCalledWith({ context: undefined }, 'failed')
      // jest's argument equality ignores undefined-valued keys, so assert the
      // `stack` KEY is absent explicitly — pins the `if (stack !== undefined)`
      // guard against being forced always-true (which would add `stack:undefined`).
      expect(spy.mock.calls[0]?.[0]).not.toHaveProperty('stack')
    })

    /*
     * A non-string value at the stack position (index 0) must be ignored — no
     * `stack` key may appear. Pins the `typeof optionalParams[0] === 'string'`
     * guard against being forced always-true.
     */
    it('error() ignores a non-string stack argument', () => {
      const spy = jest.spyOn(rawLogger, 'error')
      service.error('failed', 123 as never)
      expect(spy.mock.calls[0]?.[0]).not.toHaveProperty('stack')
    })

    /*
     * A non-string, non-Error message on the variadic error() path must be
     * coerced via String() — covers the message-coercion fallback branch that the
     * log()/warn() path does not exercise.
     */
    it('error() coerces a non-string message', () => {
      const spy = jest.spyOn(rawLogger, 'error')
      service.error(42)
      expect(spy).toHaveBeenCalledWith({ context: undefined }, '42')
    })

    /*
     * error(message, stack) with no explicit context must keep the stack at
     * index 0 and fall back to the INSTANCE context — the trailing stack must
     * not be misread as the context (the positional-contract regression guard).
     */
    it('error() with only a stack keeps the instance context, not the stack', () => {
      const spy = jest.spyOn(rawLogger, 'error')
      service.setContext('JobRunner')
      service.error('failed', 'the-stack')
      expect(spy).toHaveBeenCalledWith({ context: 'JobRunner', stack: 'the-stack' }, 'failed')
    })

    /*
     * error(Error) must route to the structured error path and serialize err,
     * using the instance context.
     */
    it('error(Error) routes to the structured err path', () => {
      const spy = jest.spyOn(rawLogger, 'error')
      service.setContext('Boot')
      service.error(new Error('kaboom'))
      const [payload, message] = spy.mock.calls[0] ?? []
      expect(message).toBe('kaboom')
      expect(payload).toEqual({ context: 'Boot', err: expect.any(Error) })
    })

    /*
     * error(Error, context) must take the context from the trailing string param.
     */
    it('error(Error) honors a trailing context param', () => {
      const spy = jest.spyOn(rawLogger, 'error')
      service.error(new Error('kaboom'), 'JobRunner')
      const [payload] = spy.mock.calls[0] ?? []
      expect(payload).toMatchObject({ context: 'JobRunner' })
    })

    it.each([
      ['as the message', (error: Error) => [error, 'ExceptionsHandler']],
      ['after a message', (error: Error) => ['request failed', error]]
    ])('error() writes the fixed text of a parser error passed %s', (_name, args) => {
      const spy = jest.spyOn(rawLogger, 'error')
      const parserError = Object.assign(new SyntaxError('Unexpected token in "SECRET"'), {
        status: 400,
        expose: true,
        type: 'entity.parse.failed',
        body: 'SECRET'
      })
      const [message, ...rest] = args(parserError)

      service.error(message, ...rest)

      const [payload, text] = spy.mock.calls[0] ?? []
      const written = (payload as { err: Error }).err
      expect(written.message).toBe('request body could not be parsed')
      expect(written).not.toHaveProperty('body')
      expect(String(text)).not.toContain('SECRET')
    })

    // `log`, `warn`, `debug`, `verbose` and `fatal` share one path, apart from `error()`.
    it.each(['log', 'warn', 'debug', 'verbose', 'fatal'] as const)(
      '%s() writes the fixed text of a parser error, as the message or after it',
      (method) => {
        const level = method === 'log' ? 'info' : method === 'verbose' ? 'trace' : method
        const spy = jest.spyOn(rawLogger, level)
        const parserError = Object.assign(new SyntaxError('Unexpected token in "SECRET"'), {
          status: 400,
          expose: true,
          type: 'entity.parse.failed',
          body: 'SECRET'
        })

        service[method](parserError)
        service[method]('request failed', parserError)

        expect(spy.mock.calls).toHaveLength(2)
        for (const [payload, text] of spy.mock.calls) {
          const written = (payload as { err: Error }).err
          expect(written.message).toBe('request body could not be parsed')
          expect(written).not.toHaveProperty('body')
          expect(String(text)).not.toContain('SECRET')
        }
      }
    )

    describe('an Error is never dropped, whatever level or position', () => {
      /*
       * REGRESSION — reported from a real run, not reproduced from a unit test.
       *
       * NestJS types the trailing slot as `stack?: string`, so this bridge read it
       * as a string and discarded anything else. Passing the `Error` itself is what
       * callers actually do — `@bymax-one/nest-auth` does it at 37 call sites — so a
       * caller supplied a cause and the entry carried none: no `err`, no `stack`, no
       * warning. An SMTP failure logged `delivery failed for "…"` with the reason
       * discarded, while the response was 204 and nothing had been delivered. In CI
       * you can raise the level and re-run; in production nobody runs at `debug`, so
       * the reason was never written at all.
       *
       * Measured before the fix: ELEVEN of these twelve combinations lost the Error,
       * with `error(err)` the only surviving path — every other level routes through
       * a shared helper that handled no Error in either position. `fatal` is the
       * worst of them: the level a caller reaches for when the process is dying.
       */
      const LEVELS = [
        ['log', 'info'],
        ['warn', 'warn'],
        ['debug', 'debug'],
        ['verbose', 'trace'],
        ['fatal', 'fatal'],
        ['error', 'error']
      ] as const

      it.each(LEVELS)('%s() keeps an Error passed as the message', (method, pinoLevel) => {
        const spy = jest.spyOn(rawLogger, pinoLevel)
        const cause = new Error('the-cause')

        service[method](cause)

        const [payload, message] = spy.mock.calls[0] ?? []
        expect(payload).toMatchObject({ err: cause })
        // The message is the Error's own text, not `String(error)` — otherwise it
        // would carry the redundant `"Error: "` prefix beside the `err` object.
        expect(message).toBe('the-cause')
      })

      it.each(LEVELS)('%s() keeps an Error passed after the message', (method, pinoLevel) => {
        const spy = jest.spyOn(rawLogger, pinoLevel)
        const cause = new Error('the-cause')

        service[method]('delivery failed', cause)

        const [payload, message] = spy.mock.calls[0] ?? []
        expect(payload).toMatchObject({ err: cause })
        expect(message).toBe('delivery failed')
      })

      /*
       * The real nest-auth shape: message, Error, then a context string. The
       * context must still be resolved and the cause must still survive — the
       * Error sits between them and must not be mistaken for either.
       */
      it('keeps the Error and the context when both trail the message', () => {
        const spy = jest.spyOn(rawLogger, 'error')
        const cause = new Error('the-cause')

        service.error('delivery failed', cause, 'MailProvider')

        const [payload] = spy.mock.calls[0] ?? []
        expect(payload).toMatchObject({ err: cause, context: 'MailProvider' })
      })

      /*
       * The documented string-stack call must be untouched by the fix: a string in
       * the trailing slot is still a stack, and no `err` is invented for it. This is
       * what keeps every existing caller's output identical.
       */
      it('still treats a trailing string as the stack and adds no err', () => {
        const spy = jest.spyOn(rawLogger, 'error')

        service.error('boom', 'at foo (bar.js:1:1)')

        const [payload] = spy.mock.calls[0] ?? []
        expect(payload).toMatchObject({ stack: 'at foo (bar.js:1:1)' })
        expect(payload).not.toHaveProperty('err')
      })

      /*
       * REGRESSION — `instanceof Error` is realm-local, and this codebase already
       * learned that (`sanitize-error.util.ts` calls it "too narrow, and the gap
       * was a live defect"). A genuine Error built in a `vm` context fails
       * `instanceof` for reasons that have nothing to do with it being an error,
       * so a cause-preserving fix built on `instanceof` would still drop exactly
       * the errors that crossed a boundary — the population most likely to be
       * carrying the reason something failed.
       */
      it('keeps a genuine Error from another realm', () => {
        const spy = jest.spyOn(rawLogger, 'error')
        const foreign = runInNewContext('new Error("from another realm")') as Error
        // Precondition: this is the condition the old check got wrong.
        expect(foreign instanceof Error).toBe(false)

        service.error('delivery failed', foreign)

        expect(spy.mock.calls[0]?.[0]).toMatchObject({ err: foreign })
      })

      /*
       * The other half of the same gap: an error ALREADY normalized into a plain
       * `{ name, message, stack }` — what `HttpExceptionFilter` produces, and what
       * any error crossing a process or worker boundary becomes.
       */
      it('keeps an error normalized into a plain object', () => {
        const spy = jest.spyOn(rawLogger, 'warn')
        const normalized = { name: 'TimeoutError', message: 'upstream timed out', stack: 'at x' }

        service.warn('gateway call failed', normalized)

        expect(spy.mock.calls[0]?.[0]).toMatchObject({ err: normalized })
      })

      /*
       * The detector's bar stays narrow: an ordinary object must NOT be mistaken
       * for a cause, or every metadata bag passed by a caller would be reshaped
       * into an error and lose its fields.
       */
      it('does not mistake an ordinary object for a cause', () => {
        const spy = jest.spyOn(rawLogger, 'error')

        service.error('boom', { userId: 'u_1', attempts: 3 })

        expect(spy.mock.calls[0]?.[0]).not.toHaveProperty('err')
      })

      /*
       * `stack` is not populated from an Error: the `err` serializer derives the
       * stack from the Error itself, so writing both would emit the same trace
       * under two names.
       */
      it('does not duplicate the stack when the cause is an Error', () => {
        const spy = jest.spyOn(rawLogger, 'error')

        service.error('boom', new Error('the-cause'))

        const [payload] = spy.mock.calls[0] ?? []
        expect(payload).not.toHaveProperty('stack')
      })
    })
  })

  describe('helpers and lifecycle', () => {
    /*
     * setContext() must apply the context to subsequent structured logs.
     */
    it('applies setContext to later logs', () => {
      const spy = jest.spyOn(rawLogger, 'info')
      service.setContext('Svc')
      service.info('K_DONE', 'done')
      expect(spy).toHaveBeenCalledWith({ logKey: 'K_DONE', context: 'Svc' }, 'done')
      // Asserted on key PRESENCE, not on `undefined`: Jest's recursive equality
      // treats `{ userId: undefined }` and `{}` as equal, so the object literal
      // above cannot distinguish "omitted" from "written as undefined" — and
      // that distinction is the whole point of the ALS clobber fix.
      expect(spy.mock.calls[0]?.[0]).not.toHaveProperty('userId')
    })

    /*
     * REGRESSION — audit finding C-1, on the error path. `errorStructured` built
     * its payload the same way, so an omitted `userId` was written as `undefined`
     * and clobbered the ALS value. The context must still be attached, and the
     * omitted user must leave NO key behind for the mixin's value to be
     * overwritten by.
     */
    it('attaches the context to errorStructured and omits an absent userId', () => {
      const spy = jest.spyOn(rawLogger, 'error')
      service.setContext('PaymentsService')
      service.errorStructured('K_PAY_FAILED', new Error('boom'), undefined, { orderId: 'o1' })

      const [payload] = spy.mock.calls[0] ?? []
      expect(payload).toMatchObject({
        logKey: 'K_PAY_FAILED',
        context: 'PaymentsService',
        orderId: 'o1'
      })
      expect(payload).not.toHaveProperty('userId')
    })

    /*
     * An explicit userId on the error path must still be written — the fix must
     * not trade a clobbered value for a dropped one.
     */
    it('writes an explicit userId on errorStructured', () => {
      const spy = jest.spyOn(rawLogger, 'error')
      service.errorStructured('K_PAY_FAILED', new Error('boom'), 'u_9')
      expect(spy.mock.calls[0]?.[0]).toMatchObject({ userId: 'u_9' })
    })

    /*
     * REGRESSION — caller `metadata` must never occupy a field the payload owns.
     * `userId` and `context` say who acted and where, and Pino merges the
     * caller's object OVER the mixin's, so a metadata bag that could land in them
     * would let a call site forge the attribution the mixin read from the
     * authenticated ALS scope. Writing the reserved fields only-when-defined
     * (the ALS clobber fix) removed the unconditional overwrite that used to
     * enforce this, so it is enforced on the way in and pinned here.
     */
    it('refuses caller metadata in the fields the payload owns', () => {
      const infoSpy = jest.spyOn(rawLogger, 'info')
      const errorSpy = jest.spyOn(rawLogger, 'error')
      const forged = { userId: 'FORGED', context: 'FORGED', logKey: 'FORGED', safe: 'kept' }

      service.info('K_REAL_KEY', 'msg', undefined, forged)
      service.errorStructured('K_REAL_FAIL', new Error('boom'), undefined, forged)

      for (const spy of [infoSpy, errorSpy]) {
        const payload = spy.mock.calls[0]?.[0] as Record<string, unknown>
        expect(payload).not.toHaveProperty('userId')
        expect(payload).not.toHaveProperty('context')
        expect(payload['logKey']).not.toBe('FORGED')
        expect(payload['safe']).toBe('kept')
      }
    })

    /*
     * REGRESSION — an own `__proto__` key (which is what `JSON.parse` of an
     * untrusted body produces) was copied with `Reflect.set`, and that does NOT
     * create an own property for it: the write walks the prototype chain, finds
     * `Object.prototype`'s inherited `__proto__` SETTER and invokes it. The field
     * vanished from the entry AND the copy's prototype was swapped for whatever
     * the caller sent. Dropped now, from the same constant the ALS path uses.
     */
    it('drops prototype-polluting metadata keys without swapping the copy', () => {
      const infoSpy = jest.spyOn(rawLogger, 'info')
      const hostile = JSON.parse(
        '{"__proto__":{"polluted":true},"constructor":"x","prototype":"y","safe":"kept"}'
      ) as Record<string, unknown>

      service.info('K_REAL_KEY', 'msg', undefined, hostile)

      const payload = infoSpy.mock.calls[0]?.[0] as Record<string, unknown>
      expect(payload['safe']).toBe('kept')
      expect(Object.keys(payload)).not.toContain('__proto__')
      expect(Object.keys(payload)).not.toContain('constructor')
      expect(Object.keys(payload)).not.toContain('prototype')
      // The payload must still be a plain object — the old `Reflect.set` swapped
      // its prototype for the caller's value, which is the silent half of the bug.
      expect(Object.getPrototypeOf(payload)).toBe(Object.prototype)
      // …and nothing global was touched, which is what keeps this a correctness
      // bug rather than a pollution vulnerability.
      expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
    })

    /*
     * REGRESSION — the never-throw guarantee has to start at the FIRST read of
     * caller-controlled data, not at the formatter. `withoutOwnedKeys` runs
     * `Object.keys` (which fires a Proxy `ownKeys` trap) and `Reflect.get`
     * (which fires a getter) before anything reaches the redaction pipeline, so
     * hostile metadata crashed the caller outright. It must degrade to the
     * failure envelope while the entry keeps its real logKey and message.
     */
    it('contains hostile metadata instead of crashing the caller', () => {
      const infoSpy = jest.spyOn(rawLogger, 'info')
      const warnSpy = jest.spyOn(rawLogger, 'warn')
      const errorSpy = jest.spyOn(rawLogger, 'error')
      const throwingGetter = {
        get boom(): never {
          throw new Error('hostile getter')
        }
      }
      const hostileProxy = new Proxy(
        {},
        {
          ownKeys(): never {
            throw new Error('hostile ownKeys')
          }
        }
      ) as Record<string, unknown>

      expect(() => service.info('K_A_B', 'msg', undefined, throwingGetter)).not.toThrow()
      expect(() => service.info('K_A_B', 'msg', undefined, hostileProxy)).not.toThrow()
      expect(() => service.warnStructured('K_A_B', 'msg', undefined, throwingGetter)).not.toThrow()
      expect(() =>
        service.errorStructured('K_A_B', new Error('boom'), undefined, throwingGetter)
      ).not.toThrow()

      for (const spy of [infoSpy, warnSpy, errorSpy]) {
        const payload = spy.mock.calls[0]?.[0] as Record<string, unknown>
        expect(payload['_redactionFailed']).toBe(true)
        expect(payload['_logKey']).toBe('LOGGER_REDACTION_FAILED')
        // The entry survives with its real identity — only the unreadable
        // metadata is dropped.
        expect(payload['logKey']).toBe('K_A_B')
      }
    })

    /*
     * REGRESSION — the same class of crash on the error path, which the review
     * did not name but the probe found: `name` / `message` / `stack` are ordinary
     * properties a caller can redefine as throwing accessors, and `message` is
     * read OUTSIDE the serializer, straight into Pino's message argument.
     */
    it('contains an Error whose name, message or stack throws', () => {
      const errorSpy = jest.spyOn(rawLogger, 'error')
      const hostileStack = new Error('boom')
      Object.defineProperty(hostileStack, 'stack', {
        get(): never {
          throw new Error('hostile stack')
        }
      })
      const hostileMessage = new Error('boom')
      Object.defineProperty(hostileMessage, 'message', {
        get(): never {
          throw new Error('hostile message')
        }
      })

      expect(() => service.errorStructured('K_A_B', hostileStack)).not.toThrow()
      expect(() => service.errorStructured('K_A_B', hostileMessage)).not.toThrow()
      expect(() => service.error(hostileStack)).not.toThrow()

      const [payload, message] = errorSpy.mock.calls[0] ?? []
      // The value is handed through untouched — degrading it is the SERIALIZER's
      // job now, and `pino-factory.spec.ts` asserts it degrades to the
      // `SanitizeFailed` envelope rather than throwing or emitting an empty one.
      expect((payload as Record<string, unknown>)['err']).toBe(hostileStack)
      // The guard here is targeted, not blanket: a readable message survives even
      // when the STACK is the hostile part, which is why the two cases differ.
      const [, fromHostileMessage] = errorSpy.mock.calls[1] ?? []
      expect(message).toBe('boom')
      expect(fromHostileMessage).toBe('Unreadable error message')
    })

    /*
     * The guard must not fire on ordinary input: a readable metadata bag still
     * reaches the record intact, with no failure marker.
     */
    it('leaves readable metadata untouched', () => {
      const spy = jest.spyOn(rawLogger, 'info')
      service.info('K_A_B', 'msg', 'u_1', { orderId: 'o_1' })
      const payload = spy.mock.calls[0]?.[0] as Record<string, unknown>
      expect(payload).toMatchObject({ orderId: 'o_1', logKey: 'K_A_B', userId: 'u_1' })
      expect(payload).not.toHaveProperty('_redactionFailed')
    })

    /*
     * The strip must be surgical: a metadata key the payload does NOT own passes
     * through untouched. `err` in particular is a documented metadata field on the
     * info path (it routes through Pino's `err` serializer), so stripping it would
     * break a working pattern.
     */
    it('passes through metadata keys the payload does not own', () => {
      const spy = jest.spyOn(rawLogger, 'info')
      const error = new Error('boom')
      service.info('K_A_B', 'msg', undefined, { err: error, orderId: 'o1' })
      expect(spy.mock.calls[0]?.[0]).toMatchObject({ err: error, orderId: 'o1' })
    })

    /*
     * getRawLogger() must expose the underlying Pino instance.
     */
    it('exposes the raw Pino instance', () => {
      expect(service.getRawLogger()).toBe(rawLogger)
    })

    /*
     * child() must create a child logger, propagate the parent context, and pass
     * the bindings to Pino.child (covers the context-present branch).
     */
    it('child() propagates context and bindings', () => {
      const childSpy = jest.spyOn(rawLogger, 'child')
      service.setContext('Parent')
      const child = service.child({ requestId: 'r_1' })
      expect(child).toBeInstanceOf(PinoLoggerService)
      expect(childSpy).toHaveBeenCalledWith({ requestId: 'r_1' })
      const childInfoSpy = jest.spyOn(child.getRawLogger(), 'info')
      child.info('K_CHILD', 'msg')
      expect(childInfoSpy).toHaveBeenCalledWith(
        { logKey: 'K_CHILD', userId: undefined, context: 'Parent' },
        'msg'
      )
    })

    /*
     * child() without a parent context must not carry one over (covers the
     * context-absent branch).
     */
    it('child() omits context when the parent has none', () => {
      const child = service.child({ requestId: 'r_2' })
      const childInfoSpy = jest.spyOn(child.getRawLogger(), 'info')
      child.info('K_CHILD', 'msg')
      expect(childInfoSpy).toHaveBeenCalledWith(
        { logKey: 'K_CHILD', userId: undefined, context: undefined },
        'msg'
      )
    })

    /*
     * onApplicationShutdown() must return undefined without throwing; DestinationRegistry
     * owns flushing so this method is intentionally a no-op.
     */
    it('onApplicationShutdown returns undefined', () => {
      expect(service.onApplicationShutdown()).toBeUndefined()
    })
  })

  describe('message line-forging neutralization', () => {
    /*
     * SECURITY (CodeQL js/log-injection, alert #61). Every message argument this
     * class hands to Pino can carry caller- or user-provided text. On the NDJSON
     * transport an embedded line break is harmless — JSON escaping keeps the
     * forged record inside one valid line — but `pino-pretty` (shipped here as
     * PrettyDevDestination) and any destination that re-renders the parsed
     * message print real newlines, forging what looks like a separate entry.
     *
     * Every sink is covered separately: a fix on one path is not a fix on the
     * others, which is exactly how the first attempt at this left three holes.
     */
    const FORGED = 'fail\nFORGED\rmore\u2028ls\u2029ps'
    const PINNED = 'fail\\nFORGED\\nmore\\nls\\nps'

    /*
     * errorStructured() — the Error path, read outside the serializer.
     */
    it('pins the message of an Error logged through errorStructured()', () => {
      const spy = jest.spyOn(rawLogger, 'error')
      service.errorStructured('K_A_B', new Error(FORGED))

      expect(spy.mock.calls[0]?.[1]).toBe(PINNED)
    })

    /*
     * No information is lost: the structured `err` keeps the raw error, so the
     * verbatim message still reaches the serializer.
     */
    it('keeps the structured err verbatim', () => {
      const spy = jest.spyOn(rawLogger, 'error')
      const error = new Error('fail\nsecond line')
      service.errorStructured('K_A_B', error)

      const payload = spy.mock.calls[0]?.[0] as Record<string, unknown>
      expect(payload['err']).toBe(error)
      expect(error.message).toBe('fail\nsecond line')
    })

    /*
     * error(string) — the NestJS variadic path, which does NOT go through the
     * Error branch and needs its own normalization.
     */
    it('pins a plain string passed to error()', () => {
      const spy = jest.spyOn(rawLogger, 'error')
      service.error(FORGED)

      expect(spy.mock.calls[0]?.[1]).toBe(PINNED)
    })

    /*
     * info()/warnStructured() — the structured path shared by every library-
     * emitted entry (HTTP access log, bootstrap, decorators).
     */
    it('pins the message of a structured info entry', () => {
      const spy = jest.spyOn(rawLogger, 'info')
      service.info('K_A_B', FORGED)

      expect(spy.mock.calls[0]?.[1]).toBe(PINNED)
    })

    /*
     * The structured warn branch is a distinct sink from info.
     */
    it('pins the message of a structured warn entry', () => {
      const spy = jest.spyOn(rawLogger, 'warn')
      service.warnStructured('K_A_B', FORGED)

      expect(spy.mock.calls[0]?.[1]).toBe(PINNED)
    })

    /*
     * log() — the NestJS variadic bridge used by `app.useLogger()`.
     */
    it('pins a message logged through the NestJS variadic bridge', () => {
      const spy = jest.spyOn(rawLogger, 'info')
      service.log(FORGED)

      expect(spy.mock.calls[0]?.[1]).toBe(PINNED)
    })

    /*
     * A message with no separator must be handed over untouched — the guard
     * against a normalization that quietly rewrites ordinary text.
     */
    it('leaves a single-line message unchanged', () => {
      const spy = jest.spyOn(rawLogger, 'info')
      service.info('K_A_B', 'ordinary message')

      expect(spy.mock.calls[0]?.[1]).toBe('ordinary message')
    })
  })
})
