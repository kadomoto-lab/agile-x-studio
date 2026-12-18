import { useCallback, useEffect, useEffectEvent, useId, useMemo, useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from 'react'
import { ChevronDown, GripVertical, Loader2 } from 'lucide-react'
import uPlot from 'uplot'
import {
  formatLogFrequencyTicks,
  formatSiTicks,
  formatSiValue,
  traceUnit,
  type AcDisplayOptions,
  type WaveformData,
  type WaveformTrace,
} from '../lib/waveform'
import { messages } from '../i18n'

const WAVE_SYNC_KEY = 'agilex-waveform'
const MIN_PANEL_HEIGHT = 96

type WaveformViewerProps = {
  waveform: WaveformData | null
  visibleSeries: ReadonlySet<number>
  onToggleTrace: (sourceIndex: number) => void
  acDisplay: AcDisplayOptions
  simulating?: boolean
}

type XRange = { min: number; max: number }

function formatCursorValue(value: number | null | undefined, unit: string, useSi: boolean): string {
  if (value === null && !useSi && unit !== '°') return `−∞ ${unit}`
  if (value == null || !Number.isFinite(value)) return '—'
  if (useSi && unit) return formatSiValue(value, unit, 6)
  return `${Number(value.toPrecision(6))}${unit ? ` ${unit}` : ''}`
}

function SimulatingOverlay({ compact }: { compact?: boolean }) {
  return (
    <div
      className={`flex flex-col items-center justify-center gap-3 text-accent ${
        compact ? 'gap-2' : 'gap-3'
      }`}
    >
      <Loader2 className={`animate-spin ${compact ? 'h-6 w-6' : 'h-8 w-8'}`} />
      <p className={`font-medium ${compact ? 'text-xs' : 'text-sm'}`}>
        {messages.waveform.simulating}
      </p>
    </div>
  )
}

// 目盛りは等幅の数字で、ネイビー寄りの控えめな色にする（src/index.css のトークンと同じ値）
const AXIS_FONT = '11px "IBM Plex Mono", ui-monospace, monospace'
const AXIS_OPTS = {
  stroke: '#4c5b6a',
  font: AXIS_FONT,
  grid: { stroke: '#e1e7ed', width: 1 },
  ticks: { stroke: '#cfd8e1', width: 1, size: 4 },
}

function TracePane({
  x,
  trace,
  values,
  yUnit,
  useSi,
  label,
  heading,
  xLabel,
  xUnit,
  xRange,
  logFrequency,
  onXRangeChange,
}: {
  x: number[]
  trace: WaveformTrace
  values: (number | null)[]
  yUnit: string
  useSi: boolean
  label: string
  heading: ReactNode
  xLabel: string
  xUnit: string
  xRange: XRange
  logFrequency: boolean
  onXRangeChange: (range: XRange) => void
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const readoutRef = useRef<HTMLSpanElement>(null)
  const plotRef = useRef<uPlot | null>(null)
  const readXRange = useEffectEvent(() => xRange)

  useEffect(() => {
    const container = containerRef.current
    const readout = readoutRef.current
    if (!container || !readout) return

    const width = container.clientWidth || 400
    const height = container.clientHeight || 120

    const plot = new uPlot(
      {
        width,
        height,
        series: [
          { label: xLabel },
          { label: trace.name, stroke: trace.color, width: 2 },
        ],
        scales: {
          x: { time: false, distr: logFrequency ? 3 : 1, ...readXRange() },
        },
        axes: [
          {
            ...AXIS_OPTS,
            size: 30,
            grid: { ...AXIS_OPTS.grid, show: true },
            values: (_u, ticks) => logFrequency ? formatLogFrequencyTicks(ticks) : formatSiTicks(ticks, xUnit),
          },
          {
            ...AXIS_OPTS,
            size: 64,
            grid: { ...AXIS_OPTS.grid, show: true },
            values: (_u: uPlot, ticks: number[]) => formatSiTicks(ticks, useSi ? yUnit : ''),
          },
        ],
        legend: { show: false },
        cursor: {
          y: false,
          drag: { x: true, y: false },
          sync: {
            key: WAVE_SYNC_KEY,
            scales: ['x', null],
            // カーソルは uPlot で同期し、拡大範囲は全グラフに同じ値を適用する。
            filters: { pub: (type) => type === 'mousemove' },
          },
        },
        hooks: {
          setCursor: [(u) => {
            // 同期されたカーソルのサンプル点を読み、各グラフの見出しだけを更新する。
            const index = u.cursor.idx
            readout.textContent = index == null ? '' :
              `${formatCursorValue(x[index], xUnit, true)} · ${formatCursorValue(values[index], yUnit, useSi)}`
          }],
          setScale: [(u, key) => {
            if (key !== 'x' || plotRef.current !== u) return
            const { min, max } = u.scales.x
            if (min != null && max != null) onXRangeChange({ min, max })
          }],
        },
        padding: [6, 28, 0, 4],
      },
      [x, values],
      container,
    )

    plotRef.current = plot

    const observer = new ResizeObserver(() => {
      const w = container.clientWidth
      const h = container.clientHeight
      if (w > 0 && h > 0) plot.setSize({ width: w, height: h })
    })
    observer.observe(container)

    return () => {
      observer.disconnect()
      plot.destroy()
      readout.textContent = ''
      plotRef.current = null
    }
  }, [x, trace, values, xLabel, xUnit, yUnit, useSi, logFrequency, onXRangeChange])

  useEffect(() => {
    const plot = plotRef.current
    if (plot && (plot.scales.x.min !== xRange.min || plot.scales.x.max !== xRange.max)) {
      plot.setScale('x', { ...xRange })
    }
  }, [xRange])

  const value = values[0]
  const display = value == null ? (yUnit === '°' ? '—' : `−∞ ${yUnit}`)
    : useSi ? formatSiValue(value, yUnit)
      : `${formatSiTicks([value], '')[0]} ${yUnit}`
  return (
    <>
      <div className="flex shrink-0 items-center justify-between gap-2 px-1 font-mono text-[11px]">
        {heading}
        <span ref={readoutRef} className="shrink-0 whitespace-nowrap text-foreground" />
      </div>
      {x.length === 1
        ? <div className="px-1 py-2 font-mono text-sm" aria-label={label}>{display}</div>
        : <div ref={containerRef} className="min-h-0 flex-1" role="img" aria-label={label} />}
    </>
  )
}

function WaveformPanel({ children, label, height, maxHeight, onHeightChange }: {
  children: ReactNode
  label: string
  height: number
  maxHeight: number
  onHeightChange?: (height?: number) => void
}) {
  const id = useId()
  const drag = useRef<{ pointerId: number; y: number; height: number; moved: boolean } | null>(null)

  const resize = (nextHeight: number) => {
    onHeightChange?.(Math.max(MIN_PANEL_HEIGHT, Math.min(maxHeight, Math.round(nextHeight))))
  }

  return (
    <div id={id} className="flex shrink-0 flex-col pt-1.5" style={{ height }}>
      {children}
      {onHeightChange && (
        <div
          role="separator"
          tabIndex={0}
          aria-label={messages.waveform.resizePlot(label)}
          aria-controls={id}
          aria-orientation="horizontal"
          aria-valuemin={MIN_PANEL_HEIGHT}
          aria-valuemax={maxHeight}
          aria-valuenow={height}
          className="group relative flex h-3 shrink-0 cursor-row-resize touch-none select-none items-center justify-center"
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return
            event.currentTarget.setPointerCapture(event.pointerId)
            drag.current = { pointerId: event.pointerId, y: event.clientY, height, moved: false }
          }}
          onPointerMove={(event) => {
            const start = drag.current
            if (start?.pointerId === event.pointerId && (start.moved || event.clientY !== start.y)) {
              start.moved = true
              resize(start.height + event.clientY - start.y)
            }
          }}
          onLostPointerCapture={() => { drag.current = null }}
          onDoubleClick={() => onHeightChange()}
          onKeyDown={(event) => {
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
              event.preventDefault()
              resize(height + (event.key === 'ArrowUp' ? -16 : 16))
            }
          }}
        >
          <span aria-hidden className="pointer-events-none absolute inset-x-0 h-px bg-hairline group-hover:bg-accent/50" />
          <span aria-hidden className="pointer-events-none z-0 h-0.5 w-6 rounded-full bg-border-strong group-hover:bg-accent" />
        </div>
      )}
    </div>
  )
}

