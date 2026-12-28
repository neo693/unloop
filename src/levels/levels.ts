import type {
  ClaspEntity,
  Dir,
  JadeColor,
  LevelConfig,
  RingEntity,
  RodEntity,
} from '../core/types.ts';
import { generateProgressiveLevel } from './generator.ts';

interface RingSeed {
  row: number;
  col: number;
  color: JadeColor;
  angleDeg: number;
  closed?: boolean;
  iceHp?: number;
}

interface PairSeed {
  a: [number, number];
  b: [number, number];
}

interface AttachedSeed {
  /** 一体银扣焊死在 owner 环上，钩住 target 环 */
  owner: [number, number];
  target: [number, number];
}

interface RodSeed {
  id: string;
  shape: 'U' | 'L';
  color: JadeColor;
  anchors: { pos: [number, number]; dir: Dir }[];
  exitDir: Dir;
}

function deg(d: number): number {
  return (d * Math.PI) / 180;
}

function ringId(r: number, c: number): string {
  return `r_${r}_${c}`;
}

function dirBetween(a: [number, number], b: [number, number]): Dir {
  const [r1, c1] = a;
  const [r2, c2] = b;
  if (c2 === c1 + 1 && r2 === r1) return 'right';
  if (c2 === c1 - 1 && r2 === r1) return 'left';
  if (r2 === r1 + 1 && c2 === c1) return 'down';
  return 'up';
}

function buildLevel(opts: {
  id: number;
  title: string;
  rows: number;
  cols: number;
  timeLimitSec: number;
  rings: RingSeed[];
  pairs: PairSeed[];
  attached?: AttachedSeed[];
  rods?: RodSeed[];
}): LevelConfig {
  const rings: RingEntity[] = opts.rings.map((s) => ({
    id: ringId(s.row, s.col),
    row: s.row,
    col: s.col,
    color: s.color,
    closed: s.closed,
    angle: deg(s.angleDeg),
    gapAngle: 1.04,
    iceHp: s.iceHp,
    removed: false,
  }));

  const clasps: ClaspEntity[] = [];
  opts.pairs.forEach((p, idx) => {
    clasps.push({
      id: `cp_${idx}`,
      kind: 'pair',
      aId: ringId(p.a[0], p.a[1]),
      bId: ringId(p.b[0], p.b[1]),
      dirFromA: dirBetween(p.a, p.b),
      removed: false,
    });
  });

  (opts.attached ?? []).forEach((att, idx) => {
    clasps.push({
      id: `ca_${idx}`,
      kind: 'attached',
      ownerId: ringId(att.owner[0], att.owner[1]),
      targetId: ringId(att.target[0], att.target[1]),
      dirFromOwner: dirBetween(att.owner, att.target),
      removed: false,
    });
  });

  const rods: RodEntity[] = (opts.rods ?? []).map((rs) => {
    rs.anchors.forEach((a, i) => {
      clasps.push({
        id: `cr_${rs.id}_${i}`,
        kind: 'rod',
        rodId: rs.id,
        ringId: ringId(a.pos[0], a.pos[1]),
        dirFromRing: a.dir,
        removed: false,
      });
    });
    return {
      id: rs.id,
      shape: rs.shape,
      color: rs.color,
      anchors: rs.anchors.map((a) => ({
        ringId: ringId(a.pos[0], a.pos[1]),
        dir: a.dir,
      })),
      exitDir: rs.exitDir,
      removed: false,
    };
  });

  return {
    id: opts.id,
    title: opts.title,
    rows: opts.rows,
    cols: opts.cols,
    timeLimitSec: opts.timeLimitSec,
    rings,
    clasps,
    rods,
  };
}

