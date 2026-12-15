/**
 * The counts of the browser report ingest.
 *
 * Layer: server, tests. The ingest subpath.
 */
import { BrowserIngestTally } from './browser-ingest-tally.service'

describe('BrowserIngestTally', () => {
  it('starts every series at zero and counts each apart', () => {
    const tally = new BrowserIngestTally()
    expect(tally.batchTotal('accepted')).toBe(0)

    tally.countBatch('accepted')
    tally.countBatch('accepted')
    tally.countBatch('invalid')
    tally.countReport('error', 'accepted')
    tally.countVital('LCP', 'good')

    expect([tally.batchTotal('accepted'), tally.batchTotal('invalid')]).toEqual([2, 1])
    expect(tally.reportTotal('error', 'accepted')).toBe(1)
    expect(tally.reportTotal('web_vital', 'accepted')).toBe(0)
    expect(tally.vitalTotal('LCP', 'good')).toBe(1)
    expect(tally.vitalTotal('LCP', 'poor')).toBe(0)
  })
})