function SignalButton({ trace, active, className = '', draggable, ...props }: ComponentPropsWithoutRef<'button'> & {
  trace: WaveformTrace
  active: boolean
}) {
  return (
    <button
      {...props}
      type="button"
      draggable={draggable}
      aria-pressed={active}
      className={`relative flex h-6 items-center gap-1.5 whitespace-nowrap rounded-md border px-2 font-mono text-[11.5px] ${
        active ? 'border-border bg-surface text-foreground hover:border-border-strong'
          : 'border-transparent text-muted hover:text-foreground'
      } ${className}`}
    >
      {draggable && <GripVertical aria-hidden className="pointer-events-none -ml-1 h-3 w-3 shrink-0 text-muted" />}
      <span
        aria-hidden
        className="pointer-events-none h-0.5 w-3 shrink-0 rounded-full"
        style={active ? { backgroundColor: trace.color }
          : { boxShadow: 'inset 0 0 0 1px var(--color-border-strong)', height: 4 }}
      />
      {trace.name}
    </button>
  )
}

function WaveformSignals({ active, hidden, onToggle, onReorder }: {
  active: WaveformTrace[]
  hidden: WaveformTrace[]
  onToggle: (sourceIndex: number) => void
  onReorder: (sourceIndex: number, targetIndex: number) => void
}) {
  const [showHidden, setShowHidden] = useState(false)
  const [drag, setDrag] = useState<{ source: number; target?: number } | null>(null)
  const hiddenId = useId()
  const canReorder = active.length > 1
  const dragOffset = active.findIndex((trace) => trace.sourceIndex === drag?.source)

  return (
    <div className="max-h-[40%] shrink-0 overflow-y-auto border-b border-hairline px-3 py-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {active.map((trace, offset) => {
          const { sourceIndex } = trace
          const dropEdge = drag?.target !== sourceIndex || dragOffset < 0 ? '' : dragOffset < offset
            ? 'after:-right-1 after:absolute after:inset-y-0 after:w-0.5 after:bg-accent'
            : 'before:-left-1 before:absolute before:inset-y-0 before:w-0.5 before:bg-accent'
          return (
            <SignalButton key={sourceIndex} trace={trace} active draggable={canReorder}
              className={`${canReorder ? 'cursor-grab active:cursor-grabbing' : ''} ${dropEdge}`}
              title={canReorder ? messages.waveform.reorderSignal : undefined}
              aria-keyshortcuts={canReorder ? 'Shift+ArrowLeft Shift+ArrowRight' : undefined}
              onClick={() => onToggle(sourceIndex)}
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = 'move'
                event.dataTransfer.setData('text/plain', trace.name)
                setDrag({ source: sourceIndex })
              }}
              onDragEnter={() => setDrag((current) => current && current.source !== sourceIndex
                ? { source: current.source, target: sourceIndex } : current)}
              onDragOver={(event) => {
                if (!drag || drag.source === sourceIndex) return
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
              }}
              onDragLeave={() => setDrag((current) => current?.target === sourceIndex ? { source: current.source } : current)}
              onDragEnd={() => setDrag(null)}
              onDrop={(event) => {
                if (!drag || drag.source === sourceIndex) return
                event.preventDefault()
                onReorder(drag.source, sourceIndex)
                setDrag(null)
              }}
              onKeyDown={(event) => {
                if (!event.shiftKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
                event.preventDefault()
                const target = active[offset + (event.key === 'ArrowLeft' ? -1 : 1)]
                if (target) onReorder(sourceIndex, target.sourceIndex)
              }}
            />
          )
        })}
        {hidden.length > 0 && (
          <button type="button" aria-expanded={showHidden} aria-controls={hiddenId} onClick={() => setShowHidden(!showHidden)}
            className="flex h-6 items-center gap-1 whitespace-nowrap rounded-md border border-border px-2 text-xs text-muted hover:border-border-strong hover:text-foreground">
            <ChevronDown aria-hidden className={`h-3.5 w-3.5 ${showHidden ? 'rotate-180' : ''}`} />
            {showHidden ? messages.waveform.hideHiddenSignals : messages.waveform.showHiddenSignals(hidden.length)}
          </button>
        )}
      </div>
      <div id={hiddenId} hidden={!showHidden || hidden.length === 0}>
        {showHidden && hidden.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5 border-t border-hairline pt-2">
            {hidden.map((trace) => (
              <SignalButton key={trace.sourceIndex} trace={trace} active={false} onClick={() => onToggle(trace.sourceIndex)} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export function WaveformViewer({ waveform, visibleSeries, onToggleTrace, acDisplay, simulating }: WaveformViewerProps) {
  // 新しい解析結果が届いたときに表示順、ズーム、グラフの高さをリセットする。
  const traces = waveform?.traces
  const [prevTraces, setPrevTraces] = useState(traces)
  const [orderedTraces, setOrderedTraces] = useState(() => traces ?? [])
  const [zoom, setZoom] = useState<XRange | null>(null)
  const [panelHeights, setPanelHeights] = useState(() => new Map<string, number>())
  const [stackHeight, setStackHeight] = useState(0)
  const stackRef = useRef<HTMLDivElement>(null)
  const hasWaveform = waveform !== null
  if (traces !== prevTraces) {
    setPrevTraces(traces)
    setOrderedTraces(traces ?? [])
    setZoom(null)
    setPanelHeights(new Map())
  }

  useEffect(() => {
    const stack = stackRef.current
    if (!hasWaveform || !stack) return
    const observer = new ResizeObserver(([entry]) => setStackHeight(Math.floor(entry.contentRect.height)))
    observer.observe(stack)
    return () => observer.disconnect()
  }, [hasWaveform])

  const fullRange = useMemo(() => {
    if (!waveform || waveform.x.length === 0) return { min: 0, max: 1 }
    return { min: waveform.x[0], max: waveform.x[waveform.x.length - 1] }
  }, [waveform])
  const onXRangeChange = useCallback((range: XRange) => {
    setZoom((prev) => (prev?.min === range.min && prev?.max === range.max ? prev : range))
  }, [])

  if (!waveform) {
    if (simulating) {
      return (
        <div
          className="flex h-full flex-col items-center justify-center bg-surface"
          aria-busy="true"
        >
          <SimulatingOverlay />
        </div>
      )
    }

    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-muted">
        {/* 方眼の上に方形波を描いた見本（ここに波形が出ることを示す） */}
        <svg
          aria-hidden
          className="mb-2 h-16 w-44 text-border-strong"
          viewBox="0 0 176 64"
          fill="none"
        >
          <path
            d="M0 16h176M0 32h176M0 48h176M44 0v64M88 0v64M132 0v64"
            stroke="var(--color-hairline)"
          />
          <path
            d="M4 48h28v-32h40v32h40v-32h40v32h20"
            stroke="currentColor"
            strokeWidth={1.75}
            strokeLinejoin="round"
          />
        </svg>
        <p className="text-[14px] font-semibold text-foreground">
          {messages.waveform.emptyTitle}
        </p>
        <p className="max-w-xs text-center text-[12.5px] leading-relaxed">
          {messages.waveform.emptyHint}
        </p>
      </div>
    )
  }

  const activeTraces = orderedTraces.filter((trace) => visibleSeries.has(trace.sourceIndex))
  const hiddenTraces = orderedTraces.filter((trace) => !visibleSeries.has(trace.sourceIndex))
  const reorder = (sourceIndex: number, targetIndex: number) => {
    setOrderedTraces((previous) => {
      const from = previous.findIndex((trace) => trace.sourceIndex === sourceIndex)
      const to = previous.findIndex((trace) => trace.sourceIndex === targetIndex)
      if (from < 0 || to < 0 || from === to) return previous
      const next = previous.slice()
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      return next
    })
  }
  const panelCount = activeTraces.length + (acDisplay.phase ? activeTraces.filter((trace) => trace.ac).length : 0)
  const defaultHeight = Math.max(MIN_PANEL_HEIGHT, Math.floor(stackHeight / Math.max(1, panelCount)))
  const maxHeight = Math.max(defaultHeight, 1600)
  const resizable = waveform.x.length > 1
  const setPanelHeight = (key: string, height?: number) => {
    setPanelHeights((previous) => {
      if (previous.get(key) === height) return previous
      const next = new Map(previous)
      if (height === undefined) next.delete(key)
      else next.set(key, height)
      return next
    })
  }
  const axis = {
    x: waveform.x,
    xLabel: waveform.xLabel,
    xUnit: waveform.xUnit,
    xRange: zoom ?? fullRange,
    logFrequency: !!waveform.ac?.canUseLogFrequency && acDisplay.frequency === 'log',
    onXRangeChange,
  }

  return (
    <div className="relative flex h-full min-h-0 flex-col" aria-busy={simulating}>
      <WaveformSignals active={activeTraces} hidden={hiddenTraces} onToggle={onToggleTrace} onReorder={reorder} />

      {waveform.missing.length > 0 && (
        <ul className="max-h-24 shrink-0 overflow-y-auto border-b border-hairline px-3 py-1 text-xs text-muted" aria-live="polite">
          {waveform.missing.map(({ name, open }) => (
            <li key={name}>{open ? messages.waveform.unconnectedSignal(name) : messages.waveform.missingSignal(name)}</li>
          ))}
        </ul>
      )}

      <div ref={stackRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-2 [scrollbar-gutter:stable]">
        {activeTraces.length === 0 && (
          <p className="px-3 py-4 text-center text-xs text-muted">
            {waveform.traces.length ? messages.waveform.selectSignals : messages.waveform.noSignals}
          </p>
        )}
        {activeTraces.map((trace) => {
          const unit = traceUnit(trace.name)
          const decibels = acDisplay.amplitude === 'db' ? trace.ac?.decibels : undefined
          const yUnit = decibels ? (unit === 'A' ? 'dB re 1 A' : 'dBV') : unit
          const phase = acDisplay.phase ? trace.ac?.phase : undefined
          const valueLabel = `${trace.name} ${yUnit}`
          const phaseLabel = `${trace.name} ${messages.waveform.phase} (°)`
          const valueKey = `${trace.sourceIndex}:value`
          const phaseKey = `${trace.sourceIndex}:phase`
          return (
            <div key={trace.sourceIndex} className="flex shrink-0 flex-col">
              <WaveformPanel label={valueLabel} height={panelHeights.get(valueKey) ?? defaultHeight} maxHeight={maxHeight}
                onHeightChange={resizable ? (height) => setPanelHeight(valueKey, height) : undefined}>
                <TracePane {...axis} trace={trace} values={decibels ?? trace.values} yUnit={yUnit}
                  useSi={!decibels} label={valueLabel} heading={
                    <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                      <span aria-hidden className="h-0.5 w-3 shrink-0 rounded-full" style={{ backgroundColor: trace.color }} />
                      <span className="truncate">{trace.name}</span>
                      {trace.ac && <span className="shrink-0 text-muted">{yUnit}</span>}
                    </span>
                  } />
              </WaveformPanel>
              {phase && (
                <WaveformPanel label={phaseLabel} height={panelHeights.get(phaseKey) ?? defaultHeight} maxHeight={maxHeight}
                  onHeightChange={resizable ? (height) => setPanelHeight(phaseKey, height) : undefined}>
                  <TracePane {...axis} trace={trace} values={phase} yUnit="°" useSi={false}
                    label={phaseLabel} heading={<span className="text-muted">{messages.waveform.phase} (°)</span>} />
                </WaveformPanel>
              )}
            </div>
          )
        })}
      </div>

      {simulating && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-surface/85">
          <SimulatingOverlay compact />
        </div>
      )}
    </div>
  )
}
