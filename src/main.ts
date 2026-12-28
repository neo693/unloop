import './ui/style.css';
import { SoundEngine } from './audio/sfx.ts';
import { GameEngine } from './core/engine.ts';
import { getNextHint } from './core/solver.ts';
import { LEVELS } from './levels/levels.ts';
import { JadeBoardRenderer } from './renderer/scene.ts';
import { PraiseManager } from './ui/praise.ts';

const pixiRoot = document.getElementById('pixi-root')!;
const levelTitleEl = document.getElementById('level-title')!;
const levelSubtitleEl = document.getElementById('level-subtitle')!;
const timerFillEl = document.getElementById('timer-fill')!;
const timerTextEl = document.getElementById('timer-text')!;
const progressBadgeEl = document.getElementById('progress-badge')!;
const hintBannerEl = document.getElementById('hint-banner')!;
const praiseStageEl = document.getElementById('praise-stage')!;
const toastEl = document.getElementById('toast')!;

const btnSound = document.getElementById('btn-sound')!;
const iconSoundOn = document.getElementById('icon-sound-on')!;
const iconSoundOff = document.getElementById('icon-sound-off')!;
const propBarEl = document.getElementById('prop-bar')!;
const removeBannerEl = document.getElementById('remove-banner')!;
const btnRemove = document.getElementById('btn-remove') as HTMLButtonElement;
const btnHint = document.getElementById('btn-hint') as HTMLButtonElement;
const btnReset = document.getElementById('btn-reset') as HTMLButtonElement;
const countRemoveEl = document.getElementById('count-remove')!;
const countHintEl = document.getElementById('count-hint')!;

const modalOverlay = document.getElementById('modal-overlay')!;
const modalTitle = document.getElementById('modal-title')!;
const modalDesc = document.getElementById('modal-desc')!;
const modalActions = document.getElementById('modal-actions')!;

const splashEl = document.getElementById('splash-loading')!;
const splashBarFill = document.getElementById('splash-bar-fill')!;
const splashStatus = document.getElementById('splash-status')!;
const splashPercent = document.getElementById('splash-percent')!;

function setSplashProgress(pct: number, text: string): void {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  splashBarFill.style.width = `${clamped}%`;
  splashPercent.textContent = `${clamped}%`;
  splashStatus.textContent = text;
}

const STORAGE_KEY_LEVEL = 'unloop_jade_level_idx';

function loadSavedLevelIdx(): number {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_LEVEL);
    if (raw !== null) {
      const parsed = Number.parseInt(raw, 10);
      if (Number.isInteger(parsed) && parsed >= 0 && parsed < LEVELS.length) {
        return parsed;
      }
    }
  } catch {
    // ignore storage errors
  }
  return 0;
}

function saveLevelIdx(idx: number): void {
  try {
    localStorage.setItem(STORAGE_KEY_LEVEL, String(idx));
  } catch {
    // ignore storage errors
  }
}

const sfx = new SoundEngine();
sfx.attachAutoUnlock();
const praise = new PraiseManager(praiseStageEl);

let currentLevelIdx = loadSavedLevelIdx();
let engine = new GameEngine(LEVELS[currentLevelIdx]);
let timeLeft = engine.state.timeLimitSec;
let timerHandle: number | null = null;
let removeCharges = 2;
let hintCharges = 3;
let removeModeActive = false;
let toastTimer: number | null = null;

function showToast(msg: string, ms = 1800): void {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.classList.add('hidden');
  }, ms);
}

function hideModal(): void {
  modalOverlay.classList.add('hidden');
}

function openModal(
  title: string,
  desc: string,
  buttons: { label: string; primary?: boolean; onClick: () => void }[]
): void {
  modalTitle.textContent = title;
  modalDesc.textContent = desc;
  modalActions.innerHTML = '';
  for (const b of buttons) {
    const el = document.createElement('button');
    el.className = `modal-btn ${b.primary ? 'primary' : 'secondary'}`;
    el.textContent = b.label;
    el.onclick = () => {
      hideModal();
      b.onClick();
    };
    modalActions.appendChild(el);
  }
  modalOverlay.classList.remove('hidden');
}

