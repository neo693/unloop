export type Dir = 'right' | 'down' | 'left' | 'up';

export type JadeColor =
  | 'emerald'
  | 'teal'
  | 'lime'
  | 'pink'
  | 'purple'
  | 'blue'
  | 'red';

export type LockColor = 'gold' | 'crimson' | 'azure';

export interface RingEntity {
  id: string;
  row: number;
  col: number;
  color: JadeColor;
  /** 实心闭合环（无缺口，不可旋转，需周围卡扣全解后自动脱出） */
  closed?: boolean;
  /** 当前缺口中心朝向（弧度，0=右, π/2=下, π=左, -π/2=上） */
  angle: number;
  /** 缺口开口总弧度（默认约 1.04 rad ≈ 60°） */
  gapAngle: number;
  /** 冰层耐久（>0 时锁定不可旋转/脱扣，其他环或玉杆移除时 -1） */
  iceHp?: number;
  /** 若携带同色钥匙，该环脱出时自动解开场上所有同色玉锁 */
  keyColor?: LockColor;
  /** 若被同色玉锁锁定，须先解开对应钥匙环才可旋转/脱扣 */
  lockedByColor?: LockColor;
  removed: boolean;
}

export interface PairClasp {
  id: string;
  kind: 'pair';
  aId: string;
  bId: string;
  /** 从 aId 指向 bId 的方向 */
  dirFromA: Dir;
  removed: boolean;
}

/**
 * 单头一体如意扣：银扣套筒固定焊死在 ownerId 玉环上（随该环一体旋转），
 * 雕花扣头伸向并钩住邻居 targetId。
 * - targetId 未移走时，ownerId 因扣头顶住邻居而无法自由旋转（拖动时小幅弹性扭动回弹）；
 * - targetId 移走后，ownerId 解除阻挡，带着一体银扣自由旋转脱出。
 */
export interface AttachedClasp {
  id: string;
  kind: 'attached';
  ownerId: string;
  targetId: string;
  /** 从 ownerId 指向 targetId 的方向 */
  dirFromOwner: Dir;
  removed: boolean;
}

export interface RodClasp {
  id: string;
  kind: 'rod';
  rodId: string;
  ringId: string;
  /** 卡扣位于 ringId 的哪一侧 */
  dirFromRing: Dir;
  removed: boolean;
}

export type ClaspEntity = PairClasp | AttachedClasp | RodClasp;

export interface RodAnchor {
  ringId: string;
  dir: Dir;
}

export interface RodEntity {
  id: string;
  shape: 'U' | 'L';
  color: JadeColor;
  anchors: RodAnchor[];
  exitDir: Dir;
  removed: boolean;
}

export interface LevelConfig {
  id: number;
  title: string;
  subtitle?: string;
  rows: number;
  cols: number;
  timeLimitSec: number;
  rings: RingEntity[];
  clasps: ClaspEntity[];
  rods: RodEntity[];
}

export interface RingClaspRef {
  clasp: ClaspEntity;
  dir: Dir;
  angle: number;
}

export interface KeyUnlockEvent {
  color: LockColor;
  fromRingId: string;
  toRingIds: string[];
}

export interface ExtractionResult {
  extractedRingIds: string[];
  removedClaspIds: string[];
  meltedRingIds: string[];
  unlockedEvents: KeyUnlockEvent[];
  won: boolean;
}

export type HintAction =
  | {
      type: 'rotate-ring';
      ringId: string;
      targetDir: Dir;
      targetAngle: number;
      reason: 'extract' | 'align-rod';
      rodId?: string;
    }
  | {
      type: 'pull-rod';
      rodId: string;
      exitDir: Dir;
    };
