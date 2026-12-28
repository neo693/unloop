import {
  angularDiff,
  canRotateGapWithoutCollision,
  dirToAngle,
  oppositeDir,
} from '../core/math.ts';
import type {
  ClaspEntity,
  Dir,
  JadeColor,
  LevelConfig,
  RingEntity,
  RodEntity,
} from '../core/types.ts';

const RING_COLORS: JadeColor[] = [
  'emerald',
  'teal',
  'lime',
  'pink',
  'purple',
  'blue',
];

const ALL_DIRS: Dir[] = ['right', 'down', 'left', 'up'];
const CANDIDATE_ANGLES_DEG = [0, 45, 90, 135, 180, -135, -90, -45];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function deg(d: number): number {
  return (d * Math.PI) / 180;
}

function ringId(r: number, c: number): string {
  return `r_${r}_${c}`;
}

function dirDelta(dir: Dir): [number, number] {
  switch (dir) {
    case 'right':
      return [0, 1];
    case 'left':
      return [0, -1];
    case 'down':
      return [1, 0];
    case 'up':
      return [-1, 0];
  }
}

interface TierSpec {
  rows: number;
  cols: number;
  minRings: number;
  maxRings: number;
  redCount: number;
  iceCount: number;
  maxIceHp: number;
  attachedRatio: number; // 单头一体扣占比（越高依赖越烧脑）
  rodTarget: number; // 右侧异形玉杆数量
  timeLimitSec: number;
  deepChainBias: number; // 越大越倾向生成深链式依赖树
}

function getTierSpec(levelNum: number): TierSpec {
  if (levelNum <= 10) {
    // Tier 2 (5~10关): 4x4 ~ 4x5, 12~16 环
    const t = (levelNum - 5) / 5;
    return {
      rows: levelNum <= 7 ? 4 : 5,
      cols: 4,
      minRings: Math.round(12 + t * 4),
      maxRings: Math.round(14 + t * 3),
      redCount: levelNum <= 7 ? 1 : 2,
      iceCount: levelNum <= 6 ? 1 : 2,
      maxIceHp: 2 + Math.floor(t * 2),
      attachedRatio: 0.45 + t * 0.15,
      rodTarget: levelNum % 2 === 0 ? 2 : 1,
      timeLimitSec: 90 + Math.floor(t * 10),
      deepChainBias: 0.45,
    };
  }
  if (levelNum <= 18) {
    // Tier 3 (11~18关): 4x5 ~ 4x6, 16~20 环
    const t = (levelNum - 11) / 7;
    return {
      rows: levelNum <= 14 ? 5 : 6,
      cols: 4,
      minRings: Math.round(16 + t * 4),
      maxRings: Math.round(18 + t * 4),
      redCount: 2,
      iceCount: 2 + Math.floor(t * 2),
      maxIceHp: 3 + Math.floor(t * 2),
      attachedRatio: 0.58 + t * 0.12,
      rodTarget: 2,
      timeLimitSec: 95 + Math.floor(t * 15),
      deepChainBias: 0.6,
    };
  }
  if (levelNum <= 28) {
    // Tier 4 (19~28关): 4x6, 19~23 环，多双单扣/三单扣结构
    const t = (levelNum - 19) / 9;
    return {
      rows: 6,
      cols: 4,
      minRings: Math.round(19 + t * 4),
      maxRings: Math.round(21 + t * 3),
      redCount: levelNum <= 23 ? 2 : 3,
      iceCount: 3 + Math.floor(t * 2),
      maxIceHp: 4 + Math.floor(t * 3),
      attachedRatio: 0.68 + t * 0.08,
      rodTarget: 2,
      timeLimitSec: 105 + Math.floor(t * 15),
      deepChainBias: 0.72,
    };
  }
  if (levelNum <= 38) {
    // Tier 5 (29~38关): 5x6 大玉盘, 23~27 环
    const t = (levelNum - 29) / 9;
    return {
      rows: 6,
      cols: 5,
      minRings: Math.round(23 + t * 4),
      maxRings: Math.round(26 + t * 4),
      redCount: 3,
      iceCount: 4 + Math.floor(t * 2),
      maxIceHp: 5 + Math.floor(t * 4),
      attachedRatio: 0.74 + t * 0.06,
      rodTarget: levelNum % 3 === 0 ? 3 : 2,
      timeLimitSec: 115 + Math.floor(t * 15),
      deepChainBias: 0.78,
    };
  }
  if (levelNum <= 45) {
    // Tier 6 (39~45关): 5x6 ~ 5x7, 26~31 环
    const t = (levelNum - 39) / 6;
    return {
      rows: levelNum <= 41 ? 6 : 7,
      cols: 5,
      minRings: Math.round(26 + t * 4),
      maxRings: Math.round(29 + t * 4),
      redCount: levelNum <= 42 ? 3 : 4,
      iceCount: 5 + Math.floor(t * 2),
      maxIceHp: 6 + Math.floor(t * 4),
      attachedRatio: 0.78,
      rodTarget: 3,
      timeLimitSec: 125 + Math.floor(t * 15),
      deepChainBias: 0.84,
    };
  }
  // Tier 7 (46~50关): 5x7 宗师终试, 29~34 环
  const t = (levelNum - 46) / 4;
  return {
    rows: 7,
    cols: 5,
    minRings: Math.round(30 + t * 3),
    maxRings: 34,
    redCount: 4,
    iceCount: 6 + Math.floor(t * 2),
    maxIceHp: 8 + Math.floor(t * 4),
    attachedRatio: 0.82,
    rodTarget: 3,
    timeLimitSec: 135 + Math.floor(t * 20),
    deepChainBias: 0.9,
  };
}