function updateHud(): void {
  levelTitleEl.textContent = engine.state.title;
  if (engine.state.subtitle) {
    levelSubtitleEl.textContent = engine.state.subtitle;
    levelSubtitleEl.classList.remove('hidden');
  } else {
    levelSubtitleEl.classList.add('hidden');
  }
  progressBadgeEl.textContent = `剩余 ${engine.getRemainingCount()}`;
  countRemoveEl.textContent = `${removeCharges}`;
  countHintEl.textContent = `${hintCharges}`;
  btnRemove.disabled = removeCharges <= 0;
  btnHint.disabled = hintCharges <= 0;
  btnRemove.classList.toggle('active', removeModeActive);
  propBarEl.classList.toggle('hidden', removeModeActive);
  removeBannerEl.classList.toggle('hidden', !removeModeActive);

  const ratio = Math.max(0, timeLeft / engine.state.timeLimitSec);
  timerFillEl.style.width = `${ratio * 100}%`;
  timerFillEl.classList.toggle('danger', timeLeft <= 15);
  timerTextEl.textContent = `${Math.ceil(timeLeft)}`;
}

function stopTimer(): void {
  if (timerHandle !== null) {
    window.clearInterval(timerHandle);
    timerHandle = null;
  }
}

function startTimer(): void {
  stopTimer();
  timerHandle = window.setInterval(() => {
    if (!modalOverlay.classList.contains('hidden')) return;
    timeLeft = Math.max(0, timeLeft - 0.25);
    updateHud();
    if (timeLeft <= 0) {
      stopTimer();
      openModal('时间到', '差一点就能全部解开了，再试一次吧！', [
        { label: '重新挑战', primary: true, onClick: () => loadLevel(currentLevelIdx) },
      ]);
    }
  }, 250);
}

const renderer = new JadeBoardRenderer(pixiRoot, {
  onFirstInteract: () => sfx.unlock(),
  onMoveFeedback: (kind) => sfx.play(kind),
  onDragSound: (phase, speed) => {
    if (phase === 'start') sfx.startRub();
    else if (phase === 'move') sfx.updateRub(speed ?? 0);
    else sfx.stopRub();
  },
  onStateChanged: () => updateHud(),
  onClearPraise: (clearedCount, remaining, pos) => {
    praise.onClear(clearedCount, remaining, pos);
  },
  onHintCleared: () => {
    hintBannerEl.classList.add('hidden');
  },
  onRemovePropConsumed: () => {
    removeCharges = Math.max(0, removeCharges - 1);
    removeModeActive = false;
    updateHud();
  },
  onWin: () => {
    stopTimer();
    const hasNext = currentLevelIdx < LEVELS.length - 1;
    if (hasNext) {
      saveLevelIdx(currentLevelIdx + 1);
    }
    openModal(
      `${engine.state.title} 通关！`,
      `玉环尽解，剩余时间 ${Math.ceil(timeLeft)} 秒。`,
      hasNext
        ? [
            { label: '重玩本关', onClick: () => loadLevel(currentLevelIdx) },
            {
              label: '下一关',
              primary: true,
              onClick: () => loadLevel(currentLevelIdx + 1),
            },
          ]
        : [
            {
              label: '从第 1 关重来',
              primary: true,
              onClick: () => loadLevel(0),
            },
          ]
    );
  },
});

function loadLevel(idx: number, autoStartTimer = true): void {
  currentLevelIdx = Math.max(0, Math.min(LEVELS.length - 1, idx));
  saveLevelIdx(currentLevelIdx);
  engine = new GameEngine(LEVELS[currentLevelIdx]);
  timeLeft = engine.state.timeLimitSec;
  removeCharges = 2;
  hintCharges = 3;
  removeModeActive = false;
  hintBannerEl.classList.add('hidden');
  praise.reset();
  hideModal();
  renderer.loadLevel(engine);
  updateHud();
  if (autoStartTimer) {
    startTimer();
  }
}

