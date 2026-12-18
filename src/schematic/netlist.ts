import type {
  CircuitEdge,
  CircuitNode,
  ComponentKind,
  SchematicDocument,
} from './types'
import { getLibraryItem, getPinIds } from './library'
import { schematicTitle } from './file'
import { messages } from '../i18n'
import { netLabelText } from './symbols'
import { CURRENT_PROBE_MARKER, NET_LABEL_MARKER, OPEN_BULK_MARKER, readNetlistSignals, spiceNameKey, spiceNetKey } from './netlistSignals'
import { defaultBulkNet, fixedBulkPins } from './parallel'
import { GA_VDD_NET, SPICE_PREAMBLE, spiceInstance } from './spice/gabasecell'
import {
  AUTO_NET_START,
  maxNumericNetIndex,
  nextAutoNetName,
} from './netNames'

type PinRef = string

export const DESCRIPTION_COMMENT = '* Description:'
// eslint-disable-next-line no-control-regex -- Python の splitlines が行境界とみなす制御文字も分割する。
const LINE_BREAK = /\r\n|[\n\r\v\f\u001c-\u001e\u0085\u2028\u2029]/
const END_LINE = /^[ \t]*\.end(?=[ \t\r\n;]|$)/im
const APPENDIX_START = '*** SPICE appendix'
const APPENDIX_END = '*** End of SPICE appendix'
const ANALYSIS_START = '*** Analysis'
const ANALYSIS_END = '*** End of analysis'
const ANALYSIS_HEADING = /^\*\*\* Analysis(?: \(\.(?:tran|ac|op)\))?$/
export const ANALYSIS_CARD = /^\.(tran|ac|op|dc|noise|tf|pz|sens|disto|pss|meas(?:ure)?)(?=[ \t;]|$)/i

/** `.ends` や `.endc` は本文に残す。 */
export function splitNetlistEnd(netlist: string) {
  const index = netlist.search(END_LINE)
  return index < 0
    ? { body: netlist && !netlist.endsWith('\n') ? netlist + '\n' : netlist, end: '.end\n' }
    : { body: netlist.slice(0, index), end: netlist.slice(index) }
}

function markedSection(lines: string[], opening: string | RegExp, closing: string) {
  const start = typeof opening === 'string'
    ? lines.indexOf(opening, 1)
    : lines.findIndex((line, index) => index > 0 && opening.test(line))
  if (start < 0) return null
  const end = lines.indexOf(closing, start + 1)
  if (end < 0) return null
  return { start, end, text: lines.slice(start + 1, end).join('\n') }
}

export function findAnalysisSection(lines: string[]) {
  return markedSection(lines, ANALYSIS_HEADING, ANALYSIS_END)
}

/** 全文を貼り付けた場合も、追記欄を本文と重複させず別々に保持する。 */
export function extractSpiceAppendix(netlist: string) {
  const { body, end } = splitNetlistEnd(netlist.replace(/\r\n?/g, '\n'))
  const lines = body.split('\n')
  const section = markedSection(lines, APPENDIX_START, APPENDIX_END) ??
    markedSection(lines, '*** User edits', '*** End of user edits')
  if (!section) return null
  const before = lines.slice(0, section.start)
  const after = lines.slice(section.end + 1)
  if (after.length > 1 && after[0] === '') {
    after.shift()
    // 旧形式では .end の直前に追記を置き、開始マーカーの前にも空行を足していた。
    if (after.every((line) => !line.trim()) && before.at(-1) === '') before.pop()
  }
  return { netlist: [...before, ...after].join('\n') + end, appendix: section.text }
}

export function assertValidSpiceAppendix(appendix?: string): void {
  if (appendix && END_LINE.test(appendix.split(LINE_BREAK).join('\n'))) {
    throw new Error(messages.design.spiceAppendixEndError)
  }
}

export function netlistWithSpiceAppendix(netlist: string, appendix?: string): string {
  if (!netlist.trim() && !appendix?.trim()) return netlist
  const { body, end } = splitNetlistEnd(netlist.replace(/\r\n?/g, '\n'))
  const comments: string[] = []
  const remaining = end.split('\n').filter((line) => {
    // 以前の出力ではアプリ内のメタデータが .end の後ろに付くことがあった。
    if (!/^\s*\*\s+GA_(?:LABEL|CURRENT_PROBE|WIRED_BULK)\s/i.test(line)) return true
    comments.push(line)
    return false
  }).join('\n')
  const source = comments.length ? insertBeforeAnalysis(body + remaining, comments) : body + end
  return insertBeforeAnalysis(source, [APPENDIX_START, (appendix ?? '').split(LINE_BREAK).join('\n'), APPENDIX_END])
}

