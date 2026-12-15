/**
 * Pins the event-name grammar and the LogQL that reads one.
 *
 * Layer: server, utils, tests. The admin subpath.
 */
import { eventGrammar, eventParser, readEventName } from './event-name.util'

describe('readEventName', () => {
  // Protects the grammar: lowercase words joined by dots, with digits and underscores.
  it.each(['a', 'payment.failed', 'order.line_item.added', '0.1', 'a_b', 'a'.repeat(128)])(
    'accepts %s',
    (name) => {
      expect(readEventName(name)).toBe(name)
    }
  )

  // Protects every way out of the grammar, and the length cap.
  it.each(['', 'A', 'a b', 'a-b', '.a', 'a.', 'a..b', '_a', 'a\n', '\na', 'a'.repeat(129), 'é'])(
    'refuses %p',
    (name) => {
      expect(readEventName(name)).toBeUndefined()
    }
  )

  // Protects the type: only text is a name.
  it.each([7, null, undefined, {}, ['a']])('refuses %p', (value) => {
    expect(readEventName(value)).toBeUndefined()
  })
})

describe('the LogQL of an event name', () => {
  // Protects the parser stage: the field is addressed by key, so a dot in it is not a path.
  it('reads the field by key and drops the lines that do not parse', () => {
    expect(eventParser('event.name')).toBe('| json q_event="[\\"event.name\\"]" | __error__=""')
  })

  // Protects the grammar stages: the pattern, then the cap, as two conditions that both hold.
  it('keeps the lines inside the grammar and the cap', () => {
    expect(eventGrammar()).toBe(
      '| q_event=~"[a-z0-9][a-z0-9_]*(\\\\.[a-z0-9_]+)*" | q_event=~"[a-z0-9][a-z0-9_.]{0,127}"'
    )
  })
})
