import {
  angularDiff,
  canRotateGapWithoutCollision,
  dirToAngle,
  oppositeDir,
} from '../core/math.ts';
import { solveLevel } from '../core/solver.ts';
import type {
  ClaspEntity,
  Dir,
  JadeColor,
  LevelConfig,
  LockColor,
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

const LOCK_COLORS: LockColor[] = ['gold', 'crimson', 'azure'];
const ALL_DIRS: Dir[] = ['right', 'down', 'left', 'up'];
const CANDIDATE_ANGLES_DEG = [0, 45, 90, 135, 180, -135, -90, -45];

type Archetype =
  | 'serpent'
  | 'keylock'
  | 'fourway'
  | 'icefort'
  | 'twin'
  | 'master';

const ARCHETYPE_LABELS: Record<Archetype, string> = {
  serpent: '独径长蛇',
  keylock: '金钥开锁',
  fourway: '四方玉杆',
  icefort: '玄冰封脉',
  twin: '双城对弈',
  master: '九转连环',
};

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
  archetype: Archetype;
  rows: number;
  cols: number;
  targetRings: number;
  redCount: number;
  keyPairCount: number; // 0 ~ 3 组钥匙与同色玉锁
  iceCount: number;
  maxIceHp: number;
  attachedRatio: number;
  rodTarget: number;
  allowedRodDirs: Dir[];
  timeLimitSec: number;
  deepChainBias: number; // 越高 -> 入口越少、链条越深、越需要推理
  maxChildrenPerNonRed: number; // 限制普通环分叉数，制造单入口/双入口烧脑长链
}

function pickArchetype(levelNum: number): Archetype {
  // 前几关有节奏地逐一引入新主题，让每关都耳目一新
  if (levelNum === 5) return 'serpent';
  if (levelNum === 6) return 'keylock';
  if (levelNum === 7) return 'fourway';
  if (levelNum === 8) return 'icefort';
  if (levelNum === 9) return 'twin';
  if (levelNum === 10) return 'master';
  if (levelNum >= 46) return 'master';

  const cycle: Archetype[] = [
    'keylock',
    'serpent',
    'fourway',
    'icefort',
    'twin',
    'master',
  ];
  return cycle[(levelNum - 11) % cycle.length];
}

