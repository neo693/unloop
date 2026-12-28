import { dirToAngle, isGapAligned, normalizeAngle, oppositeDir } from './math.ts';
import type {
  ClaspEntity,
  ExtractionResult,
  KeyUnlockEvent,
  LevelConfig,
  RingClaspRef,
  RingEntity,
  RodEntity,
} from './types.ts';

export function cloneLevel(config: LevelConfig): LevelConfig {
  return {
    ...config,
    rings: config.rings.map((r) => ({ ...r })),
    clasps: config.clasps.map((c) => ({ ...c })),
    rods: config.rods.map((rod) => ({
      ...rod,
      anchors: rod.anchors.map((a) => ({ ...a })),
    })),
  };
}

export class GameEngine {
  state: LevelConfig;
  private ringMap = new Map<string, RingEntity>();
  private rodMap = new Map<string, RodEntity>();

  constructor(level: LevelConfig) {
    this.state = cloneLevel(level);
    this.rebuildMaps();
  }

  private rebuildMaps(): void {
    this.ringMap.clear();
    for (const r of this.state.rings) this.ringMap.set(r.id, r);
    this.rodMap.clear();
    for (const rod of this.state.rods) this.rodMap.set(rod.id, rod);
  }

  getRing(id: string): RingEntity | undefined {
    return this.ringMap.get(id);
  }

  getRod(id: string): RodEntity | undefined {
    return this.rodMap.get(id);
  }

  getRemainingCount(): number {
    let count = 0;
    for (const r of this.state.rings) if (!r.removed) count++;
    for (const rod of this.state.rods) if (!rod.removed) count++;
    return count;
  }

  isWon(): boolean {
    return this.getRemainingCount() === 0;
  }

  /** 获取某枚环当前仍生效的所有卡扣及方位 */
  getActiveClaspsForRing(ringId: string): RingClaspRef[] {
    const refs: RingClaspRef[] = [];
    for (const c of this.state.clasps) {
      if (c.removed) continue;
      if (c.kind === 'pair') {
        if (c.aId === ringId) {
          refs.push({ clasp: c, dir: c.dirFromA, angle: dirToAngle(c.dirFromA) });
        } else if (c.bId === ringId) {
          const dir = oppositeDir(c.dirFromA);
          refs.push({ clasp: c, dir, angle: dirToAngle(dir) });
        }
      } else if (c.kind === 'attached') {
        if (c.ownerId === ringId) {
          const target = this.ringMap.get(c.targetId);
          if (target && !target.removed) {
            refs.push({
              clasp: c,
              dir: c.dirFromOwner,
              angle: dirToAngle(c.dirFromOwner),
            });
          }
        } else if (c.targetId === ringId) {
          const owner = this.ringMap.get(c.ownerId);
          if (owner && !owner.removed) {
            const dir = oppositeDir(c.dirFromOwner);
            refs.push({ clasp: c, dir, angle: dirToAngle(dir) });
          }
        }
      } else if (c.kind === 'rod' && c.ringId === ringId) {
        refs.push({
          clasp: c,
          dir: c.dirFromRing,
          angle: dirToAngle(c.dirFromRing),
        });
      }
    }
    return refs;
  }

  /**
   * 获取某枚环当前“另一端仍连着未移除玉环/玉杆”的锚定卡扣列表
   * （另一端已空的悬空双头扣本身没有外部固定锚点，不应阻止本环从唯一剩余锚定扣脱出）
   */
  getAnchoredClaspsForRing(ringId: string): RingClaspRef[] {
    return this.getActiveClaspsForRing(ringId).filter((ref) => {
      if (ref.clasp.kind === 'pair') {
        const otherId =
          ref.clasp.aId === ringId ? ref.clasp.bId : ref.clasp.aId;
        const other = this.ringMap.get(otherId);
        return Boolean(other && !other.removed);
      }
      return true;
    });
  }