/** 根据关卡号生成多种盘面轮廓掩码（缺角、菱形、工字、对称缺口等），避免每关都是单调实心矩形 */
function buildActiveCells(
  rows: number,
  cols: number,
  targetCount: number,
  patternIdx: number,
  rng: () => number
): [number, number][] {
  const all: [number, number][] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      all.push([r, c]);
    }
  }

  const excluded = new Set<string>();
  const key = (r: number, c: number) => `${r}_${c}`;
  const maxRemovable = Math.max(0, all.length - targetCount);

  const candidates: [number, number][] = [];
  switch (patternIdx % 6) {
    case 0:
      // 四角微缺（古典八角玉盘感）
      candidates.push([0, 0], [rows - 1, cols - 1], [0, cols - 1], [rows - 1, 0]);
      break;
    case 1:
      // 中心留白 / 镂空
      candidates.push(
        [Math.floor(rows / 2), Math.floor(cols / 2)],
        [rows - 1, cols - 1],
        [Math.floor(rows / 2) - 1, Math.floor(cols / 2)]
      );
      break;
    case 2:
      // 左右对称收腰（沙漏/葫芦形）
      candidates.push(
        [Math.floor(rows / 2), 0],
        [Math.floor(rows / 2), cols - 1],
        [rows - 1, cols - 1]
      );
      break;
    case 3:
      // 阶梯斜缺
      candidates.push([0, 0], [0, 1], [rows - 1, cols - 1], [rows - 1, cols - 2]);
      break;
    case 4:
      // 顶部/底部居中凹槽
      candidates.push(
        [0, Math.floor(cols / 2)],
        [rows - 1, Math.floor(cols / 2)],
        [rows - 1, cols - 1]
      );
      break;
    default:
      // 仅右下角留给 L 型玉杆
      candidates.push([rows - 1, cols - 1]);
      break;
  }

  for (const [r, c] of candidates) {
    if (excluded.size >= maxRemovable) break;
    if (r >= 0 && r < rows && c >= 0 && c < cols) {
      excluded.add(key(r, c));
    }
  }

  // 若仍多于目标数量，随机删掉边缘格子（同时保持棋盘尽量连通）
  const rim = all.filter(
    ([r, c]) =>
      !excluded.has(key(r, c)) &&
      (r === 0 || r === rows - 1 || c === 0 || c === cols - 1)
  );
  for (let i = rim.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [rim[i], rim[j]] = [rim[j], rim[i]];
  }
  for (const [r, c] of rim) {
    if (excluded.size >= maxRemovable) break;
    excluded.add(key(r, c));
  }

  return all.filter(([r, c]) => !excluded.has(key(r, c)));
}

/**
 * 确定性逆向拓扑关卡生成器（100% 保证无死局、无单扣焊在缺口上、无物理旋转碰撞卡死）
 */
