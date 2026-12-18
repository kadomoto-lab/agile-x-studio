import type { ResultType } from './simulation'
import { messages } from '../i18n'
import { spiceNameKey, spiceNetKey, type NetlistSignals } from '../schematic/netlistSignals'

export type WaveformTrace = {
  sourceIndex: number
  name: string
  color: string
  values: number[]
  initiallyVisible: boolean
  ac?: { decibels: (number | null)[]; phase: (number | null)[] }
}

export type WaveformData = {
  axisIndex: number
  xLabel: string
  yLabel: string
  /** 横軸の単位（時間なら s、周波数なら Hz） */
  xUnit: string
  x: number[]
  traces: WaveformTrace[]
  missing: { name: string; open: boolean }[]
  ac?: { canUseLogFrequency: boolean }
}

export type AcDisplayOptions = {
  amplitude: 'magnitude' | 'db'
  frequency: 'linear' | 'log'
  phase: boolean
}

export const DEFAULT_AC_DISPLAY: AcDisplayOptions = { amplitude: 'db', frequency: 'log', phase: true }

/**
 * 波形の色。Agile-X のブランド色を基にし、白地で線が見えるよう明るすぎる色（ゴールドなど）は
 * 暗めに寄せ、隣り合う色の色相を離している。
 */
const TRACE_COLORS = [
  '#187fc4',
  '#037b4e',
  '#c0392b',
  '#a87700',
  '#0d3b5c',
  '#c8620a',
  '#6b4fa0',
  '#4c8a2e',
]

const SI_PREFIXES: [number, string][] = [
  [-15, 'f'],
  [-12, 'p'],
  [-9, 'n'],
  [-6, 'µ'],
  [-3, 'm'],
  [0, ''],
  [3, 'k'],
  [6, 'M'],
  [9, 'G'],
]

