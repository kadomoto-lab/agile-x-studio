import { netLabelText } from './symbols'
import type { CircuitNodeData } from './types'

export const NET_LABEL_MARKER = '* GA_LABEL'
export const CURRENT_PROBE_MARKER = '* GA_CURRENT_PROBE'
export const OPEN_BULK_MARKER = '* GA_OPEN_BULK'

export function spiceNameKey(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => letter.toLowerCase())
}

export function spiceNetKey(name: string): string {
  const key = spiceNameKey(name)
  return key === 'gnd' ? '0' : key
}

export function waveformLabelKey(data: CircuitNodeData): string | undefined {
  if (data.kind === 'net_label') return spiceNetKey(netLabelText(data).trim()) || undefined
}

export type NetlistSignals = {
  labels: Map<string, { name: string; open: boolean; showWaveform: boolean }>
  probes: Map<string, string>
}

export function readNetlistSignals(netlist: string): NetlistSignals {
  const signals: NetlistSignals = { labels: new Map(), probes: new Map() }
  for (const line of netlist.split(/\r?\n/)) {
    const match = /^\s*\*\s+(GA_LABEL|GA_CURRENT_PROBE)\s+(\S+)\s+(\S+)(?:\s+(open))?(?:\s+(off))?\s*$/i.exec(line)
    if (!match) continue
    const [, marker, spiceName, encoded, open, off] = match
    let name: string
    try {
      name = decodeURIComponent(encoded)
    } catch {
      continue
    }
    if (marker.toUpperCase() === 'GA_LABEL') {
      signals.labels.set(spiceNetKey(spiceName), { name, open: !!open, showWaveform: !off })
    } else {
      signals.probes.set(spiceNameKey(spiceName), name)
    }
  }
  return signals
}
