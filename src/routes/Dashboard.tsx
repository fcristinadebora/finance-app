import { useEffect, useState, useMemo } from 'react'
import { format } from 'date-fns'
import {
  Chart, ArcElement, CategoryScale, LinearScale,
  BarElement, LineElement, PointElement, Tooltip, Legend,
} from 'chart.js'
import { Doughnut, Bar, Line } from 'react-chartjs-2'
import {
  listAccounts, listAccountBalances, listCategories,
  listTransactions, listPeriods, getPeriodBounds, listPeriodAccountSnapshots,
} from '../data'
import type { Account, Category, Transaction, Period, PeriodAccountSnapshot } from '../data'
import { toISODate } from '../lib/dates'

Chart.register(ArcElement, CategoryScale, LinearScale, BarElement, LineElement, PointElement, Tooltip, Legend)

// ─── utilities ────────────────────────────────────────────────────────────────

function firstOfMonthISO(date = new Date()) {
  const d = new Date(date); d.setDate(1); return toISODate(d)
}
function lastOfMonthISO(date = new Date()) {
  const d = new Date(date)
  return toISODate(new Date(d.getFullYear(), d.getMonth() + 1, 0))
}
function monthsAgoStart(n: number) {
  const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - n)
  return toISODate(d)
}
function formatCurrency(amount: number, currency: string) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount)
}

const CHART_COLORS = ['#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6', '#f97316', '#64748b', '#a855f7']

interface MonthlyTotal { label: string; income: number | null; expense: number | null }
function getMonthBounds(monthsAgo: number) {
  const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - monthsAgo)
  return { start: firstOfMonthISO(d), end: lastOfMonthISO(d), label: format(d, 'MMM') }
}

// ─── Period range selector ────────────────────────────────────────────────────

function PeriodRangeSelector({
  periods, olderIdx, newerIdx, onOlder, onNewer,
}: {
  periods: Period[]
  olderIdx: number
  newerIdx: number
  onOlder: (i: number) => void
  onNewer: (i: number) => void
}) {
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <span className="text-xs text-slate-500">From</span>
      <select
        value={olderIdx}
        onChange={e => onOlder(Number(e.target.value))}
        className="border border-slate-200 rounded px-2 py-1 text-xs bg-white"
      >
        {periods.map((p, i) => (
          <option key={p.id} value={i}>{getPeriodBounds(periods, i).label}</option>
        ))}
      </select>
      <span className="text-xs text-slate-500">to</span>
      <select
        value={newerIdx}
        onChange={e => onNewer(Number(e.target.value))}
        className="border border-slate-200 rounded px-2 py-1 text-xs bg-white"
      >
        {periods.map((p, i) => (
          <option key={p.id} value={i}>{i === 0 ? `Current · ${getPeriodBounds(periods, 0).label}` : getPeriodBounds(periods, i).label}</option>
        ))}
      </select>
    </div>
  )
}

// ─── Account balance history chart ───────────────────────────────────────────