export const HANDCRAFTED_LEVELS: LevelConfig[] = [
  // ==================== 第 1 关：新手入门 ====================
  buildLevel({
    id: 1,
    title: '第 1 关',
    rows: 3,
    cols: 3,
    timeLimitSec: 90,
    rings: [
      { row: 0, col: 0, color: 'purple', angleDeg: 180 },
      { row: 0, col: 1, color: 'teal', angleDeg: -90 },
      { row: 0, col: 2, color: 'pink', angleDeg: 90 },
      { row: 1, col: 0, color: 'lime', angleDeg: 0 },
      { row: 1, col: 1, color: 'red', angleDeg: 0, closed: true },
      { row: 1, col: 2, color: 'emerald', angleDeg: 180 },
      { row: 2, col: 0, color: 'teal', angleDeg: 90 },
      { row: 2, col: 1, color: 'blue', angleDeg: 0 },
    ],
    pairs: [
      { a: [0, 0], b: [0, 1] },
      { a: [2, 0], b: [2, 1] },
    ],
    attached: [
      // 一体单头银扣：红环 (1,1) 焊有 3 个单扣；(0,1) 与 (1,0) 各带单扣
      { owner: [0, 1], target: [0, 2] },
      { owner: [1, 0], target: [2, 0] },
      { owner: [1, 1], target: [0, 1] },
      { owner: [1, 1], target: [1, 0] },
      { owner: [1, 1], target: [1, 2] },
    ],
    rods: [
      {
        id: 'rod_l1',
        shape: 'L',
        color: 'purple',
        anchors: [{ pos: [2, 1], dir: 'right' }],
        exitDir: 'right',
      },
    ],
  }),

  // ==================== 第 2 关：经典 4×6 玉盘（还原参考图） ====================
  buildLevel({
    id: 2,
    title: '第 2 关',
    rows: 6,
    cols: 4,
    timeLimitSec: 90,
    rings: [
      // Row 0
      { row: 0, col: 0, color: 'purple', angleDeg: -145 },
      { row: 0, col: 1, color: 'teal', angleDeg: -90 },
      { row: 0, col: 2, color: 'teal', angleDeg: -90 },
      { row: 0, col: 3, color: 'pink', angleDeg: 0 },
      // Row 1
      { row: 1, col: 0, color: 'lime', angleDeg: -150 },
      { row: 1, col: 1, color: 'red', angleDeg: 0, closed: true },
      { row: 1, col: 2, color: 'lime', angleDeg: -75 },
      { row: 1, col: 3, color: 'pink', angleDeg: 0 },
      // Row 2
      { row: 2, col: 0, color: 'teal', angleDeg: 10 },
      { row: 2, col: 1, color: 'lime', angleDeg: -155 },
      { row: 2, col: 2, color: 'teal', angleDeg: 15 },
      { row: 2, col: 3, color: 'teal', angleDeg: 180 },
      // Row 3
      { row: 3, col: 0, color: 'emerald', angleDeg: 10 },
      { row: 3, col: 1, color: 'emerald', angleDeg: 180 },
      { row: 3, col: 2, color: 'emerald', angleDeg: -85 },
      { row: 3, col: 3, color: 'emerald', angleDeg: 170 },
      // Row 4
      { row: 4, col: 0, color: 'teal', angleDeg: 180 },
      { row: 4, col: 1, color: 'lime', angleDeg: 90 },
      { row: 4, col: 2, color: 'red', angleDeg: 0, closed: true },
      { row: 4, col: 3, color: 'lime', angleDeg: -100 },
      // Row 5
      { row: 5, col: 0, color: 'teal', angleDeg: 165 },
      { row: 5, col: 1, color: 'teal', angleDeg: 90 },
      { row: 5, col: 2, color: 'blue', angleDeg: 0 },
    ],
    pairs: [
      // 仅保留与参考图一致的 5 处双头对称菱花扣
      { a: [0, 0], b: [0, 1] },
      { a: [0, 1], b: [0, 2] },
      { a: [0, 3], b: [1, 3] },
      { a: [3, 2], b: [3, 3] },
      { a: [4, 0], b: [5, 0] },
    ],
    attached: [
      // (1,1) 实心红环：焊有 4 个单头一体扣（上、左、右、下）
      { owner: [1, 1], target: [0, 1] },
      { owner: [1, 1], target: [1, 0] },
      { owner: [1, 1], target: [1, 2] },
      { owner: [1, 1], target: [2, 1] },
      // (4,2) 实心红环：焊有 4 个单头一体扣（上、左、右、下）
      { owner: [4, 2], target: [3, 2] },
      { owner: [4, 2], target: [4, 1] },
      { owner: [4, 2], target: [4, 3] },
      { owner: [4, 2], target: [5, 2] },
      // 其余单头一体扣（包含 1 环带 2 个单扣的连锁结构）
      { owner: [0, 2], target: [0, 3] },
      { owner: [1, 0], target: [2, 0] },
      { owner: [2, 0], target: [3, 0] },
      { owner: [1, 2], target: [2, 2] },
      { owner: [2, 1], target: [3, 1] },
      { owner: [3, 3], target: [2, 3] },
      { owner: [4, 1], target: [4, 0] },
      { owner: [5, 2], target: [5, 1] },
    ],
    rods: [
      {
        id: 'rod_u_green',
        shape: 'U',
        color: 'emerald',
        anchors: [
          { pos: [0, 3], dir: 'right' },
          { pos: [1, 3], dir: 'right' },
        ],
        exitDir: 'right',
      },
      {
        id: 'rod_l_purple',
        shape: 'L',
        color: 'purple',
        anchors: [{ pos: [5, 2], dir: 'right' }],
        exitDir: 'right',
      },
    ],
  }),

  // ==================== 第 3 关：寒冰玉阵（进阶破冰 + 双玉杆） ====================
  buildLevel({
    id: 3,
    title: '第 3 关',
    rows: 4,
    cols: 4,
    timeLimitSec: 100,
    rings: [
      { row: 0, col: 0, color: 'teal', angleDeg: 180 },
      { row: 0, col: 1, color: 'lime', angleDeg: -90 },
      { row: 0, col: 2, color: 'purple', angleDeg: 180, iceHp: 2 },
      { row: 0, col: 3, color: 'pink', angleDeg: -90 },

      { row: 1, col: 0, color: 'emerald', angleDeg: 90 },
      { row: 1, col: 1, color: 'red', angleDeg: 0, closed: true },
      { row: 1, col: 2, color: 'teal', angleDeg: 90 },
      { row: 1, col: 3, color: 'pink', angleDeg: 180 },

      { row: 2, col: 0, color: 'blue', angleDeg: -90 },
      { row: 2, col: 1, color: 'lime', angleDeg: 90, iceHp: 3 },
      { row: 2, col: 2, color: 'red', angleDeg: 0, closed: true },
      { row: 2, col: 3, color: 'emerald', angleDeg: 90 },

      { row: 3, col: 0, color: 'purple', angleDeg: 180 },
      { row: 3, col: 1, color: 'teal', angleDeg: -90 },
      { row: 3, col: 2, color: 'blue', angleDeg: 180 },
      { row: 3, col: 3, color: 'lime', angleDeg: 90 },
    ],
    pairs: [
      { a: [0, 0], b: [0, 1] },
      { a: [2, 0], b: [3, 0] },
      { a: [3, 2], b: [3, 3] },
    ],
    attached: [
      // 红环 (1,1) 带 3 个单扣；红环 (2,2) 带 3 个单扣
      { owner: [1, 1], target: [0, 1] },
      { owner: [1, 1], target: [1, 0] },
      { owner: [1, 1], target: [1, 2] },
      { owner: [2, 2], target: [2, 1] },
      { owner: [2, 2], target: [2, 3] },
      { owner: [2, 2], target: [3, 2] },
      // 带单扣的普通玉环（缺口避开焊扣位置）
      { owner: [0, 1], target: [0, 2] },
      { owner: [0, 2], target: [0, 3] },
      { owner: [2, 1], target: [2, 0] },
      { owner: [3, 0], target: [3, 1] },
    ],
    rods: [
      {
        id: 'rod_u_3',
        shape: 'U',
        color: 'emerald',
        anchors: [
          { pos: [0, 3], dir: 'right' },
          { pos: [1, 3], dir: 'right' },
        ],
        exitDir: 'right',
      },
      {
        id: 'rod_l_3',
        shape: 'L',
        color: 'purple',
        anchors: [{ pos: [3, 3], dir: 'right' }],
        exitDir: 'right',
      },
    ],
  }),

  // ==================== 第 4 关：连环玉锁（2 单扣 & 3 单扣玉环专项挑战） ====================
  buildLevel({
    id: 4,
    title: '第 4 关',
    rows: 5,
    cols: 4,
    timeLimitSec: 110,
    rings: [
      { row: 0, col: 0, color: 'purple', angleDeg: -135 },
      { row: 0, col: 1, color: 'teal', angleDeg: -90 },
      { row: 0, col: 2, color: 'lime', angleDeg: -90 },
      { row: 0, col: 3, color: 'pink', angleDeg: 0 },

      { row: 1, col: 0, color: 'emerald', angleDeg: 180 },
      { row: 1, col: 1, color: 'blue', angleDeg: 90 },
      { row: 1, col: 2, color: 'red', angleDeg: 0, closed: true },
      { row: 1, col: 3, color: 'pink', angleDeg: 0 },

      { row: 2, col: 0, color: 'teal', angleDeg: 180, iceHp: 2 },
      { row: 2, col: 1, color: 'lime', angleDeg: 90 },
      { row: 2, col: 2, color: 'emerald', angleDeg: -90 },
      { row: 2, col: 3, color: 'teal', angleDeg: 90 },

      { row: 3, col: 0, color: 'blue', angleDeg: 180 },
      { row: 3, col: 1, color: 'red', angleDeg: 0, closed: true },
      { row: 3, col: 2, color: 'purple', angleDeg: 135, iceHp: 3 },
      { row: 3, col: 3, color: 'lime', angleDeg: -90 },

      { row: 4, col: 0, color: 'emerald', angleDeg: 180 },
      { row: 4, col: 1, color: 'teal', angleDeg: 180 },
      { row: 4, col: 2, color: 'blue', angleDeg: 0 },
    ],
    pairs: [
      { a: [3, 0], b: [4, 0] },
    ],
    attached: [
      // (1,1) 蓝环焊有 2 个单扣（上、左），缺口在下方 90°，清空 (0,1)/(1,0) 后顺时针转到右侧脱出！
      { owner: [1, 1], target: [0, 1] },
      { owner: [1, 1], target: [1, 0] },
      { owner: [0, 1], target: [0, 0] },
      // (1,2) 红环焊有 3 个单扣（左、上、右）
      { owner: [1, 2], target: [1, 1] },
      { owner: [1, 2], target: [0, 2] },
      { owner: [1, 2], target: [1, 3] },
      { owner: [0, 2], target: [0, 3] },
      // (2,1) 绿环焊有 2 个单扣（左、右），清空 (2,0)/(2,2) 后直接向下方 (3,1) 红环滑出！
      { owner: [2, 1], target: [2, 0] },
      { owner: [2, 1], target: [2, 2] },
      // (2,2) 翠环焊有 2 个单扣（右、下），缺口在上方 -90°，清空 (2,3)/(3,2) 后逆时针滑出！
      { owner: [2, 2], target: [2, 3] },
      { owner: [2, 2], target: [3, 2] },
      { owner: [3, 2], target: [3, 3] },
      // (3,1) 红环焊有 3 个单扣（上、左、下）
      { owner: [3, 1], target: [2, 1] },
      { owner: [3, 1], target: [3, 0] },
      { owner: [3, 1], target: [4, 1] },
      { owner: [4, 1], target: [4, 2] },
    ],
    rods: [
      {
        id: 'rod_u_4',
        shape: 'U',
        color: 'emerald',
        anchors: [
          { pos: [0, 3], dir: 'right' },
          { pos: [1, 3], dir: 'right' },
        ],
        exitDir: 'right',
      },
      {
        id: 'rod_l_4',
        shape: 'L',
        color: 'purple',
        anchors: [{ pos: [4, 2], dir: 'right' }],
        exitDir: 'right',
      },
    ],
  }),
];

/** 全部 50 关（第 1~4 关手工精调 + 第 5~50 关递进难度确定性生成） */
export const LEVELS: LevelConfig[] = [
  ...HANDCRAFTED_LEVELS,
  ...Array.from({ length: 46 }, (_, i) => generateProgressiveLevel(i + 5)),
];
