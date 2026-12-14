/**
 * Pins what the log query service makes of a store that answers out of its contract.
 *
 * Layer: server, tests. The admin subpath.
 */
import { Logger } from '@nestjs/common'

import { resolveAdminOptions } from '../config/resolve-admin-options'
import type { BymaxLoggerAdminModuleOptions } from '../interfaces/admin-options.interface'
import { fakeStore, rangeAnswer } from '../test-support'
import { LogQueryService } from './log-query.service'

const FROM = Date.UTC(2026, 11, 1, 0, 0, 0)
const TO = FROM + 60 * 60 * 1000
const LABELS = { service_name: 'api', level: 'info' }

function create(
  options: BymaxLoggerAdminModuleOptions,
  ...answers: Parameters<typeof fakeStore>
): { service: LogQueryService; seen: ReturnType<typeof fakeStore>['seen'] } {
  const store = fakeStore(...answers)
  const service = new LogQueryService(
    resolveAdminOptions({ storeUrl: 'http://loki.local:3100', ...options, fetch: store.fetch })
  )
  return { service, seen: store.seen }
}

/** A range answer whose rows need not be the pairs of strings the store promises. */
function answerOf(values: unknown[][]): unknown {
  return { data: { result: [{ stream: LABELS, values }] } }
}

async function codeOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return (error as { getResponse(): unknown }).getResponse()
  }
  return undefined
}

