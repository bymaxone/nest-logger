/**
 * Pins the module wiring: both paths validate, neither is global unless asked, and the service
 * resolves from the container.
 *
 * Layer: server, tests. The admin subpath.
 */
import { Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import { BYMAX_LOGGER_ADMIN_OPTIONS } from './admin.constants'
import { BymaxLoggerAdminModule } from './bymax-logger-admin.module'
import { InvalidLoggerAdminOptionError } from './config/resolve-admin-options'
import { LogQueryService } from './services/log-query.service'

const TOKEN = Symbol('url')

@Module({ providers: [{ provide: TOKEN, useValue: 'http://loki.local:3100' }], exports: [TOKEN] })
class UrlModule {}

describe('BymaxLoggerAdminModule', () => {
  it('uses a registered symbol as the token, so two copies of the package agree', () => {
    expect(BYMAX_LOGGER_ADMIN_OPTIONS).toBe(Symbol.for('@bymax-one/nest-logger:admin-options'))
  })

  it('registers with no options at all, answering not_configured', async () => {
    const ref = await Test.createTestingModule({
      imports: [BymaxLoggerAdminModule.forRoot()]
    }).compile()

    expect((await ref.get(LogQueryService).describeConfig()).isStoreConfigured).toBe(false)
  })

  it('validates at forRoot, at registration', () => {
    expect(() => BymaxLoggerAdminModule.forRoot({ maxLimit: 0 })).toThrow(
      InvalidLoggerAdminOptionError
    )
  })

  it('is not global unless asked', () => {
    expect(BymaxLoggerAdminModule.forRoot({}).global).toBe(false)
    expect(BymaxLoggerAdminModule.forRoot({ isGlobal: true }).global).toBe(true)
    expect(BymaxLoggerAdminModule.forRootAsync({ useFactory: () => ({}) }).global).toBe(false)
    expect(
      BymaxLoggerAdminModule.forRootAsync({ useFactory: () => ({}), isGlobal: true }).global
    ).toBe(true)
  })

  it('builds the options from a factory with injected providers, and validates its result', async () => {
    const ref = await Test.createTestingModule({
      imports: [
        BymaxLoggerAdminModule.forRootAsync({
          imports: [UrlModule],
          inject: [TOKEN],
          useFactory: async (url: string) => ({ storeUrl: url, timeoutMs: 100 })
        })
      ]
    }).compile()

    expect((await ref.get(LogQueryService).describeConfig()).isStoreConfigured).toBe(true)
    await expect(
      Test.createTestingModule({
        imports: [BymaxLoggerAdminModule.forRootAsync({ useFactory: () => ({ timeoutMs: -1 }) })]
      }).compile()
    ).rejects.toThrow(InvalidLoggerAdminOptionError)
  })

  it('works with the defaults of forRootAsync when it needs no imports or injections', async () => {
    const ref = await Test.createTestingModule({
      imports: [BymaxLoggerAdminModule.forRootAsync({ useFactory: () => ({}) })]
    }).compile()

    expect(ref.get(LogQueryService)).toBeInstanceOf(LogQueryService)
  })
})
