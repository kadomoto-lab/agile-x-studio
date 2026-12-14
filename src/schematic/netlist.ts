import type {
  CircuitEdge,
  CircuitNode,
  ComponentKind,
  SchematicDocument,
} from './types'
import { getLibraryItem, getPinIds } from './library'
import { schematicTitle } from './file'
import { fixedBulkPins } from './parallel'
import { SPICE_PREAMBLE, spiceInstance } from './spice/gabasecell'
import {
  AUTO_NET_START,
  maxNumericNetIndex,
  nextAutoNetName,
} from './netNames'

type PinRef = string

export const DESCRIPTION_COMMENT = '* Description:'
// eslint-disable-next-line no-control-regex -- Python の splitlines が行境界とみなす制御文字も分割する。
const LINE_BREAK = /\r\n|[\n\r\v\f\u001c-\u001e\u0085\u2028\u2029]/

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
  if (node.data.kind === 'net_label') return node.data.netName?.trim() || null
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
  for (const node of nodes) {
    const name = namedNet(node)
    if (!name) continue
    const key = pinKey(node.id, 'pin')
    const first = pinByName.get(name)
    if (first) uf.union(first, key)
    else pinByName.set(name, key)
  }

  const labelByRoot = new Map<PinRef, string>()
  for (const [name, key] of pinByName) {
    labelByRoot.set(uf.find(key), name)
  }

  const roots = new Set<PinRef>()
  for (const node of nodes) {
    for (const handle of getPinIds(node.data.kind)) {
      roots.add(uf.find(pinKey(node.id, handle)))
    }
  }

  const rootToNet = new Map<PinRef, string>()
  const usedNames = new Set<string>()

  // 接続グループごとにラベル名を確定（別名ラベルが同じグループにある場合は 1 つだけ採用）
  for (const root of roots) {
    if (!labelByRoot.has(root)) continue
    const label = labelByRoot.get(root)!
    if (usedNames.has(label)) continue
    usedNames.add(label)
    rootToNet.set(root, label)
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

function analysisLine(doc: SchematicDocument): string {
  const { type, params } = doc.analysis
  switch (type) {
    case 'tran':
      return `.tran ${params}`
    case 'ac':
      return `.ac ${params}`
    case 'op':
      return '.op'
  }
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

  const parts = components.flatMap((node) => {
    const line = spiceLineForNode(node, pinToNet)
    return line ? [{ node, line }] : []
  })
  const supplies = powerSupplyLines(doc.nodes, pinToNet)
  const reserved = new Set([...parts.map(({ line }) => line), ...supplies]
    .map((line) => line.split(/\s/, 1)[0].toUpperCase()))
  const wired = wiredSchematicPins(doc.edges)
  for (const { node, line } of parts) {
    const count = node.data.parallelCount ?? 1
    if (count === 1) {
      lines.push(line)
      continue
    }
    const baseName = line.split(/\s/, 1)[0]
    const names = [baseName]
    for (let suffix = 2; names.length < count; suffix++) {
      const name = `${baseName}-${suffix}`
      const key = name.toUpperCase()
      if (reserved.has(key)) continue
      reserved.add(key)
      names.push(name)
    }
    const open = fixedBulkPins(node.data.kind)
      .filter(({ handle }) => !wired.has(pinKey(node.id, handle)))
      .map(({ pin }) => pin)
    lines.push(`* GA_PARALLEL ${open.join(',') || '-'} ${names.join(' ')}`)
    lines.push(...names.map((name) => name + line.slice(baseName.length)))
  }

  const ioPads = gaIoPadLines(doc.nodes, pinToNet)
  if (ioPads.length > 0) {
    lines.push('', '* --- chip I/O pads ---', ...ioPads)
  }

  if (supplies.length > 0) {
    lines.push('', '* power supplies', ...supplies)
  }

  lines.push('', analysisLine(doc), '.end', '')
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
  return refs.length > 0 ? `${netlist}\n* GA_WIRED_BULK ${refs.join(' ')}\n` : netlist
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
