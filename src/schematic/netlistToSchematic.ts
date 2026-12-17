import type { CircuitNode, SchematicDocument } from './types'
import { getLibraryItem } from './library'
import {
  layoutSchematic,
  pinRole,
  type LayoutPart,
  type SupplyInfo,
} from './autoLayout'
import { nextManualNetName } from './netNames'
import { ANALYSIS_CARD, DESCRIPTION_COMMENT, extractSpiceAppendix, findAnalysisSection } from './netlist'
import { readNetlistSignals, spiceNameKey, spiceNetKey, waveformLabelKey } from './netlistSignals'
import { defaultBulkNet, fixedBulkPins, isParallelCount, supportsParallel } from './parallel'
import { GA_VDD_LINK } from './spice/gabasecell'

/** トップレベル行から回路タイトルを抽出（.SUBCKT 内の X_BC 等を除外）。 */
function extractNetlistTitle(rawLines: string[]): string {
  // SPICE では 1 行目がタイトル。回路図からの出力も "* タイトル" で始まる
  const first = rawLines.find((l) => l)
  if (first?.startsWith('*') && !/^\*\s*GA_IO\b/i.test(first)) {
    const t = first.replace(/^\*+\s*/, '').trim()
    if (t) return t
  }
  let subcktDepth = 0
  for (const line of rawLines) {
    if (!line) continue
    const lower = line.toLowerCase()
    if (lower.startsWith('.subckt')) {
      subcktDepth += 1
      continue
    }
    if (lower.startsWith('.ends')) {
      subcktDepth = Math.max(0, subcktDepth - 1)
      continue
    }
    if (subcktDepth > 0) continue
    if (line.startsWith('*') || line.startsWith('.')) continue
    if (/^X[A-Za-z0-9_-]*\s/i.test(line)) continue
    return line
  }
  return 'Imported Circuit'
}

function extractNetlistDescription(lines: string[]): string | undefined {
  const description: string[] = []
  for (const line of lines.slice(1)) {
    const comment = line.trimStart()
    if (comment === DESCRIPTION_COMMENT) description.push('')
    else if (comment.startsWith(DESCRIPTION_COMMENT + ' ')) description.push(comment.slice(DESCRIPTION_COMMENT.length + 1))
    else break
  }
  return description.length ? description.join('\n') : undefined
}