describe('LogQueryService against a store that answers out of its contract', () => {
  it('reports an unavailable store for a timestamp no date can hold', async () => {
    const { service } = create({}, rangeAnswer({ labels: LABELS, values: [['9'.repeat(25), 'a']] }))

    await expect(service.queryEntries({ from: FROM, to: TO })).rejects.toMatchObject({
      response: { code: 'logger.store_unavailable' },
      cause: { message: 'unexpected timestamp' }
    })
  })

  it('drops the entries outside [from, to)', async () => {
    const values: [string, string][] = [
      [`${TO}000000`, 'at to'],
      [`${TO - 1}999999`, 'last'],
      [`${FROM}000000`, 'first'],
      [`${FROM - 1}999999`, 'before']
    ]
    const { service } = create({}, rangeAnswer({ labels: LABELS, values }))

    const page = await service.queryEntries({ from: FROM, to: TO })

    expect(page.entries.map((entry) => entry.msg)).toEqual(['last', 'first'])
    expect(page.nextCursor).toBeNull()
  })

  // A full answer says more may be left. With a row dropped from it the page would look short, and
  // the cursor that leads to the rest would be lost.
  it.each([
    ['at or after to', `${TO}000000`],
    ['before from', `${FROM - 1}999999`]
  ])('fails on a full answer that holds a row %s', async (_case, outside) => {
    const values: [string, string][] = [
      [`${FROM + 2}000000`, 'b'],
      [`${FROM + 1}000000`, 'a'],
      [outside, 'outside']
    ]
    const { service } = create({}, rangeAnswer({ labels: LABELS, values }))

    await expect(service.queryEntries({ from: FROM, to: TO, limit: 2 })).rejects.toMatchObject({
      response: { code: 'logger.store_unavailable' },
      cause: { message: 'rows outside the range in a full answer' }
    })
  })

  // A row that is not a pair of strings still took a place of a full answer: what is left looks
  // short, and the page must still lead to the next one.
  it.each([
    [
      'one row is not readable',
      [
        ['3', 'c'],
        ['2', null],
        ['1', 'a']
      ],
      '1'
    ],
    [
      'two rows are not readable',
      [
        ['3', 'c'],
        ['2', null],
        [1, 'a']
      ],
      '3'
    ]
  ])('gives a next cursor for a full answer when %s', async (_case, offsets, oldest) => {
    const values = offsets.map(([offset, line]) => [
      typeof offset === 'string' ? `${FROM + Number(offset)}000000` : offset,
      line
    ])
    const group = rangeAnswer({
      labels: LABELS,
      values: [[`${FROM + Number(oldest)}000000`, 'last']]
    })
    const { service } = create({}, answerOf(values), group)

    const page = await service.queryEntries({ from: FROM, to: TO, limit: 2 })

    expect(page.nextCursor).toBe(`${FROM + Number(oldest)}000000:1`)
  })

  it('fails on a full answer that leaves no entry to continue from', async () => {
    const at = `${FROM + 1}000000`
    const { service } = create(
      {},
      answerOf([
        [at, null],
        [at, null],
        [at, null]
      ])
    )

    await expect(service.queryEntries({ from: FROM, to: TO, limit: 2 })).rejects.toMatchObject({
      response: { code: 'logger.store_unavailable' },
      cause: { message: 'no entry to continue from' }
    })
  })

  // The readable rows can end before the position the page asked for. The instant they end on may
  // still hold more than the full answer showed.
  it('reads the oldest instant whole when the readable rows end before the page does', async () => {
    const at = `${FROM + 1}000000`
    const { service, seen } = create(
      {},
      answerOf([
        [at, 'a'],
        [at, 'b'],
        [at, null],
        [at, null]
      ]),
      rangeAnswer({
        labels: LABELS,
        values: [
          [at, 'a'],
          [at, 'b'],
          [at, 'c']
        ]
      })
    )

    const page = await service.queryEntries({ from: FROM, to: TO, limit: 3 })

    expect(seen).toHaveLength(2)
    expect(page.entries.map((entry) => entry.msg)).toEqual(['a', 'b', 'c'])
  })

  // An instant holds too many entries to page through, whether or not all of them can be read.
  it('counts unreadable rows against the entries one instant may hold', async () => {
    const at = `${FROM + 1}000000`
    const first = rangeAnswer({
      labels: LABELS,
      values: [
        [at, 'b'],
        [at, 'a']
      ]
    })
    const group = answerOf([
      [at, 'b'],
      [at, 'a'],
      [at, null]
    ])
    const { service } = create({ maxLimit: 1 }, first, group)

    await expect(
      codeOf(service.queryEntries({ from: FROM, to: TO, limit: 1 }))
    ).resolves.toMatchObject({ code: 'logger.limit_exceeded' })
  })

  it('warns with the number of unreadable rows, and not for a sound answer', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    const at = `${FROM + 1}000000`
    const sound = create({}, answerOf([[at, 'a']]))
    const broken = create(
      {},
      answerOf([
        [at, 'a'],
        [at, null],
        [1, 'b']
      ])
    )

    await sound.service.queryEntries({ from: FROM, to: TO })
    expect(warn).not.toHaveBeenCalled()

    const page = await broken.service.queryEntries({ from: FROM, to: TO })

    expect(page.entries).toHaveLength(1)
    expect(page.nextCursor).toBeNull()
    expect(warn.mock.calls).toEqual([['LOG_QUERY_ROWS_DROPPED count=2']])
    warn.mockRestore()
  })

  // A hostile store must not raise one warning per request.
  it('warns at most once a minute, with the rows dropped since the last warning', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    const clock = jest.spyOn(performance, 'now')
    const at = `${FROM + 1}000000`
    const { service } = create(
      {},
      answerOf([
        [at, 'a'],
        [at, null],
        [at, null]
      ])
    )
    const read = async (now: number): Promise<unknown> => {
      clock.mockReturnValue(now)
      return service.queryEntries({ from: FROM, to: TO })
    }

    await read(1_000)
    await read(2_000)
    await read(60_999)
    await read(61_000)

    expect(warn.mock.calls).toEqual([
      ['LOG_QUERY_ROWS_DROPPED count=2'],
      ['LOG_QUERY_ROWS_DROPPED count=6']
    ])
    warn.mockRestore()
    clock.mockRestore()
  })

  it.each([
    ['is longer than 25 digits', '1'.repeat(26)],
    ['holds a sign', '-1'],
    ['is written in another base', '0x10'],
    ['holds a space', ' 1 '],
    ['is empty', '']
  ])('fails on a row timestamp that %s, without converting it', async (_case, timestampNs) => {
    const convert = jest.spyOn(globalThis, 'BigInt')
    const { service } = create({}, answerOf([[timestampNs, 'a']]))

    await expect(codeOf(service.queryEntries({ from: FROM, to: TO }))).resolves.toMatchObject({
      code: 'logger.store_unavailable'
    })
    expect(convert.mock.calls).not.toContainEqual([timestampNs])
    convert.mockRestore()
  })
})
