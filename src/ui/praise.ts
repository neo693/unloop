export interface PraiseItem {
  text: string;
  tier: 1 | 2 | 3 | 4;
}

const TIER1: PraiseItem[] = [
  { text: '初出茅庐', tier: 1 },
  { text: '小试牛刀', tier: 1 },
  { text: '初露锋芒', tier: 1 },
  { text: '得心应手', tier: 1 },
];

const TIER2: PraiseItem[] = [
  { text: '渐入佳境', tier: 2 },
  { text: '行云流水', tier: 2 },
  { text: '游刃有余', tier: 2 },
  { text: '妙手解环', tier: 2 },
];

const TIER3: PraiseItem[] = [
  { text: '炉火纯青', tier: 3 },
  { text: '巧夺天工', tier: 3 },
  { text: '出神入化', tier: 3 },
  { text: '举重若轻', tier: 3 },
];

const TIER4: PraiseItem[] = [
  { text: '登峰造极', tier: 4 },
  { text: '鬼斧神工', tier: 4 },
  { text: '一代宗师', tier: 4 },
  { text: '无双解环', tier: 4 },
];

const CASCADE_ITEMS: PraiseItem[] = [
  { text: '一气呵成', tier: 3 },
  { text: '玉润珠连', tier: 3 },
  { text: '势如破竹', tier: 4 },
];

const FINAL_ITEMS: PraiseItem[] = [
  { text: '胜券在握', tier: 3 },
  { text: '功德圆满', tier: 4 },
];

function pick<T extends PraiseItem>(arr: T[], lastText: string): T {
  const candidates = arr.filter((item) => item.text !== lastText);
  const pool = candidates.length > 0 ? candidates : arr;
  return pool[Math.floor(Math.random() * pool.length)];
}

export class PraiseManager {
  private host: HTMLElement;
  private combo = 0;
  private clearsInLevel = 0;
  private lastClearMs = 0;
  private lastShowMs = 0;
  private lastText = '';

  constructor(host: HTMLElement) {
    this.host = host;
  }

  reset(): void {
    this.combo = 0;
    this.clearsInLevel = 0;
    this.lastClearMs = 0;
    this.lastShowMs = 0;
    this.host.innerHTML = '';
  }

  /**
   * 在玉环/玉杆消失的位置原地飘出无边框国风浮字
   */
  onClear(
    clearedCount: number,
    remaining: number,
    pos?: { x: number; y: number }
  ): void {
    const now = performance.now();
    if (this.lastClearMs > 0 && now - this.lastClearMs <= 5000) {
      this.combo += Math.max(1, clearedCount);
    } else {
      this.combo = Math.max(1, clearedCount);
    }
    this.lastClearMs = now;
    this.clearsInLevel += Math.max(1, clearedCount);

    if (remaining === 0) return;

    let item: PraiseItem | null = null;
    if (clearedCount >= 2) {
      item = pick(CASCADE_ITEMS, this.lastText);
    } else if (remaining === 2 || remaining === 1) {
      item = pick(FINAL_ITEMS, this.lastText);
    } else if (this.clearsInLevel === 1) {
      item = pick(TIER1, this.lastText);
    } else if (this.combo >= 7) {
      item = pick(TIER4, this.lastText);
    } else if (this.combo >= 5) {
      item = pick(TIER3, this.lastText);
    } else if (this.combo >= 3) {
      item = pick(TIER2, this.lastText);
    } else if (this.clearsInLevel % 2 === 0) {
      item = pick(TIER1, this.lastText);
    }

    if (!item) return;
    if (now - this.lastShowMs < 550 && clearedCount < 2) return;

    this.lastShowMs = now;
    this.lastText = item.text;
    this.spawnAt(item, pos, this.combo >= 3 ? this.combo : 0);
  }

  private spawnAt(
    item: PraiseItem,
    pos: { x: number; y: number } | undefined,
    comboCount: number
  ): void {
    const w = this.host.clientWidth || 360;
    const h = this.host.clientHeight || 540;
    const marginX = 68;
    const marginY = 44;

    const rawX = pos ? pos.x : w / 2;
    const rawY = pos ? pos.y : h * 0.35;
    const x = Math.max(marginX, Math.min(w - marginX, rawX));
    const y = Math.max(marginY, Math.min(h - marginY, rawY));

    const pop = document.createElement('div');
    pop.className = `praise-float tier-${item.tier}`;
    pop.style.left = `${x}px`;
    pop.style.top = `${y}px`;

    // 轻盈小星芒（无任何底框）
    const sparkCount = item.tier >= 3 ? 6 : 4;
    for (let i = 0; i < sparkCount; i++) {
      const sp = document.createElement('span');
      sp.className = 'praise-dot';
      const angle = (Math.PI * 2 * i) / sparkCount + (Math.random() - 0.5) * 0.45;
      const dist = 34 + Math.random() * 26;
      sp.style.setProperty('--tx', `${Math.cos(angle) * dist}px`);
      sp.style.setProperty('--ty', `${Math.sin(angle) * dist * 0.6 - 10}px`);
      pop.appendChild(sp);
    }

    const txt = document.createElement('span');
    txt.className = 'praise-word';
    txt.dataset.text = item.text;
    txt.textContent = item.text;
    pop.appendChild(txt);

    if (comboCount >= 3) {
      const sub = document.createElement('span');
      sub.className = 'praise-sub';
      sub.textContent = `×${comboCount}`;
      pop.appendChild(sub);
    }

    this.host.appendChild(pop);
    window.setTimeout(() => {
      pop.remove();
    }, 1150);
  }
}
