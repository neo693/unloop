/**
 * 基于 reffer.MP4 拆解的真实玉石-金属采样音效引擎（iOS Safari 深度适配版）
 *
 * 解决 iOS Safari 首次触摸/解第一个环无声的 4 个关键点：
 * 1. 页面加载阶段只用 fetch 拉取原始字节 + OfflineAudioContext 预解码，
 *    避免在用户手势前创建挂起态 AudioContext 导致 iOS decodeAudioData 异常或静默失败；
 * 2. 设置 navigator.audioSession.type = 'playback'（iOS 17+）并播放极短静音 WAV <audio>，
 *    确保 iPhone 静音拨片开启时也能正常发声；
 * 3. 在 touchstart / touchend / pointerdown / pointerup / click 同步调用 ctx.resume() + 静音帧唤醒；
 * 4. 播放节点同步 start(0)，不把播放塞进 resume().then() 破坏 iOS 同步手势调用栈。
 */
type SampleKey = 'rotate' | 'rotate2' | 'extract' | 'clink' | 'tap';

const SAMPLE_URLS: Record<SampleKey, string> = {
  rotate: './audio/rotate.mp3',
  rotate2: './audio/rotate2.mp3',
  extract: './audio/extract.mp3',
  clink: './audio/clink.mp3',
  tap: './audio/tap.mp3',
};

// 极短 44-byte 静音 WAV（Data URI），用于在首次触摸时唤醒 iOS 硬件音频通道
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

