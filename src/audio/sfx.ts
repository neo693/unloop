/**
 * 基于 reffer.MP4 拆解的真实玉石-金属采样音效引擎（Web Audio API）
 * - 页面加载即预创建 AudioContext 并提前解码全部 MP3，确保首下点击/拖动零延迟有声
 * - 兼容 iOS Safari：在 touchstart / touchend / pointerdown / click 上持续解锁，不丢首音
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
  private decodePromises = new Map<SampleKey, Promise<AudioBuffer | null>>();
  private unlocked = false;
  muted = false;

  // 拖动连续播放控制
  private activeRubNode: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private lastRubTriggerMs = 0;
  private rubAlt = false;
  private rubStopTimer: number | null = null;

  attachAutoUnlock(): void {
    // 页面一加载就创建（挂起态）AudioContext 并完成所有 MP3 预解码，
    // 这样玩家第一次碰屏幕时缓冲早已就绪，绝不会因为异步解码丢掉前几下音效。
    this.ensureContext();
    this.preloadAll();

    const onGesture = () => {
      this.unlock();
      if (this.unlocked && this.ctx?.state === 'running') {
        window.removeEventListener('touchstart', onGesture, true);
        window.removeEventListener('touchend', onGesture, true);
        window.removeEventListener('pointerdown', onGesture, true);
        window.removeEventListener('pointerup', onGesture, true);
        window.removeEventListener('mousedown', onGesture, true);
        window.removeEventListener('click', onGesture, true);
      }
    };
    window.addEventListener('touchstart', onGesture, true);
    window.addEventListener('touchend', onGesture, true);
    window.addEventListener('pointerdown', onGesture, true);
    window.addEventListener('pointerup', onGesture, true);
    window.addEventListener('mousedown', onGesture, true);
    window.addEventListener('click', onGesture, true);
  }

  private ensureContext(): AudioContext | null {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 1.0;
      this.masterGain.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  private preloadAll(): void {
    for (const key of Object.keys(SAMPLE_URLS) as SampleKey[]) {
      void this.loadSample(key);
    }
  }

  private loadSample(key: SampleKey): Promise<AudioBuffer | null> {
    const existing = this.buffers.get(key);
    if (existing) return Promise.resolve(existing);

    const pending = this.decodePromises.get(key);
    if (pending) return pending;

    const ctx = this.ensureContext();
    if (!ctx) return Promise.resolve(null);

    const p = fetch(SAMPLE_URLS[key])
      .then((resp) => (resp.ok ? resp.arrayBuffer() : null))
      .then((ab) => (ab ? ctx.decodeAudioData(ab) : null))
      .then((buf) => {
        if (buf) this.buffers.set(key, buf);
        return buf;
      })
      .catch(() => null);

    this.decodePromises.set(key, p);
    return p;
  }

  unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    if (ctx.state !== 'running') {
      ctx
        .resume()
        .then(() => {
          if (ctx.state === 'running') {
            this.unlocked = true;
          }
        })
        .catch(() => {});
    } else {
      this.unlocked = true;
    }

    // 在用户手势同步调用栈内触发 1 帧静音缓冲，彻底唤醒 iOS Safari 音频硬件
    if (!this.unlocked) {
      try {
        const buf = ctx.createBuffer(1, 1, 22050);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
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
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    if (ctx.state !== 'running') {
      this.unlock();
    }

    if (speed < 0.04) return;

    if (this.rubStopTimer !== null) window.clearTimeout(this.rubStopTimer);
    this.rubStopTimer = window.setTimeout(() => {
      this.fadeOutActiveRub(0.05);
    }, 95);

    const nowMs = performance.now();
    const minInterval = 240 - Math.min(1, speed) * 65;
    if (nowMs - this.lastRubTriggerMs < minInterval) return;

    const key: SampleKey = this.rubAlt ? 'rotate2' : 'rotate';
    this.rubAlt = !this.rubAlt;
    const buf = this.buffers.get(key) ?? this.buffers.get('rotate');
    if (!buf) {
      void this.loadSample(key);
      return;
    }

    this.lastRubTriggerMs = nowMs;
    this.fadeOutActiveRub(0.03);

    const startNode = () => {
      if (this.muted || !this.ctx || !this.masterGain) return;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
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
    };

    if (ctx.state === 'suspended') {
      ctx.resume().then(startNode).catch(() => {});
    } else {
      startNode();
    }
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
      node.gain.gain.setValueAtTime(Math.max(0.0001, node.gain.gain.value), now);
      node.gain.gain.exponentialRampToValueAtTime(0.0001, now + fadeSec);
      node.src.stop(now + fadeSec + 0.01);
    } catch {
      // ignore
    }
  }

  // ==================== 瞬态音效 ====================

  play(kind: 'tick' | 'extract' | 'blocked' | 'rod' | 'ice' | 'win'): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    if (ctx.state !== 'running') {
      this.unlock();
      ctx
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

    const trigger = (buf: AudioBuffer | null) => {
      if (!buf || !this.ctx || !this.masterGain || this.muted) return;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = rate;

      const gain = this.ctx.createGain();
      gain.gain.value = vol;

      src.connect(gain);
      gain.connect(this.masterGain);
      src.start(0);
    };

    const cached = this.buffers.get(key);
    if (cached) {
      trigger(cached);
    } else {
      void this.loadSample(key).then(trigger);
    }
  }
}
