/**
 * The cases in which the library must leave no rejection to the process, written once for two
 * readers: the child Node process of `test/e2e/unhandled-rejection.process.e2e-spec.ts`, which counts
 * the unhandled rejections it hears, and `unhandled-rejection.scenarios.spec.ts`, which runs them in
 * the Jest process of the unit suite.
 * Each case is the one a unit spec drives, without Jest, and puts back whatever it planted.
 *
 * Layer: server, test support. Excluded from coverage and mutation with the rest of `__tests__`.
 */
import { applyDefaults } from '../config/default-options'
import type { LoggableRequest, LoggableResponse } from '../interfaces/http-context.interface'
import type { ILogDestination } from '../interfaces/log-destination.interface'
import { RequestIdMiddleware } from '../middlewares/request-id.middleware'
import { DestinationHealth } from '../services/destination-health.service'
import { LogContextService } from '../services/log-context.service'
import { destinationToStream } from '../utils/destination-to-stream'
import { absorb, intactOr } from '../utils/native-promise.util'
import { withTimeout } from '../utils/with-timeout.util'

/** Lets pending callbacks, microtasks and a short timer run, so a rejection nobody handles is reported. */
export async function settle(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve))
  await new Promise((resolve) => setImmediate(resolve))
  await new Promise((resolve) => setTimeout(resolve, 20))
}

/** Two turns of the event loop, the time the unit specs leave a plant in place while microtasks run. */
async function twoTurns(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve))
  await new Promise((resolve) => setImmediate(resolve))
}

/** A constructor whose species getter throws, the way a host can replace the one a `then` reads. */
function throwingSpecies(): () => void {
  const Stand = function Stand(): void {
    // Never called: only its species is read.
  }
  Object.defineProperty(Stand, Symbol.species, {
    get: () => {
      throw new Error('species')
    }
  })
  return Stand
}

/** Runs one request through the middleware with this tenant resolver, as the tenant spec does. */
function resolveTenant(resolver: () => unknown): void {
  const logContext = new LogContextService()
  const options = applyDefaults({
    service: { name: 'unhandled-test', version: '1.0.0' },
    http: { tenantIdResolver: resolver as never }
  })
  const middleware = new RequestIdMiddleware(logContext, options)
  const req = { headers: {}, method: 'GET', url: '/tenant' } as LoggableRequest
  // The middleware sets a header and reads nothing else of the response before `next`.
  const res: LoggableResponse = { setHeader: () => undefined } as never
  middleware.use(req, res, () => undefined)
}

/** A destination whose write answers a native promise with its own constructor, under a forged `then`. */
async function writeOwningConstructor(): Promise<void> {
  const proto: { then: unknown } = Promise.prototype
  const realThen = proto.then
  const destination: ILogDestination = {
    name: 'sink',
    write: () => {
      const answer = Promise.reject(new Error('write failed'))
      Object.defineProperty(answer, 'constructor', {
        get() {
          return Object
        },
        configurable: true
      })
      proto.then = function forged(this: unknown, resolve: () => void): void {
        proto.then = realThen
        resolve()
      }
      return answer
    }
  }
  const stream = destinationToStream(destination, new DestinationHealth())
  try {
    stream.write('entry\n')
  } finally {
    proto.then = realThen
  }
  await twoTurns()
}

/** Runs `act` with a `then` planted on Object.prototype, and removes it before returning. */
function withRootThen(act: () => void): void {
  Object.defineProperty(Object.prototype, 'then', { value: undefined, configurable: true })
  try {
    act()
  } finally {
    Reflect.deleteProperty(Object.prototype, 'then')
  }
}

/** A refused wait whose promise nobody reads. */
function refusedWaitNeverRead(): void {
  withRootThen(() => {
    try {
      intactOr(withTimeout(() => undefined, 1000))
    } catch {
      // The refusal is the expected answer; what is counted is the promise left behind.
    }
  })
}

/** A write refused at entry, whose answered promise later rejects. */
async function refusedWriteHeld(): Promise<void> {
  const destination: ILogDestination = {
    name: 'sink',
    write: () => Promise.reject(new Error('write failed'))
  }
  const stream = destinationToStream(destination, new DestinationHealth())
  withRootThen(() => stream.write('entry\n'))
  await twoTurns()
}