/** ネットリストから対応する部品を読み取り、自動配置する。 */
export function netlistToSchematic(netlist: string, options?: {
  skipTitle?: boolean
  onlyDeclaredLabels?: boolean
  onUnsupportedElement?: () => void
}): SchematicDocument | null {
  const appendix = extractSpiceAppendix(netlist)
  const inputLines = (appendix?.netlist ?? netlist).split(/\r\n|[\r\n]/)
  const section = findAnalysisSection(inputLines)
  const sourceLines = section ? [...inputLines.slice(0, section.start), ...inputLines.slice(section.end + 1)] : inputLines
  const rawLines = sourceLines.map((line) => line.trim())

  const title = extractNetlistTitle(rawLines)
  const signals = readNetlistSignals(sourceLines.join('\n'))
  const analysisLines: string[] = []

  const parts: LayoutPart[] = []
  const bySpiceName = new Map<string, { part: LayoutPart; terminals: string }>()
  let supply: SupplyInfo | null = null
  // X 付き部品は ref から X を外すので、XC1 と C1 などが同じ ID にならないようにする
  const usedIds = new Set<string>()
  const uniqueId = (base: string) => {
    let id = base
    for (let i = 2; usedIds.has(id); i++) id = `${base}_${i}`
    usedIds.add(id)
    return id
  }
  let subcktDepth = 0
  let inControl = false
  let analysisContinuation = false

  for (let index = options?.skipTitle ? 1 : 0; index < inputLines.length; index++) {
    if (section && index === section.start) {
      analysisLines.push(section.text)
      index = section.end
      analysisContinuation = true
      continue
    }
    const line = inputLines[index].trim()
    if (!line || (line.startsWith('*') && !/^\*\s*GA_IO\b/i.test(line))) continue
    const lower = line.toLowerCase()
    if (lower === '.end') break
    if (/^\.control\b/.test(lower)) inControl = true
    if (inControl) {
      if (subcktDepth === 0) analysisLines.push(line)
      if (/^\.endc\b/.test(lower)) inControl = false
      continue
    }
    if (lower.startsWith('.subckt')) {
      subcktDepth += 1
      continue
    }
    if (lower.startsWith('.ends')) {
      subcktDepth = Math.max(0, subcktDepth - 1)
      continue
    }
    if (subcktDepth > 0) continue
    analysisContinuation = ANALYSIS_CARD.test(line) || (analysisContinuation && line.startsWith('+'))
    if (analysisContinuation) {
      analysisLines.push(line)
      continue
    }
    if (line.startsWith('.') || line.startsWith('+')) continue
    if (line.replace(/\s+/g, ' ').toUpperCase() === GA_VDD_LINK) continue

    const gaIo = parseGaIoLine(line)
    if (gaIo) {
      parts.push({
        node: {
          id: uniqueId(`n_${gaIo.ref}`),
          type: gaIo.kind,
          position: { x: 0, y: 0 },
          data: {
            kind: gaIo.kind,
            ref: gaIo.ref,
            value: '0',
            padIndex: gaIo.padIndex,
          },
        },
        pins: [{ handle: 'pin', net: gaIo.net, role: pinRole(gaIo.kind, 'pin') }],
      })
      continue
    }

    const name = line.split(/\s/, 1)[0]
    const parsed = parseComponentLine(line, signals.probes.get(spiceNameKey(name)))
    if (!parsed) {
      options?.onUnsupportedElement?.()
      continue
    }

    // VDD 電源は部品として置かず、各ピンのローカル電源記号が定義を持つ
    if (parsed.kind === 'vdd') {
      supply = { ref: parsed.ref, value: parsed.value }
      continue
    }

    const handles =
      parsed.pinHandles.length > 0
        ? parsed.pinHandles
        : ['a', 'b'].slice(0, parsed.nets.length)
    const part: LayoutPart = {
      node: {
        id: uniqueId(`n_${parsed.ref}`),
        type: parsed.kind,
        position: { x: 0, y: 0 },
        data: {
          kind: parsed.kind,
          ref: parsed.ref,
          value: parsed.value,
          netName: parsed.netName,
        },
      },
      pins: parsed.nets.map((net, i) => {
        const handle = handles[i] ?? 'a'
        return { handle, net, role: pinRole(parsed.kind, handle) }
      }),
    }
    parts.push(part)
    const terminals = line.split(/\s+/).slice(1)
    bySpiceName.set(name.toUpperCase(), { part, terminals: terminals.join(' ') })
  }

  const labels = options?.onlyDeclaredLabels ? signals.labels : undefined
  if (parts.length === 0 && !supply && !labels?.size) return null

  const folded = foldParallelParts(rawLines, parts, bySpiceName)
  for (const line of rawLines) {
    const marker = /^\*\s*GA_OPEN_BULK\s+(\S+)\s+(\S+)$/i.exec(line)
    if (!marker) continue
    const instance = bySpiceName.get(marker[1].toUpperCase())
    if (instance) omitOpenBulkPins(instance.part, marker[2].toUpperCase())
  }
  const originalNames = new Map<string, string>()
  for (const part of folded) {
    for (const pin of part.pins) {
      const key = spiceNetKey(pin.net)
      if (labels) {
        pin.net = key === '0' || key === 'vdd' ? key.toUpperCase() : originalNames.get(key) ?? pin.net
        originalNames.set(key, pin.net)
        continue
      }
      if (key === '0' || key === 'vdd') continue
      const label = signals.labels.get(key)
      if (label) pin.net = label.name
    }
  }
  const { nodes, edges } = layoutSchematic(folded, supply, labels)
  if (!labels) {
    const hiddenLabels = new Set([...signals.labels.values()]
      .filter((label) => !label.showWaveform)
      .map((label) => spiceNetKey(label.name)))
    for (const node of nodes) {
      const key = waveformLabelKey(node.data)
      if (key && hiddenLabels.has(key)) node.data.showWaveform = false
    }
  }
  const description = extractNetlistDescription(sourceLines)
  return {
    title,
    ...(description !== undefined ? { description } : {}),
    ...(appendix?.appendix ? { spiceAppendix: appendix.appendix } : {}),
    nodes,
    edges,
    analysis: importedAnalysis(analysisLines),
  }
}

function importedAnalysis(lines: string[]): SchematicDocument['analysis'] {
  if (!lines.length) return { type: 'tran', params: '10u 5m' }
  if (lines.length === 1) {
    const command = lines[0].trim()
    if (!command.includes('\n')) {
      const directive = ANALYSIS_CARD.exec(command)?.[1].toLowerCase()
      if (command.toLowerCase() === '.op') return { type: 'op', params: '' }
      if (directive === 'tran' || directive === 'ac') {
        return { type: directive, params: command.slice(directive.length + 1).trim() }
      }
    }
  }
  return { type: 'custom', params: lines.join('\n') }
}

