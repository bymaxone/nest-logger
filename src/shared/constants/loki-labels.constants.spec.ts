/**
 * Pins the Loki stream label names and the two level fallbacks shared by the destination and the reader.
 * Layer: shared/constants, tests.
 */
import {
  LOKI_DEPLOYMENT_LABEL,
  LOKI_LEVEL_LABEL,
  LOKI_LEVEL_UNKNOWN,
  LOKI_LEVEL_UNPARSED,
  LOKI_SERVICE_LABEL,
  LOKI_STREAM_LABELS
} from './loki-labels.constants'

describe('Loki stream labels', () => {
  it('uses the names Loki gives the same resource attributes on its own OTLP path', () => {
    expect([LOKI_SERVICE_LABEL, LOKI_DEPLOYMENT_LABEL, LOKI_LEVEL_LABEL]).toEqual([
      'service_name',
      'deployment_environment',
      'level'
    ])
  })

  it('keeps an entry without a level distinguishable from a line the serializer did not produce', () => {
    expect([LOKI_LEVEL_UNKNOWN, LOKI_LEVEL_UNPARSED]).toEqual(['unknown', 'unparsed'])
  })

  it('lists exactly the three label names and is frozen', () => {
    expect(LOKI_STREAM_LABELS).toEqual(['service_name', 'deployment_environment', 'level'])
    expect(Object.isFrozen(LOKI_STREAM_LABELS)).toBe(true)
  })

  it('names every label in the Prometheus label grammar', () => {
    for (const label of LOKI_STREAM_LABELS) expect(label).toMatch(/^[a-zA-Z_][a-zA-Z0-9_]*$/)
  })
})