function insertBeforeAnalysis(netlist: string, section: string[]): string {
  const { body, end } = splitNetlistEnd(netlist.replace(/\r\n?/g, '\n'))
  const lines = body.split('\n')
  let depth = 0
  const index = lines.findIndex((line, i) => {
    if (i === 0) return false // タイトル行
    const trimmed = line.trimStart()
    if (/^\.subckt\b/i.test(trimmed)) depth++
    if (/^\.ends\b/i.test(trimmed)) depth = Math.max(0, depth - 1)
    return depth === 0 && (
      ANALYSIS_HEADING.test(trimmed) || ANALYSIS_CARD.test(trimmed) || /^\.control\b/i.test(trimmed)
    )
  })
  if (index >= 0) return [...lines.slice(0, index), ...section, '', ...lines.slice(index)].join('\n') + end
  const prefix = body.trim() ? body : '* Schematic Circuit\n'
  return (prefix.endsWith('\n') ? prefix : prefix + '\n') + '\n' + section.join('\n') + '\n\n' + end
}

class UnionFind {
  private parent = new Map<PinRef, PinRef>()

  find(x: PinRef): PinRef {
    if (!this.parent.has(x)) this.parent.set(x, x)
    let root = x
    while (this.parent.get(root) !== root) {
      root = this.parent.get(root)!
    }
    let cur = x
    while (cur !== root) {
      const next = this.parent.get(cur)!
      this.parent.set(cur, root)
      cur = next
    }
    return root
  }

  union(a: PinRef, b: PinRef): void {
    const ra = this.find(a)
    const rb = this.find(b)
    if (ra !== rb) this.parent.set(rb, ra)
  }
}

function pinKey(nodeId: string, handleId: string): PinRef {
  return `${nodeId}:${handleId}`
}

/** ネット名を与えるノード（ネットラベル / GND / VDD）なら、その名前 */
function namedNet(node: CircuitNode): string | null {
  if (node.data.kind === 'net_label') return netLabelText(node.data).trim() || null
  if (node.data.kind === 'ground') return '0'
  if (node.data.kind === 'vdd') return 'VDD'
  return null
}

function resolveNetNames(
  nodes: CircuitNode[],
  edges: CircuitEdge[],
): Map<PinRef, string> {
  const uf = new UnionFind()

  for (const edge of edges) {
    if (!edge.sourceHandle || !edge.targetHandle) continue
    uf.union(
      pinKey(edge.source, edge.sourceHandle),
      pinKey(edge.target, edge.targetHandle),
    )
  }

  // 同名のネットラベル・GND・VDD 記号は配線が無くても同じネット（xschem と同じ規則）
  const pinByName = new Map<string, PinRef>()
  const declaredNames = new Map<string, { name: string; imported: boolean }>()
  for (const node of nodes) {
    const label = namedNet(node)
    if (!label) continue
    const imported = node.data.kind === 'net_label' ? node.data.importedNetNames?.pin : undefined
    const name = imported ?? label
    const key = pinKey(node.id, 'pin')
    const net = spiceNetKey(name)
    const first = pinByName.get(net)
    if (first) uf.union(first, key)
    else {
      pinByName.set(net, key)
      declaredNames.set(net, { name, imported: imported !== undefined })
    }
  }

  const labelByRoot = new Map<PinRef, { name: string; imported: boolean }>()
  for (const [net, key] of pinByName) {
    const declaration = declaredNames.get(net)!
    const root = uf.find(key)
    const previous = labelByRoot.get(root)
    if (previous !== undefined) throw new Error(messages.design.conflictingLabels(previous.name, declaration.name))
    labelByRoot.set(root, declaration)
  }

  const roots = new Set<PinRef>()
  const rootToNet = new Map<PinRef, string>()
  const usedNames = new Set(declaredNames.keys())
  for (const node of nodes) {
    for (const handle of getPinIds(node.data.kind)) {
      const root = uf.find(pinKey(node.id, handle))
      roots.add(root)
      const name = node.data.importedNetNames?.[handle]
      if (!name || labelByRoot.has(root) || rootToNet.has(root)) continue
      const key = spiceNetKey(name)
      if (usedNames.has(key)) continue
      usedNames.add(key)
      rootToNet.set(root, name)
    }
  }

  let encodedIndex = 1
  for (const [root, { name: label, imported }] of labelByRoot) {
    const key = spiceNetKey(label)
    if (key === '0' || key === 'vdd' || key === 'vss') {
      rootToNet.set(root, key.toUpperCase())
    } else if (imported || (key !== spiceNetKey(GA_VDD_NET) && /^[A-Za-z0-9_][A-Za-z0-9_.[\]-]*$/.test(label))) {
      rootToNet.set(root, label)
    } else {
      let name: string
      do {
        name = 'z__net_' + encodedIndex++
      } while (usedNames.has(name))
      usedNames.add(name)
      rootToNet.set(root, name)
    }
  }

  const autoCursor = {
    value: Math.max(
      AUTO_NET_START,
      maxNumericNetIndex(usedNames) + 1,
    ),
  }

  for (const root of roots) {
    if (rootToNet.has(root)) continue
    rootToNet.set(root, nextAutoNetName(usedNames, autoCursor))
  }

  const pinToNet = new Map<PinRef, string>()
  for (const node of nodes) {
    for (const handle of getPinIds(node.data.kind)) {
      const key = pinKey(node.id, handle)
      const root = uf.find(key)
      pinToNet.set(key, rootToNet.get(root) ?? '0')
    }
  }

  return pinToNet
}

