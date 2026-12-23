import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

describe('detectProtocolPage', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.stubEnv('OPENAI_API_KEY', 'test-key')
    vi.stubEnv('OPENAI_PROTOCOL_IMPORT_MODEL', '')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('usa o gpt-6-luna em medium por padrão e devolve o protocolo detectado', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({ output_text: '{"found":true,"protocol_number":347,"confidence":"high"}' })
    )
    vi.stubGlobal('fetch', fetchMock)
    const { detectProtocolPage } = await import('../balanceteProtocolImportService')

    const result = await detectProtocolPage(new Uint8Array([1]), 1)

    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      model: 'gpt-6-luna',
      reasoning: { effort: 'medium' },
    })
    expect(result.detection.protocolNumber).toBe(347)
    expect(result.errorMessage).toBeNull()
  })

  it('registra o erro do provedor no log sem expô-lo ao usuário', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('model_not_found', { status: 404 })))
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { detectProtocolPage } = await import('../balanceteProtocolImportService')

    const result = await detectProtocolPage(new Uint8Array([1]), 3)

    expect(result.errorMessage).toContain('Não foi possível ler esta página')
    expect(result.errorMessage).not.toMatch(/OpenAI|404|model_not_found/)
    expect(String(log.mock.calls[0][1].error)).toContain('model_not_found')
  })
})