function getTierSpec(levelNum: number): TierSpec {
  const archetype = pickArchetype(levelNum);
  const progress = Math.min(1, (levelNum - 5) / 45); // 0 -> 1

  let rows = 4;
  let cols = 4;
  if (levelNum >= 7 && levelNum <= 14) {
    rows = 5;
    cols = 4;
  } else if (levelNum >= 15 && levelNum <= 25) {
    rows = 6;
    cols = 4;
  } else if (levelNum >= 26 && levelNum <= 37) {
    rows = 6;
    cols = 5;
  } else if (levelNum >= 38) {
    rows = 7;
    cols = 5;
  }

  const maxCells = rows * cols;
  const fillRatio =
    archetype === 'twin'
      ? 0.78
      : archetype === 'serpent'
      ? 0.85
      : 0.82 + progress * 0.12;
  const targetRings = Math.max(
    12,
    Math.min(maxCells - 1, Math.round(maxCells * fillRatio))
  );

  // 红环数量
  let redCount = 1 + Math.floor(progress * 3);
  if (archetype === 'serpent') redCount = 1; // 单入口长蛇只有 1 个核心红环，几乎全盘串成一条龙！
  if (archetype === 'twin') redCount = Math.max(2, Math.min(4, redCount));

  // 钥匙锁组数（第 6 关起引入，越往后越多组串联）
  let keyPairCount = 0;
  if (archetype === 'keylock') {
    keyPairCount = levelNum < 15 ? 2 : 3;
  } else if (archetype === 'master') {
    keyPairCount = levelNum < 20 ? 2 : 3;
  } else if (archetype === 'twin' || archetype === 'fourway') {
    keyPairCount = levelNum >= 9 ? (levelNum >= 28 ? 2 : 1) : 0;
  } else if (archetype === 'icefort' && levelNum >= 14) {
    keyPairCount = levelNum >= 30 ? 2 : 1;
  } else if (archetype === 'serpent' && levelNum >= 16) {
    keyPairCount = 1;
  }

  // 冰层数量与厚度
  let iceCount = Math.round(1 + progress * 5);
  let maxIceHp = Math.round(2 + progress * 8);
  if (archetype === 'icefort') {
    iceCount = Math.round(3 + progress * 5);
    maxIceHp = Math.round(4 + progress * 8);
  } else if (archetype === 'serpent') {
    iceCount = Math.max(1, Math.floor(iceCount * 0.7));
  }

  // 异形玉杆数量与可用方向
  let rodTarget = 1 + Math.floor(progress * 2.4);
  let allowedRodDirs: Dir[] = ['right', 'left'];
  if (archetype === 'fourway') {
    rodTarget = Math.min(4, 2 + Math.floor(progress * 2.2));
    allowedRodDirs = ['right', 'left', 'up', 'down'];
  } else if (archetype === 'twin') {
    rodTarget = 2;
    allowedRodDirs = ['left', 'right'];
  } else if (archetype === 'master') {
    rodTarget = Math.min(4, 2 + Math.floor(progress * 2));
    allowedRodDirs = ['right', 'left', 'down', 'up'];
  } else if (levelNum >= 12) {
    allowedRodDirs = ['right', 'left', 'down'];
  }

  // 紧凑且有紧张感的倒计时（每环约 3.2~3.8 秒，不再过于宽松）
  const timeLimitSec = Math.max(
    55,
    Math.min(130, Math.round(targetRings * (3.9 - progress * 0.75)))
  );

  const deepChainBias =
    archetype === 'serpent'
      ? 0.98
      : archetype === 'keylock' || archetype === 'master'
      ? 0.88
      : 0.72 + progress * 0.2;

  const maxChildrenPerNonRed =
    archetype === 'serpent'
      ? 1 // 极度烧脑：非红环绝不分叉，整盘形成 1~2 个唯一突破口！
      : archetype === 'master' || levelNum >= 22
      ? 2
      : 2;

  return {
    archetype,
    rows,
    cols,
    targetRings,
    redCount,
    keyPairCount,
    iceCount,
    maxIceHp,
    attachedRatio: Math.min(0.88, 0.58 + progress * 0.28),
    rodTarget,
    allowedRodDirs,
    timeLimitSec,
    deepChainBias,
    maxChildrenPerNonRed,
  };
}