/**
 * Runs `act` with a constructor whose species throws on Promise.prototype, and takes it back after
 * two turns. The wait is callbacks, not an `await`: an `await` reads the `constructor` of what it
 * waits for, which here is the plant. The promise returned carries the intrinsic as its own
 * `constructor`, so the caller's `await` on it reads that slot and never the plant.
 */
function underThrowingConstructor(act: (plant: () => void) => void): Promise<void> {
  const prototype: { constructor: unknown } = Promise.prototype
  const realConstructor = prototype.constructor
  const Stand = throwingSpecies()
  const restore = (): void => {
    prototype.constructor = realConstructor
  }
  try {
    act(() => {
      prototype.constructor = Stand
    })
  } catch (error) {
    restore()
    throw error
  }
  const done = new Promise<void>((resolve) => {
    setImmediate(() => {
      setImmediate(() => {
        restore()
        resolve()
      })
    })
  })
  Object.defineProperty(done, 'constructor', { value: realConstructor })
  return done
}

/** A rejected promise absorbed while the constructor's species throws. */
function absorbedUnderThrowingSpecies(): Promise<void> {
  return underThrowingConstructor((plant) => {
    plant()
    absorb(Promise.reject(new Error('dropped')))
  })
}

/** A hook that plants a throwing species and rejects, run under `withTimeout` and never read. */
function hookPlantsThrowingSpecies(): Promise<void> {
  return underThrowingConstructor((plant) => {
    void withTimeout(() => {
      plant()
      return Promise.reject(new Error('hook failed'))
    }, 1000)
  })
}

/** A settled hook under a `clearTimeout` that throws. */
async function clearTimeoutThrows(): Promise<void> {
  const realClear = globalThis.clearTimeout
  globalThis.clearTimeout = (() => {
    throw new Error('clear')
  }) as typeof clearTimeout
  try {
    await withTimeout(() => undefined, 50)
  } finally {
    globalThis.clearTimeout = realClear
  }
}

/** A consumer promise with a constructor of its own, absorbed. */
async function consumerOwnConstructor(): Promise<void> {
  const consumer = Promise.reject(new Error('dropped'))
  const Mine = function Mine(): void {
    // Never called: it only stands where the consumer's own constructor is read.
  }
  Object.defineProperty(consumer, 'constructor', { value: Mine, configurable: true })
  absorb(consumer)
  await twoTurns()
}

/** A hook that rejects, under a species getter of the intrinsic Promise that throws. */
async function intrinsicSpeciesThrows(): Promise<void> {
  const original = Object.getOwnPropertyDescriptor(Promise, Symbol.species) as PropertyDescriptor
  Object.defineProperty(Promise, Symbol.species, {
    get() {
      throw new Error('species')
    },
    configurable: true
  })
  let answer: Promise<void>
  try {
    answer = withTimeout(() => Promise.reject(new Error('hook')), 50)
  } finally {
    Object.defineProperty(Promise, Symbol.species, original)
  }
  await answer.catch(() => undefined)
}

/**
 * Every case, by the unit spec and the test it comes from. A case resolves once it has done what
 * its spec does; the caller then lets the event loop run before counting.
 */
export const SCENARIOS: Readonly<Record<string, () => void | Promise<void>>> = {
  'tenant: a rejected promise': () =>
    resolveTenant(() => Promise.reject(new Error('session store down'))),
  'tenant: a thenable whose then throws': () =>
    resolveTenant(() => ({
      then: (): never => {
        throw new Error('hostile then')
      }
    })),
  'tenant: a thenable that rejects': () =>
    resolveTenant(() => ({
      then: (_ok: unknown, no: (e: Error) => void) => no(new Error('no'))
    })),
  'host-await: a write whose promise carries its own constructor': writeOwningConstructor,
  'statics: a refused wait never read': refusedWaitNeverRead,
  'statics: the promise a refused write already holds': refusedWriteHeld,
  'statics: an absorb under a constructor whose species throws': absorbedUnderThrowingSpecies,
  'statics: a hook that plants a throwing species and rejects': hookPlantsThrowingSpecies,
  'statics: a clearTimeout that throws': clearTimeoutThrows,
  'statics: a consumer promise with its own constructor': consumerOwnConstructor,
  'statics: a throwing species of the intrinsic': intrinsicSpeciesThrows
}
