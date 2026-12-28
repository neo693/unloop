export type EaseFn = (t: number) => number;

export const Ease = {
  linear: (t: number) => t,
  outQuad: (t: number) => 1 - (1 - t) * (1 - t),
  outCubic: (t: number) => 1 - Math.pow(1 - t, 3),
  inCubic: (t: number) => t * t * t,
  outBack: (t: number) => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  },
  inOutQuad: (t: number) =>
    t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2,
};

interface ActiveTween {
  elapsed: number;
  duration: number;
  ease: EaseFn;
  onUpdate: (eased: number, raw: number) => void;
  onComplete?: () => void;
  tag?: string;
}

export class TweenManager {
  private tweens: ActiveTween[] = [];

  add(opts: {
    duration: number;
    ease?: EaseFn;
    onUpdate: (eased: number, raw: number) => void;
    onComplete?: () => void;
    tag?: string;
  }): void {
    if (opts.tag) {
      this.cancelTag(opts.tag);
    }
    this.tweens.push({
      elapsed: 0,
      duration: Math.max(0.001, opts.duration),
      ease: opts.ease ?? Ease.outCubic,
      onUpdate: opts.onUpdate,
      onComplete: opts.onComplete,
      tag: opts.tag,
    });
  }

  cancelTag(tag: string): void {
    this.tweens = this.tweens.filter((t) => t.tag !== tag);
  }

  clear(): void {
    this.tweens = [];
  }

  update(dtSec: number): void {
    if (this.tweens.length === 0) return;
    const next: ActiveTween[] = [];
    for (const tw of this.tweens) {
      tw.elapsed += dtSec;
      const raw = Math.min(1, tw.elapsed / tw.duration);
      const eased = tw.ease(raw);
      tw.onUpdate(eased, raw);
      if (raw >= 1) {
        tw.onComplete?.();
      } else {
        next.push(tw);
      }
    }
    this.tweens = next;
  }
}
