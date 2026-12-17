import type { Edge, Node } from '@xyflow/react'

export type ComponentKind =
  | 'resistor'
  | 'capacitor'
  | 'inductor'
  | 'voltage_dc'
  | 'voltage_sin'
  | 'voltage_pulse'
  | 'voltage_ac'
  | 'current_dc'
  | 'current_probe'
  | 'ground'
  | 'vdd'
  | 'net_label'
  | 'ga_io_in'
  | 'ga_io_out'
  | 'inv'
  | 'nand2'
  | 'nor2'
  | 'nmos'
  | 'pmos'
  | 'moscap'
  | 'gabasecell'

export const SYMBOL_ROTATIONS = [0, 90, 180, 270] as const
export type SymbolRotation = (typeof SYMBOL_ROTATIONS)[number]

export function isSymbolRotation(value: unknown): value is SymbolRotation {
  return SYMBOL_ROTATIONS.some((angle) => angle === value)
}

export type CircuitNodeData = {
  kind: ComponentKind
  ref: string
  value: string
  parallelCount?: number
  /** net_label 用 */
  netName?: string
  /** net_label 用。省略時は波形を初期表示する。 */
  showWaveform?: boolean
  /** 取り込んだ SPICE ネット名。接続自体はワイヤとラベルで決まる。 */
  importedNetNames?: Record<string, string>
  /** ga_io_in / ga_io_out 用: 0–12 */
  padIndex?: number
  /** 時計回りの回転角。省略時は 0°。 */
  rotation?: SymbolRotation
  /** 回転前のシンボルを左右反転する。 */
  flip?: boolean
}

export type CircuitNode = Node<CircuitNodeData, ComponentKind>

export type CircuitEdge = Edge

export type AnalysisType = 'tran' | 'ac' | 'op' | 'custom'

export type SchematicDocument = {
  title: string
  description?: string
  spiceAppendix?: string
  nodes: CircuitNode[]
  edges: CircuitEdge[]
  analysis: {
    type: AnalysisType
    params: string
  }
}

/** ピンの並び・表示名。座標と向きは schematic/symbols.ts で定義する。 */
export type PinDef = {
  id: string
  label: string
}

export type LibraryCategory = 'passive' | 'source' | 'digital' | 'other'

export type LibraryItem = {
  kind: ComponentKind
  label: string
  shortLabel: string
  category: LibraryCategory
  defaultValue: string
  description: string
  /** SPICE element prefix (X for subcircuits) */
  spicePrefix: string
  /** Ordered pin list for netlist + schematic handles */
  pins: PinDef[]
  /** Subcircuit name emitted in netlist (digital cells) */
  spiceSubckt?: string
  /** Human-readable SPICE template shown in property panel */
  spiceTemplate?: string
}