function AccountBalanceHistoryChart({
  periods, periodSnapshots, accounts, currency, liveBalances,
}: {
  periods: Period[]
  periodSnapshots: PeriodAccountSnapshot[]
  accounts: Account[]
  currency: string
  liveBalances: Record<string, number>
}) {
  const defaultOlder = Math.min(11, periods.length - 1)
  const [olderIdx, setOlderIdx] = useState(defaultOlder)
  const [newerIdx, setNewerIdx] = useState(0)
  const [hiddenAccounts, setHiddenAccounts] = useState<Set<string>>(new Set())
  const [showTotal, setShowTotal] = useState(true)
  const [groupBy, setGroupBy] = useState<'week' | 'month'>('week')

  useEffect(() => { setOlderIdx(Math.min(11, periods.length - 1)) }, [periods.length])

  const fmt = (n: number) => formatCurrency(n, currency)

  // older index must be >= newer index (older period = higher index)
  const from = Math.max(olderIdx, newerIdx)
  const to   = Math.min(olderIdx, newerIdx)

  const snapLookup = useMemo(() => {
    const m: Record<string, Record<string, number>> = {}
    for (const s of periodSnapshots) {
      if (!m[s.period_id]) m[s.period_id] = {}
      m[s.period_id][s.account_id] = s.balance
    }
    return m
  }, [periodSnapshots])

  const chartData = useMemo(() => {
    if (!periods.length) return null

    const slice = periods.slice(to, from + 1).reverse() // oldest first
    if (!slice.length) return null

    // Date range for the selected period window
    const rangeStart = slice[0].started_on
    const rangeEnd = getPeriodBounds(periods, to).end

    // All periods oldest-first so we can find the active one for any date
    const orderedPeriods = [...periods].reverse()

    type Bucket = { label: string; period: Period }
    const buckets: Bucket[] = []
    const rangeEndDate = new Date(rangeEnd + 'T00:00:00')

    if (groupBy === 'week') {
      // Get the Monday of the week containing a date string
      const getMonday = (dateStr: string): Date => {
        const d = new Date(dateStr + 'T00:00:00')
        const day = d.getDay()
        d.setDate(d.getDate() + (day === 0 ? -6 : 1 - day))
        return d
      }

      let weekStart = getMonday(rangeStart)
      while (weekStart <= rangeEndDate) {
        const weekEndDate = new Date(weekStart)
        weekEndDate.setDate(weekEndDate.getDate() + 6)
        const weekEndStr = toISODate(weekEndDate)
        const weekStartStr = toISODate(weekStart)

        let activePeriod: Period | null = null
        for (const p of orderedPeriods) {
          if (p.started_on <= weekEndStr) activePeriod = p
        }

        const overlaps = weekEndStr >= rangeStart && weekStartStr <= rangeEnd
        if (overlaps && activePeriod) {
          const label = weekStart.toLocaleDateString('default', { month: 'short', day: 'numeric' })
          buckets.push({ label, period: activePeriod })
        }

        weekStart = new Date(weekStart)
        weekStart.setDate(weekStart.getDate() + 7)
      }
    } else {
      // Monthly buckets: one per calendar month in the range
      const rangeStartDate = new Date(rangeStart + 'T00:00:00')
      let monthStart = new Date(rangeStartDate.getFullYear(), rangeStartDate.getMonth(), 1)
      const multiYear = rangeEndDate.getFullYear() !== rangeStartDate.getFullYear()

      while (monthStart <= rangeEndDate) {
        const monthEnd = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 0)
        const monthEndStr = toISODate(monthEnd)

        let activePeriod: Period | null = null
        for (const p of orderedPeriods) {
          if (p.started_on <= monthEndStr) activePeriod = p
        }

        if (activePeriod) {
          const label = monthStart.toLocaleDateString('default', {
            month: 'short',
            ...(multiYear ? { year: '2-digit' } : {}),
          })
          buckets.push({ label, period: activePeriod })
        }

        monthStart = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 1)
      }
    }

    const labels = buckets.map(b => b.label)
    const currentPeriodId = periods[0]?.id
    const liveTotalBalance = Object.values(liveBalances).reduce((s, v) => s + v, 0)
    const datasets: any[] = []

    if (showTotal) {
      datasets.push({
        label: 'Total',
        data: buckets.map(b =>
          b.period.id === currentPeriodId
            ? liveTotalBalance
            : b.period.total_balance ?? null,
        ),
        borderColor: '#1e293b',
        backgroundColor: 'transparent',
        borderWidth: 2.5,
        borderDash: [6, 3],
        tension: 0.3,
        spanGaps: true,
        pointRadius: 3,
        order: 0,
      })
    }

    accounts
      .filter(a => !hiddenAccounts.has(a.id))
      .forEach((a, i) => {
        const color = CHART_COLORS[i % CHART_COLORS.length]
        datasets.push({
          label: a.name,
          data: buckets.map(b =>
            b.period.id === currentPeriodId
              ? (liveBalances[a.id] ?? null)
              : (snapLookup[b.period.id]?.[a.id] ?? null),
          ),
          borderColor: color,
          backgroundColor: color + '18',
          tension: 0.3,
          spanGaps: true,
          pointRadius: 3,
          fill: false,
          order: i + 1,
        })
      })

    return { labels, datasets }
  }, [periods, snapLookup, accounts, from, to, hiddenAccounts, showTotal, liveBalances, groupBy])

  const options = useMemo(() => ({
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: { callbacks: { label: (ctx: any) => `${ctx.dataset.label}: ${fmt(ctx.parsed.y)}` } },
    },
    scales: { y: { ticks: { callback: (v: any) => fmt(Number(v)) } } },
  }), [currency])

  const toggle = (id: string) =>
    setHiddenAccounts(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n })

  const hasData = chartData && chartData.datasets.some(d => d.data.some((v: any) => v != null))

  return (
    <div className="border rounded-lg p-4">
      <div className="flex items-start justify-between flex-wrap gap-3 mb-3">
        <div className="flex items-center gap-2 flex-wrap">
          <p className="text-sm font-medium">Balance history by account</p>
          <div className="flex rounded-md border border-slate-200 overflow-hidden text-[11px] font-medium">
            {(['week', 'month'] as const).map(g => (
              <button
                key={g}
                onClick={() => setGroupBy(g)}
                className={`px-2.5 py-1 transition-colors ${
                  groupBy === g ? 'bg-slate-800 text-white' : 'text-slate-400 hover:bg-slate-50'
                }`}
              >
                {g === 'week' ? 'Weekly' : 'Monthly'}
              </button>
            ))}
          </div>
        </div>
        {periods.length > 0 && (
          <PeriodRangeSelector
            periods={periods}
            olderIdx={olderIdx} newerIdx={newerIdx}
            onOlder={setOlderIdx} onNewer={setNewerIdx}
          />
        )}
      </div>

      {/* toggles */}
      <div className="flex flex-wrap gap-1.5 mb-4">
        <button
          onClick={() => setShowTotal(v => !v)}
          className={`text-[11px] px-2.5 py-1 rounded-full border font-medium transition-colors ${
            showTotal ? 'bg-slate-800 text-white border-slate-800' : 'text-slate-400 border-slate-200'
          }`}
        >
          Total
        </button>
        {accounts.map((a, i) => {
          const hidden = hiddenAccounts.has(a.id)
          const color = CHART_COLORS[i % CHART_COLORS.length]
          return (
            <button
              key={a.id}
              onClick={() => toggle(a.id)}
              style={!hidden ? { backgroundColor: color + '20', borderColor: color, color } : undefined}
              className={`text-[11px] px-2.5 py-1 rounded-full border font-medium transition-colors ${
                hidden ? 'text-slate-400 border-slate-200' : ''
              }`}
            >
              {a.name}
            </button>
          )
        })}
      </div>

      <div className="h-72">
        {hasData ? (
          <Line data={chartData!} options={options as any} />
        ) : (
          <div className="h-full flex items-center justify-center">
            <p className="text-slate-400 text-sm">No snapshot data for this range — run the period backfill SQL to populate it</p>
          </div>
        )}
      </div>
    </div>
  )
}

// ─── Category history chart ───────────────────────────────────────────────────