  /** 判断某枚环是否因自身一体银扣顶住未移除的邻居而无法自由旋转 */
  isBlockedByOwnedClasp(ringId: string): boolean {
    for (const c of this.state.clasps) {
      if (c.removed || c.kind !== 'attached') continue;
      if (c.ownerId === ringId) {
        const target = this.ringMap.get(c.targetId);
        if (target && !target.removed) return true;
      }
    }
    return false;
  }

  canRotateRing(ringId: string): boolean {
    const ring = this.ringMap.get(ringId);
    if (!ring || ring.removed || ring.closed) return false;
    if ((ring.iceHp ?? 0) > 0) return false;
    if (ring.lockedByColor) return false;
    if (this.isBlockedByOwnedClasp(ringId)) return false;
    return true;
  }

  setRingAngle(ringId: string, angle: number): void {
    const ring = this.ringMap.get(ringId);
    if (!ring || !this.canRotateRing(ringId)) return;
    ring.angle = normalizeAngle(angle);
  }

  /**
   * 检查某枚环当前是否满足“单扣对齐脱扣”条件。
   * 返回目标对齐角（如果可以立即脱扣），否则返回 null。
   */
  checkRingExtractable(
    ringId: string,
    toleranceRad = 0.24
  ): { clasp: ClaspEntity | null; targetAngle: number } | null {
    const ring = this.ringMap.get(ringId);
    if (!ring || ring.removed || (ring.iceHp ?? 0) > 0 || ring.lockedByColor) {
      return null;
    }

    const anchored = this.getAnchoredClaspsForRing(ringId);
    if (anchored.length === 0) {
      return { clasp: null, targetAngle: ring.angle };
    }
    if (ring.closed || this.isBlockedByOwnedClasp(ringId)) return null;
    if (
      anchored.length === 1 &&
      (anchored[0].clasp.kind === 'pair' ||
        (anchored[0].clasp.kind === 'attached' &&
          anchored[0].clasp.targetId === ringId))
    ) {
      if (isGapAligned(ring.angle, anchored[0].angle, toleranceRad)) {
        return { clasp: anchored[0].clasp, targetAngle: anchored[0].angle };
      }
    }
    return null;
  }

  /**
   * 检查某枚环的缺口当前是否对准了一枚“另一端已空”的双头悬空扣，
   * 若对准，则立刻甩掉该悬空双头扣（即使该环身上还有其他卡扣！还原 reffer.MP4）。
   */
  tryDetachLoosePairClasps(
    ringId: string,
    toleranceRad = 0.24
  ): { detachedClaspIds: string[]; cascadeResult: ExtractionResult | null } {
    const ring = this.ringMap.get(ringId);
    if (
      !ring ||
      ring.removed ||
      ring.closed ||
      (ring.iceHp ?? 0) > 0 ||
      ring.lockedByColor
    ) {
      return { detachedClaspIds: [], cascadeResult: null };
    }

    const detachedClaspIds: string[] = [];
    for (const c of this.state.clasps) {
      if (c.removed || c.kind !== 'pair') continue;
      let dir: 'right' | 'down' | 'left' | 'up' | null = null;
      let otherId: string | null = null;
      if (c.aId === ringId) {
        dir = c.dirFromA;
        otherId = c.bId;
      } else if (c.bId === ringId) {
        dir = oppositeDir(c.dirFromA);
        otherId = c.aId;
      }
      if (!dir || !otherId) continue;

      const other = this.ringMap.get(otherId);
      if (other && !other.removed) continue; // 另一端还连着环，不能单独甩掉

      if (isGapAligned(ring.angle, dirToAngle(dir), toleranceRad)) {
        c.removed = true;
        detachedClaspIds.push(c.id);
      }
    }

    if (detachedClaspIds.length === 0) {
      return { detachedClaspIds, cascadeResult: null };
    }

    // 甩掉悬空双头扣后，如果该环已无任何卡扣且无自身一体扣阻塞，触发自由弹出
    const active = this.getAnchoredClaspsForRing(ringId);
    if (active.length === 0) {
      const extractedRingIds: string[] = [];
      const removedClaspIds: string[] = [];
      const unlockedEvents: KeyUnlockEvent[] = [];
      this.collectCascadeFreeRings(extractedRingIds, removedClaspIds, unlockedEvents);
      if (extractedRingIds.length > 0) {
        return {
          detachedClaspIds,
          cascadeResult: {
            extractedRingIds,
            removedClaspIds,
            meltedRingIds: [],
            unlockedEvents,
            won: this.isWon(),
          },
        };
      }
    }

    return { detachedClaspIds, cascadeResult: null };
  }

