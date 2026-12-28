import type { Dir } from './types.ts';

export const TWO_PI = Math.PI * 2;

export function normalizeAngle(rad: number): number {
  let a = rad % TWO_PI;
  if (a <= -Math.PI) a += TWO_PI;
  if (a > Math.PI) a -= TWO_PI;
  return a;
}

/** 返回两角之间的最小无符号夹角 [0, Math.PI] */
export function angularDiff(a: number, b: number): number {
  return Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
}

/** 返回从 from 到 to 的最短有符号增量 [-Math.PI, Math.PI] */
export function shortestAngleDelta(from: number, to: number): number {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

export function dirToAngle(dir: Dir): number {
  switch (dir) {
    case 'right':
      return 0;
    case 'down':
      return Math.PI / 2;
    case 'left':
      return Math.PI;
    case 'up':
      return -Math.PI / 2;
  }
}

export function oppositeDir(dir: Dir): Dir {
  switch (dir) {
    case 'right':
      return 'left';
    case 'left':
      return 'right';
    case 'down':
      return 'up';
    case 'up':
      return 'down';
  }
}

export function dirToVec(dir: Dir): { x: number; y: number } {
  switch (dir) {
    case 'right':
      return { x: 1, y: 0 };
    case 'left':
      return { x: -1, y: 0 };
    case 'down':
      return { x: 0, y: 1 };
    case 'up':
      return { x: 0, y: -1 };
  }
}

export function isGapAligned(
  ringAngle: number,
  targetAngle: number,
  toleranceRad: number
): boolean {
  return angularDiff(ringAngle, targetAngle) <= toleranceRad;
}

export const CLASP_COLLISION_MIN_SEP_RAD = 0.36;

/**
 * 判断一枚焊有多枚一体单头银扣的玉环，能否从 startGap 旋转到 targetGap
 * （顺时针或逆时针任一路径），且途中所有一体银扣均不与外部固定卡扣碰撞。
 */
export function canRotateGapWithoutCollision(
  startGap: number,
  targetGap: number,
  ownedClaspAnglesAtStart: number[],
  externalClaspAngles: number[],
  minSepRad = CLASP_COLLISION_MIN_SEP_RAD
): boolean {
  if (ownedClaspAnglesAtStart.length === 0 || externalClaspAngles.length === 0) {
    return true;
  }

  // 计算从 startGap 到 targetGap 的顺时针正向增量 [0, 2π) 与逆时针负向增量 (-2π, 0]
  const rawDiff = normalizeAngle(targetGap - startGap);
  const cwDelta = rawDiff >= 0 ? rawDiff : rawDiff + TWO_PI;
  const ccwDelta = rawDiff <= 0 ? rawDiff : rawDiff - TWO_PI;

  const pathClear = (totalDelta: number): boolean => {
    const steps = Math.max(1, Math.ceil(Math.abs(totalDelta) / 0.08));
    for (let s = 1; s <= steps; s++) {
      const d = (totalDelta * s) / steps;
      for (const baseA of ownedClaspAnglesAtStart) {
        const curA = normalizeAngle(baseA + d);
        for (const extA of externalClaspAngles) {
          if (angularDiff(curA, extA) < minSepRad) {
            return false;
          }
        }
      }
    }
    return true;
  };

  return pathClear(cwDelta) || pathClear(ccwDelta);
}