function CategoryHistoryChart({
  periods, transactions, categories, currency,
}: {
  periods: Period[]
  transactions: Transaction[]
  categories: Category[]
  currency: string
}) {
  const defaultOlder = Math.min(11, periods.length - 1)
  const [olderIdx, setOlderIdx] = useState(defaultOlder)
  const [newerIdx, setNewerIdx] = useState(0)
  const [selectedCategories, setSelectedCategories] = useState<Set<string>>(new Set())

  useEffect(() => { setOlderIdx(Math.min(11, periods.length - 1)) }, [periods.length])

  const fmt = (n: number) => formatCurrency(n, currency)

  const from = Math.max(olderIdx, newerIdx)
  const to   = Math.min(olderIdx, newerIdx)

  // Pre-compute: for each period, which transactions fall in it
  const txsByPeriod = useMemo(() => {
    const m: Record<string, Transaction[]> = {}
    if (!periods.length) return m
    const slice = periods.slice(to, from + 1)
    for (const p of slice) {
      const idx = periods.indexOf(p)
      const bounds = getPeriodBounds(periods, idx)
      m[p.id] = transactions.filter(
        t => t.occurred_on >= bounds.start &&
             t.occurred_on <= bounds.end &&
             t.kind !== 'transfer' &&
             t.category_id != null
      )
    }
    return m
  }, [periods, transactions, from, to])

  // Categories that have any data in this range
  const activeCategories = useMemo(() => {
    const ids = new Set<string>()
    for (const txs of Object.values(txsByPeriod)) {
      for (const t of txs) if (t.category_id) ids.add(t.category_id)
    }
    return categories.filter(c => ids.has(c.id))
  }, [categories, txsByPeriod])

  const chartData = useMemo(() => {
    if (!periods.length) return null
    const slice = periods.slice(to, from + 1).reverse()
    const labels = slice.map(p => {
      const idx = periods.indexOf(p)
      return getPeriodBounds(periods, idx).label
    })

    const visible = activeCategories.filter(c => selectedCategories.has(c.id))
    
    const datasets = visible.map((cat, i) => {
      const color = CHART_COLORS[i % CHART_COLORS.length]
      const data = slice.map(p => {
        const txs = txsByPeriod[p.id] ?? []
        const total = txs
          .filter(t => t.category_id === cat.id)
          .reduce((sum, t) => {
            console.log(sum, t.amount)
            return sum - t.amount
          }, 0)
        return total < 0 ? -total : total
      })
      return {
        label: cat.name,
        data,
        borderColor: color,
        backgroundColor: color + '18',
        tension: 0.3,
        spanGaps: true,
        pointRadius: 3,
        fill: false,
      }
    })

    return { labels, datasets }
  }, [periods, activeCategories, txsByPeriod, selectedCategories, from, to])

  const yMax = useMemo(() => {
    if (!chartData) return undefined
    let max = 0
    for (const ds of chartData.datasets) {
      for (const v of ds.data) {
        if (v != null && typeof v === 'number' && v > max) max = v
      }
    }
    return max > 0 ? max * 1.1 : undefined
  }, [chartData])

  const options = useMemo(() => ({
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: { callbacks: { label: (ctx: any) => `${ctx.dataset.label}: ${fmt(ctx.parsed.y)}` } },
    },
    scales: { y: { beginAtZero: true, max: yMax, ticks: { callback: (v: any) => fmt(Number(v)) } } },
  }), [currency, yMax])

  const toggle = (id: string) =>
    setSelectedCategories(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n })

  const hasData = chartData && chartData.datasets.some(d => d.data.some((v: any) => v != null))

  const selectedTotal = useMemo(() => {
    if (!chartData) return 0
    return chartData.datasets.reduce((sum, ds) => sum + ds.data.reduce((s, v) => s + (v ?? 0), 0), 0)
  }, [chartData])

  return (
    <div className="border rounded-lg p-4">
      <div className="flex items-start justify-between flex-wrap gap-3 mb-3">
        <p className="text-sm font-medium">Spending history by category</p>
        {periods.length > 0 && (
          <PeriodRangeSelector
            periods={periods}
            olderIdx={olderIdx} newerIdx={newerIdx}
            onOlder={setOlderIdx} onNewer={setNewerIdx}
          />
        )}
      </div>

      {/* toggles */}
      <div className="flex flex-wrap gap-1.5 mb-4">
        {activeCategories.map((cat, i) => {
          const selected = selectedCategories.has(cat.id)
          const color = CHART_COLORS[i % CHART_COLORS.length]
          return (
            <button
              key={cat.id}
              onClick={() => toggle(cat.id)}
              style={selected ? { backgroundColor: color + '20', borderColor: color, color } : undefined}
              className={`text-[11px] px-2.5 py-1 rounded-full border font-medium transition-colors ${
                selected ? '' : 'text-slate-400 border-slate-200'
              }`}
            >
              {cat.name}
              {cat.is_fixed && (
                <span className="ml-1 opacity-60 font-normal">(f)</span>
              )}
            </button>
          )
        })}
      </div>

      {chartData && chartData.datasets.length > 0 && (
        <div className="flex items-baseline justify-between gap-2 mb-3 text-sm">
          <span className="text-slate-500">
            Total for {chartData.datasets.length} selected {chartData.datasets.length === 1 ? 'category' : 'categories'}
          </span>
          <span className="font-semibold tabular-nums">{fmt(selectedTotal)}</span>
        </div>
      )}

      <div className="h-72">
        {hasData ? (
          <Line data={chartData!} options={options as any} />
        ) : (
          <div className="h-full flex items-center justify-center">
            <p className="text-slate-400 text-sm">No transaction data for this range</p>
          </div>
        )}
      </div>
    </div>
  )
}

// ─── Account-type history chart ──────────────────────────────────────────────

