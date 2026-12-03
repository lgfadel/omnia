"use client"

import { useState, useMemo, type ReactNode } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { ArrowUpDown, ArrowUp, ArrowDown, FileDown, Upload } from "lucide-react"
import { generateBalancetesRelatorioPDF } from "@/lib/generateBalancetesRelatorio"
import { cn } from "@/lib/utils"
import { downloadPDF } from "@/lib/generateProtocoloPDF"
import { BalanceteCsvImportDialog } from "@/components/balancetes/BalanceteCsvImportDialog"
import { useAuthStore } from "@/stores/auth.store"
import { useBalancetesStore } from "@/stores/balancetes.store"
import type { Balancete } from "@/repositories/balancetesRepo.supabase"
import type { Condominium } from "@/repositories/condominiumsRepo.supabase"
import type { EuroOfficeFilter } from "@/lib/euroOffice"
import {
  getBalanceteStatus,
  getBalanceteStatusLabel,
  getMonthsAgoLabel,
  parseCompetencia,
  type BalanceteStatusColor,
} from "@/lib/balanceteStatus"

interface BalancetesDashboardProps {
  euroFilter?: EuroOfficeFilter
  euroFilterControl?: ReactNode
  balancetes: Balancete[]
  condominiums: Condominium[]
  onCondominiumClick?: (condominiumId: string, latestCompetencia: string | null) => void
}

type SortField = 'condominium' | 'competencia' | 'defasagem' | 'status'
type SortDirection = 'asc' | 'desc'

const statusOrder: Record<BalanceteStatusColor, number> = {
  green: 0,
  yellow: 1,
  red: 2,
  none: 3,
}

const statusColorClasses: Record<BalanceteStatusColor, string> = {
  green: "bg-green-100 text-green-800 border-green-200 hover:bg-green-100",
  yellow: "bg-yellow-100 text-yellow-800 border-yellow-200 hover:bg-yellow-100",
  red: "bg-red-100 text-red-800 border-red-200 hover:bg-red-100",
  none: "bg-gray-100 text-gray-500 border-gray-200 hover:bg-gray-100",
}

const statusDotClasses: Record<BalanceteStatusColor, string> = {
  green: "bg-green-500",
  yellow: "bg-yellow-500",
  red: "bg-red-500",
  none: "bg-gray-300",
}

const statusFilters = [
  { value: 'all', label: 'Todos' },
  { value: 'green', label: 'Em dia' },
  { value: 'yellow', label: 'Atenção' },
  { value: 'red', label: 'Atrasado' },
  { value: 'none', label: 'Sem balancete' },
] as const

const statusFilterClasses: Record<BalanceteStatusColor, string> = {
  green: "border-green-700 bg-green-50 text-green-900 hover:bg-green-100 dark:border-green-400 dark:bg-green-950 dark:text-green-200 dark:hover:bg-green-900 aria-pressed:bg-green-700 aria-pressed:text-white aria-pressed:hover:bg-green-800 dark:aria-pressed:bg-green-700 dark:aria-pressed:text-white dark:aria-pressed:hover:bg-green-800",
  yellow: "border-yellow-700 bg-yellow-50 text-yellow-950 hover:bg-yellow-100 dark:border-yellow-400 dark:bg-yellow-950 dark:text-yellow-100 dark:hover:bg-yellow-900 aria-pressed:bg-yellow-300 aria-pressed:text-yellow-950 aria-pressed:hover:bg-yellow-400 dark:aria-pressed:bg-yellow-300 dark:aria-pressed:text-yellow-950 dark:aria-pressed:hover:bg-yellow-400",
  red: "border-red-700 bg-red-50 text-red-900 hover:bg-red-100 dark:border-red-400 dark:bg-red-950 dark:text-red-200 dark:hover:bg-red-900 aria-pressed:bg-red-700 aria-pressed:text-white aria-pressed:hover:bg-red-800 dark:aria-pressed:bg-red-700 dark:aria-pressed:text-white dark:aria-pressed:hover:bg-red-800",
  none: "border-input bg-card text-muted-foreground hover:bg-muted aria-pressed:bg-foreground aria-pressed:text-background aria-pressed:hover:bg-foreground/90",
}

function SortIcon({ field, sortField, sortDirection }: { field: SortField; sortField: SortField | null; sortDirection: SortDirection }) {
  if (sortField !== field) return <ArrowUpDown className="w-3.5 h-3.5 ml-1 opacity-40" />
  if (sortDirection === 'asc') return <ArrowUp className="w-3.5 h-3.5 ml-1 text-primary" />
  return <ArrowDown className="w-3.5 h-3.5 ml-1 text-primary" />
}

