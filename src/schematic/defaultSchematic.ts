import type { SchematicDocument } from './types'
import { DEFAULT_NETLIST, DEFAULT_SAMPLE_ID, sampleNetlistToSchematic } from '../samples/circuits'

export const EMPTY_SCHEMATIC: SchematicDocument = {
  title: '',
  analysis: { type: 'tran', params: '10u 5m' },
  nodes: [],
  edges: [],
}

export const DEFAULT_SCHEMATIC = sampleNetlistToSchematic(DEFAULT_SAMPLE_ID, DEFAULT_NETLIST) ?? EMPTY_SCHEMATIC
