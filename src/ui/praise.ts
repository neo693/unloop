export interface PraiseItem {
  text: string;
  seal: string;
  tier: 1 | 2 | 3 | 4;
}

const TIER1: PraiseItem[] = [
  { text: '初出茅庐', seal: '启', tier: 1 },
  { text: '小试牛刀', seal: '巧', tier: 1 },
  { text: '初露锋芒', seal: '润', tier: 1 },
  { text: '得心应手', seal: '顺', tier: 1 },
];

const TIER2: PraiseItem[] = [
  { text: '渐入佳境', seal: '妙', tier: 2 },
  { text: '行云流水', seal: '畅', tier: 2 },
  { text: '游刃有余', seal: '雅', tier: 2 },
  { text: '妙手解环', seal: '灵', tier: 2 },
];

const TIER3: PraiseItem[] = [
  { text: '炉火纯青', seal: '绝', tier: 3 },
  { text: '巧夺天工', seal: '奇', tier: 3 },
  { text: '出神入化', seal: '臻', tier: 3 },
  { text: '举重若轻', seal: '逸', tier: 3 },
];

const TIER4: PraiseItem[] = [
  { text: '登峰造极', seal: '神', tier: 4 },
  { text: '鬼斧神工', seal: '圣', tier: 4 },
  { text: '一代宗师', seal: '尊', tier: 4 },
  { text: '无双解环', seal: '王', tier: 4 },
];

const CASCADE_ITEMS: PraiseItem[] = [
  { text: '一气呵成', seal: '连', tier: 3 },
  { text: '玉润珠连', seal: '双', tier: 3 },
  { text: '势如破竹', seal: '破', tier: 4 },
];

const FINAL_ITEMS: PraiseItem[] = [
  { text: '胜券在握', seal: '稳', tier: 3 },
  { text: '功德圆满', seal: '成', tier: 4 },
];

function pick<T>(arr: T[], lastText: string): T {
  const candidates = arr.filter(
    (item) => (item as unknown as PraiseItem).text !== lastText
  );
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
  private activeEl: HTMLElement | null = null;
  private removeTimer: number | null = null;

  constructor(host: HTMLElement) {
    this.host = host;
  }

  reset(): void {
    this.combo = 0;
    this.clearsInLevel = 0;
    this.lastClearMs = 0;
    this.lastShowMs = 0;
    this.clearCurrent();
  }

  /**
   * 玩家每成功解开玉环或拉出玉杆时调用
   * @param clearedCount 本次解开/连锁弹出的数量
   * @param remaining 盘面剩余数量
   */
  onClear(clearedCount: number, remaining: number): void {
    const now = performance.now();
    // 5 秒内连续解环累计连击
    if (this.lastClearMs > 0 && now - this.lastClearMs <= 5000) {
      this.combo += Math.max(1, clearedCount);
    } else {
      this.combo = Math.max(1, clearedCount);
    }
    this.lastClearMs = now;
    this.clearsInLevel += Math.max(1, clearedCount);

    // 通关最后一击交给通关弹窗，不遮挡结算
    if (remaining === 0) return;

    // 决定触发哪一档彩虹屁（兼顾节奏感，不高频刷屏）
    let item: PraiseItem | null = null;
    let showComboBadge = false;

    if (clearedCount >= 2) {
      // 连锁多消必触发
      item = pick(CASCADE_ITEMS, this.lastText);
      showComboBadge = this.combo >= 2;
    } else if (remaining === 2 || remaining === 1) {
      // 收官冲刺
      item = pick(FINAL_ITEMS, this.lastText);
      showComboBadge = this.combo >= 3;
    } else if (this.clearsInLevel === 1) {
      // 开局第一环：必出“初出茅庐 / 小试牛刀”给足正反馈
      item = pick(TIER1, this.lastText);
    } else if (this.combo >= 7) {
      item = pick(TIER4, this.lastText);
      showComboBadge = true;
    } else if (this.combo >= 5) {
      item = pick(TIER3, this.lastText);
      showComboBadge = true;
    } else if (this.combo >= 3) {
      item = pick(TIER2, this.lastText);
      showComboBadge = true;
    } else if (this.clearsInLevel % 3 === 0) {
      item = pick(TIER1, this.lastText);
    }

    if (!item) return;
    // 冷却防重叠（至少间隔 950ms，除非达到更高档或连锁多消）
    if (now - this.lastShowMs < 950 && clearedCount < 2 && item.tier < 3) {
      return;
    }

    this.lastShowMs = now;
    this.lastText = item.text;
    this.spawnBanner(item, showComboBadge ? this.combo : 0);
  }

  private clearCurrent(): void {
    if (this.removeTimer !== null) {
      window.clearTimeout(this.removeTimer);
      this.removeTimer = null;
    }
    if (this.activeEl) {
      this.activeEl.remove();
      this.activeEl = null;
    }
  }

  private spawnBanner(item: PraiseItem, comboCount: number): void {
    this.clearCurrent();

    const wrap = document.createElement('div');
    wrap.className = `praise-pop tier-${item.tier}`;

    // 背景水墨金晕飘带
    const ribbon = document.createElement('div');
    ribbon.className = 'praise-ribbon';
    wrap.appendChild(ribbon);

    // 环绕星芒/花瓣粒子
    const sparkCount = item.tier >= 3 ? 10 : 6;
    for (let i = 0; i < sparkCount; i++) {
      const sp = document.createElement('span');
      sp.className = i % 2 === 0 ? 'praise-spark petal' : 'praise-spark star';
      const angle = (Math.PI * 2 * i) / sparkCount + (Math.random() - 0.5) * 0.4;
      const dist = 54 + Math.random() * 48;
      sp.style.setProperty('--tx', `${Math.cos(angle) * dist}px`);
      sp.style.setProperty('--ty', `${Math.sin(angle) * dist * 0.55 - 12}px`);
      sp.style.setProperty('--delay', `${(Math.random() * 0.14).toFixed(2)}s`);
      wrap.appendChild(sp);
    }

    // 主体行：书法四字 + 朱红印章
    const mainRow = document.createElement('div');
    mainRow.className = 'praise-main';

    const title = document.createElement('span');
    title.className = 'praise-text';
    title.dataset.text = item.text;
    title.textContent = item.text;

    const seal = document.createElement('span');
    seal.className = 'praise-seal';
    seal.textContent = item.seal;

    mainRow.appendChild(title);
    mainRow.appendChild(seal);
    wrap.appendChild(mainRow);

    if (comboCount >= 2) {
      const sub = document.createElement('div');
      sub.className = 'praise-combo';
      sub.textContent = `连解 ×${comboCount}`;
      wrap.appendChild(sub);
    }

    this.host.appendChild(wrap);
    this.activeEl = wrap;

    this.removeTimer = window.setTimeout(() => {
      wrap.remove();
      if (this.activeEl === wrap) {
        this.activeEl = null;
      }
    }, 1550);
  }
}