function netOf(
  pinToNet: Map<PinRef, string>,
  nodeId: string,
  handle: string,
): string {
  return pinToNet.get(pinKey(nodeId, handle)) ?? '0'
}

function powerSupplyLines(
  nodes: CircuitNode[],
  pinToNet: Map<PinRef, string>,
): string[] {
  const seen = new Set<string>()
  const lines: string[] = []
  for (const node of nodes) {
    if (node.data.kind !== 'vdd') continue
    const net = netOf(pinToNet, node.id, 'pin')
    if (seen.has(net)) continue
    seen.add(net)
    lines.push(`V${node.data.ref} ${net} 0 dc ${node.data.value}`)
  }
  return lines
}

function spiceLineForNode(
  node: CircuitNode,
  pinToNet: Map<PinRef, string>,
): string | null {
  const { kind, ref, value } = node.data
  if (kind === 'ground' || kind === 'vdd' || kind === 'net_label') return null
  if (kind === 'ga_io_in' || kind === 'ga_io_out') return null

  const lib = getLibraryItem(kind)

  if (lib.spiceSubckt) {
    const nets = lib.pins.map((pin) => netOf(pinToNet, node.id, pin.id))
    return spiceInstance(ref, lib.spiceSubckt, nets)
  }

  const na = netOf(pinToNet, node.id, 'a')
  const nb = netOf(pinToNet, node.id, 'b')

  switch (kind) {
    case 'current_probe':
      return 'V' + ref + ' ' + na + ' ' + nb + ' 0'
    case 'resistor':
    case 'capacitor':
    case 'inductor':
      return `${ref} ${na} ${nb} ${value}`
    case 'voltage_dc':
      return `${ref} ${na} ${nb} dc ${value}`
    case 'voltage_sin':
    case 'voltage_pulse':
      return `${ref} ${na} ${nb} ${value}`
    case 'voltage_ac':
      return `${ref} ${na} ${nb} ${value}`
    case 'current_dc':
      return `${ref} ${na} ${nb} ${value}`
    default:
      return null
  }
}

function labelLines(doc: SchematicDocument, pinToNet?: Map<PinRef, string>): string[] {
  const usedNets = pinToNet && new Set(doc.nodes
    .filter((node) => isSchematicComponent(node) || node.data.kind === 'vdd')
    .flatMap((node) => getPinIds(node.data.kind).map((pin) => spiceNetKey(netOf(pinToNet, node.id, pin)))))
  const labels = new Map<string, { name: string; hidden: boolean }>()
  for (const node of doc.nodes) {
    if (node.data.kind !== 'net_label') continue
    const name = namedNet(node)
    if (!name) continue
    const net = pinToNet ? netOf(pinToNet, node.id, 'pin') : name
    const key = spiceNetKey(net)
    const previous = labels.get(key)
    labels.set(key, { name: previous?.name ?? name, hidden: !!previous?.hidden || node.data.showWaveform === false })
  }
  return Array.from(labels, ([key, { name, hidden }]) => {
    const open = usedNets && !usedNets.has(key) ? ' open' : ''
    return NET_LABEL_MARKER + ' ' + key + ' ' + encodeURIComponent(name) + open + (hidden ? ' off' : '')
  })
}