// 按钮绑定
btnReset.onclick = () => {
  sfx.unlock();
  loadLevel(currentLevelIdx);
  showToast('已重置当前关卡');
};

btnRemove.onclick = () => {
  sfx.unlock();
  if (removeCharges <= 0) return;
  removeModeActive = true;
  renderer.setRemoveMode(true);
  updateHud();
};

removeBannerEl.onclick = () => {
  sfx.unlock();
  removeModeActive = false;
  renderer.setRemoveMode(false);
  updateHud();
};

btnHint.onclick = () => {
  sfx.unlock();
  if (renderer.hasActiveHint()) {
    sfx.play('tick');
    return;
  }
  if (hintCharges <= 0) return;
  const hint = getNextHint(engine.state);
  if (!hint) {
    showToast('当前盘面已无可用步骤');
    return;
  }
  sfx.play('tick');
  hintCharges--;
  renderer.showHint(hint);
  hintBannerEl.textContent =
    hint.type === 'pull-rod'
      ? '拉出发光玉杆，必要时移动其他玉环！'
      : '消除发光玉环，必要时移动其他玉环！';
  hintBannerEl.classList.remove('hidden');
  updateHud();
};

btnSound.onclick = () => {
  sfx.unlock();
  sfx.muted = !sfx.muted;
  btnSound.classList.toggle('muted', sfx.muted);
  iconSoundOn.classList.toggle('hidden', sfx.muted);
  iconSoundOff.classList.toggle('hidden', !sfx.muted);
  if (!sfx.muted) sfx.play('tick');
  showToast(sfx.muted ? '音效已关闭' : '音效已开启');
};

// 禁用移动端/桌面端双击缩放、长按菜单、文本选中、iOS 长按放大镜与双指缩放
document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault(), {
  passive: false,
});
document.addEventListener('selectstart', (e) => e.preventDefault());
document.addEventListener('gesturestart', (e) => e.preventDefault(), {
  passive: false,
});
document.addEventListener('gesturechange', (e) => e.preventDefault(), {
  passive: false,
});

// 仅拦截 touchmove（非按钮区域）以禁止页面滚动与 iOS 拖拽放大镜，
// 放行 touchstart 让 iOS Safari 正常识别用户首次手势以立即解锁音频
document.addEventListener(
  'touchmove',
  (e) => {
    const isBtn =
      e.target instanceof Element && Boolean(e.target.closest('button'));
    if (!isBtn) {
      e.preventDefault();
    }
  },
  { passive: false }
);

let lastTouchEndMs = 0;
document.addEventListener(
  'touchend',
  (e) => {
    const now = Date.now();
    const isBtn =
      e.target instanceof Element && Boolean(e.target.closest('button'));
    if (!isBtn && now - lastTouchEndMs <= 300) {
      e.preventDefault();
    }
    lastTouchEndMs = now;
  },
  { passive: false }
);

// 启动渲染器并驱动真实加载进度
async function bootstrap(): Promise<void> {
  setSplashProgress(22, '初始化渲染引擎...');
  await Promise.all([
    renderer.init(),
    Promise.race([
      document.fonts?.ready ?? Promise.resolve(),
      new Promise<void>((r) => window.setTimeout(r, 700)),
    ]),
  ]);

  setSplashProgress(48, '加载玉石音效...');
  await sfx.waitForPreload((done, total) => {
    setSplashProgress(48 + (done / total) * 28, '加载玉石音效...');
  }, 1800);

  setSplashProgress(82, '打磨冰种玉环...');
  // 让出一帧确保进度条先刷到 82%，再构建首关 SDF 纹理
  await new Promise<void>((r) => requestAnimationFrame(() => r()));
  loadLevel(currentLevelIdx, false);

  setSplashProgress(100, '准备就绪');
  await new Promise<void>((r) => window.setTimeout(r, 220));
  splashEl.classList.add('done');
  startTimer();
}

void bootstrap();