/** ネットリストに補った電源レールを、回路図では未配線に戻す。 */
function omitOpenBulkPins(part: LayoutPart, open: string, isLegacyOpen?: (net: string) => boolean) {
  const openPins = open.split(',')
  const terminals = fixedBulkPins(part.node.data.kind).filter(({ pin }) => openPins.includes(pin))
  part.pins = part.pins.filter(({ handle, net }) => {
    const terminal = terminals.find((bulk) => bulk.handle === handle)
    if (!terminal) return true
    return spiceNetKey(net) !== spiceNetKey(defaultBulkNet(terminal.pin)) && !isLegacyOpen?.(net)
  })
}

function foldParallelParts(
  lines: string[],
  parts: LayoutPart[],
  bySpiceName: Map<string, { part: LayoutPart; terminals: string }>,
): LayoutPart[] {
  const markers = lines.filter((line) => /^\*\s*GA_PARALLEL\s/i.test(line))
  if (!markers.length) return parts

  const netUses = new Map<string, number>()
  for (const { pins } of parts) {
    for (const { net } of pins) {
      const key = net.toUpperCase()
      netUses.set(key, (netUses.get(key) ?? 0) + 1)
    }
  }

  const folded = new Set<LayoutPart>()
  for (const line of markers) {
    const [, open, ...names] = line.slice(1).trim().toUpperCase().split(/\s+/)
    if (names.length < 2 || !isParallelCount(names.length) || new Set(names).size !== names.length) continue
    const first = bySpiceName.get(names[0])
    if (!first || !supportsParallel(first.part.node.data.kind)) continue
    const copies = names.slice(1).flatMap((name) => {
      const copy = bySpiceName.get(name)
      return copy?.terminals === first.terminals ? [copy.part] : []
    })
    if (copies.length !== names.length - 1) continue
    if ([first.part, ...copies].some((part) => folded.has(part) || part.node.data.parallelCount)) continue

    first.part.node.data.parallelCount = names.length
    copies.forEach((part) => folded.add(part))
    omitOpenBulkPins(first.part, open, (net) => {
      const key = net.toUpperCase()
      return !['0', 'VDD', 'VSS'].includes(key) && (netUses.get(key) ?? 0) <= names.length
    })
  }
  return parts.filter((part) => !folded.has(part))
}

function parseGaIoLine(line: string): {
  kind: 'ga_io_in' | 'ga_io_out'
  ref: string
  padIndex: number
  net: string
} | null {
  let s = line.trim()
  if (s.startsWith('*')) s = s.slice(1).trim()
  const parts = s.split(/\s+/)
  if (parts.length < 4 || parts[0].toUpperCase() !== 'GA_IO') return null
  const dir = parts[1].toUpperCase()
  if (dir !== 'IN' && dir !== 'OUT') return null
  const padIndex = parseInt(parts[2], 10)
  if (Number.isNaN(padIndex) || padIndex < 0 || padIndex > 12) return null
  const net = parts[3]
  const kind = dir === 'IN' ? 'ga_io_in' : 'ga_io_out'
  const prefix = dir === 'IN' ? 'IOI' : 'IOO'
  return {
    kind,
    ref: `${prefix}${padIndex}`,
    padIndex,
    net,
  }
}