function decodeAudioCompat(
  ctx: BaseAudioContext,
  ab: ArrayBuffer
): Promise<AudioBuffer> {
  return new Promise((resolve, reject) => {
    const copy = ab.slice(0);
    const maybePromise = ctx.decodeAudioData(copy, resolve, reject);
    if (maybePromise && typeof maybePromise.then === 'function') {
      maybePromise.then(resolve, reject);
    }
  });
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private rawBuffers = new Map<SampleKey, ArrayBuffer>();
  private buffers = new Map<SampleKey, AudioBuffer>();
  private decoding = new Set<SampleKey>();
  private preloadPromise: Promise<void> | null = null;
  private silentAudioEl: HTMLAudioElement | null = null;
  private silentElUnlocked = false;
  muted = false;

  // 拖动连续播放控制
  private activeRubNode: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private lastRubTriggerMs = 0;
  private rubAlt = false;
  private rubStopTimer: number | null = null;

  attachAutoUnlock(): void {
    this.setIOSPlaybackSession();

    // 预创建静音 <audio> 标签（playsinline），首次手势时同步触发
    try {
      const el = new Audio(SILENT_WAV_DATA_URI);
      el.setAttribute('playsinline', '');
      el.preload = 'auto';
      this.silentAudioEl = el;
    } catch {
      // ignore
    }

    // 页面加载立即拉取 MP3 原始字节，并用 OfflineAudioContext 提前解码
    this.preloadPromise = this.prefetchAndPredecode();

    const onGesture = () => {
      this.unlock();
    };
    // 持续保留轻量监听，兼容 iOS 切后台回来变为 'interrupted' 状态
    window.addEventListener('touchstart', onGesture, { capture: true, passive: true });
    window.addEventListener('touchend', onGesture, { capture: true, passive: true });
    window.addEventListener('pointerdown', onGesture, { capture: true, passive: true });
    window.addEventListener('pointerup', onGesture, { capture: true, passive: true });
    window.addEventListener('mousedown', onGesture, { capture: true, passive: true });
    window.addEventListener('click', onGesture, { capture: true, passive: true });
  }

  private setIOSPlaybackSession(): void {
    try {
      const nav = navigator as unknown as {
        audioSession?: { type: string };
      };
      if (nav.audioSession) {
        nav.audioSession.type = 'playback';
      }
    } catch {
      // ignore
    }
  }

  /** 等待音频资源拉取与预解码完成（带超时兜底与进度回调） */
  async waitForPreload(
    onProgress?: (done: number, total: number) => void,
    timeoutMs = 2000
  ): Promise<void> {
    const keys = Object.keys(SAMPLE_URLS) as SampleKey[];
    const total = keys.length;
    if (!this.preloadPromise) {
      this.preloadPromise = this.prefetchAndPredecode(onProgress);
    } else if (onProgress) {
      onProgress(this.rawBuffers.size, total);
    }
    await Promise.race([
      this.preloadPromise,
      new Promise<void>((r) => window.setTimeout(r, timeoutMs)),
    ]);
  }

  private prefetchAndPredecode(
    onProgress?: (done: number, total: number) => void
  ): Promise<void> {
    const OfflineCtx =
      window.OfflineAudioContext ||
      (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
        .webkitOfflineAudioContext;
    const offline = OfflineCtx ? new OfflineCtx(1, 1, 44100) : null;
    const keys = Object.keys(SAMPLE_URLS) as SampleKey[];
    let completed = 0;

    return Promise.all(
      keys.map((key) =>
        fetch(SAMPLE_URLS[key])
          .then((r) => (r.ok ? r.arrayBuffer() : null))
          .then(async (ab) => {
            if (!ab) return;
            this.rawBuffers.set(key, ab);
            const decoder: BaseAudioContext | null = this.ctx ?? offline;
            if (decoder) {
              await this.decodeFromRaw(key, decoder);
            }
          })
          .catch(() => {})
          .finally(() => {
            completed++;
            onProgress?.(completed, keys.length);
          })
      )
    ).then(() => {});
  }

  private decodeFromRaw(
    key: SampleKey,
    decoder: BaseAudioContext
  ): Promise<void> {
    if (this.buffers.has(key) || this.decoding.has(key)) {
      return Promise.resolve();
    }
    const raw = this.rawBuffers.get(key);
    if (!raw) return Promise.resolve();
    this.decoding.add(key);
    return decodeAudioCompat(decoder, raw)
      .then((buf) => {
        this.buffers.set(key, buf);
      })
      .catch(() => {})
      .finally(() => {
        this.decoding.delete(key);
      });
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

      // 若有尚未解码的原始音频，立刻用新建的 AudioContext 解码
      for (const key of this.rawBuffers.keys()) {
        this.decodeFromRaw(key, this.ctx);
      }
    }
    return this.ctx;
  }

  /**
   * 必须在同步用户手势调用栈内调用：
   * 1. 创建/恢复 AudioContext
   * 2. 同步播 1 帧静音缓冲唤醒 Web Audio 硬件管线
   * 3. 同步触发一次静音 <audio> 解除 iOS 静音模式限制
   */
  unlock(): void {
    this.setIOSPlaybackSession();
    const ctx = this.ensureContext();
    if (!ctx) return;

    const needsResume = ctx.state !== 'running';
    if (needsResume) {
      try {
        void ctx.resume();
      } catch {
        // ignore
      }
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

    if (!this.silentElUnlocked && this.silentAudioEl) {
      this.silentElUnlocked = true;
      const p = this.silentAudioEl.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          this.silentElUnlocked = false;
        });
      }
    }
  }

  // ==================== 拖动玉环 / 玉杆真实摩擦音效 ====================

  startRub(): void {
    if (this.muted) return;
    this.unlock();
    this.lastRubTriggerMs = 0;
  }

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
      this.decodeFromRaw(key, ctx);
      return;
    }

    this.lastRubTriggerMs = nowMs;
    this.fadeOutActiveRub(0.03);

    // 同步直接启动节点，避免异步 .then() 脱离 iOS 手势上下文
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 0.94 + Math.min(1, speed) * 0.18;

    const gain = ctx.createGain();
    const vol = 0.55 + Math.min(1, speed) * 0.45;
    gain.gain.setValueAtTime(vol, ctx.currentTime);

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
    this.unlock();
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
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    const buf = this.buffers.get(key);
    if (buf) {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = rate;

      const gain = ctx.createGain();
      gain.gain.value = vol;

      src.connect(gain);
      gain.connect(this.masterGain);
      src.start(0);
      return;
    }

    // 极端弱网兜底：若 AudioBuffer 尚未解码完，直接用 HTMLAudio 瞬时播放，不丢第一声
    this.decodeFromRaw(key, ctx);
    try {
      const fallback = new Audio(SAMPLE_URLS[key]);
      fallback.setAttribute('playsinline', '');
      fallback.volume = Math.max(0, Math.min(1, vol));
      fallback.playbackRate = rate;
      void fallback.play().catch(() => {});
    } catch {
      // ignore
    }
  }
}