  /**
   * 尝试脱扣指定玉环（含冰层融化与 0-卡扣连锁自动弹出）
   */
  tryExtractRing(ringId: string, toleranceRad = 0.24): ExtractionResult | null {
    const check = this.checkRingExtractable(ringId, toleranceRad);
    if (!check) return null;

    const ring = this.ringMap.get(ringId)!;
    ring.angle = check.targetAngle;
    return this.executeRingRemoval(ringId);
  }

  /** 道具：只消除选中的单个玉环（不连锁移除其他玉环） */
  forceRemoveRing(ringId: string): ExtractionResult | null {
    const ring = this.ringMap.get(ringId);
    if (!ring || ring.removed) return null;
    return this.executeRingRemoval(ringId, false);
  }

  private executeRingRemoval(
    ringId: string,
    allowCascade = true
  ): ExtractionResult {
    const ring = this.ringMap.get(ringId)!;
    ring.removed = true;
    ring.iceHp = 0;
    ring.lockedByColor = undefined;

    const extractedRingIds: string[] = [ringId];
    const removedClaspIds: string[] = [];
    const unlockedEvents: KeyUnlockEvent[] = [];

    // 若该环携带钥匙，自动解开场上所有同色锁
    this.triggerKeyUnlock(ring, unlockedEvents);

    for (const c of this.state.clasps) {
      if (c.removed) continue;
      if (c.kind === 'pair' && (c.aId === ringId || c.bId === ringId)) {
        const otherId = c.aId === ringId ? c.bId : c.aId;
        const other = this.ringMap.get(otherId);
        // 若另一端已移除、或是实心红环、或是自身焊有单头一体扣的环（避免单头扣旋转时与悬空双头扣视觉重叠穿模），
        // 或是道具强制消除，则直接消散该双头扣；否则留在普通光环上等待玩家转缺口甩掉。
        const otherOwnsAttached =
          other !== undefined &&
          this.state.clasps.some(
            (cl) => !cl.removed && cl.kind === 'attached' && cl.ownerId === other.id
          );
        if (
          !allowCascade ||
          !other ||
          other.removed ||
          other.closed ||
          otherOwnsAttached
        ) {
          c.removed = true;
          removedClaspIds.push(c.id);
        }
      } else if (c.kind === 'attached' && c.ownerId === ringId) {
        // 单头一体扣焊死在 ownerId 身上：只有 ownerId 自己飞走时才随环一起带走；
        // targetId 先移走时，单头扣继续留在 ownerId 身上随其旋转！
        c.removed = true;
        removedClaspIds.push(c.id);
      } else if (c.kind === 'rod' && c.ringId === ringId) {
        c.removed = true;
        removedClaspIds.push(c.id);
      }
    }

    const meltedRingIds = this.decrementIce();
    if (allowCascade) {
      this.collectCascadeFreeRings(extractedRingIds, removedClaspIds, unlockedEvents);
    }

    return {
      extractedRingIds,
      removedClaspIds,
      meltedRingIds,
      unlockedEvents,
      won: this.isWon(),
    };
  }

  private triggerKeyUnlock(
    ring: RingEntity,
    unlockedEvents: KeyUnlockEvent[]
  ): void {
    if (!ring.keyColor) return;
    const color = ring.keyColor;
    const toRingIds: string[] = [];
    for (const target of this.state.rings) {
      if (!target.removed && target.lockedByColor === color) {
        target.lockedByColor = undefined;
        toRingIds.push(target.id);
      }
    }
    if (toRingIds.length > 0) {
      unlockedEvents.push({ color, fromRingId: ring.id, toRingIds });
    }
  }

