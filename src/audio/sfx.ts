/**
 * 基于 reffer.MP4 拆解的真实玉石-金属采样音效引擎（Web Audio API）
 * - 零延迟并发播放、原生手势自动解锁、拖动按真实采样随动触发并在停手时平滑收尾
 */
type SampleKey = 'rotate' | 'rotate2' | 'extract' | 'clink' | 'tap';

const SAMPLE_URLS: Record<SampleKey, string> = {
  rotate: './audio/rotate.mp3',
  rotate2: './audio/rotate2.mp3',
  extract: './audio/extract.mp3',
  clink: './audio/clink.mp3',
  tap: './audio/tap.mp3',
};

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private buffers = new Map<SampleKey, AudioBuffer>();
  private rawCache = new Map<SampleKey, ArrayBuffer>();
  private loadingPromise: Promise<void> | null = null;
  private unlocked = false;
  muted = false;

  // 拖动连续播放控制
  private activeRubNode: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private lastRubTriggerMs = 0;
  private rubAlt = false;
  private rubStopTimer: number | null = null;

  attachAutoUnlock(): void {
    // 提前预拉取音频二进制，首次点击解锁后立刻解码播放
    this.prefetchRaw();

    const onGesture = () => {
      this.unlock();
      if (this.ctx && this.ctx.state === 'running') {
        this.unlocked = true;
        window.removeEventListener('pointerdown', onGesture, true);
        window.removeEventListener('mousedown', onGesture, true);
        window.removeEventListener('touchstart', onGesture, true);
        window.removeEventListener('click', onGesture, true);
      }
    };
    window.addEventListener('pointerdown', onGesture, true);
    window.addEventListener('mousedown', onGesture, true);
    window.addEventListener('touchstart', onGesture, true);
    window.addEventListener('click', onGesture, true);
  }

  private prefetchRaw(): void {
    if (this.loadingPromise) return;
    this.loadingPromise = Promise.all(
      (Object.keys(SAMPLE_URLS) as SampleKey[]).map(async (key) => {
        try {
          const resp = await fetch(SAMPLE_URLS[key]);
          if (!resp.ok) return;
          const ab = await resp.arrayBuffer();
          this.rawCache.set(key, ab);
          if (this.ctx) {
            await this.decodeKey(key, ab);
          }
        } catch {
          // ignore
        }
      })
    ).then(() => {});
  }

  private async decodeKey(key: SampleKey, ab: ArrayBuffer): Promise<void> {
    if (!this.ctx || this.buffers.has(key)) return;
    try {
      const decoded = await this.ctx.decodeAudioData(ab.slice(0));
      this.buffers.set(key, decoded);
    } catch {
      // ignore
    }
  }

  private decodeAllCached(): void {
    for (const [key, ab] of this.rawCache) {
      if (!this.buffers.has(key)) {
        void this.decodeKey(key, ab);
      }
    }
  }

  unlock(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 1.0;
      this.masterGain.connect(this.ctx.destination);

      this.prefetchRaw();
      this.decodeAllCached();
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    if (!this.unlocked && this.ctx) {
      try {
        const buf = this.ctx.createBuffer(1, 1, 22050);
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        src.connect(this.ctx.destination);
        src.start(0);
      } catch {
        // ignore
      }
    }
  }

  // ==================== 拖动玉环 / 玉杆真实摩擦音效 ====================

  startRub(): void {
    if (this.muted) return;
    this.unlock();
    this.lastRubTriggerMs = 0;
  }

  /**
   * 随拖动速度触发原声玉石-金属摩擦片段；停手时平滑淡出
   * @param speed 归一化速度 [0, 1]
   */
  updateRub(speed: number): void {
    if (this.muted) return;
    if (!this.ctx || !this.masterGain) {
      this.unlock();
      return;
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    if (speed < 0.04) return;

    // 每次收到有效移动都重置停手静音计时
    if (this.rubStopTimer !== null) window.clearTimeout(this.rubStopTimer);
    this.rubStopTimer = window.setTimeout(() => {
      this.fadeOutActiveRub(0.05);
    }, 95);

    const nowMs = performance.now();
    // 间隔随转速微调（180ms ~ 250ms），避免同一声段高频堆叠
    const minInterval = 240 - Math.min(1, speed) * 65;
    if (nowMs - this.lastRubTriggerMs < minInterval) return;

    const key: SampleKey = this.rubAlt ? 'rotate2' : 'rotate';
    this.rubAlt = !this.rubAlt;
    const buf = this.buffers.get(key) ?? this.buffers.get('rotate');
    if (!buf) return;

    this.lastRubTriggerMs = nowMs;
    this.fadeOutActiveRub(0.03);

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    // 随转速轻微变化音高（0.94 ~ 1.12），更有真实物理跟随感
    src.playbackRate.value = 0.94 + Math.min(1, speed) * 0.18;

    const gain = this.ctx.createGain();
    const vol = 0.55 + Math.min(1, speed) * 0.45;
    gain.gain.setValueAtTime(vol, this.ctx.currentTime);

    src.connect(gain);
    gain.connect(this.masterGain);
    src.start(0);

    const node = { src, gain };
    this.activeRubNode = node;
    src.onended = () => {
      if (this.activeRubNode === node) {
        this.activeRubNode = null;
      }
    };
  }

  stopRub(): void {
    if (this.rubStopTimer !== null) {
      window.clearTimeout(this.rubStopTimer);
      this.rubStopTimer = null;
    }
    this.fadeOutActiveRub(0.06);
  }

  private fadeOutActiveRub(fadeSec: number): void {
    const node = this.activeRubNode;
    if (!node || !this.ctx) return;
    this.activeRubNode = null;
    const now = this.ctx.currentTime;
    try {
      node.gain.gain.cancelScheduledValues(now);
      node.gain.gain.setValueAtTime(node.gain.gain.value, now);
      node.gain.gain.exponentialRampToValueAtTime(0.0001, now + fadeSec);
      node.src.stop(now + fadeSec + 0.01);
    } catch {
      // ignore
    }
  }

  // ==================== 瞬态音效 ====================

  play(kind: 'tick' | 'extract' | 'blocked' | 'rod' | 'ice' | 'win'): void {
    if (this.muted) return;
    if (!this.ctx) this.unlock();
    if (!this.ctx || !this.masterGain) return;

    if (this.ctx.state === 'suspended') {
      this.ctx
        .resume()
        .then(() => this.emitSound(kind))
        .catch(() => {});
      return;
    }

    this.emitSound(kind);
  }

  private emitSound(
    kind: 'tick' | 'extract' | 'blocked' | 'rod' | 'ice' | 'win'
  ): void {
    switch (kind) {
      case 'tick':
        // 轻点旋转 45° 直接播原声玉环转动音效
        this.playSample('rotate', 0.85, 1.04);
        break;
      case 'extract':
        this.playSample('extract', 1.0, 1.0);
        break;
      case 'rod':
        this.playSample('extract', 0.95, 0.92);
        break;
      case 'ice':
        this.playSample('clink', 0.95, 1.45);
        break;
      case 'blocked':
        this.playSample('tap', 0.95, 1.0);
        break;
      case 'win':
        this.playSample('extract', 1.0, 1.0);
        window.setTimeout(() => this.playSample('extract', 0.85, 1.25), 140);
        window.setTimeout(() => this.playSample('extract', 0.9, 1.5), 290);
        break;
    }
  }

  private playSample(key: SampleKey, vol = 1.0, rate = 1.0): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const buf = this.buffers.get(key);
    if (!buf) {
      // 若尚未解码完成，尝试立即解码
      this.decodeAllCached();
      return;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;

    const gain = this.ctx.createGain();
    gain.gain.value = vol;

    src.connect(gain);
    gain.connect(this.masterGain);
    src.start(0);
  }
}