function parseComponentLine(line: string, probeRef?: string): {
  kind: CircuitNode['data']['kind']
  ref: string
  value: string
  nets: string[]
  pinHandles: string[]
  netName?: string
  position?: { x: number; y: number }
} | null {
  const parts = line.split(/\s+/)
  if (parts.length < 4) return null

  const ref = parts[0]
  const prefix = ref[0].toUpperCase()
  const elementRef = prefix === 'X' ? ref.slice(1) : ref

  if (prefix === 'X') {
    const subckt = parts[parts.length - 1]
    const nets = parts.slice(1, -1)
    const kind = subcktToKind(subckt.toUpperCase())
    if (!kind) return null
    const lib = getLibraryItem(kind)
    return {
      kind,
      ref: elementRef,
      value: lib.defaultValue,
      nets,
      pinHandles: lib.pins.map((p) => p.id),
    }
  }

  if (prefix === 'R') {
    return {
      kind: 'resistor',
      ref,
      value: parts[3],
      nets: [parts[1], parts[2]],
      pinHandles: ['a', 'b'],
    }
  }
  if (prefix === 'C') {
    return {
      kind: 'capacitor',
      ref,
      value: parts[3],
      nets: [parts[1], parts[2]],
      pinHandles: ['a', 'b'],
    }
  }
  if (prefix === 'L') {
    return {
      kind: 'inductor',
      ref,
      value: parts[3],
      nets: [parts[1], parts[2]],
      pinHandles: ['a', 'b'],
    }
  }
  if (prefix === 'V') {
    const na = parts[1]
    const nb = parts[2]
    const rest = parts.slice(3).join(' ')
    const lower = rest.toLowerCase()
    if (probeRef && /^(?:dc )?0$/.test(lower)) {
      return { kind: 'current_probe', ref: probeRef, value: '', nets: [na, nb], pinHandles: ['a', 'b'] }
    }
    if (nb === '0' && na === 'VDD' && lower.startsWith('dc')) {
      const volts = parts[3] === 'dc' ? parts[4] ?? '1.8' : parts[3]
      return {
        kind: 'vdd',
        ref: ref.length > 1 ? ref.slice(1) : 'VDD',
        value: volts,
        nets: [na],
        pinHandles: ['pin'],
      }
    }
    if (lower.startsWith('pulse')) {
      return { kind: 'voltage_pulse', ref, value: rest, nets: [na, nb], pinHandles: ['a', 'b'] }
    }
    if (lower.startsWith('sin')) {
      return { kind: 'voltage_sin', ref, value: rest, nets: [na, nb], pinHandles: ['a', 'b'] }
    }
    if (lower.startsWith('ac')) {
      return { kind: 'voltage_ac', ref, value: rest, nets: [na, nb], pinHandles: ['a', 'b'] }
    }
    if (lower.startsWith('dc')) {
      return {
        kind: 'voltage_dc',
        ref,
        value: parts[3] === 'dc' ? parts[4] ?? '1' : parts[3],
        nets: [na, nb],
        pinHandles: ['a', 'b'],
      }
    }
    return { kind: 'voltage_sin', ref, value: rest, nets: [na, nb], pinHandles: ['a', 'b'] }
  }
  if (prefix === 'I') {
    return {
      kind: 'current_dc',
      ref,
      value: parts.slice(3).join(' '),
      nets: [parts[1], parts[2]],
      pinHandles: ['a', 'b'],
    }
  }
  return null
}

function subcktToKind(subckt: string): CircuitNode['data']['kind'] | null {
  const map: Record<string, CircuitNode['data']['kind']> = {
    INV: 'inv',
    NAND2: 'nand2',
    NOR2: 'nor2',
    NMOS: 'nmos',
    PMOS: 'pmos',
    MOSCAP: 'moscap',
    Z__GABASECELL: 'gabasecell',
  }
  return map[subckt] ?? null
}

export function createNodeFromLibrary(
  kind: CircuitNode['data']['kind'],
  position: { x: number; y: number },
  existingNodes: CircuitNode[],
): CircuitNode {
  const lib = getLibraryItem(kind)
  const id = `n_${crypto.randomUUID().slice(0, 8)}`
  const ref =
    kind === 'ground'
      ? 'GND'
      : kind === 'vdd'
        ? 'VDD'
        : kind === 'net_label'
          ? 'NET'
          : nextRefFromNodes(kind, existingNodes)

  return {
    id,
    type: kind,
    position,
    data: {
      kind,
      ref,
      value: lib.defaultValue,
      netName:
        kind === 'net_label'
          ? nextManualNetName(
              existingNodes.flatMap(({ data }) => [
                data.netName ?? data.value, ...Object.values(data.importedNetNames ?? {}).map(spiceNetKey),
              ]),
            )
          : undefined,
      padIndex:
        kind === 'ga_io_in' || kind === 'ga_io_out' ? 0 : undefined,
    },
  }
}

function nextRefFromNodes(
  kind: CircuitNode['data']['kind'],
  nodes: CircuitNode[],
): string {
  const prefix = getLibraryItem(kind).spicePrefix
  const nums = nodes
    .filter((n) => n.data.ref.startsWith(prefix))
    .map((n) => parseInt(n.data.ref.slice(prefix.length), 10))
    .filter((n) => !Number.isNaN(n))
  return `${prefix}${nums.length > 0 ? Math.max(...nums) + 1 : 1}`
}