export function BalancetesDashboard({ balancetes, condominiums, euroFilter = 'Londrina', euroFilterControl, onCondominiumClick }: BalancetesDashboardProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | BalanceteStatusColor>('all')
  const [sortField, setSortField] = useState<SortField | null>(null)
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc')
  const [importDialogOpen, setImportDialogOpen] = useState(false)
  const { userProfile } = useAuthStore()
  const { loadBalancetes } = useBalancetesStore()

  const rows = useMemo(() => {
    const activeCondominiums = condominiums.filter((c) => c.active === true && (euroFilter === 'todos' || c.euro === euroFilter))

    function latestCompetenciaOf(items: Balancete[]): string | null {
      return items.reduce((best, b) => {
        if (!best) return b.competencia
        const bestDate = parseCompetencia(best)
        const bDate = parseCompetencia(b.competencia)
        return bDate > bestDate ? b.competencia : best
      }, null as string | null)
    }

    return activeCondominiums.map((cond) => {
      const condBalancetes = balancetes.filter((b) => b.condominium_id === cond.id)
      const receivedBalancetes = condBalancetes.filter((b) => Boolean(b.received_at))
      const pendingDigitalBalancetes = condBalancetes.filter((b) => !b.received_at && b.digital_prepared_at)

      const latestCompetencia = latestCompetenciaOf(receivedBalancetes)
      const pendingDigitalCompetencia = latestCompetenciaOf(pendingDigitalBalancetes)

      const status = getBalanceteStatus(latestCompetencia)
      const defasagemLabel = getMonthsAgoLabel(latestCompetencia)
      const statusLabel = getBalanceteStatusLabel(status)

      const monthsAgo = latestCompetencia
        ? Math.round(
            (new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime() -
              parseCompetencia(latestCompetencia).getTime()) /
              (1000 * 60 * 60 * 24 * 30.44)
          )
        : 999

      return {
        id: cond.id,
        condominium: cond.name,
        analistaFinanceiro: cond.analista_financeiro,
        competencia: latestCompetencia,
        pendingDigitalCompetencia,
        defasagemLabel,
        statusLabel,
        status,
        monthsAgo,
        balanceteDigital: cond.balancete_digital,
      }
    })
  }, [balancetes, condominiums, euroFilter])

  const counts = useMemo(() => {
    return {
      all: rows.length,
      green: rows.filter((r) => r.status === 'green').length,
      yellow: rows.filter((r) => r.status === 'yellow').length,
      red: rows.filter((r) => r.status === 'red').length,
      none: rows.filter((r) => r.status === 'none').length,
    }
  }, [rows])

  const filteredRows = useMemo(() => {
    if (statusFilter === 'all') return rows
    return rows.filter((r) => r.status === statusFilter)
  }, [rows, statusFilter])

  const sortedRows = useMemo(() => {
    if (!sortField) return filteredRows

    return [...filteredRows].sort((a, b) => {
      const dir = sortDirection === 'asc' ? 1 : -1

      if (sortField === 'condominium') {
        return a.condominium.localeCompare(b.condominium) * dir
      }
      if (sortField === 'competencia') {
        if (!a.competencia && !b.competencia) return 0
        if (!a.competencia) return 1 * dir
        if (!b.competencia) return -1 * dir
        const aDate = parseCompetencia(a.competencia)
        const bDate = parseCompetencia(b.competencia)
        return (aDate.getTime() - bDate.getTime()) * dir
      }
      if (sortField === 'defasagem') {
        return (a.monthsAgo - b.monthsAgo) * dir
      }
      if (sortField === 'status') {
        const diff = statusOrder[a.status] - statusOrder[b.status]
        if (diff !== 0) return diff * dir
        return a.condominium.localeCompare(b.condominium)
      }
      return 0
    })
  }, [filteredRows, sortField, sortDirection])

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      if (sortDirection === 'asc') {
        setSortDirection('desc')
      } else {
        setSortField(null)
        setSortDirection('asc')
      }
    } else {
      setSortField(field)
      setSortDirection('asc')
    }
  }

  const handleFilterClick = (filter: 'all' | BalanceteStatusColor) => {
    setStatusFilter((prev) => (prev === filter ? 'all' : filter))
  }

  const handleGerarRelatorio = async () => {
    const yellowRows = rows
      .filter((r) => r.status === 'yellow')
      .sort((a, b) => a.condominium.localeCompare(b.condominium))
      .map((r) => ({
        condominium: r.condominium,
        competencia: r.competencia,
        defasagemLabel: r.defasagemLabel,
        status: 'yellow' as const,
        balanceteDigital: r.balanceteDigital,
        analistaFinanceiro: r.analistaFinanceiro,
      }))
    const redRows = rows
      .filter((r) => r.status === 'red')
      .sort((a, b) => b.monthsAgo - a.monthsAgo || a.condominium.localeCompare(b.condominium))
      .map((r) => ({
        condominium: r.condominium,
        competencia: r.competencia,
        defasagemLabel: r.defasagemLabel,
        status: 'red' as const,
        balanceteDigital: r.balanceteDigital,
        analistaFinanceiro: r.analistaFinanceiro,
      }))
    const pdfBytes = await generateBalancetesRelatorioPDF(yellowRows, redRows)
    const today = new Date().toISOString().split('T')[0]
    downloadPDF(pdfBytes, `relatorio-balancetes-${today}.pdf`)
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4 shadow-sm">
        <div role="group" aria-label="Filtrar por situação do balancete" className="flex flex-wrap items-center gap-2">
          {statusFilters.map(({ value, label }) => {
            const active = statusFilter === value
            const isAll = value === 'all'
            return (
              <Button
                key={value}
                type="button"
                size="sm"
                variant={isAll && active ? 'default' : 'outline'}
                aria-pressed={active}
                className={cn("rounded-full", !isAll && statusFilterClasses[value])}
                onClick={() => handleFilterClick(value)}
              >
                {!isAll && <span aria-hidden="true" className={cn("h-2 w-2 shrink-0 rounded-full", active ? "bg-current" : statusDotClasses[value])} />}
                {label}
                <span className="rounded-full bg-black/5 px-1.5 dark:bg-white/10 text-xs tabular-nums">{counts[value]}</span>
              </Button>
            )
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {euroFilterControl}
          <Button variant="outline" size="sm" className="h-10" onClick={() => setImportDialogOpen(true)}>
            <Upload aria-hidden="true" />
            Importar CSV
          </Button>
          <Button variant="outline" size="sm" className="h-10" onClick={handleGerarRelatorio} disabled={counts.yellow + counts.red === 0}>
            <FileDown aria-hidden="true" />
            Gerar Relatório
          </Button>
        </div>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-lg border bg-card shadow-sm">
        {sortedRows.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground text-sm">
            Nenhum condomínio encontrado para este filtro.
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/30 hover:bg-muted/30">
                <TableHead
                  className="cursor-pointer select-none hover:text-foreground transition-colors"
                  onClick={() => handleSort('condominium')}
                >
                  <div className="flex items-center">
                    Condomínio
                    <SortIcon field="condominium" sortField={sortField} sortDirection={sortDirection} />
                  </div>
                </TableHead>
                <TableHead className="w-[220px]">
                  Analista Financeiro
                </TableHead>
                <TableHead
                  className="cursor-pointer select-none hover:text-foreground transition-colors w-[160px]"
                  onClick={() => handleSort('competencia')}
                >
                  <div className="flex items-center">
                    Última Competência
                    <SortIcon field="competencia" sortField={sortField} sortDirection={sortDirection} />
                  </div>
                </TableHead>
                <TableHead className="w-[80px]">
                  Tipo
                </TableHead>
                <TableHead
                  className="cursor-pointer select-none hover:text-foreground transition-colors w-[180px]"
                  onClick={() => handleSort('defasagem')}
                >
                  <div className="flex items-center">
                    Defasagem
                    <SortIcon field="defasagem" sortField={sortField} sortDirection={sortDirection} />
                  </div>
                </TableHead>
                <TableHead
                  className="cursor-pointer select-none hover:text-foreground transition-colors w-[140px]"
                  onClick={() => handleSort('status')}
                >
                  <div className="flex items-center">
                    Status
                    <SortIcon field="status" sortField={sortField} sortDirection={sortDirection} />
                  </div>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sortedRows.map((row) => (
                <TableRow key={row.id} className="hover:bg-muted/10">
                  <TableCell className="font-medium py-3">
                    <div className="flex items-center gap-2">
                      <div className={`w-2 h-2 rounded-full shrink-0 ${statusDotClasses[row.status]}`} />
                      <button
                        type="button"
                        onClick={() => onCondominiumClick?.(row.id, row.competencia)}
                        className="text-left text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {row.condominium}
                      </button>
                    </div>
                  </TableCell>
                  <TableCell className="py-3 text-sm">
                    {row.analistaFinanceiro || <span className="text-muted-foreground">-</span>}
                  </TableCell>
                  <TableCell className="py-3 text-sm space-y-1">
                    <div>{row.competencia ?? <span className="text-muted-foreground">—</span>}</div>
                    {row.pendingDigitalCompetencia && (
                      <Badge className="bg-blue-100 text-blue-800 border-blue-200 hover:bg-blue-100 text-xs">
                        {row.pendingDigitalCompetencia}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="py-3 text-sm font-semibold">
                    {row.balanceteDigital === true ? 'D' : 'I'}
                  </TableCell>
                  <TableCell className="py-3 text-sm text-muted-foreground">
                    {row.defasagemLabel}
                  </TableCell>
                  <TableCell className="py-3">
                    <Badge className={`text-xs ${statusColorClasses[row.status]}`}>
                      {row.statusLabel}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      <BalanceteCsvImportDialog
        open={importDialogOpen}
        onOpenChange={setImportDialogOpen}
        condominiums={condominiums}
        createdBy={userProfile?.id}
        onImportSuccess={async () => {
          await loadBalancetes()
        }}
      />
    </div>
  )
}