/** 手書きネットリストの本文を保ったまま、再構築した回路図のラベルを波形選択に使う。 */
export function netlistWithWaveformLabels(netlist: string, doc: SchematicDocument): string {
  if (readNetlistSignals(netlist).labels.size) return netlist
  const labels = labelLines(doc)
  return labels.length ? insertBeforeAnalysis(netlist, labels) : netlist
}

function wiredSchematicPins(edges: CircuitEdge[]): Set<PinRef> {
  const pins = new Set<PinRef>()
  for (const edge of edges) {
    if (!edge.sourceHandle || !edge.targetHandle) continue
    pins.add(pinKey(edge.source, edge.sourceHandle))
    pins.add(pinKey(edge.target, edge.targetHandle))
  }
  return pins
}

function usesGabasecellLibrary(nodes: CircuitNode[]): boolean {
  return nodes.some((n) => getLibraryItem(n.data.kind).spiceSubckt != null)
}

export function analysisCommands({ type, params }: SchematicDocument['analysis']): string {
  switch (type) {
    case 'tran':
      return `.tran ${params}`
    case 'ac':
      return `.ac ${params}`
    case 'op':
      return '.op'
    case 'custom':
      return params.split(LINE_BREAK).join('\n')
  }
}

export function analysisSection(analysis: SchematicDocument['analysis']): string[] {
  const commands = analysisCommands(analysis)
  if (END_LINE.test(commands)) throw new Error(messages.design.analysisEndError)
  return [ANALYSIS_START, commands, ANALYSIS_END]
}

function gaIoPadLines(
  nodes: CircuitNode[],
  pinToNet: Map<PinRef, string>,
): string[] {
  const lines: string[] = []
  for (const node of nodes) {
    if (node.data.kind !== 'ga_io_in' && node.data.kind !== 'ga_io_out') continue
    const net = netOf(pinToNet, node.id, 'pin')
    const idx = node.data.padIndex ?? 0
    const dir = node.data.kind === 'ga_io_in' ? 'IN' : 'OUT'
    lines.push(`* GA_IO ${dir} ${idx} ${net}`)
  }
  return lines
}

function sanitizeSchematicTitle(title: string): string {
  const t = title.split(LINE_BREAK).join(' ').trim().replace(/^\*+\s*/, '')
  if (!t || /^X[A-Za-z0-9_-]*\s/i.test(t) || t.startsWith('.')) {
    return '* Schematic Circuit'
  }
  return `* ${t}`
}