export function generateProgressiveLevel(levelNum: number): LevelConfig {
  const spec = getTierSpec(levelNum);
  const rng = mulberry32(levelNum * 2654435761 + 1337);

  const targetCount =
    spec.minRings +
    Math.floor(rng() * Math.max(1, spec.maxRings - spec.minRings + 1));
  const cells = buildActiveCells(
    spec.rows,
    spec.cols,
    targetCount,
    levelNum,
    rng
  );

  const cellSet = new Set(cells.map(([r, c]) => `${r}_${c}`));
  const cellIndex = new Map<string, number>();
  cells.forEach(([r, c], idx) => cellIndex.set(`${r}_${c}`, idx));

  // 1. 选择互不相邻的内部格子作为实心红环根节点（每棵树至多 1 个红环 -> 数学上绝无红环互锁）
  const innerCells = cells
    .map((pos, idx) => ({ pos, idx }))
    .filter(
      ({ pos: [r, c] }) =>
        r > 0 && r < spec.rows - 1 && c > 0 && c < spec.cols - 1
    );
  const rootPool = innerCells.length >= spec.redCount
    ? [...innerCells]
    : cells.map((pos, idx) => ({ pos, idx }));

  for (let i = rootPool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [rootPool[i], rootPool[j]] = [rootPool[j], rootPool[i]];
  }

  const redIndices: number[] = [];
  for (const cand of rootPool) {
    if (redIndices.length >= spec.redCount) break;
    const [r, c] = cand.pos;
    // 确保红环彼此至少曼哈顿距离 >= 2，分布更美观
    const farEnough = redIndices.every((ri) => {
      const [rr, cc] = cells[ri];
      return Math.abs(rr - r) + Math.abs(cc - c) >= 2;
    });
    if (farEnough) {
      redIndices.push(cand.idx);
    }
  }
  if (redIndices.length === 0 && cells.length > 0) {
    redIndices.push(Math.floor(cells.length / 2));
  }
  const redSet = new Set(redIndices);

  // 2. 从各红环根同时生长互不相交的生成树森林（严格无环 -> 拓扑可逐层剥离）
  const parentOf = new Array<number>(cells.length).fill(-1);
  const parentDirToChild = new Array<Dir | null>(cells.length).fill(null);
  const depthOf = new Array<number>(cells.length).fill(0);
  const visited = new Array<boolean>(cells.length).fill(false);

  const frontier: number[] = [];
  for (const ri of redIndices) {
    visited[ri] = true;
    depthOf[ri] = 0;
    frontier.push(ri);
  }

  const growFromFrontier = () => {
    while (frontier.length > 0) {
      // deepChainBias 越高越倾向从最新节点继续深挖（形成更长依赖链，提高策略深度）
      const pickIdx =
        rng() < spec.deepChainBias
          ? frontier.length - 1
          : Math.floor(rng() * frontier.length);
      const u = frontier[pickIdx];
      const [ur, uc] = cells[u];

      const dirs = [...ALL_DIRS];
      for (let i = dirs.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [dirs[i], dirs[j]] = [dirs[j], dirs[i]];
      }

      let expanded = false;
      for (const dir of dirs) {
        const [dr, dc] = dirDelta(dir);
        const nk = `${ur + dr}_${uc + dc}`;
        const v = cellIndex.get(nk);
        if (v !== undefined && !visited[v]) {
          visited[v] = true;
          parentOf[v] = u;
          parentDirToChild[v] = dir;
          depthOf[v] = depthOf[u] + 1;
          frontier.push(v);
          expanded = true;
          // 高难度优先保持单枝纵深，但红环根节点允许发散多枝（3~4 单扣！）
          if (!redSet.has(u) && rng() < spec.deepChainBias) {
            break;
          }
        }
      }
      if (!expanded) {
        frontier.splice(pickIdx, 1);
      }
    }
  };

  growFromFrontier();

  // 若有被镂空隔开的孤立连通块，选一个非红环根继续生长
  for (let i = 0; i < cells.length; i++) {
    if (!visited[i]) {
      visited[i] = true;
      depthOf[i] = 0;
      frontier.push(i);
      growFromFrontier();
    }
  }

  // 统计每棵树中各节点的子节点列表
  const childrenOf: number[][] = Array.from({ length: cells.length }, () => []);
  for (let v = 0; v < cells.length; v++) {
    if (parentOf[v] >= 0) {
      childrenOf[parentOf[v]].push(v);
    }
  }

  // 3. 为每条树边分配卡扣类型：
  //    - 红环的出边全为一体单扣（3~4 单扣）；
  //    - 普通 C 环只有在不造成物理旋转碰撞死锁的前提下才加一体单扣（支持 1~2 单扣），否则用双头扣。
  const clasps: ClaspEntity[] = [];
  const ownedAnglesByIdx: number[][] = Array.from(
    { length: cells.length },
    () => []
  );
  const gapAngle = 1.04;

  const hasValidGapFor = (idx: number, candidateOwned: number[]): boolean => {
    const extDir = parentDirToChild[idx]
      ? oppositeDir(parentDirToChild[idx]!)
      : null;
    const extAngle = extDir ? dirToAngle(extDir) : null;
    for (const d of CANDIDATE_ANGLES_DEG) {
      const a = deg(d);
      if (candidateOwned.some((oa) => angularDiff(a, oa) < gapAngle / 2 + 0.16)) {
        continue;
      }
      if (
        extAngle !== null &&
        !canRotateGapWithoutCollision(a, extAngle, candidateOwned, [extAngle])
      ) {
        continue;
      }
      return true;
    }
    return false;
  };

  let cpIdx = 0;
  let caIdx = 0;
  for (let v = 0; v < cells.length; v++) {
    const u = parentOf[v];
    const dir = parentDirToChild[v];
    if (u < 0 || !dir) continue;

    const uId = ringId(cells[u][0], cells[u][1]);
    const vId = ringId(cells[v][0], cells[v][1]);

    const nextOwned = [...ownedAnglesByIdx[u], dirToAngle(dir)];
    const canAttachOnU =
      redSet.has(u) ||
      (ownedAnglesByIdx[u].length < 3 &&
        rng() < spec.attachedRatio &&
        hasValidGapFor(u, nextOwned));

    if (canAttachOnU) {
      clasps.push({
        id: `ca_${caIdx++}`,
        kind: 'attached',
        ownerId: uId,
        targetId: vId,
        dirFromOwner: dir,
        removed: false,
      });
      ownedAnglesByIdx[u].push(dirToAngle(dir));
    } else {
      clasps.push({
        id: `cp_${cpIdx++}`,
        kind: 'pair',
        aId: uId,
        bId: vId,
        dirFromA: dir,
        removed: false,
      });
    }
  }

  // 4. 在最右边界挂接 1~3 根异形玉杆（U 型 / L 型）
  const rods: RodEntity[] = [];
  const usedRodRows = new Set<number>();
  const rodAnchorIdxSet = new Set<number>();

  const canHostRightRod = (idx: number): boolean => {
    if (redSet.has(idx)) return false;
    const owned = ownedAnglesByIdx[idx];
    if (owned.some((oa) => angularDiff(0, oa) < gapAngle / 2 + 0.16)) {
      return false;
    }
    const extDir = parentDirToChild[idx]
      ? oppositeDir(parentDirToChild[idx]!)
      : null;
    const extAngle = extDir ? dirToAngle(extDir) : null;
    if (
      extAngle !== null &&
      !canRotateGapWithoutCollision(0, extAngle, owned, [extAngle])
    ) {
      return false;
    }
    return true;
  };

  // 找出每一行最右侧的可用非红环格子（且其右侧没有其他玉环、且可安全作为右玉杆锚点）
  const rightmostPerRow = new Map<number, number>();
  for (let i = 0; i < cells.length; i++) {
    const [r, c] = cells[i];
    const rightBlocked = cellSet.has(`${r}_${c + 1}`);
    if (!rightBlocked && c === spec.cols - 1 && canHostRightRod(i)) {
      rightmostPerRow.set(r, i);
    }
  }

  // 优先放 U 型玉杆（需要相邻两行最右列都是非红环）
  const candidateRows = Array.from(rightmostPerRow.keys()).sort((a, b) => a - b);
  for (let i = 0; i < candidateRows.length - 1 && rods.length < spec.rodTarget; i++) {
    const r0 = candidateRows[i];
    const r1 = candidateRows[i + 1];
    if (r1 !== r0 + 1) continue;
    if (usedRodRows.has(r0) || usedRodRows.has(r1)) continue;
    // 隔行交替或前排放置 U 杆
    if (rods.length === 0 || rng() < 0.65) {
      const idx0 = rightmostPerRow.get(r0)!;
      const idx1 = rightmostPerRow.get(r1)!;
      // 确保锚点环没有焊死指向 'right' 的单扣（本来就在最右列，不会有）
      const rodId = `rod_u_${levelNum}_${rods.length}`;
      const r0Id = ringId(cells[idx0][0], cells[idx0][1]);
      const r1Id = ringId(cells[idx1][0], cells[idx1][1]);
      rods.push({
        id: rodId,
        shape: 'U',
        color: rods.length % 2 === 0 ? 'emerald' : 'teal',
        anchors: [
          { ringId: r0Id, dir: 'right' },
          { ringId: r1Id, dir: 'right' },
        ],
        exitDir: 'right',
        removed: false,
      });
      clasps.push(
        {
          id: `cr_${rodId}_0`,
          kind: 'rod',
          rodId,
          ringId: r0Id,
          dirFromRing: 'right',
          removed: false,
        },
        {
          id: `cr_${rodId}_1`,
          kind: 'rod',
          rodId,
          ringId: r1Id,
          dirFromRing: 'right',
          removed: false,
        }
      );
      usedRodRows.add(r0);
      usedRodRows.add(r1);
      rodAnchorIdxSet.add(idx0);
      rodAnchorIdxSet.add(idx1);
      i++; // 跳过 r1
    }
  }

  // 再补 L 型玉杆（寻找底部偏右侧的空闲边缘非红环，且可安全作为右玉杆锚点）
  const lCandidates: number[] = [];
  for (let i = 0; i < cells.length; i++) {
    const [r, c] = cells[i];
    if (usedRodRows.has(r) || !canHostRightRod(i)) continue;
    const hasRightNeighbor = cellSet.has(`${r}_${c + 1}`);
    if (!hasRightNeighbor && c >= spec.cols - 2) {
      lCandidates.push(i);
    }
  }
  lCandidates.sort((a, b) => cells[b][0] - cells[a][0]); // 优先靠下

  for (const idx of lCandidates) {
    if (rods.length >= spec.rodTarget) break;
    const [r, c] = cells[idx];
    if (usedRodRows.has(r)) continue;
    // 若在倒数第二列（如右下角留空），确保下方同列或右下方不挡 L 杆尾巴
    const rodId = `rod_l_${levelNum}_${rods.length}`;
    const rId = ringId(r, c);
    rods.push({
      id: rodId,
      shape: 'L',
      color: rods.length % 2 === 1 ? 'purple' : 'pink',
      anchors: [{ ringId: rId, dir: 'right' }],
      exitDir: 'right',
      removed: false,
    });
    clasps.push({
      id: `cr_${rodId}_0`,
      kind: 'rod',
      rodId,
      ringId: rId,
      dirFromRing: 'right',
      removed: false,
    });
    usedRodRows.add(r);
    rodAnchorIdxSet.add(idx);
  }

  // 5. 为每枚非红环精心挑选合法初始缺口朝向：
  //    (a) 不与自身焊死的任何一体单头扣重合；
  //    (b) 能顺时针或逆时针无碰撞旋转到父扣方向（确保物理 100% 可解！）；
  //    (c) 若为玉杆锚点且带有指向他人的单扣，则初始缺口直接朝右 (0°) 方便先拉玉杆（还原原版），防止循环互锁。
  const rings: RingEntity[] = cells.map(([r, c], idx) => {
    const isClosed = redSet.has(idx);
    const color: JadeColor = isClosed
      ? 'red'
      : RING_COLORS[(idx * 3 + r + c * 2 + levelNum) % RING_COLORS.length];

    if (isClosed) {
      return {
        id: ringId(r, c),
        row: r,
        col: c,
        color,
        closed: true,
        angle: 0,
        gapAngle,
        removed: false,
      };
    }

    const owned = ownedAnglesByIdx[idx];
    const extDir = parentDirToChild[idx]
      ? oppositeDir(parentDirToChild[idx]!)
      : null;
    const extAngle = extDir ? dirToAngle(extDir) : null;

    // 收集该环上所有非玉杆卡扣角度（避免开局时银扣悬空卡在缺口上！）
    const rId = ringId(r, c);
    const nonRodClaspAngles: number[] = [];
    for (const cl of clasps) {
      if (cl.kind === 'pair') {
        if (cl.aId === rId) nonRodClaspAngles.push(dirToAngle(cl.dirFromA));
        else if (cl.bId === rId)
          nonRodClaspAngles.push(dirToAngle(oppositeDir(cl.dirFromA)));
      } else if (cl.kind === 'attached') {
        if (cl.ownerId === rId)
          nonRodClaspAngles.push(dirToAngle(cl.dirFromOwner));
        else if (cl.targetId === rId)
          nonRodClaspAngles.push(dirToAngle(oppositeDir(cl.dirFromOwner)));
      }
    }

    // 玉杆锚点环若带有自身一体单扣，默认朝右 0° 对准玉杆（如原版粉环/蓝环），保证玉杆可拉出不互锁
    if (
      rodAnchorIdxSet.has(idx) &&
      owned.length > 0 &&
      !nonRodClaspAngles.some((ca) => angularDiff(0, ca) < gapAngle / 2 + 0.12) &&
      (extAngle === null ||
        canRotateGapWithoutCollision(0, extAngle, owned, [extAngle]))
    ) {
      return {
        id: rId,
        row: r,
        col: c,
        color,
        angle: 0,
        gapAngle,
        removed: false,
      };
    }

    const validAngles: number[] = [];
    const preferredAngles: number[] = [];

    for (const d of CANDIDATE_ANGLES_DEG) {
      const a = deg(d);
      // 绝不把缺口放在自身焊死的一体银扣上
      const hitsOwnClasp = owned.some((oa) => angularDiff(a, oa) < gapAngle / 2 + 0.16);
      if (hitsOwnClasp) continue;

      // 物理旋转碰撞可达性检查
      if (
        extAngle !== null &&
        !canRotateGapWithoutCollision(a, extAngle, owned, [extAngle])
      ) {
        continue;
      }

      validAngles.push(a);
      // 优先选择完全避开所有银扣的朝向，避免开局出现“缺口已对准银扣却没脱出”的违和感
      const hitsAnyClasp = nonRodClaspAngles.some(
        (ca) => angularDiff(a, ca) < gapAngle / 2 + 0.12
      );
      if (!hitsAnyClasp) {
        preferredAngles.push(a);
      }
    }

    const pool = preferredAngles.length > 0 ? preferredAngles : validAngles;
    const chosenAngle =
      pool.length > 0 ? pool[Math.floor(rng() * pool.length)] : deg(180);

    return {
      id: ringId(r, c),
      row: r,
      col: c,
      color,
      angle: chosenAngle,
      gapAngle,
      removed: false,
    };
  });

  // 6. 分配递进冰层（iceHp）：只放在非红环、且已有足够多外层叶子/子节点可先破冰的内层环上，绝不死局
  const subtreeSize = new Array<number>(cells.length).fill(1);
  const orderByDepthDesc = cells
    .map((_, idx) => idx)
    .sort((a, b) => depthOf[b] - depthOf[a]);
  for (const v of orderByDepthDesc) {
    const p = parentOf[v];
    if (p >= 0) subtreeSize[p] += subtreeSize[v];
  }

  // 非叶子（内部）非红环放冰层，且绝不放在玉杆锚点环上（防止玉杆与冰层循环互锁）
  const totalNonRed = cells.length - redIndices.length;
  const iceCandidates = cells
    .map((_, idx) => idx)
    .filter(
      (idx) =>
        !redSet.has(idx) &&
        !rodAnchorIdxSet.has(idx) &&
        childrenOf[idx].length > 0
    )
    .sort((a, b) => subtreeSize[b] - subtreeSize[a]);

  // 安全上限：每枚冰环的耐久 <= 总非红环数的一半，且随着放置序号阶梯递增，确保总有非冰叶子可先破冰
  let placedIce = 0;
  for (const idx of iceCandidates) {
    if (placedIce >= spec.iceCount) break;
    const maxSafe = Math.min(
      spec.maxIceHp,
      Math.max(1, Math.min(subtreeSize[idx] - 1, Math.floor(totalNonRed * 0.45)))
    );
    if (maxSafe < 1) continue;
    const hp = Math.max(1, Math.min(maxSafe, 2 + Math.floor(rng() * maxSafe)));
    rings[idx].iceHp = hp;
    placedIce++;
  }

  return {
    id: levelNum,
    title: `第 ${levelNum} 关`,
    rows: spec.rows,
    cols: spec.cols,
    timeLimitSec: spec.timeLimitSec,
    rings,
    clasps,
    rods,
  };
}
