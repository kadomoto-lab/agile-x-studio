import type { SchematicDocument } from './types'
import { netlistToSchematic } from './netlistToSchematic'
import { DEFAULT_NETLIST } from '../samples/circuits'

export const EMPTY_SCHEMATIC: SchematicDocument = {
  title: '',
  analysis: { type: 'tran', params: '10u 5m' },
  nodes: [],
  edges: [],
}

export const DEFAULT_SCHEMATIC = netlistToSchematic(DEFAULT_NETLIST) ?? EMPTY_SCHEMATIC