  /** 判断异形玉杆是否已满足拉出条件（所有未移除锚点环缺口均已对准玉杆入口） */
  canPullRod(rodId: string, toleranceRad = 0.34): {
    ok: boolean;
    blockingRingIds: string[];
  } {
    const rod = this.rodMap.get(rodId);
    if (!rod || rod.removed) return { ok: false, blockingRingIds: [] };

    const blockingRingIds: string[] = [];
    for (const anchor of rod.anchors) {
      const ring = this.ringMap.get(anchor.ringId);
      if (!ring || ring.removed) continue;
      if (ring.closed || (ring.iceHp ?? 0) > 0 || ring.lockedByColor) {
        blockingRingIds.push(ring.id);
        continue;
      }
      const neededAngle = dirToAngle(anchor.dir);
      if (!isGapAligned(ring.angle, neededAngle, toleranceRad)) {
        blockingRingIds.push(ring.id);
      }
    }
    return { ok: blockingRingIds.length === 0, blockingRingIds };
  }

  /** 拉出（或道具强制消除）异形玉杆 */
  pullRod(rodId: string, force = false): ExtractionResult | null {
    const rod = this.rodMap.get(rodId);
    if (!rod || rod.removed) return null;
    if (!force && !this.canPullRod(rodId).ok) return null;

    rod.removed = true;
    const extractedRingIds: string[] = [];
    const removedClaspIds: string[] = [];
    const unlockedEvents: KeyUnlockEvent[] = [];

    for (const c of this.state.clasps) {
      if (!c.removed && c.kind === 'rod' && c.rodId === rodId) {
        c.removed = true;
        removedClaspIds.push(c.id);
      }
    }

    const meltedRingIds = this.decrementIce();
    if (!force) {
      this.collectCascadeFreeRings(extractedRingIds, removedClaspIds, unlockedEvents);
    }

    return {
      extractedRingIds,
      removedClaspIds,
      meltedRingIds,
      unlockedEvents,
      won: this.isWon(),
    };
  }

  private decrementIce(): string[] {
    const melted: string[] = [];
    for (const r of this.state.rings) {
      if (!r.removed && (r.iceHp ?? 0) > 0) {
        r.iceHp = Math.max(0, (r.iceHp ?? 0) - 1);
        melted.push(r.id);
      }
    }
    return melted;
  }

  /** 连锁收集所有“冰已融、无锁且 0 锚定卡扣”的自由环 */
  private collectCascadeFreeRings(
    extractedRingIds: string[],
    removedClaspIds: string[],
    unlockedEvents: KeyUnlockEvent[]
  ): void {
    let changed = true;
    while (changed) {
      changed = false;
      for (const r of this.state.rings) {
        if (r.removed || (r.iceHp ?? 0) > 0 || r.lockedByColor) continue;
        const anchored = this.getAnchoredClaspsForRing(r.id);
        if (anchored.length === 0) {
          r.removed = true;
          extractedRingIds.push(r.id);
          this.triggerKeyUnlock(r, unlockedEvents);
          // 同时清理挂在该环上的所有残余悬空双头扣或自身一体扣
          for (const c of this.state.clasps) {
            if (c.removed) continue;
            if (
              (c.kind === 'pair' && (c.aId === r.id || c.bId === r.id)) ||
              (c.kind === 'attached' && c.ownerId === r.id)
            ) {
              c.removed = true;
              removedClaspIds.push(c.id);
            }
          }
          // 自由环弹出也算一次破冰推进
          this.decrementIce();
          changed = true;
        }
      }
      // 清理两侧环都已移除的孤立双头扣
      for (const c of this.state.clasps) {
        if (c.removed) continue;
        if (
          c.kind === 'pair' &&
          this.ringMap.get(c.aId)?.removed &&
          this.ringMap.get(c.bId)?.removed
        ) {
          c.removed = true;
          removedClaspIds.push(c.id);
        }
      }
    }
  }
}
