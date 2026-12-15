/**
 * Pins how the package version reaches the contribution: the build's replacement when it exists,
 * `0.0.0` when it does not.
 *
 * Layer: server, tests. Loads the module afresh for each case.
 */
describe('PACKAGE_VERSION', () => {
  afterEach(() => {
    delete (globalThis as { __PACKAGE_VERSION__?: unknown }).__PACKAGE_VERSION__
    jest.resetModules()
  })

  it('is 0.0.0 when the build did not replace the name', async () => {
    const { PACKAGE_VERSION } = await import('./package-version')
    expect(PACKAGE_VERSION).toBe('0.0.0')
  })

  it('is the replaced string when the build defined it', async () => {
    ;(globalThis as { __PACKAGE_VERSION__?: unknown }).__PACKAGE_VERSION__ = '4.5.6'
    jest.resetModules()
    const { PACKAGE_VERSION } = await import('./package-version')
    expect(PACKAGE_VERSION).toBe('4.5.6')
  })
})