export function schematicToNetlist(doc: SchematicDocument): string {
  const components = doc.nodes.filter(isSchematicComponent)

  if (components.length === 0) {
    throw new Error('No components in schematic')
  }

  const pinToNet = resolveNetNames(doc.nodes, doc.edges)
  const lines: string[] = [sanitizeSchematicTitle(schematicTitle(doc.title.trim()))]
  if (doc.description?.trim()) {
    for (const line of doc.description.split(LINE_BREAK)) {
      lines.push(line ? DESCRIPTION_COMMENT + ' ' + line : DESCRIPTION_COMMENT)
    }
  }
  lines.push('')

  if (usesGabasecellLibrary(doc.nodes)) {
    lines.push(SPICE_PREAMBLE.trim(), '', '* --- schematic instances ---', '')
  }

  const wired = wiredSchematicPins(doc.edges)
  const parts = components.flatMap((node) => {
    const openBulkPins = []
    for (const { handle, pin } of fixedBulkPins(node.data.kind)) {
      const key = pinKey(node.id, handle)
      if (wired.has(key)) continue
      pinToNet.set(key, defaultBulkNet(pin))
      openBulkPins.push(pin)
    }
    const line = spiceLineForNode(node, pinToNet)
    return line ? [{ node, line, openBulkPins }] : []
  })
  const supplies = powerSupplyLines(doc.nodes, pinToNet)
  const instances = [...parts.map(({ line }) => line), ...supplies]
    .map((line) => spiceNameKey(line.split(/\s/, 1)[0]))
  const reserved = new Set(instances)
  const probeNets = new UnionFind()
  const signals = labelLines(doc, pinToNet)
  for (const { node, line, openBulkPins } of parts) {
    if (node.data.kind === 'current_probe') {
      const { ref } = node.data
      const name = 'V' + ref
      if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(ref) ||
          instances.indexOf(spiceNameKey(name)) !== instances.lastIndexOf(spiceNameKey(name))) {
        throw new Error(messages.design.invalidCurrentProbeRef(ref))
      }
      if (['a', 'b'].some((pin) => !wired.has(pinKey(node.id, pin)))) {
        throw new Error(messages.design.openCurrentProbe(ref))
      }
      const [a, b] = ['a', 'b'].map((pin) => spiceNetKey(netOf(pinToNet, node.id, pin)))
      if (probeNets.find(a) === probeNets.find(b)) throw new Error(messages.design.shortedCurrentProbe(ref))
      probeNets.union(a, b)
      signals.push(CURRENT_PROBE_MARKER + ' ' + name + ' ' + encodeURIComponent(ref))
    }
    const count = node.data.parallelCount ?? 1
    const baseName = line.split(/\s/, 1)[0]
    if (count === 1) {
      if (openBulkPins.length) lines.push(`${OPEN_BULK_MARKER} ${baseName} ${openBulkPins.join(',')}`)
      lines.push(line)
      continue
    }
    const names = [baseName]
    for (let suffix = 2; names.length < count; suffix++) {
      const name = `${baseName}-${suffix}`
      const key = spiceNameKey(name)
      if (reserved.has(key)) continue
      reserved.add(key)
      names.push(name)
    }
    lines.push(`* GA_PARALLEL ${openBulkPins.join(',') || '-'} ${names.join(' ')}`)
    lines.push(...names.map((name) => name + line.slice(baseName.length)))
  }

  const ioPads = gaIoPadLines(doc.nodes, pinToNet)
  if (ioPads.length > 0) {
    lines.push('', '* --- chip I/O pads ---', ...ioPads)
  }

  if (supplies.length > 0) {
    lines.push('', '* power supplies', ...supplies)
  }

  if (signals.length) lines.push('', ...signals)

  lines.push('', ...analysisSection(doc.analysis), '.end', '')
  return lines.join('\n')
}

function isSchematicComponent({ data: { kind } }: CircuitNode): boolean {
  return kind !== 'ground' && kind !== 'vdd' && kind !== 'net_label' &&
    kind !== 'ga_io_in' && kind !== 'ga_io_out'
}

export function hasSchematicComponents(doc: SchematicDocument): boolean {
  return doc.nodes.some(isSchematicComponent)
}

/** 回路図で実際に配線したバルク端子を、実行用のネットリストに記録する。 */
export function netlistWithBulkWiring(netlist: string, doc: SchematicDocument): string {
  const wiredPins = wiredSchematicPins(doc.edges)

  const refs: string[] = []
  for (const node of doc.nodes) {
    const { kind, ref } = node.data
    if (!/^\S+$/.test(ref)) continue
    for (const { handle, pin } of fixedBulkPins(kind)) {
      if (wiredPins.has(pinKey(node.id, handle))) refs.push(kind === 'gabasecell' ? `${ref}:${pin}` : ref)
    }
  }
  return refs.length > 0 ? insertBeforeAnalysis(netlist, [`* GA_WIRED_BULK ${refs.join(' ')}`]) : netlist
}

/** True when schematic connectivity/values match the given netlist text. */
export function schematicMatchesNetlist(
  doc: SchematicDocument,
  netlist: string,
): boolean {
  try {
    return schematicToNetlist(doc) === netlist
  } catch {
    return false
  }
}

/** Expand spiceTemplate with ref and resolved nets (for property panel preview). */
export function formatSpiceTemplate(
  kind: ComponentKind,
  ref: string,
  pinToNet: Map<PinRef, string>,
  nodeId: string,
): string | null {
  const lib = getLibraryItem(kind)
  if (!lib.spiceTemplate) return null
  let tpl = lib.spiceTemplate.replace('{ref}', ref)
  for (const pin of lib.pins) {
    tpl = tpl.replace(`{${pin.id}}`, netOf(pinToNet, nodeId, pin.id))
  }
  return tpl
}

export { resolveNetNames, netOf, pinKey }
