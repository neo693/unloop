import {
  canRotateGapWithoutCollision,
  dirToAngle,
  isGapAligned,
  oppositeDir,
} from './math.ts';
import type { Dir, HintAction, LevelConfig } from './types.ts';

type Move =
  | { kind: 'ring'; idx: number; dir: Dir }
  | { kind: 'rod'; idx: number };

export interface SolveResult {
  solvable: boolean;
  moves: Move[];
  exploredStates: number;
}

/**
 * 拓扑 BFS/贪心加速解算器：
 * 状态键为 (已移除环 bitmask, 已移除玉杆 bitmask)。
 * 冰层耐久与总移除数线性相关，因此完全由状态键决定。
 */
export function solveLevel(
  level: LevelConfig,
  maxStates = 60000
): SolveResult {
  const nRings = level.rings.length;
  const nRods = level.rods.length;

  const ringIdxMap = new Map<string, number>();
  level.rings.forEach((r, i) => ringIdxMap.set(r.id, i));
  const rodIdxMap = new Map<string, number>();
  level.rods.forEach((rod, i) => rodIdxMap.set(rod.id, i));

  // 预计算每枚环的初始卡扣列表
  type ClaspLink =
    | { kind: 'pair'; otherIdx: number; dir: Dir }
    | { kind: 'attached-owner'; targetIdx: number; dir: Dir }
    | { kind: 'attached-target'; ownerIdx: number; dir: Dir }
    | { kind: 'rod'; rodIdx: number; dir: Dir };

  const ringLinks: ClaspLink[][] = Array.from({ length: nRings }, () => []);
  for (const c of level.clasps) {
    if (c.removed) continue;
    if (c.kind === 'pair') {
      const a = ringIdxMap.get(c.aId);
      const b = ringIdxMap.get(c.bId);
      if (a === undefined || b === undefined) continue;
      ringLinks[a].push({ kind: 'pair', otherIdx: b, dir: c.dirFromA });
      ringLinks[b].push({
        kind: 'pair',
        otherIdx: a,
        dir: oppositeDir(c.dirFromA),
      });
    } else if (c.kind === 'attached') {
      const o = ringIdxMap.get(c.ownerId);
      const t = ringIdxMap.get(c.targetId);
      if (o === undefined || t === undefined) continue;
      ringLinks[o].push({
        kind: 'attached-owner',
        targetIdx: t,
        dir: c.dirFromOwner,
      });
      ringLinks[t].push({
        kind: 'attached-target',
        ownerIdx: o,
        dir: oppositeDir(c.dirFromOwner),
      });
    } else {
      const rIdx = ringIdxMap.get(c.ringId);
      const rodIdx = rodIdxMap.get(c.rodId);
      if (rIdx === undefined || rodIdx === undefined) continue;
      ringLinks[rIdx].push({ kind: 'rod', rodIdx, dir: c.dirFromRing });
    }
  }

  const rodAnchors: number[][] = level.rods.map((rod) =>
    rod.anchors
      .map((a) => ringIdxMap.get(a.ringId))
      .filter((x): x is number => x !== undefined)
  );

  const initialIce = level.rings.map((r) => r.iceHp ?? 0);
  const isClosed = level.rings.map((r) => Boolean(r.closed));
  const lockedByColor = level.rings.map((r) => r.lockedByColor ?? null);
  // 每种颜色的钥匙环索引列表（同色任意钥匙环移走即可开锁）
  const keyRingIndicesByColor = new Map<string, number[]>();
  level.rings.forEach((r, i) => {
    if (r.keyColor) {
      const list = keyRingIndicesByColor.get(r.keyColor) ?? [];
      list.push(i);
      keyRingIndicesByColor.set(r.keyColor, list);
    }
  });

  function isLocked(ringIdx: number, ringMask: bigint): boolean {
    const color = lockedByColor[ringIdx];
    if (!color) return false;
    const keyIndices = keyRingIndicesByColor.get(color);
    if (!keyIndices || keyIndices.length === 0) return false;
    return !keyIndices.some((ki) => (ringMask & (1n << BigInt(ki))) !== 0n);
  }

  let startRingMask = 0n;
  level.rings.forEach((r, i) => {
    if (r.removed) startRingMask |= 1n << BigInt(i);
  });
  let startRodMask = 0n;
  level.rods.forEach((rod, i) => {
    if (rod.removed) startRodMask |= 1n << BigInt(i);
  });

  const allRingsMask = (1n << BigInt(nRings)) - 1n;
  const allRodsMask = (1n << BigInt(nRods)) - 1n;

  function popcountBigInt(v: bigint): number {
    let c = 0;
    let x = v;
    while (x > 0n) {
      x &= x - 1n;
      c++;
    }
    return c;
  }

  const initialRemovedCount =
    popcountBigInt(startRingMask) + popcountBigInt(startRodMask);

  function remainingIce(ringIdx: number, ringMask: bigint, rodMask: bigint): number {
    const removedNow =
      popcountBigInt(ringMask) + popcountBigInt(rodMask) - initialRemovedCount;
    return Math.max(0, initialIce[ringIdx] - removedNow);
  }

  function settleAutoClear(
    ringMask: bigint,
    rodMask: bigint
  ): { ringMask: bigint; rodMask: bigint } {
    let rMask = ringMask;
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < nRings; i++) {
        const bit = 1n << BigInt(i);
        if ((rMask & bit) !== 0n) continue;
        if (remainingIce(i, rMask, rodMask) > 0 || isLocked(i, rMask)) continue;

        let activeCount = 0;
        for (const link of ringLinks[i]) {
          if (link.kind === 'pair') {
            if ((rMask & (1n << BigInt(link.otherIdx))) === 0n) activeCount++;
          } else if (link.kind === 'attached-owner') {
            if ((rMask & (1n << BigInt(link.targetIdx))) === 0n) activeCount++;
          } else if (link.kind === 'attached-target') {
            if ((rMask & (1n << BigInt(link.ownerIdx))) === 0n) activeCount++;
          } else {
            if ((rodMask & (1n << BigInt(link.rodIdx))) === 0n) activeCount++;
          }
        }
        if (activeCount === 0) {
          rMask |= bit;
          changed = true;
        }
      }
    }
    return { ringMask: rMask, rodMask };
  }

  const settledStart = settleAutoClear(startRingMask, startRodMask);
  if (
    settledStart.ringMask === allRingsMask &&
    settledStart.rodMask === allRodsMask
  ) {
    return { solvable: true, moves: [], exploredStates: 1 };
  }

  interface Node {
    ringMask: bigint;
    rodMask: bigint;
    parent: number;
    move: Move | null;
  }

  const nodes: Node[] = [
    {
      ringMask: settledStart.ringMask,
      rodMask: settledStart.rodMask,
      parent: -1,
      move: null,
    },
  ];
  const visited = new Set<string>([
    `${settledStart.ringMask.toString(16)}_${settledStart.rodMask.toString(16)}`,
  ]);

  let head = 0;
  // 对于大盘面（>16 环），优先展开已移除数量更多的状态（DFS/Best-First 混合）能秒出解
  const useBestFirst = nRings + nRods > 14;
  const openStack: number[] = [0];

  while ((useBestFirst ? openStack.length > 0 : head < nodes.length) && nodes.length < maxStates) {
    const curIdx = useBestFirst ? openStack.pop()! : head++;
    const cur = nodes[curIdx];

    // 1. 尝试拉出玉杆
    for (let j = 0; j < nRods; j++) {
      const rodBit = 1n << BigInt(j);
      if ((cur.rodMask & rodBit) !== 0n) continue;

      let canPull = true;
      for (const rIdx of rodAnchors[j]) {
        if ((cur.ringMask & (1n << BigInt(rIdx))) !== 0n) continue;
        if (
          isClosed[rIdx] ||
          remainingIce(rIdx, cur.ringMask, cur.rodMask) > 0 ||
          isLocked(rIdx, cur.ringMask)
        ) {
          canPull = false;
          break;
        }
        // 若锚点环被自身一体银扣锁住，且缺口未对准玉杆，则暂时不能旋转对齐
        const anchor = level.rods[j].anchors.find(
          (a) => ringIdxMap.get(a.ringId) === rIdx
        );
        const alreadyAligned =
          anchor &&
          isGapAligned(level.rings[rIdx].angle, dirToAngle(anchor.dir), 0.34);
        if (!alreadyAligned) {
          const blockedByOwn = ringLinks[rIdx].some(
            (l) =>
              l.kind === 'attached-owner' &&
              (cur.ringMask & (1n << BigInt(l.targetIdx))) === 0n
          );
          if (blockedByOwn) {
            canPull = false;
            break;
          }
        }
      }
      if (!canPull) continue;

      const next = settleAutoClear(cur.ringMask, cur.rodMask | rodBit);
      const key = `${next.ringMask.toString(16)}_${next.rodMask.toString(16)}`;
      if (visited.has(key)) continue;
      visited.add(key);

      const newIdx = nodes.length;
      nodes.push({
        ringMask: next.ringMask,
        rodMask: next.rodMask,
        parent: curIdx,
        move: { kind: 'rod', idx: j },
      });
      if (next.ringMask === allRingsMask && next.rodMask === allRodsMask) {
        return {
          solvable: true,
          moves: reconstruct(nodes, newIdx),
          exploredStates: nodes.length,
        };
      }
      if (useBestFirst) openStack.push(newIdx);
    }

    // 2. 尝试单扣脱扣玉环
    for (let i = 0; i < nRings; i++) {
      const bit = 1n << BigInt(i);
      if ((cur.ringMask & bit) !== 0n) continue;
      if (
        isClosed[i] ||
        remainingIce(i, cur.ringMask, cur.rodMask) > 0 ||
        isLocked(i, cur.ringMask)
      ) {
        continue;
      }

      let activeCount = 0;
      let singleExtractDir: Dir | null = null;
      let blockedByOwn = false;
      for (const link of ringLinks[i]) {
        if (link.kind === 'pair') {
          if ((cur.ringMask & (1n << BigInt(link.otherIdx))) === 0n) {
            activeCount++;
            singleExtractDir = link.dir;
          }
        } else if (link.kind === 'attached-owner') {
          if ((cur.ringMask & (1n << BigInt(link.targetIdx))) === 0n) {
            activeCount++;
            blockedByOwn = true;
            singleExtractDir = null;
          }
        } else if (link.kind === 'attached-target') {
          if ((cur.ringMask & (1n << BigInt(link.ownerIdx))) === 0n) {
            activeCount++;
            singleExtractDir = link.dir;
          }
        } else {
          if ((cur.rodMask & (1n << BigInt(link.rodIdx))) === 0n) {
            activeCount++;
            singleExtractDir = null;
          }
        }
      }

      if (!blockedByOwn && activeCount === 1 && singleExtractDir !== null) {
        // 物理旋转可达性校验：若该环焊有 2~3 个一体单头扣，确认转到目标缺口角途中不会撞到外部卡扣
        const ownedAngles = ringLinks[i]
          .filter((l) => l.kind === 'attached-owner')
          .map((l) => dirToAngle(l.dir));
        const targetAngle = dirToAngle(singleExtractDir);
        if (
          ownedAngles.length > 0 &&
          !canRotateGapWithoutCollision(
            level.rings[i].angle,
            targetAngle,
            ownedAngles,
            [targetAngle]
          )
        ) {
          continue;
        }

        const next = settleAutoClear(cur.ringMask | bit, cur.rodMask);
        const key = `${next.ringMask.toString(16)}_${next.rodMask.toString(16)}`;
        if (visited.has(key)) continue;
        visited.add(key);

        const newIdx = nodes.length;
        nodes.push({
          ringMask: next.ringMask,
          rodMask: next.rodMask,
          parent: curIdx,
          move: { kind: 'ring', idx: i, dir: singleExtractDir },
        });
        if (next.ringMask === allRingsMask && next.rodMask === allRodsMask) {
          return {
            solvable: true,
            moves: reconstruct(nodes, newIdx),
            exploredStates: nodes.length,
          };
        }
        if (useBestFirst) openStack.push(newIdx);
      }
    }
  }

  return { solvable: false, moves: [], exploredStates: nodes.length };
}

