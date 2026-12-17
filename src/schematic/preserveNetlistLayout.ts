import { pinKey, resolveNetNames } from './netlist'
import { spiceNameKey, spiceNetKey, waveformLabelKey } from './netlistSignals'
import { getPinIds } from './library'
import { GRID, symbolGeom } from './symbols'
import type { CircuitNode, SchematicDocument } from './types'

function blockKey(node: CircuitNode): string {
  const { kind, ref, padIndex } = node.data
  const name = kind === 'net_label' ? waveformLabelKey(node.data) :
    kind === 'ga_io_in' || kind === 'ga_io_out' ? padIndex ?? 0 : spiceNameKey(ref)
  return `${kind}:${name ?? ''}`
}

function uniqueBlocks(nodes: CircuitNode[]): Map<string, CircuitNode | null> {
  const blocks = new Map<string, CircuitNode | null>()
  for (const node of nodes) {
    const key = blockKey(node)
    blocks.set(key, blocks.has(key) ? null : node)
  }
  return blocks
}

function bounds(node: CircuitNode) {
  const { x, y } = node.position
  const { width, height } = symbolGeom(node.data)
  return { x, y, right: x + width, bottom: y + height }
}

function placeNewBlock(node: CircuitNode, occupied: ReturnType<typeof bounds>[]): CircuitNode {
  const box = bounds(node)
  const intersects = occupied.some((other) => box.x < other.right + GRID && other.x < box.right + GRID &&
    box.y < other.bottom + GRID && other.y < box.bottom + GRID)
  if (!intersects) return node
  const bottom = occupied.reduce((max, other) => Math.max(max, other.bottom), box.y)
  return { ...node, position: { x: box.x, y: Math.ceil(bottom / GRID) * GRID + 2 * GRID } }
}

function samePinNets(current: SchematicDocument, incoming: SchematicDocument, ids: Map<string, string>): boolean {
  if (current.nodes.length !== incoming.nodes.length || ids.size !== incoming.nodes.length) return false
  try {
    const oldNets = resolveNetNames(current.nodes, current.edges)
    const newNets = resolveNetNames(incoming.nodes, incoming.edges)
    return incoming.nodes.every((node) => getPinIds(node.data.kind).every((handle) => {
      const before = oldNets.get(pinKey(ids.get(node.id)!, handle))
      const after = newNets.get(pinKey(node.id, handle))
      return before !== undefined && after !== undefined && spiceNetKey(before) === spiceNetKey(after)
    }))
  } catch {
    return false
  }
}

/** ネットリスト編集中に再構築した図へ、同じブロックの配置と向きを引き継ぐ。 */
export function preserveNetlistLayout(
  incoming: SchematicDocument,
  current: SchematicDocument,
  editStart: SchematicDocument = current,
): SchematicDocument {
  const currentBlocks = uniqueBlocks(current.nodes)
  const startingBlocks = editStart === current ? currentBlocks : uniqueBlocks(editStart.nodes)
  const incomingBlocks = uniqueBlocks(incoming.nodes)
  const kept = new Map<string, CircuitNode>()
  const ids = new Map<string, string>()
  const usedIds = new Set<string>()
  const occupied: ReturnType<typeof bounds>[] = []

  for (const node of incoming.nodes) {
    const key = blockKey(node)
    if (!incomingBlocks.get(key)) continue
    const previous = currentBlocks.get(key) ?? startingBlocks.get(key)
    if (!previous || usedIds.has(previous.id)) continue
    const placed = {
      ...node,
      id: previous.id,
      position: previous.position,
      data: { ...node.data, rotation: previous.data.rotation, flip: previous.data.flip },
    }
    kept.set(node.id, placed)
    ids.set(node.id, placed.id)
    usedIds.add(placed.id)
    occupied.push(bounds(placed))
  }

  if (!kept.size) return incoming
  const keepWires = samePinNets(current, incoming, ids)
  const nodes = incoming.nodes.map((node) => {
    const placed = kept.get(node.id)
    if (placed) return placed
    let id = node.id
    for (let suffix = 2; usedIds.has(id); suffix++) id = `${node.id}_${suffix}`
    usedIds.add(id)
    ids.set(node.id, id)
    const added = placeNewBlock({ ...node, id }, occupied)
    occupied.push(bounds(added))
    return added
  })
  const edges = keepWires ? current.edges : incoming.edges.map((edge) => ({
    ...edge,
    source: ids.get(edge.source) ?? edge.source,
    target: ids.get(edge.target) ?? edge.target,
  }))
  return { ...incoming, nodes, edges }
}
