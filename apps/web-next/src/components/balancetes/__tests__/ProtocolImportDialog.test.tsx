import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ProtocolImportDialog } from '../ProtocolImportDialog'

const mockImportBatch = vi.fn()
const mockToast = vi.fn()

vi.mock('@/repositories/balanceteProtocolImports.repo', () => ({
  balanceteProtocolImportsRepo: {
    importBatch: (...args: any[]) => mockImportBatch(...args),
    resolveItem: vi.fn(),
  },
}))

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({
    toast: mockToast,
  }),
}))

describe('ProtocolImportDialog', () => {
  it('exibe barra e mensagem de progresso enquanto a importacao esta em andamento', async () => {
    let resolveImport!: (value: any) => void
    mockImportBatch.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveImport = resolve
      })
    )

    render(
      <ProtocolImportDialog
        open
        onOpenChange={vi.fn()}
        balancetes={[]}
        protocolos={[]}
      />
    )

    const file = new File(['fake pdf'], 'protocolos.pdf', { type: 'application/pdf' })
    fireEvent.change(screen.getByLabelText('PDF multipágina'), {
      target: { files: [file] },
    })

    fireEvent.click(screen.getByRole('button', { name: 'Importar PDF' }))

    expect(await screen.findByText('Processando importação')).toBeInTheDocument()
    expect(
      screen.getByText('Identificando protocolos e anexando páginas. Isso pode levar alguns segundos.')
    ).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Progresso da importação' })).toBeInTheDocument()

    resolveImport({
      batch: {
        id: 'batch-1',
        originalFilename: 'protocolos.pdf',
        totalPages: 1,
        matchedCount: 1,
        pendingCount: 0,
        failedCount: 0,
      },
      items: [],
    })

    await waitFor(() => {
      expect(screen.queryByText('Processando importação')).not.toBeInTheDocument()
    })
  })

  it('oferece resolução manual e não anuncia sucesso quando há página com erro', async () => {
    mockImportBatch.mockResolvedValueOnce({
      batch: { id: 'batch-1', originalFilename: 'p.pdf', totalPages: 1, matchedCount: 0, pendingCount: 0, failedCount: 1 },
      items: [
        {
          id: 'item-1', pageNumber: 1, status: 'error', detectedProtocolNumber: null, confidence: 'low',
          protocoloId: null, balanceteId: null, attachedBalanceteIds: [], candidateBalanceteIds: [],
          pageFileUrl: null, errorMessage: 'Não foi possível ler esta página automaticamente.',
        },
      ],
    })

    render(<ProtocolImportDialog open onOpenChange={vi.fn()} balancetes={[]} protocolos={[]} />)
    fireEvent.change(screen.getByLabelText('PDF multipágina'), {
      target: { files: [new File(['pdf'], 'p.pdf', { type: 'application/pdf' })] },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Importar PDF' }))

    expect(await screen.findByText('Erro no processamento')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Resolver página' })).toBeInTheDocument()
    expect(screen.queryByText('Todas as páginas do lote foram anexadas ou resolvidas.')).not.toBeInTheDocument()
  })
})
