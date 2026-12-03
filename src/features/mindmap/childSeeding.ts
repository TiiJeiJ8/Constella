import type { MindmapPoint } from './circularLayout'

export interface MindmapParentSeed extends MindmapPoint {
  level: number
}

/**
 * Seed each new child on a distinct point around its parent. The force engine
 * then moves the branch into its natural spacing instead of starting every
 * child from the same overlapping coordinate.
 */
export function getMindmapChildSeed(parent: MindmapParentSeed, siblingIndex: number): MindmapPoint {
  const index = Math.max(0, Math.floor(siblingIndex))
  const ring = Math.floor(index / 8)
  const slot = index % 8
  const angle = -Math.PI / 2 + slot * (Math.PI * 2 / 8)
  const parentLinkLength = parent.level <= 0 ? 176 : parent.level === 1 ? 132 : 104
  const radius = parentLinkLength + ring * 40

  return {
    x: parent.x + Math.cos(angle) * radius,
    y: parent.y + Math.sin(angle) * radius,
  }
}
