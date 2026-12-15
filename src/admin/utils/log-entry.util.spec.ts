/**
 * Pins the entry made of a stored line: which members leave the surface, in what shape, and what is
 * cleaned on the way out.
 *
 * Layer: server, tests. The admin subpath.
 */
import { toLogEntry } from './log-entry.util'

/** Joined at run time, so a secret scanner reads no credential in this file. */
const AT = '@'

const TS = '1800000000123456789'
const LABELS = { service_name: 'api', level: 'error', deployment_environment: 'prod' }
const entryOf = (line: unknown, labels: Record<string, string> = LABELS) =>
  toLogEntry(TS, typeof line === 'string' ? line : JSON.stringify(line), labels)

describe('toLogEntry', () => {
  it('maps a request line, with the instant in text and in ISO 8601', () => {
    const entry = entryOf({
      level: 'info',
      msg: 'request',
      context: 'HTTP',
      trace_id: 't',
      span_id: 's',
      trace_flags: '01',
      requestId: 'r',
      method: 'GET',
      url: '/a',
      statusCode: 200,
      duration: 3,
      ip: '203.0.113.57',
      userAgent: 'curl'
    })

    expect(entry).toEqual({
      timestampNs: TS,
      time: '2027-01-15T08:00:00.123Z',
      level: 'error',
      msg: 'request',
      service: 'api',
      deployment: 'prod',
      context: 'HTTP',
      trace_id: 't',
      span_id: 's',
      trace_flags: '01',
      requestId: 'r',
      method: 'GET',
      url: '/a',
      statusCode: 200,
      duration: 3,
      ip: '203.0.113.x',
      userAgent: 'curl',
      isLevelIndexed: true
    })
  })

  it('reads the method, target and address of a serialized request object', () => {
    const entry = entryOf({
      req: { method: 'POST', url: '/b?token=s3cret', remoteAddress: '2001:db8::1' }
    })

    expect(entry).toMatchObject({ method: 'POST', url: '/b', msg: '' })
    expect(JSON.stringify(entry)).not.toContain('s3cret')
    expect(entry.ip).toBe('2001:db8::x')
    expect(entryOf({ req: { ip: '10.0.0.9' } }).ip).toBe('10.0.0.x')
  })

  it.each([
    [`https://u:s3cret${AT}host/p`, `https://REDACTED:REDACTED${AT}host/p`],
    ['//u:s3cret@host/p', '//REDACTED:REDACTED@host/p'],
    ['/reset#s3cret', '/reset']
  ])('cleans the request target %s as the write side does', (url, clean) => {
    expect(entryOf({ url }).url).toBe(clean)
  })

  it.each([
    ['the default shape', { err: { type: 'TypeError', message: 'bad', stack: 'x' } }],
    ['the semconv shape', { 'error.type': 'TypeError', 'exception.message': 'bad' }],
    ['the semconv type alone', { 'exception.type': 'TypeError', err: { message: 'bad' } }]
  ])('reads the error class and message in %s', (_name, line) => {
    expect(entryOf(line)).toMatchObject({ errorType: 'TypeError', errorMessage: 'bad' })
  })

  it('takes the status of an unhandled exception line', () => {
    expect(entryOf({ status: 500 }).statusCode).toBe(500)
  })

  it('returns no member of a line it has no place for, a database one included', () => {
    const entry = entryOf({
      msg: 'q',
      db: { statement: 'SELECT s3cret' },
      'db.query.text': 'SELECT s3cret',
      'db.statement': 's3cret',
      password: 's3cret',
      err: { type: 'E', stack: 's3cret', query: 's3cret' }
    })

    expect(Object.keys(entry).filter((key) => key.startsWith('db'))).toEqual([])
    expect(JSON.stringify(entry)).not.toContain('s3cret')
  })

  it('leaves out a member of the wrong type or empty', () => {
    const entry = entryOf({ method: 5, url: '', duration: '3', statusCode: null, context: {} })

    expect(Object.keys(entry).sort()).toEqual(
      ['deployment', 'isLevelIndexed', 'level', 'msg', 'service', 'time', 'timestampNs'].sort()
    )
  })

  it.each([
    ['nested', { service: { name: 'svc' }, deployment: { environment: { name: 'qa' } } }],
    ['flat', { 'service.name': 'svc', 'deployment.environment.name': 'qa' }]
  ])('reads the service of a %s line when the stream has no label', (_name, line) => {
    expect(entryOf(line, {})).toMatchObject({ service: 'svc', deployment: 'qa' })
  })

  it('says which level a filter cannot reach, and where it came from', () => {
    expect(entryOf({ level: 'warn' }, {})).toMatchObject({
      level: 'warn',
      service: '',
      isLevelIndexed: false
    })
    expect(entryOf({}, {}).level).toBe('unknown')
    expect(entryOf({}, {})).not.toHaveProperty('deployment')
  })

  // Protects the read of a line whose request or error member is null: it must not throw.
  it('reads a line whose request and error are null', () => {
    expect(entryOf({ msg: 'm', req: null, err: null }).msg).toBe('m')
  })

  it.each(['not json', '["a"]', 'null', '7'])('returns the line %s whole, as unparsed', (line) => {
    expect(entryOf(line, {})).toMatchObject({ msg: line, level: 'unparsed' })
  })
})

describe('toLogEntry event name', () => {
  const eventOf = (line: unknown, field?: string) =>
    toLogEntry(TS, JSON.stringify(line), LABELS, field).event

  // Protects the read: the configured field, a name with a dot in its key included.
  it('reads the name from the configured field', () => {
    expect(eventOf({ msg: 'm', 'event.name': 'payment.failed' }, 'event.name')).toBe(
      'payment.failed'
    )
    expect(eventOf({ msg: 'm', evt: 'a_b' }, 'evt')).toBe('a_b')
  })

  // Protects the absence: no field, no name, a name outside the grammar and a name that is not text
  // are all absent, never null and never the key with an undefined value.
  it.each([
    ['the surface reads no field', { msg: 'm', 'event.name': 'a.b' }, undefined],
    ['the line has no name', { msg: 'm' }, 'event.name'],
    ['the name is outside the grammar', { msg: 'm', 'event.name': 'Bad Name' }, 'event.name'],
    ['the name is too long', { msg: 'm', 'event.name': 'a'.repeat(129) }, 'event.name'],
    ['the name is not text', { msg: 'm', 'event.name': 7 }, 'event.name'],
    ['the name is empty', { msg: 'm', 'event.name': '' }, 'event.name']
  ])('has no event when %s', (_name, line, field) => {
    const entry = toLogEntry(TS, JSON.stringify(line), LABELS, field)

    expect(entry.event).toBeUndefined()
    expect('event' in entry).toBe(false)
  })

  // Protects the longest name: exactly 128 characters is a name.
  it('keeps a name of exactly 128 characters', () => {
    expect(eventOf({ msg: 'm', 'event.name': 'a'.repeat(128) }, 'event.name')).toBe('a'.repeat(128))
  })

  // Protects the own-key read: an inherited member is not a name.
  it('does not read an inherited member', () => {
    expect(
      eventOf(JSON.parse('{"msg":"m","__proto__":{"event.name":"a.b"}}'), 'event.name')
    ).toBeUndefined()
  })
})