function reconstruct(
  nodes: { parent: number; move: Move | null }[],
  endIdx: number
): Move[] {
  const path: Move[] = [];
  let idx = endIdx;
  while (idx >= 0) {
    const m = nodes[idx].move;
    if (m) path.push(m);
    idx = nodes[idx].parent;
  }
  path.reverse();
  return path;
}

/** 根据当前实时盘面生成下一步可视化提示 */
export function getNextHint(level: LevelConfig): HintAction | null {
  const result = solveLevel(level);
  if (!result.solvable || result.moves.length === 0) return null;

  const first = result.moves[0];
  if (first.kind === 'ring') {
    const ring = level.rings[first.idx];
    return {
      type: 'rotate-ring',
      ringId: ring.id,
      targetDir: first.dir,
      targetAngle: dirToAngle(first.dir),
      reason: 'extract',
    };
  }

  const rod = level.rods[first.idx];
  // 若玉杆有尚未对准缺口的锚点环，先提示旋转那枚环
  for (const anchor of rod.anchors) {
    const ring = level.rings.find((r) => r.id === anchor.ringId);
    if (!ring || ring.removed) continue;
    const targetAngle = dirToAngle(anchor.dir);
    if (!isGapAligned(ring.angle, targetAngle, 0.3)) {
      return {
        type: 'rotate-ring',
        ringId: ring.id,
        targetDir: anchor.dir,
        targetAngle,
        reason: 'align-rod',
        rodId: rod.id,
      };
    }
  }

  return {
    type: 'pull-rod',
    rodId: rod.id,
    exitDir: rod.exitDir,
  };
}
