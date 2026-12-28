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
