import { getLibraryItem } from './library'
import type { ComponentKind } from './types'

// ベースの GA セル総数を、1 シンボルから展開できる個数の上限とする。
export const MAX_PARALLEL_COUNT = 315

export function supportsParallel(kind: ComponentKind): boolean {
  const item = getLibraryItem(kind)
  return item.category === 'passive' || item.spiceSubckt !== undefined
}

export function isParallelCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_PARALLEL_COUNT
}

export function fixedBulkPins(kind: ComponentKind): { handle: string; pin: 'VDD' | 'VSS' }[] {
  switch (kind) {
    case 'nmos': return [{ handle: 'bulk', pin: 'VSS' }]
    case 'pmos': return [{ handle: 'bulk', pin: 'VDD' }]
    case 'moscap': return [{ handle: 'vss', pin: 'VSS' }]
    case 'gabasecell': return [{ handle: 'vdd', pin: 'VDD' }, { handle: 'vss', pin: 'VSS' }]
    default: return []
  }
}

export function defaultBulkNet(pin: 'VDD' | 'VSS'): 'VDD' | '0' {
  return pin === 'VDD' ? 'VDD' : '0'
}