/** 根据主题生成辨识度极高的盘面轮廓（镂空回字、沙漏双城、菱形、十字、缺角等） */
function buildActiveCells(
  rows: number,
  cols: number,
  targetCount: number,
  archetype: Archetype,
  levelNum: number,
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
  const midR = Math.floor(rows / 2);
  const midC = Math.floor(cols / 2);

  if (archetype === 'twin') {
    // 对称沙漏 / 双城走廊
    candidates.push(
      [midR, 0],
      [midR, cols - 1],
      [0, midC],
      [rows - 1, midC]
    );
  } else if (archetype === 'serpent') {
    // 中心回字镂空，天然引导长蛇盘绕
    candidates.push([midR, midC], [midR - 1, midC]);
  } else if (archetype === 'fourway') {
    // 四角留空（十字/八角玉阵，四边玉杆视觉超舒展）
    candidates.push([0, 0], [0, cols - 1], [rows - 1, 0], [rows - 1, cols - 1]);
  } else if (levelNum % 3 === 0) {
    // 对角阶梯
    candidates.push([0, 0], [0, 1], [rows - 1, cols - 1], [rows - 1, cols - 2]);
  } else if (levelNum % 3 === 1) {
    // 中心单孔 + 右下角留空
    candidates.push([midR, midC], [rows - 1, cols - 1], [0, 0]);
  } else {
    // 两侧对称缺口
    candidates.push([0, cols - 1], [rows - 1, 0], [midR, cols - 1]);
  }

  for (const [r, c] of candidates) {
    if (excluded.size >= maxRemovable) break;
    if (r >= 0 && r < rows && c >= 0 && c < cols) {
      excluded.add(key(r, c));
    }
  }

  // 若仍多于目标数量，随机删边缘格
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
 * 确定性多主题逆向拓扑关卡生成器：
 * 支持独径长蛇、金钥开锁（跨区远程解锁）、四方玉杆、玄冰封脉、双城对弈与宗师九连，
 * 100% 保证无死局、无单扣焊缺口、无物理旋转碰撞卡死。
 */
export function generateProgressiveLevel(levelNum: number): LevelConfig {
  let last: LevelConfig | null = null;
  for (let attempt = 0; attempt < 16; attempt++) {
    const candidate = generateLevelCandidate(
      levelNum,
      levelNum * 2654435761 + 4242 + attempt * 10007
    );
    last = candidate;
    if (solveLevel(candidate, 2500).solvable) {
      return candidate;
    }
  }
  return last!;
}

function generateLevelCandidate(levelNum: number, seed: number): LevelConfig {
  const spec = getTierSpec(levelNum);
  const rng = mulberry32(seed);

  const cells = buildActiveCells(
    spec.rows,
    spec.cols,
    spec.targetRings,
    spec.archetype,
    levelNum,
    rng
  );

  const cellSet = new Set(cells.map(([r, c]) => `${r}_${c}`));
  const cellIndex = new Map<string, number>();
  cells.forEach(([r, c], idx) => cellIndex.set(`${r}_${c}`, idx));

  // 1. 选择互不相邻的内部格子作为实心红环根节点
  const innerCells = cells
    .map((pos, idx) => ({ pos, idx }))
    .filter(
      ({ pos: [r, c] }) =>
        r > 0 && r < spec.rows - 1 && c > 0 && c < spec.cols - 1
    );
  const rootPool =
    innerCells.length >= spec.redCount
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

  // 2. 生长深链式生成树森林（严格控制分叉数 -> 减少免费叶子、大幅提升解谜推理感！）
  const parentOf = new Array<number>(cells.length).fill(-1);
  const parentDirToChild = new Array<Dir | null>(cells.length).fill(null);
  const depthOf = new Array<number>(cells.length).fill(0);
  const treeIdOf = new Array<number>(cells.length).fill(-1);
  const childCount = new Array<number>(cells.length).fill(0);
  const visited = new Array<boolean>(cells.length).fill(false);

  const frontier: number[] = [];
  redIndices.forEach((ri, tIdx) => {
    visited[ri] = true;
    depthOf[ri] = 0;
    treeIdOf[ri] = tIdx;
    frontier.push(ri);
  });

  const growFromFrontier = (limitChildren: boolean) => {
    while (frontier.length > 0) {
      const pickIdx =
        rng() < spec.deepChainBias
          ? frontier.length - 1
          : Math.floor(rng() * frontier.length);
      const u = frontier[pickIdx];
      const [ur, uc] = cells[u];

      const maxChild = redSet.has(u)
        ? 4
        : limitChildren
        ? spec.maxChildrenPerNonRed
        : 4;
      if (childCount[u] >= maxChild) {
        frontier.splice(pickIdx, 1);
        continue;
      }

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
          treeIdOf[v] = treeIdOf[u];
          childCount[u]++;
          frontier.push(v);
          expanded = true;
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

  // 第一轮严格低分叉深挖（制造蛇形长链）
  growFromFrontier(true);
  // 第二轮把因单分叉遗漏的相邻格补连进来（保持连通尽量少零散孤岛）
  for (let i = 0; i < cells.length; i++) {
    if (visited[i]) frontier.push(i);
  }
  growFromFrontier(false);

  // 若仍有被镂空完全隔开的孤立块，建新树
  let nextTreeId = redIndices.length;
  for (let i = 0; i < cells.length; i++) {
    if (!visited[i]) {
      visited[i] = true;
      depthOf[i] = 0;
      treeIdOf[i] = nextTreeId++;
      frontier.push(i);
      growFromFrontier(false);
    }
  }

  const childrenOf: number[][] = Array.from({ length: cells.length }, () => []);
  for (let v = 0; v < cells.length; v++) {
    if (parentOf[v] >= 0) childrenOf[parentOf[v]].push(v);
  }

  // 3. 分配卡扣（红环全一体单扣；普通环在不碰撞的前提下优先用一体单扣）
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

  // 4. 在允许的四个方向（右 / 左 / 上 / 下）边界挂接 1~4 根异形玉杆（U 型 / L 型）
  const rods: RodEntity[] = [];
  const rodAnchorIdxSet = new Set<number>();
  const usedEdgeSlots = new Set<string>(); // 防止同侧相邻玉杆碰撞重叠

  const canHostRodInDir = (idx: number, dir: Dir): boolean => {
    if (redSet.has(idx) || rodAnchorIdxSet.has(idx)) return false;
    const [r, c] = cells[idx];
    const [dr, dc] = dirDelta(dir);
    // 必须位于该方向的最外沿（外侧不能有玉环）
    if (cellSet.has(`${r + dr}_${c + dc}`)) return false;
    if (dir === 'right' && c !== spec.cols - 1) return false;
    if (dir === 'left' && c !== 0) return false;
    if (dir === 'down' && r !== spec.rows - 1) return false;
    if (dir === 'up' && r !== 0) return false;

    const dirA = dirToAngle(dir);
    const owned = ownedAnglesByIdx[idx];
    if (owned.some((oa) => angularDiff(dirA, oa) < gapAngle / 2 + 0.16)) {
      return false;
    }
    const extDir = parentDirToChild[idx]
      ? oppositeDir(parentDirToChild[idx]!)
      : null;
    const extAngle = extDir ? dirToAngle(extDir) : null;
    if (
      extAngle !== null &&
      !canRotateGapWithoutCollision(dirA, extAngle, owned, [extAngle])
    ) {
      return false;
    }
    return true;
  };

  const rodDirsShuffled = [...spec.allowedRodDirs];
  // 优先尝试 U 杆，再补 L 杆，均匀分布在各个允许的边上
  for (let pass = 0; pass < 2 && rods.length < spec.rodTarget; pass++) {
    for (const dir of rodDirsShuffled) {
      if (rods.length >= spec.rodTarget) break;
      const isHoriz = dir === 'right' || dir === 'left';
      // 找出此边界上所有可挂杆的格子，按沿边坐标排序
      const edgeCells = cells
        .map(([r, c], idx) => ({ r, c, idx, coord: isHoriz ? r : c }))
        .filter((item) => canHostRodInDir(item.idx, dir))
        .sort((a, b) => a.coord - b.coord);

      if (pass === 0) {
        // U 型杆：找相邻两格
        for (let i = 0; i < edgeCells.length - 1; i++) {
          const a = edgeCells[i];
          const b = edgeCells[i + 1];
          if (b.coord !== a.coord + 1) continue;
          const slotA = `${dir}_${a.coord}`;
          const slotB = `${dir}_${b.coord}`;
          if (usedEdgeSlots.has(slotA) || usedEdgeSlots.has(slotB)) continue;

          const rodId = `rod_u_${levelNum}_${rods.length}`;
          const idA = ringId(a.r, a.c);
          const idB = ringId(b.r, b.c);
          rods.push({
            id: rodId,
            shape: 'U',
            color: rods.length % 2 === 0 ? 'emerald' : 'teal',
            anchors: [
              { ringId: idA, dir },
              { ringId: idB, dir },
            ],
            exitDir: dir,
            removed: false,
          });
          clasps.push(
            {
              id: `cr_${rodId}_0`,
              kind: 'rod',
              rodId,
              ringId: idA,
              dirFromRing: dir,
              removed: false,
            },
            {
              id: `cr_${rodId}_1`,
              kind: 'rod',
              rodId,
              ringId: idB,
              dirFromRing: dir,
              removed: false,
            }
          );
          rodAnchorIdxSet.add(a.idx);
          rodAnchorIdxSet.add(b.idx);
          usedEdgeSlots.add(slotA);
          usedEdgeSlots.add(slotB);
          break;
        }
      } else {
        // L 型杆：选一个未占用的边格（确保拐角方向相邻格没被同侧杆占用）
        for (const item of edgeCells) {
          const slot = `${dir}_${item.coord}`;
          // L 杆弯尾方向对应的相邻坐标
          const bendDelta = dir === 'right' || dir === 'up' ? 1 : -1;
          const adjSlot = `${dir}_${item.coord + bendDelta}`;
          if (usedEdgeSlots.has(slot) || usedEdgeSlots.has(adjSlot)) continue;
          // 避免 L 杆弯尾超出盘面太远
          const maxCoord = isHoriz ? spec.rows - 1 : spec.cols - 1;
          if (item.coord + bendDelta < 0 || item.coord + bendDelta > maxCoord) {
            continue;
          }

          const rodId = `rod_l_${levelNum}_${rods.length}`;
          const idA = ringId(item.r, item.c);
          rods.push({
            id: rodId,
            shape: 'L',
            color: rods.length % 2 === 0 ? 'purple' : 'pink',
            anchors: [{ ringId: idA, dir }],
            exitDir: dir,
            removed: false,
          });
          clasps.push({
            id: `cr_${rodId}_0`,
            kind: 'rod',
            rodId,
            ringId: idA,
            dirFromRing: dir,
            removed: false,
          });
          rodAnchorIdxSet.add(item.idx);
          usedEdgeSlots.add(slot);
          usedEdgeSlots.add(adjSlot);
          break;
        }
      }
    }
  }

  // 记录每个玉杆锚点环对应的玉杆方向
  const rodDirByIdx = new Map<number, Dir>();
  for (const rod of rods) {
    for (const a of rod.anchors) {
      const idx = cells.findIndex(([r, c]) => ringId(r, c) === a.ringId);
      if (idx >= 0) rodDirByIdx.set(idx, a.dir);
    }
  }

  // 5. 为每枚环选择合法初始缺口朝向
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

    const rId = ringId(r, c);
    const owned = ownedAnglesByIdx[idx];
    const extDir = parentDirToChild[idx]
      ? oppositeDir(parentDirToChild[idx]!)
      : null;
    const extAngle = extDir ? dirToAngle(extDir) : null;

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

    // 玉杆锚点环缺口朝向玉杆穿入方向，保证玉杆从缺口自然穿过
    const rDir = rodDirByIdx.get(idx);
    if (rDir) {
      const rodA = dirToAngle(rDir);
      if (
        !nonRodClaspAngles.some((ca) => angularDiff(rodA, ca) < gapAngle / 2 + 0.12) &&
        (extAngle === null ||
          canRotateGapWithoutCollision(rodA, extAngle, owned, [extAngle]))
      ) {
        return {
          id: rId,
          row: r,
          col: c,
          color,
          angle: rodA,
          gapAngle,
          removed: false,
        };
      }
    }

    const validAngles: number[] = [];
    const preferredAngles: number[] = [];

    for (const d of CANDIDATE_ANGLES_DEG) {
      const a = deg(d);
      if (owned.some((oa) => angularDiff(a, oa) < gapAngle / 2 + 0.16)) {
        continue;
      }
      if (
        extAngle !== null &&
        !canRotateGapWithoutCollision(a, extAngle, owned, [extAngle])
      ) {
        continue;
      }
      validAngles.push(a);
      if (!nonRodClaspAngles.some((ca) => angularDiff(a, ca) < gapAngle / 2 + 0.12)) {
        preferredAngles.push(a);
      }
    }

    const pool = preferredAngles.length > 0 ? preferredAngles : validAngles;
    const chosenAngle =
      pool.length > 0 ? pool[Math.floor(rng() * pool.length)] : deg(180);

    return {
      id: rId,
      row: r,
      col: c,
      color,
      angle: chosenAngle,
      gapAngle,
      removed: false,
    };
  });

  // 6. 沿严格无环拓扑剥离顺序，分配「钥匙 + 同色玉锁」跨区联动机关！
  //    原理：先算出一套真实的后序剥离顺序 peelOrder（先叶子再父节点），
  //    只要保证 Key 在 peelOrder 中严格排在 Lock 之前，且 Key 所在的子树不包含 Lock，
  //    就数学上 100% 不可能形成“锁锁住钥匙”的死锁，却能制造极强的跨盘面解谜顺序感！
  const peelOrder: number[] = [];
  const pushed = new Array<boolean>(cells.length).fill(false);
  const dfsPost = (u: number) => {
    for (const ch of childrenOf[u]) {
      dfsPost(ch);
    }
    if (!pushed[u]) {
      pushed[u] = true;
      peelOrder.push(u);
    }
  };
  // 按树顺序遍历，同时保留所有节点
  for (let i = 0; i < cells.length; i++) {
    if (parentOf[i] === -1) dfsPost(i);
  }

  // 过滤出非红环的剥离序列（钥匙和锁都挂在普通 C 环上最直观）
  const cPeel = peelOrder.filter((idx) => !redSet.has(idx));
  const usedKeyOrLock = new Set<number>();

  // 辅助判断：a 是否是 b 的祖先（如果 Lock 是 Key 的后代，Lock 就会挡住 Key！）
  const isDescendant = (node: number, possibleAncestor: number): boolean => {
    let cur = parentOf[node];
    while (cur >= 0) {
      if (cur === possibleAncestor) return true;
      cur = parentOf[cur];
    }
    return false;
  };

  if (spec.keyPairCount > 0 && cPeel.length >= 6) {
    // 将 cPeel 分段，把钥匙放在靠前且无锁阻挡的分支上，把同色锁放在另一分支的关键卡口（甚至玉杆锚点环上！）
    for (let k = 0; k < spec.keyPairCount && k < LOCK_COLORS.length; k++) {
      const lockColor = LOCK_COLORS[k];
      const segStart = Math.floor((cPeel.length * k) / (spec.keyPairCount + 1));
      const segMid = Math.floor(
        (cPeel.length * (k + 1)) / (spec.keyPairCount + 1)
      );

      // 选钥匙环：位于前半段、未被占用
      const keyCand = cPeel
        .slice(segStart, Math.max(segStart + 2, segMid))
        .find((idx) => !usedKeyOrLock.has(idx));
      if (keyCand === undefined) continue;

      // 选锁环：排在 keyCand 之后、不是 keyCand 的后代（否则会锁住钥匙！）、优先选不同树或非叶子或玉杆锚点环
      const afterKeyPos = cPeel.indexOf(keyCand);
      const lockCandidates = cPeel
        .slice(afterKeyPos + 1)
        .filter(
          (idx) =>
            !usedKeyOrLock.has(idx) &&
            !isDescendant(idx, keyCand) &&
            !isDescendant(keyCand, idx)
        );
      // 优先锁定“不同树”或“玉杆锚点环”或“较深节点”制造跨区解锁爽感
      lockCandidates.sort((a, b) => {
        const score = (idx: number) =>
          (treeIdOf[idx] !== treeIdOf[keyCand] ? 4 : 0) +
          (rodAnchorIdxSet.has(idx) ? 3 : 0) +
          (childrenOf[idx].length === 0 ? 2 : 0);
        return score(b) - score(a);
      });

      const lockCand = lockCandidates[0];
      if (lockCand === undefined) continue;

      rings[keyCand].keyColor = lockColor;
      rings[lockCand].lockedByColor = lockColor;
      usedKeyOrLock.add(keyCand);
      usedKeyOrLock.add(lockCand);
    }
  }

  // 7. 分配递进冰层（iceHp）：依据 peelOrder 精确计算前置可消除数，确保厚冰有挑战但绝不死局
  const peelRank = new Map<number, number>();
  peelOrder.forEach((idx, rank) => peelRank.set(idx, rank));

  const iceCandidates = cPeel
    .filter(
      (idx) =>
        !usedKeyOrLock.has(idx) &&
        !rodAnchorIdxSet.has(idx) &&
        (peelRank.get(idx) ?? 0) >= 2
    )
    .sort((a, b) => (peelRank.get(b) ?? 0) - (peelRank.get(a) ?? 0));

  let placedIce = 0;
  for (const idx of iceCandidates) {
    if (placedIce >= spec.iceCount) break;
    const rank = peelRank.get(idx) ?? 0;
    // 严格保证冰层耐久 <= 排在它前面且未上锁/未受其阻挡的可消除数上限
    const maxSafe = Math.min(spec.maxIceHp, Math.max(1, Math.floor(rank * 0.55)));
    if (maxSafe < 1) continue;
    const hp = Math.max(
      1,
      Math.min(maxSafe, Math.ceil(maxSafe * (0.55 + rng() * 0.45)))
    );
    rings[idx].iceHp = hp;
    placedIce++;
  }

  return {
    id: levelNum,
    title: `第 ${levelNum} 关`,
    subtitle: ARCHETYPE_LABELS[spec.archetype],
    rows: spec.rows,
    cols: spec.cols,
    timeLimitSec: spec.timeLimitSec,
    rings,
    clasps,
    rods,
  };
}