/** 信号名から単位を推定する（v(...) は V、i(...) は A） */
export function traceUnit(name: string): string {
  if (/^v\(/i.test(name)) return 'V'
  if (/^i\(/i.test(name)) return 'A'
  return ''
}

function siPrefix(maxAbs: number): [number, string] {
  const exp = Math.min(9, Math.max(-15, Math.floor(Math.log10(maxAbs) / 3) * 3))
  return [exp, SI_PREFIXES.find(([e]) => e === exp)?.[1] ?? '']
}

/** 1 つの値を SI 接頭辞と指定の有効数字（既定は 3 桁）で表す（例: 4.7e-6 → "4.7 µF"）。 */
export function formatSiValue(v: number, unit: string, precision = 3): string {
  if (v === 0) return unit ? `0 ${unit}` : '0'
  const [exp, prefix] = siPrefix(Math.abs(v))
  return `${Number((v / 10 ** exp).toPrecision(precision))} ${prefix}${unit}`
}

export function formatLogFrequencyTicks(ticks: (number | null)[]): string[] {
  // uPlot は表示を間引いた目盛りを null で渡す。
  return ticks.map((tick) => tick === null ? '' : formatSiValue(tick, 'Hz'))
}

/**
 * 目盛りの値を SI 接頭辞つきで表す（例: 5e-9 → "5 ns"）。
 * 1 本の軸の目盛りは同じ接頭辞にそろえ、刻み幅に合わせて小数の桁数を決める。
 * 単位のない値には接頭辞をつけず、桁が大きく違う目盛り（対数軸など）は 1 つずつ表す。
 */
export function formatSiTicks(ticks: number[], unit: string): string[] {
  const finite = ticks.filter((t) => Number.isFinite(t))
  const maxAbs = finite.reduce((m, t) => Math.max(m, Math.abs(t)), 0)
  if (maxAbs === 0) return ticks.map(() => (unit ? `0 ${unit}` : '0'))
  const minAbs = finite.reduce((m, t) => (t !== 0 ? Math.min(m, Math.abs(t)) : m), Infinity)

  if (!unit) {
    if (maxAbs >= 1e5 || maxAbs < 1e-3) return ticks.map((t) => (t === 0 ? '0' : t.toExponential(1)))
    return ticks.map((t) => String(Number(t.toPrecision(4))))
  }
  if (maxAbs / minAbs >= 1000) return ticks.map((t) => formatSiValue(t, unit))

  const [exp, prefix] = siPrefix(maxAbs)
  const scale = 10 ** exp
  const step = finite.length > 1 ? Math.abs(finite[1] - finite[0]) / scale : maxAbs / scale
  const decimals = Math.min(4, Math.max(0, -Math.floor(Math.log10(step) + 1e-9)))
  return ticks.map((t) => {
    const text = (t / scale).toFixed(decimals)
    return `${Number(text) === 0 ? '0' : text} ${prefix}${unit}`
  })
}

function findAxisIndex(result: ResultType): number {
  const names = result.variableNames.map((n) => n.toLowerCase())
  const timeIdx = names.indexOf('time')
  if (timeIdx >= 0) return timeIdx
  const freqIdx = names.indexOf('frequency')
  if (freqIdx >= 0) return freqIdx
  return result.numPoints === 1 ? -1 : 0
}

function axisUnit(axisName: string, type?: string): string {
  const lower = axisName.toLowerCase()
  if (lower === 'time') return 's'
  if (lower === 'frequency') return 'Hz'
  if (type?.toLowerCase() === 'voltage') return 'V'
  if (type?.toLowerCase() === 'current') return 'A'
  return ''
}

function axisLabel(axisName: string): string {
  const lower = axisName.toLowerCase()
  if (lower === 'time') return messages.waveform.axisTime
  if (lower === 'frequency') return messages.waveform.axisFrequency
  return axisName
}

/** 現在のロケールでの軸ラベル（ロケール切替時に再計算する）。 */
export function waveformLabels(
  result: ResultType,
): Pick<WaveformData, 'xLabel' | 'yLabel'> {
  const axisName = result.variableNames[findAxisIndex(result)] ?? 'x'
  return {
    xLabel: axisLabel(axisName),
    yLabel:
      result.dataType === 'complex'
        ? messages.waveform.yAmplitude
        : messages.waveform.yValue,
  }
}

export function resultToWaveform(result: ResultType, signals: NetlistSignals): WaveformData {
  const axisIdx = findAxisIndex(result)
  const xUnit = axisUnit(result.variableNames[axisIdx] ?? '', result.data[axisIdx]?.type)
  const isAc = result.dataType === 'complex' && xUnit === 'Hz'
  const valuesOf = (i: number) => result.dataType === 'complex'
    ? result.data[i].values.map((v) => Math.hypot(v.real, v.img))
    : result.data[i].values
  const sweep = axisIdx === -1 ? [0] : isAc
    ? result.data[axisIdx]?.values.map((v) => v.real) ?? []
    : result.data[axisIdx] ? valuesOf(axisIdx) : []
  // uPlot の検索は昇順を前提とする。描画用の配列だけを反転し、CSV には元の掃引順を残す。
  const descending = sweep[0] > sweep[sweep.length - 1] &&
    sweep.every((value, i) => i === 0 || value <= sweep[i - 1])
  const inPlotOrder = <T>(values: T[]): T[] => descending ? values.slice().reverse() : values
  const x = inPlotOrder(sweep)
  const traces: WaveformTrace[] = []
  const foundLabels = new Set<string>()
  const foundProbes = new Set<string>()

  for (let i = 0; i < result.data.length; i++) {
    if (i === axisIdx) continue
    const series = result.data[i]
    if (!series.values.length) continue
    const voltage = /^v\((.*)\)$/i.exec(series.name)
    const current = /^i\((.*)\)$/i.exec(series.name)
    const net = spiceNetKey(voltage?.[1] ?? series.name)
    const source = current && spiceNameKey(current[1])
    const label = signals.labels.get(net)
    const probe = source && signals.probes.get(source)
    if (!voltage && series.type.toLowerCase() !== 'voltage' && !probe) continue
    if (label) foundLabels.add(net)
    if (source && probe) foundProbes.add(source)
    const name = probe ? 'I(' + probe + ')' : label ? 'v(' + label.name + ')' : series.name
    const values = valuesOf(i)
    const ac = isAc ? {
      decibels: inPlotOrder(values.map((v) => v > 0 ? 20 * Math.log10(v) : null)),
      phase: inPlotOrder(result.data[i].values.map(({ real, img }, j) =>
        values[j] > 0 ? Math.atan2(img, real) * 180 / Math.PI : null,
      )),
    } : undefined
    traces.push({
      sourceIndex: i,
      name,
      color: TRACE_COLORS[traces.length % TRACE_COLORS.length],
      values: inPlotOrder(values),
      initiallyVisible: !!(label?.showWaveform || probe),
      ac,
    })
  }

  const missing = [...signals.labels].flatMap(([key, label]) =>
    foundLabels.has(key) ? [] : [{ name: 'v(' + label.name + ')', open: label.open }],
  )
  for (const [source, ref] of signals.probes) {
    if (!foundProbes.has(source)) missing.push({ name: 'I(' + ref + ')', open: false })
  }
  const ac = isAc ? { canUseLogFrequency: x.length > 0 && x.every((f) => Number.isFinite(f) && f > 0) } : undefined
  return { ...waveformLabels(result), axisIndex: axisIdx, xUnit, x, traces, missing, ac }
}