function AccountTypeHistoryChart({
  periods, periodSnapshots, accounts, currency, liveBalances,
}: {
  periods: Period[]
  periodSnapshots: PeriodAccountSnapshot[]
  accounts: Account[]
  currency: string
  liveBalances: Record<string, number>
}) {
  const defaultOlder = Math.min(11, periods.length - 1)
  const [olderIdx, setOlderIdx] = useState(defaultOlder)
  const [newerIdx, setNewerIdx] = useState(0)
  const [hiddenTypes, setHiddenTypes] = useState<Set<string>>(new Set())

  useEffect(() => { setOlderIdx(Math.min(11, periods.length - 1)) }, [periods.length])

  const fmt = (n: number) => formatCurrency(n, currency)

  const from = Math.max(olderIdx, newerIdx)
  const to   = Math.min(olderIdx, newerIdx)

  // All distinct account types that appear in accounts
  const accountTypes = useMemo(() => {
    const seen = new Set<string>()
    for (const a of accounts) seen.add(a.type)
    return Array.from(seen).sort()
  }, [accounts])

  // account_id → account type
  const typeByAccountId = useMemo(() =>
    Object.fromEntries(accounts.map(a => [a.id, a.type])),
  [accounts])

  // snapshot lookup: period_id → account_id → balance
  const snapLookup = useMemo(() => {
    const m: Record<string, Record<string, number>> = {}
    for (const s of periodSnapshots) {
      if (!m[s.period_id]) m[s.period_id] = {}
      m[s.period_id][s.account_id] = s.balance
    }
    return m
  }, [periodSnapshots])

  const chartData = useMemo(() => {
    if (!periods.length) return null
    const slice = periods.slice(to, from + 1).reverse()
    const labels = slice.map(p => {
      const idx = periods.indexOf(p)
      return getPeriodBounds(periods, idx).label
    })

    const visible = accountTypes.filter(t => !hiddenTypes.has(t))

    const currentPeriodId = periods[0]?.id

    const datasets = visible.map((type, i) => {
      const color = CHART_COLORS[i % CHART_COLORS.length]
      const data = slice.map(p => {
        if (p.id === currentPeriodId) {
          // Use live balances for the current (open) period
          let total: number | null = null
          for (const a of accounts) {
            if (a.type === type) {
              total = (total ?? 0) + (liveBalances[a.id] ?? 0)
            }
          }
          return total
        }
        const snaps = snapLookup[p.id] ?? {}
        let total: number | null = null
        for (const [accId, balance] of Object.entries(snaps)) {
          if (typeByAccountId[accId] === type) {
            total = (total ?? 0) + balance
          }
        }
        return total
      })
      return {
        label: type.replace('_', ' '),
        data,
        borderColor: color,
        backgroundColor: color + '18',
        tension: 0.3,
        spanGaps: true,
        pointRadius: 3,
        fill: false,
      }
    })

    return { labels, datasets }
  }, [periods, snapLookup, accountTypes, typeByAccountId, hiddenTypes, from, to, liveBalances, accounts])

  // Change in balance over the selected range, for the visible account types:
  // balance at the end of the newest period minus balance just before the oldest one.
  // null when a needed period has no snapshots.
  const rangeChange = useMemo(() => {
    const visibleAccounts = accounts.filter(a => !hiddenTypes.has(a.type))
    if (!periods.length || visibleAccounts.length === 0) return null

    const closingSnaps = to === 0 ? liveBalances : snapLookup[periods[to].id]
    // Nothing precedes the oldest period, so it opens with the accounts' starting balances
    const openingPeriod = periods[from + 1]
    const openingSnaps = openingPeriod ? snapLookup[openingPeriod.id] : {}
    if (!closingSnaps || !openingSnaps) return null

    return visibleAccounts.reduce((sum, a) =>
      sum + (closingSnaps[a.id] ?? a.starting_balance) - (openingSnaps[a.id] ?? a.starting_balance), 0)
  }, [periods, snapLookup, accounts, hiddenTypes, from, to, liveBalances])

  const fmtRangeDate = (iso: string) => format(new Date(iso + 'T00:00:00'), 'd MMM yyyy')

  const options = useMemo(() => ({
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: { callbacks: { label: (ctx: any) => `${ctx.dataset.label}: ${fmt(ctx.parsed.y)}` } },
    },
    scales: { y: { ticks: { callback: (v: any) => fmt(Number(v)) } } },
  }), [currency])

  const toggle = (type: string) =>
    setHiddenTypes(prev => { const n = new Set(prev); n.has(type) ? n.delete(type) : n.add(type); return n })

  const hasData = chartData && chartData.datasets.some(d => d.data.some((v: any) => v != null))

  return (
    <div className="border rounded-lg p-4">
      <div className="flex items-start justify-between flex-wrap gap-3 mb-3">
        <p className="text-sm font-medium">Balance history by account type</p>
        {periods.length > 0 && (
          <PeriodRangeSelector
            periods={periods}
            olderIdx={olderIdx} newerIdx={newerIdx}
            onOlder={setOlderIdx} onNewer={setNewerIdx}
          />
        )}
      </div>

      {/* type toggles */}
      <div className="flex flex-wrap gap-1.5 mb-4">
        {accountTypes.map((type, i) => {
          const hidden = hiddenTypes.has(type)
          const color = CHART_COLORS[i % CHART_COLORS.length]
          return (
            <button
              key={type}
              onClick={() => toggle(type)}
              style={!hidden ? { backgroundColor: color + '20', borderColor: color, color } : undefined}
              className={`text-[11px] px-2.5 py-1 rounded-full border font-medium capitalize transition-colors ${
                hidden ? 'text-slate-400 border-slate-200' : ''
              }`}
            >
              {type.replace('_', ' ')}
            </button>
          )
        })}
      </div>

      {hasData && (
        <div className="flex items-baseline justify-between flex-wrap gap-x-2 gap-y-1 mb-3 text-sm">
          <span className="text-slate-500">
            Balance from {fmtRangeDate(getPeriodBounds(periods, from).start)} to {fmtRangeDate(getPeriodBounds(periods, to).end)}
          </span>
          {rangeChange == null ? (
            <span className="text-slate-400">Not available (missing snapshot)</span>
          ) : (
            <span className={`font-semibold tabular-nums ${
              rangeChange >= 0.005 ? 'text-emerald-600' : rangeChange <= -0.005 ? 'text-red-600' : ''
            }`}>
              {new Intl.NumberFormat(undefined, { style: 'currency', currency, signDisplay: 'exceptZero' }).format(rangeChange)}
            </span>
          )}
        </div>
      )}

      <div className="h-72">
        {hasData ? (
          <Line data={chartData!} options={options as any} />
        ) : (
          <div className="h-full flex items-center justify-center">
            <p className="text-slate-400 text-sm">No snapshot data for this range</p>
          </div>
        )}
      </div>
    </div>
  )
}

// ─── Main Dashboard ───────────────────────────────────────────────────────────

