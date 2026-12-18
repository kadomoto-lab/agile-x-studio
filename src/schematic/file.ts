import { COMPONENT_LIBRARY } from './library'
import { isSpiceNetToken } from './netNames'
import { isParallelCount, supportsParallel } from './parallel'
import { isSymbolRotation, type CircuitNode, type SchematicDocument } from './types'

const FORMAT = 'agile-x-studio-schematic'
const VERSION = 3
type FileVersion = 1 | 2 | typeof VERSION

export class SchematicFileError extends Error {}

function invalid(): never {
  throw new SchematicFileError('Invalid schematic file')
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
  return value as Record<string, unknown>
}

function string(value: unknown): string {
  if (typeof value !== 'string') invalid()
  return value
}

function id(value: unknown): string {
  const result = string(value)
  if (!result.trim()) invalid()
  return result
}

function coordinate(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) invalid()
  return value
}

/** 保存対象の項目だけを検証・再構築し、ファイル内のReact Flow設定はそのまま取り込まない。 */
function readDocument(value: unknown, version: FileVersion): SchematicDocument {
  const doc = record(value)
  const description = doc.description
  if (description !== undefined && (version === 1 || typeof description !== 'string')) invalid()
  const spiceAppendix = doc.spiceAppendix
  if (spiceAppendix !== undefined && (version < VERSION || typeof spiceAppendix !== 'string')) invalid()
  const analysis = record(doc.analysis)
  if (analysis.type !== 'tran' && analysis.type !== 'ac' && analysis.type !== 'op' &&
    (analysis.type !== 'custom' || version < VERSION)) invalid()
  if (!Array.isArray(doc.nodes) || !Array.isArray(doc.edges)) invalid()

  const byId = new Map<string, CircuitNode>()
  const nodes = doc.nodes.map((value): CircuitNode => {
    const node = record(value)
    const data = record(node.data)
    const position = record(node.position)
    const item = COMPONENT_LIBRARY.find((item) => item.kind === data.kind)
    if (!item || node.type !== item.kind) invalid()
    if (item.kind === 'current_probe' && version < VERSION) invalid()
    const nodeId = id(node.id)
    if (byId.has(nodeId)) invalid()
    if (data.netName !== undefined && typeof data.netName !== 'string') invalid()
    let importedNetNames: CircuitNode['data']['importedNetNames']
    if (data.importedNetNames !== undefined) {
      if (version < VERSION) invalid()
      const entries = Object.entries(record(data.importedNetNames))
      if (entries.some(([handle, net]) => !item.pins.some((pin) => pin.id === handle) || !isSpiceNetToken(net))) invalid()
      importedNetNames = Object.fromEntries(entries as [string, string][])
    }
    const showWaveform = data.showWaveform
    if (showWaveform !== undefined && (version < VERSION || item.kind !== 'net_label' || typeof showWaveform !== 'boolean')) invalid()
    if (data.flip !== undefined && typeof data.flip !== 'boolean') invalid()
    const rotation = data.rotation
    if (rotation !== undefined && (version < VERSION || !isSymbolRotation(rotation))) invalid()
    // 旧形式ではネットラベルの flip だけがシンボルの向きに影響する。
    const flip = version === VERSION || item.kind === 'net_label' ? data.flip : undefined
    const parallelCount = data.parallelCount
    if (parallelCount !== undefined && (
      version === 1 || !supportsParallel(item.kind) || !isParallelCount(parallelCount)
    )) invalid()
    if (data.padIndex !== undefined && (
      typeof data.padIndex !== 'number' || !Number.isInteger(data.padIndex) ||
      data.padIndex < 0 || data.padIndex > 12
    )) invalid()
    const result: CircuitNode = {
      id: nodeId,
      type: item.kind,
      position: { x: coordinate(position.x), y: coordinate(position.y) },
      data: {
        kind: item.kind,
        ref: string(data.ref),
        value: string(data.value),
        ...(parallelCount !== undefined ? { parallelCount } : {}),
        ...(data.netName !== undefined ? { netName: data.netName as string } : {}),
        ...(importedNetNames !== undefined ? { importedNetNames } : {}),
        ...(showWaveform !== undefined ? { showWaveform } : {}),
        ...(flip !== undefined ? { flip: flip as boolean } : {}),
        ...(rotation !== undefined ? { rotation } : {}),
        ...(data.padIndex !== undefined ? { padIndex: data.padIndex as number } : {}),
      },
    }
    byId.set(nodeId, result)
    return result
  })

  const edgeIds = new Set<string>()
  const edges = doc.edges.map((value) => {
    const edge = record(value)
    const edgeId = id(edge.id)
    if (edgeIds.has(edgeId)) invalid()
    edgeIds.add(edgeId)
    const source = id(edge.source)
    const target = id(edge.target)
    const sourceHandle = id(edge.sourceHandle)
    const targetHandle = id(edge.targetHandle)
    for (const [nodeId, handle] of [[source, sourceHandle], [target, targetHandle]]) {
      const node = byId.get(nodeId)
      const item = COMPONENT_LIBRARY.find((item) => item.kind === node?.data.kind)
      if (!item?.pins.some((pin) => pin.id === handle)) invalid()
    }
    return { id: edgeId, type: 'wire', source, target, sourceHandle, targetHandle }
  })

  return {
    title: string(doc.title),
    ...(description !== undefined ? { description } : {}),
    ...(spiceAppendix !== undefined ? { spiceAppendix } : {}),
    analysis: { type: analysis.type, params: string(analysis.params) },
    nodes,
    edges,
  }
}

export function serializeSchematic(doc: SchematicDocument): string {
  const schematic = readDocument(doc, VERSION)
  const needsV3 = schematic.analysis.type === 'custom' || schematic.spiceAppendix !== undefined || schematic.nodes.some(({ data }) =>
    data.kind === 'current_probe' || data.rotation !== undefined || data.showWaveform !== undefined || data.importedNetNames !== undefined ||
    (data.kind !== 'net_label' && data.flip !== undefined))
  const version = needsV3 ? VERSION : 2
  return JSON.stringify({ format: FORMAT, version, schematic }, null, 2)
}

export function parseSchematicFile(text: string): SchematicDocument {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    invalid()
  }
  const file = record(value)
  if (file.format !== FORMAT || (file.version !== 1 && file.version !== 2 && file.version !== VERSION)) invalid()
  return readDocument(file.schematic, file.version)
}

export function schematicTitle(fileName: string): string {
  return fileName.replace(/\.json$/i, '')
}

export function schematicFilename(title: string): string {
  // eslint-disable-next-line no-control-regex -- ファイル名に使えない制御文字を置き換えるため。
  const name = schematicTitle(title.trim()).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().replace(/[. ]+$/, '')
  return `${name.slice(0, 100) || 'schematic'}.json`
}