export default function Dashboard() {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [balances, setBalances] = useState<Record<string, number>>({})
  const [categories, setCategories] = useState<Category[]>([])
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [periods, setPeriods] = useState<Period[]>([])
  const [periodSnapshots, setPeriodSnapshots] = useState<PeriodAccountSnapshot[]>([])
  const [loading, setLoading] = useState(true)

  const [selectedPeriodIdx, setSelectedPeriodIdx] = useState(0)
  const [showIncomeBreakdown, setShowIncomeBreakdown] = useState(false)
  const [categoryTypeFilter, setCategoryTypeFilter] = useState<'all' | 'fixed' | 'variable'>('all')
  const [groupByParent, setGroupByParent] = useState(false)

  useEffect(() => {
    Promise.all([
      listAccounts(),
      listAccountBalances(),
      listCategories(),
      listTransactions({ from: monthsAgoStart(15), includeTransfers: false }),
      listPeriods(),
      listPeriodAccountSnapshots(),
    ])
      .then(([accs, bals, cats, txs, pers, snaps]) => {
        setAccounts(accs)
        setBalances(bals)
        setCategories(cats)
        setTransactions(txs)
        setPeriods(pers)
        setPeriodSnapshots(snaps)
      })
      .catch(err => alert(err.message))
      .finally(() => setLoading(false))
  }, [])

  const currency = accounts[0]?.currency ?? 'EUR'
  const fmt = (n: number) => formatCurrency(n, currency)

  const categoryById = Object.fromEntries(categories.map(c => [c.id, c]))
  const excludedCatIds = new Set(categories.filter(c => c.exclude_from_totals).map(c => c.id))

  // Returns true if a transaction's category matches the current chart filter.
  // Uncategorised transactions are treated as "variable".
  const matchesCatFilter = (catId: string | null): boolean => {
    if (categoryTypeFilter === 'all') return true
    if (!catId) return categoryTypeFilter === 'variable'
    const cat = categoryById[catId]
    if (!cat) return categoryTypeFilter === 'variable'
    return categoryTypeFilter === 'fixed' ? cat.is_fixed : !cat.is_fixed
  }

  // ── period bounds ──────────────────────────────────────────────────────────
  const currentBounds = getPeriodBounds(periods, selectedPeriodIdx)
  const { start: periodStart, end: periodEnd, label: periodLabel, isCurrent } = currentBounds

  const hasPrev = selectedPeriodIdx < periods.length - 1
  const hasNext = selectedPeriodIdx > 0

  const periodOptions = periods.length === 0
    ? [{ label: getPeriodBounds([], 0).label, index: 0 }]
    : periods.map((_, i) => ({ label: getPeriodBounds(periods, i).label, index: i }))

  // ── income / expense for selected period ──────────────────────────────────
  const periodTxs = transactions.filter(
    t => t.occurred_on >= periodStart && t.occurred_on <= periodEnd,
  )

  let incomeThisPeriod = 0
  let expenseThisPeriod = 0
  const spendByCategory: Record<string, number> = {}
  const incomeByCategory: Record<string, number> = {}
  const incomeByDescription: Record<string, number> = {}

  for (const t of periodTxs) {
    if (t.kind === 'transfer') continue
    if (t.category_id && excludedCatIds.has(t.category_id)) continue

    const cat = t.category_id ? categoryById[t.category_id] : null

    // Income: use category kind when available, otherwise fall back to sign
    if (cat?.kind === 'income') {
      incomeThisPeriod += t.amount
      incomeByCategory[cat.id] = (incomeByCategory[cat.id] ?? 0) + t.amount
    } else if (!cat && t.amount > 0) {
      incomeThisPeriod += t.amount
      incomeByDescription[t.description] = (incomeByDescription[t.description] ?? 0) + t.amount
    }

    // Expenses: use category kind when available, otherwise fall back to sign
    if (cat?.kind === 'expense') {
      expenseThisPeriod += -t.amount
      spendByCategory[cat.id] = (spendByCategory[cat.id] ?? 0) + -t.amount
    } else if (!cat && t.amount < 0) {
      expenseThisPeriod += Math.abs(t.amount)
    }
  }

  // Spending filtered by fixed/variable for charts
  const filteredSpendByCategory = categoryTypeFilter === 'all'
    ? spendByCategory
    : Object.fromEntries(Object.entries(spendByCategory).filter(([id]) => matchesCatFilter(id)))

  // When grouped, roll subcategory spend up to the parent
  const displaySpendByCategory = (() => {
    if (!groupByParent) return filteredSpendByCategory
    const result: Record<string, number> = {}
    for (const [id, amount] of Object.entries(filteredSpendByCategory)) {
      const cat = categoryById[id]
      const targetId = cat?.parent_id ?? id
      result[targetId] = (result[targetId] ?? 0) + amount
    }
    return result
  })()

  // Merge into a flat list sorted by amount desc
  const incomeBreakdown: { label: string; amount: number; isFixed?: boolean }[] = [
    ...Object.entries(incomeByCategory).map(([id, amount]) => ({
      label: categoryById[id]?.name ?? 'Uncategorised',
      amount,
      isFixed: categoryById[id]?.is_fixed ?? false,
    })),
    ...Object.entries(incomeByDescription).map(([label, amount]) => ({ label, amount })),
  ].sort((a, b) => b.amount - a.amount)

  // Closed periods show the totals saved on the period; only the open one is live.
  const closedPeriod = isCurrent ? null : periods[selectedPeriodIdx]
  const shownIncome  = closedPeriod ? closedPeriod.incomes  : incomeThisPeriod
  const shownExpense = closedPeriod ? closedPeriod.expenses : expenseThisPeriod
  const shownNet = shownIncome != null && shownExpense != null ? shownIncome - shownExpense : null

  // ── period bar chart (last 6 periods, oldest first) ───────────────────────
  const periodTotals: MonthlyTotal[] = periods.length > 0
    ? periods.slice(0, Math.min(6, periods.length)).reverse().map(p => {
        const idx = periods.indexOf(p)
        const bounds = getPeriodBounds(periods, idx)
        // Saved totals have no fixed/variable split, so a filtered chart needs the transactions
        if (!bounds.isCurrent && categoryTypeFilter === 'all') {
          return { label: bounds.label, income: p.incomes, expense: p.expenses }
        }
        let income = 0, expense = 0
        for (const t of transactions) {
          if (t.occurred_on < bounds.start || t.occurred_on > bounds.end) continue
          if (t.kind === 'transfer') continue
          if (t.category_id && excludedCatIds.has(t.category_id)) continue
          if (!matchesCatFilter(t.category_id)) continue
          const cat = t.category_id ? categoryById[t.category_id] : null
          if (cat?.kind === 'income') income += t.amount
          else if (!cat && t.amount > 0) income += t.amount
          if (cat?.kind === 'expense') expense += -t.amount
          else if (!cat && t.amount < 0) expense += Math.abs(t.amount)
        }
        return { label: bounds.label, income, expense }
      })
    : (() => {
        // fallback: calendar months when no periods exist
        const result: MonthlyTotal[] = []
        for (let i = 5; i >= 0; i--) {
          const { start, end, label } = getMonthBounds(i)
          let income = 0, expense = 0
          for (const t of transactions) {
            if (t.occurred_on < start || t.occurred_on > end) continue
            if (t.kind === 'transfer') continue
            if (t.category_id && excludedCatIds.has(t.category_id)) continue
            if (!matchesCatFilter(t.category_id)) continue
            const cat = t.category_id ? categoryById[t.category_id] : null
            if (cat?.kind === 'income') income += t.amount
            else if (!cat && t.amount > 0) income += t.amount
            if (cat?.kind === 'expense') expense += -t.amount
            else if (!cat && t.amount < 0) expense += Math.abs(t.amount)
          }
          result.push({ label, income, expense })
        }
        return result
      })()

  const doughnutData = {
    labels: Object.keys(displaySpendByCategory).map(id => categoryById[id]?.name ?? id),
    datasets: [{
      data: Object.values(displaySpendByCategory),
      backgroundColor: Object.keys(displaySpendByCategory).map((_, i) => CHART_COLORS[i % CHART_COLORS.length]),
      borderWidth: 1,
    }],
  }

  const doughnutOptions = {
    maintainAspectRatio: false,
    plugins: {
      tooltip: { callbacks: { label: (ctx: any) => `${ctx.label}: ${fmt(Number(ctx.parsed))}` } },
    },
  }

  const barData = {
    labels: periodTotals.map(m => m.label),
    datasets: [
      { label: 'Income',  data: periodTotals.map(m => m.income),  backgroundColor: '#10b981' },
      { label: 'Expense', data: periodTotals.map(m => m.expense), backgroundColor: '#ef4444' },
    ],
  }

  const barOptions = {
    maintainAspectRatio: false,
    plugins: {
      tooltip: { callbacks: { label: (ctx: any) => `${ctx.dataset.label}: ${fmt(Number(ctx.parsed.y))}` } },
    },
    scales: {
      y: { beginAtZero: true, ticks: { callback: (value: any) => fmt(Number(value)) } },
    },
  }

  if (loading) return <p className="text-center text-slate-400 py-16">Loading…</p>

  return (
    <div className="space-y-6">

      {/* ── Period selector ──────────────────────────────────────────────── */}
      <div className="flex items-center gap-2 flex-wrap">
        <button
          onClick={() => setSelectedPeriodIdx(i => i + 1)}
          disabled={!hasPrev}
          className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 active:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed"
          aria-label="Previous period"
        >
          <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
          </svg>
        </button>

        <select
          value={selectedPeriodIdx}
          onChange={e => setSelectedPeriodIdx(Number(e.target.value))}
          className="border border-slate-200 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 cursor-pointer"
        >
          {periodOptions.map(opt => (
            <option key={opt.index} value={opt.index}>
              {opt.index === 0 ? `Current · ${opt.label}` : opt.label}
            </option>
          ))}
        </select>

        <button
          onClick={() => setSelectedPeriodIdx(i => i - 1)}
          disabled={!hasNext}
          className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 active:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed"
          aria-label="Next period"
        >
          <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
          </svg>
        </button>

        {!isCurrent && (
          <span className="text-xs bg-slate-100 text-slate-500 px-2.5 py-1 rounded-full">Closed period</span>
        )}
        {periods.length === 0 && (
          <span className="text-xs text-slate-400 italic">No salary periods yet — using current calendar month</span>
        )}
      </div>

      {/* ── Stats row ────────────────────────────────────────────────────── */}
      {(() => {
        // Reusable small tendency line
        function TendencyLine({ current, prev, invert = false }: { current: number | null; prev: number | null; invert?: boolean }) {
          if (current == null || prev == null) return null
          const abs = current - prev
          const pct = prev !== 0 ? (abs / Math.abs(prev)) * 100 : null
          const good = invert ? abs <= 0 : abs >= 0
          return (
            <p className={`text-[10px] tabular-nums mt-0.5 ${good ? 'text-emerald-500/70' : 'text-red-400/70'}`}>
              {abs >= 0 ? '▲' : '▼'} {fmt(Math.abs(abs))}{pct != null ? ` · ${Math.abs(pct).toFixed(1)}%` : ''}
            </p>
          )
        }

        const prevIdx = selectedPeriodIdx + 1
        const prevPeriod = periods[prevIdx] ?? null

        return (
          <div className="grid grid-cols-2 md:grid-cols-5 gap-4">

            {/* checking — ActivoBank as primary, others as sub-rows, period-aware */}
            {(() => {
              const checkingAccounts = accounts.filter(a => a.type === 'checking')
              if (!checkingAccounts.length) return null

              const periodId = periods[selectedPeriodIdx]?.id
              const snapForPeriod = periodSnapshots.filter(s => s.period_id === periodId)
              const snapById = Object.fromEntries(snapForPeriod.map(s => [s.account_id, s.balance]))
              // open period: live balances; closed period: saved snapshots only
              const getBalance = (id: string): number | null => isCurrent ? (balances[id] ?? 0) : (snapById[id] ?? null)

              const primary = checkingAccounts.find(a => a.name === 'ActivoBank') ?? checkingAccounts[0]
              const secondary = checkingAccounts.filter(a => a.id !== primary.id)
              const primaryBalance = getBalance(primary.id)

              return (
                <div className="border rounded-lg p-4">
                  <p className="text-xs uppercase text-slate-500">Checking · {periodLabel}</p>
                  {primaryBalance != null
                    ? <p className={`text-2xl font-semibold mt-1 ${primaryBalance > 0 ? 'text-emerald-600' : primaryBalance < 0 ? 'text-red-600' : ''}`}>{fmt(primaryBalance)}</p>
                    : <p className="text-2xl font-semibold mt-1 text-slate-300">—</p>}
                  <p className="text-[10px] text-slate-400 mt-0.5">{primary.name}</p>
                  {secondary.map(a => {
                    const bal = getBalance(a.id)
                    return (
                      <p key={a.id} className="text-xs text-slate-500 mt-1.5">
                        {a.name}
                        {bal != null
                          ? <span className={`ml-1.5 tabular-nums font-medium ${bal > 0 ? 'text-emerald-600' : bal < 0 ? 'text-red-600' : ''}`}>{fmt(bal)}</span>
                          : <span className="ml-1.5 text-slate-300">—</span>}
                      </p>
                    )
                  })}
                </div>
              )
            })()}

            {/* total balance */}
            {(() => {
              const liveTotalBalance = Object.values(balances).reduce((s, v) => s + v, 0)
              const periodBalance = isCurrent
                ? liveTotalBalance
                : (periods[selectedPeriodIdx]?.total_balance ?? null)
              const prevBalance   = prevPeriod?.total_balance ?? null
              return (
                <div className="border rounded-lg p-4">
                  <p className="text-xs uppercase text-slate-500">Total balance · {periodLabel}</p>
                  {periodBalance != null
                    ? <p className="text-2xl font-semibold mt-1">{fmt(periodBalance)}</p>
                    : <p className="text-2xl font-semibold mt-1 text-slate-300">—</p>}
                  <TendencyLine current={periodBalance} prev={prevBalance} />
                </div>
              )
            })()}

            {/* income */}
            <div
              className="border rounded-lg p-4 relative cursor-default"
              onMouseEnter={() => setShowIncomeBreakdown(true)}
              onMouseLeave={() => setShowIncomeBreakdown(false)}
            >
              <p className="text-xs uppercase text-slate-500">Income · {periodLabel}</p>
              <p className="text-2xl font-semibold mt-1">{shownIncome != null ? fmt(shownIncome) : <span className="text-slate-300">—</span>}</p>
              <TendencyLine current={shownIncome} prev={prevPeriod?.incomes ?? null} />

              {showIncomeBreakdown && incomeBreakdown.length > 0 && (
                <div className="absolute left-0 top-full mt-1.5 z-20 w-56 bg-white border rounded-lg shadow-lg py-2 px-3 space-y-1.5">
                  <p className="text-[10px] uppercase text-slate-400 font-medium pb-1">Sources</p>
                  {incomeBreakdown.map(({ label, amount, isFixed }) => (
                    <div key={label} className="flex items-center justify-between gap-3">
                      <span className="text-xs text-slate-600 truncate">
                        {label}
                        {isFixed && <span className="ml-1 text-slate-400 font-normal">(f)</span>}
                      </span>
                      <span className="text-xs tabular-nums font-medium text-emerald-600 shrink-0">{fmt(amount)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* expenses */}
            <div className="border rounded-lg p-4">
              <p className="text-xs uppercase text-slate-500">Expenses · {periodLabel}</p>
              <p className="text-2xl font-semibold mt-1">{shownExpense != null ? fmt(shownExpense) : <span className="text-slate-300">—</span>}</p>
              <TendencyLine current={shownExpense} prev={prevPeriod?.expenses ?? null} invert />
            </div>

            {/* net */}
            <div className="border rounded-lg p-4">
              <p className="text-xs uppercase text-slate-500">Net · {periodLabel}</p>
              <p className={`text-2xl font-semibold mt-1 ${shownNet == null ? 'text-slate-300' : shownNet >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                {shownNet != null ? fmt(shownNet) : '—'}
              </p>
              {(() => {
                const prevNet = prevPeriod != null && prevPeriod.incomes != null && prevPeriod.expenses != null
                  ? prevPeriod.incomes - prevPeriod.expenses
                  : null
                return <TendencyLine current={shownNet} prev={prevNet} />
              })()}
            </div>

          </div>
        )
      })()}

      {/* ── Accounts + By type ───────────────────────────────────────────── */}
      {(() => {
        // Snapshot balances for the selected and previous periods
        const curPeriodId  = periods[selectedPeriodIdx]?.id
        const prevPeriodId = periods[selectedPeriodIdx + 1]?.id

        const curSnapById: Record<string, number>  = {}
        const prevSnapById: Record<string, number> = {}
        for (const s of periodSnapshots) {
          if (s.period_id === curPeriodId)  curSnapById[s.account_id]  = s.balance
          if (s.period_id === prevPeriodId) prevSnapById[s.account_id] = s.balance
        }
        // open period: live balances; closed period: saved snapshots only
        const getBalance = (id: string): number | null => isCurrent ? (balances[id] ?? 0) : (curSnapById[id] ?? null)

        const HIDE_DELTA_TYPES = new Set(['checking', 'credit_card'])

        function DeltaLine({ current, prev, type }: { current: number | null; prev: number | null; type: string }) {
          if (current == null || prev == null || HIDE_DELTA_TYPES.has(type)) return null
          const abs = current - prev
          const pct = prev !== 0 ? (abs / Math.abs(prev)) * 100 : null
          const up = abs >= 0
          return (
            <span className={`text-[10px] tabular-nums ${up ? 'text-emerald-500/70' : 'text-red-400/70'}`}>
              {up ? '▲' : '▼'} {fmt(Math.abs(abs))}{pct != null ? ` · ${Math.abs(pct).toFixed(1)}%` : ''}
            </span>
          )
        }

        return (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">

            {/* individual accounts */}
            {(() => {
              const allBalances = accounts.map(a => getBalance(a.id) ?? 0)
              const maxAbs = Math.max(0, ...allBalances.map(Math.abs))
              return (
                <div className="border rounded-lg p-4">
                  <p className="text-sm font-medium mb-3">Accounts · {periodLabel}</p>
                  {accounts.length === 0 ? (
                    <p className="text-slate-400 text-sm text-center">No accounts yet.</p>
                  ) : (
                    <div className="space-y-3">
                      {accounts.map(a => {
                        const balance = getBalance(a.id)
                        const prevBal = prevSnapById[a.id] ?? null
                        return (
                          <div key={a.id}>
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <p className="font-medium text-sm">{a.name}</p>
                                <p className="text-xs text-slate-500 capitalize">{a.type.replace('_', ' ')}</p>
                              </div>
                              <div className="text-right shrink-0">
                                {balance != null
                                  ? <p className={`tabular-nums text-sm font-medium ${balance > 0 ? 'text-emerald-600' : balance < 0 ? 'text-red-600' : ''}`}>
                                      {new Intl.NumberFormat(undefined, { style: 'currency', currency: a.currency }).format(balance)}
                                    </p>
                                  : <p className="tabular-nums text-sm font-medium text-slate-300">—</p>}
                                <DeltaLine current={balance} prev={prevBal} type={a.type} />
                              </div>
                            </div>
                            <div className="bg-slate-200 rounded h-1 overflow-hidden mt-2">
                              <div
                                className={`h-full rounded transition-all duration-300 ${(balance ?? 0) >= 0 ? 'bg-emerald-500' : 'bg-red-500'}`}
                                style={{ width: maxAbs > 0 ? `${(Math.abs(balance ?? 0) / maxAbs) * 100}%` : '0%' }}
                              />
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })()}

            {/* by account type */}
            {(() => {
              const typeMap = new Map<string, Account[]>()
              for (const a of accounts) {
                if (!typeMap.has(a.type)) typeMap.set(a.type, [])
                typeMap.get(a.type)!.push(a)
              }
              const typeEntries = Array.from(typeMap.entries()).map(([type, accs]) => {
                const hasBalance = accs.some(a => getBalance(a.id) != null)
                const total = hasBalance
                  ? accs.reduce((sum, a) => sum + (getBalance(a.id) ?? 0), 0)
                  : null
                const hasPrev = accs.some(a => prevSnapById[a.id] != null)
                const prevTotal = hasPrev
                  ? accs.reduce((sum, a) => sum + (prevSnapById[a.id] ?? getBalance(a.id) ?? 0), 0)
                  : null
                return { type, accs, total, prevTotal }
              })
              const maxAbs = Math.max(0, ...typeEntries.map(e => Math.abs(e.total ?? 0)))

              return (
                <div className="border rounded-lg p-4">
                  <p className="text-sm font-medium mb-3">By account type · {periodLabel}</p>
                  {typeEntries.length === 0 ? (
                    <p className="text-slate-400 text-sm text-center">No accounts yet.</p>
                  ) : (
                    <div className="space-y-3">
                      {typeEntries.map(({ type, accs, total, prevTotal }) => {
                        const balanceColor = total == null ? 'text-slate-300' : total > 0 ? 'text-emerald-600' : total < 0 ? 'text-red-600' : ''
                        const barColor = (total ?? 0) >= 0 ? 'bg-emerald-500' : 'bg-red-500'
                        return (
                          <div key={type}>
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="font-medium text-sm capitalize">{type.replace('_', ' ')}</p>
                                <p className="text-xs text-slate-400 truncate">
                                  {accs.map(a => a.name).join(', ')}
                                </p>
                              </div>
                              <div className="text-right shrink-0">
                                <p className={`tabular-nums text-sm font-medium ${balanceColor}`}>{total != null ? fmt(total) : '—'}</p>
                                <DeltaLine current={total} prev={prevTotal} type={type} />
                              </div>
                            </div>
                            <div className="bg-slate-200 rounded h-1 overflow-hidden mt-2">
                              <div
                                className={`h-full rounded transition-all duration-300 ${barColor}`}
                                style={{ width: maxAbs > 0 ? `${(Math.abs(total ?? 0) / maxAbs) * 100}%` : '0%' }}
                              />
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })()}

          </div>
        )
      })()}

      {/* ── Category type filter (shared across all spending/category charts) ── */}
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-xs text-slate-500 font-medium">Categories:</span>
        {(['all', 'fixed', 'variable'] as const).map(f => (
          <button
            key={f}
            onClick={() => setCategoryTypeFilter(f)}
            className={`text-xs px-2.5 py-1 rounded-full border font-medium transition-colors ${
              categoryTypeFilter === f
                ? 'bg-slate-800 text-white border-slate-800'
                : 'text-slate-400 border-slate-200 hover:bg-slate-50 active:bg-slate-100'
            }`}
          >
            {f === 'all' ? 'All' : f.charAt(0).toUpperCase() + f.slice(1)}
          </button>
        ))}
        <button
          onClick={() => setGroupByParent(g => !g)}
          className={`text-xs px-2.5 py-1 rounded-full border font-medium transition-colors ml-1 ${
            groupByParent
              ? 'bg-slate-800 text-white border-slate-800'
              : 'text-slate-400 border-slate-200 hover:bg-slate-50 active:bg-slate-100'
          }`}
        >
          Group by parent
        </button>
      </div>

      {/* ── Period chart row (doughnut + bar) ────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="border rounded-lg p-4">
          <div className="flex items-baseline justify-between mb-3">
            <p className="text-sm font-medium">Spending by category · {periodLabel}</p>
            {Object.keys(displaySpendByCategory).length > 0 && (
              <p className="text-sm font-semibold tabular-nums">{fmt(Object.values(displaySpendByCategory).reduce((s, v) => s + v, 0))}</p>
            )}
          </div>
          {Object.keys(displaySpendByCategory).length === 0 ? (
            <div className="h-64 flex items-center justify-center">
              <p className="text-slate-400 text-sm">No spending for this period</p>
            </div>
          ) : (
            <div className="h-64"><Doughnut data={doughnutData} options={doughnutOptions} /></div>
          )}
        </div>
        <div className="border rounded-lg p-4">
          <p className="text-sm font-medium mb-3">Income vs expense, last 6 periods</p>
          <div className="h-64"><Bar data={barData} options={barOptions} /></div>
        </div>
      </div>

      {/* ── Spending by category horizontal bar ──────────────────────────── */}
      {(() => {
        const sortedSpend = Object.entries(displaySpendByCategory)
          .map(([id, amount]) => ({ label: categoryById[id]?.name ?? id, amount }))
          .sort((a, b) => b.amount - a.amount)

        const hBarData = {
          labels: sortedSpend.map(s => s.label),
          datasets: [{
            data: sortedSpend.map(s => s.amount),
            backgroundColor: sortedSpend.map((_, i) => CHART_COLORS[i % CHART_COLORS.length]),
            borderRadius: 4,
          }],
        }

        const hBarOptions = {
          indexAxis: 'y' as const,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: { callbacks: { label: (ctx: any) => fmt(Number(ctx.parsed.x)) } },
          },
          scales: {
            x: { beginAtZero: true, ticks: { callback: (v: any) => fmt(Number(v)) } },
            y: { ticks: { font: { size: 12 } } },
          },
        }

        const chartHeight = Math.max(200, sortedSpend.length * 36)

        return (
          <div className="border rounded-lg p-4">
            <div className="flex items-baseline justify-between mb-3">
              <p className="text-sm font-medium">Spending by category · {periodLabel}</p>
              {sortedSpend.length > 0 && (
                <p className="text-sm font-semibold tabular-nums">{fmt(sortedSpend.reduce((s, r) => s + r.amount, 0))}</p>
              )}
            </div>
            {sortedSpend.length === 0 ? (
              <div className="h-48 flex items-center justify-center">
                <p className="text-slate-400 text-sm">No spending for this period</p>
              </div>
            ) : (
              <div style={{ height: chartHeight }}>
                <Bar data={hBarData} options={hBarOptions} />
              </div>
            )}
          </div>
        )
      })()}

      {/* ── Historical balance by account ────────────────────────────────── */}
      <AccountBalanceHistoryChart
        periods={periods}
        periodSnapshots={periodSnapshots}
        accounts={accounts}
        currency={currency}
        liveBalances={balances}
      />

      {/* ── Historical balance by account type ───────────────────────────── */}
      <AccountTypeHistoryChart
        periods={periods}
        periodSnapshots={periodSnapshots}
        accounts={accounts}
        currency={currency}
        liveBalances={balances}
      />

      {/* ── Historical spending by category ──────────────────────────────── */}
      <CategoryHistoryChart
        periods={periods}
        transactions={transactions}
        categories={
          categoryTypeFilter === 'all'
            ? categories
            : categories.filter(c => categoryTypeFilter === 'fixed' ? c.is_fixed : !c.is_fixed)
        }
        currency={currency}
      />

    </div>
  )
}
