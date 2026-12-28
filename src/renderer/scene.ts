import {
  Application,
  Container,
  FederatedPointerEvent,
  Graphics,
  Point,
  Sprite,
  Text,
} from 'pixi.js';
import { GameEngine } from '../core/engine.ts';
import {
  angularDiff,
  CLASP_COLLISION_MIN_SEP_RAD,
  dirToAngle,
  dirToVec,
  normalizeAngle,
  shortestAngleDelta,
} from '../core/math.ts';
import type {
  ExtractionResult,
  HintAction,
  RingEntity,
  RodEntity,
} from '../core/types.ts';
import { FxLayer } from './fx.ts';
import {
  getAttachedClaspTexture,
  getIceRingTexture,
  getJadeRingTexture,
  getJadeRodTexture,
  getKeyTexture,
  getLockTexture,
  getRingHaloTexture,
  getRingShadowTexture,
  getRodHaloTexture,
  getSilverClaspTexture,
  JADE_PALETTES,
  LOCK_PALETTES,
} from './textures.ts';
import { Ease, TweenManager } from './tween.ts';

export interface BoardCallbacks {
  onMoveFeedback?: (
    kind: 'tick' | 'extract' | 'blocked' | 'rod' | 'ice' | 'win'
  ) => void;
  onDragSound?: (phase: 'start' | 'move' | 'end', speed?: number) => void;
  onClearPraise?: (
    clearedCount: number,
    remaining: number,
    pos?: { x: number; y: number }
  ) => void;
  onStateChanged?: () => void;
  onHintCleared?: () => void;
  onWin?: () => void;
  onRemovePropConsumed?: () => void;
  onFirstInteract?: () => void;
}

interface RingVisual {
  id: string;
  root: Container;
  shadow: Sprite;
  sprite: Sprite;
  /** 焊死在该环上的一体单头银扣容器，随玉环同步旋转与飞出 */
  attachedGroup: Container;
  /** 焊死在该环上的单头扣初始方向角列表（用于旋转时防止与本环其他固定卡扣穿模） */
  ownedClaspInitialAngles: number[];
  initialAngle: number;
  glow: Graphics;
  iceSprite?: Sprite;
  iceLabel?: Text;
  keySprite?: Sprite;
  lockSprite?: Sprite;
  lockRingGfx?: Graphics;
  baseX: number;
  baseY: number;
}

interface ClaspVisual {
  id: string;
  sprite: Sprite;
  baseX: number;
  baseY: number;
}

interface RodVisual {
  id: string;
  root: Container;
  pts: { x: number; y: number }[];
  baseX: number;
  baseY: number;
}

export class JadeBoardRenderer {
  private app!: Application;
  private host: HTMLElement;
  private engine!: GameEngine;
  private callbacks: BoardCallbacks;

  private boardRoot = new Container();
  private trayLayer = new Container();
  private shadowLayer = new Container();
  private ringLayer = new Container();
  private rodLayer = new Container();
  private claspLayer = new Container();
  private hintLayer = new Container();
  private fxLayer = new FxLayer();
  private tweens = new TweenManager();

  private ringVisuals = new Map<string, RingVisual>();
  private claspVisuals = new Map<string, ClaspVisual>();
  private rodVisuals = new Map<string, RodVisual>();

  // 布局参数（在当前关卡逻辑坐标系内）
  private cellSize = 86;
  private ringRadius = 35;
  private tubeWidth = 11.5;
  private boardW = 400;
  private boardH = 560;
  private gridOriginX = 0;
  private gridOriginY = 0;

  // 交互状态
  private removeMode = false;
  private activeHint: HintAction | null = null;
  private hintHaloSprite: Sprite | null = null;
  private hintPulseTime = 0;
  private hasInteracted = false;

  private dragRing: {
    ringId: string;
    pointerId: number;
    startPointer: Point;
    prevPointer: Point;
    prevTime: number;
    movedDist: number;
    totalRotated: number;
    /** 若被自身一体银扣顶住，拖动时仅允许小幅弹性扭动并回弹 */
    blockedByOwned: boolean;
    elasticOffset: number;
  } | null = null;

  private dragRod: {
    rodId: string;
    pointerId: number;
    startLocal: Point;
    prevOffset: number;
    prevTime: number;
    pullOffset: number;
    movedDist: number;
  } | null = null;

  constructor(host: HTMLElement, callbacks: BoardCallbacks) {
    this.host = host;
    this.callbacks = callbacks;
  }

  async init(): Promise<void> {
    this.app = new Application();
    await this.app.init({
      resizeTo: this.host,
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
    });
    this.host.appendChild(this.app.canvas);

    this.boardRoot.addChild(
      this.trayLayer,
      this.shadowLayer,
      this.hintLayer,
      this.ringLayer,
      this.rodLayer,
      this.claspLayer,
      this.fxLayer.container
    );
    this.app.stage.addChild(this.boardRoot);

    this.app.stage.eventMode = 'static';
    this.app.stage.hitArea = this.app.screen;
    this.app.stage.on('pointerdown', this.onStagePointerDown);
    this.app.stage.on('globalpointermove', this.onStagePointerMove);
    this.app.stage.on('pointerup', this.onStagePointerUp);
    this.app.stage.on('pointerupoutside', this.onStagePointerUp);
    this.app.stage.on('pointercancel', this.onStagePointerUp);

    this.app.ticker.add((ticker) => {
      const dt = Math.min(0.05, ticker.deltaMS / 1000);
      this.tweens.update(dt);
      this.fxLayer.update(dt);
      this.updateHintVisual(dt);
    });

    const ro = new ResizeObserver(() => {
      this.app.resize();
      this.fitBoardToViewport();
    });
    ro.observe(this.host);
    window.addEventListener('resize', () => {
      this.app.resize();
      this.fitBoardToViewport();
    });
    this.app.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
    });
  }

  loadLevel(engine: GameEngine): void {
    this.engine = engine;
    this.removeMode = false;
    this.activeHint = null;
    this.dragRing = null;
    this.dragRod = null;
    this.tweens.clear();
    this.fxLayer.clear();

    this.clearLayers();
    this.computeLayout();
    this.drawJadeTray();
    this.buildRings();
    this.buildRods();
    this.buildClasps();
    this.fitBoardToViewport();
  }

  setRemoveMode(enabled: boolean): void {
    this.removeMode = enabled;
    for (const [id, vis] of this.ringVisuals) {
      const ring = this.engine.getRing(id);
      if (!ring || ring.removed) continue;
      vis.glow.visible = false;
      vis.root.cursor = enabled ? 'pointer' : ring.closed ? 'default' : 'grab';
    }
    for (const [, vis] of this.rodVisuals) {
      vis.root.cursor = enabled ? 'pointer' : 'grab';
    }
  }

  showHint(hint: HintAction | null): void {
    this.activeHint = hint;
    this.hintPulseTime = 0;
    this.hintLayer.removeChildren();
    this.hintHaloSprite = null;

    if (!hint) {
      this.callbacks.onHintCleared?.();
      return;
    }

    if (hint.type === 'rotate-ring') {
      const ring = this.engine.getRing(hint.ringId);
      const vis = this.ringVisuals.get(hint.ringId);
      if (!ring || ring.removed || !vis) {
        this.activeHint = null;
        this.callbacks.onHintCleared?.();
        return;
      }
      const haloTex = getRingHaloTexture(
        ring.color,
        Boolean(ring.closed),
        this.ringRadius,
        this.tubeWidth,
        ring.gapAngle
      );
      const sp = new Sprite(haloTex);
      sp.anchor.set(0.5);
      sp.position.set(vis.baseX, vis.baseY);
      sp.rotation = ring.angle;
      this.hintLayer.addChild(sp);
      this.hintHaloSprite = sp;
    } else if (hint.type === 'pull-rod') {
      const rod = this.engine.getRod(hint.rodId);
      const vis = this.rodVisuals.get(hint.rodId);
      if (!rod || !vis) {
        this.activeHint = null;
        this.callbacks.onHintCleared?.();
        return;
      }
      const { texture, offsetX, offsetY } = getRodHaloTexture(
        rod.color,
        vis.pts,
        13.5
      );
      const sp = new Sprite(texture);
      sp.position.set(offsetX + vis.root.x, offsetY + vis.root.y);
      this.hintLayer.addChild(sp);
      this.hintHaloSprite = sp;
    }
  }

  hasActiveHint(): boolean {
    return this.activeHint !== null;
  }

  private clearLayers(): void {
    this.trayLayer.removeChildren();
    this.shadowLayer.removeChildren();
    this.ringLayer.removeChildren();
    this.rodLayer.removeChildren();
    this.claspLayer.removeChildren();
    this.hintLayer.removeChildren();
    this.ringVisuals.clear();
    this.claspVisuals.clear();
    this.rodVisuals.clear();
  }

  private computeLayout(): void {
    const { rows, cols, rods } = this.engine.state;
    const hasRightRod = rods.some((r) => r.exitDir === 'right');
    const hasLeftRod = rods.some((r) => r.exitDir === 'left');
    const hasUpRod = rods.some((r) => r.exitDir === 'up');
    const hasDownRod = rods.some((r) => r.exitDir === 'down');

    const padLeft = hasLeftRod ? 72 : 42;
    const padRight = hasRightRod ? 72 : 42;
    const padTop = hasUpRod ? 72 : 44;
    const padBottom = hasDownRod ? 72 : 44;

    this.cellSize = 88;
    this.ringRadius = 36;
    this.tubeWidth = 13.5;

    this.gridOriginX = padLeft + this.cellSize / 2;
    this.gridOriginY = padTop + this.cellSize / 2;
    this.boardW = padLeft + cols * this.cellSize + padRight;
    this.boardH = padTop + rows * this.cellSize + padBottom;
  }

  private cellPos(row: number, col: number): { x: number; y: number } {
    return {
      x: this.gridOriginX + col * this.cellSize,
      y: this.gridOriginY + row * this.cellSize,
    };
  }

  private fitBoardToViewport = (): void => {
    if (!this.app) return;
    const w = this.host.clientWidth || this.app.screen.width;
    const h = this.host.clientHeight || this.app.screen.height;
    if (w <= 0 || h <= 0) return;
    this.app.stage.hitArea = this.app.screen;

    const marginX = 16;
    const marginY = 12;
    const scale = Math.min(
      (w - marginX * 2) / this.boardW,
      (h - marginY * 2) / this.boardH,
      1.18
    );

    this.boardRoot.scale.set(scale);
    this.boardRoot.position.set(
      (w - this.boardW * scale) / 2,
      (h - this.boardH * scale) / 2
    );
  };

  /** 绘制国风青白玉盘 */
  private drawJadeTray(): void {
    const r = 34;
    const w = this.boardW;
    const h = this.boardH;

    // 底部柔和外阴影
    const dropShadow = new Graphics();
    dropShadow
      .roundRect(6, 12, w, h, r)
      .fill({ color: 0x2a4536, alpha: 0.22 });
    this.trayLayer.addChild(dropShadow);

    // 玉盘外缘深青底
    const outerTray = new Graphics();
    outerTray.roundRect(0, 0, w, h, r).fill(0xc5dccb);
    this.trayLayer.addChild(outerTray);

    // 玉盘内凹盘面（模拟温润青玉光泽）
    const innerTray = new Graphics();
    innerTray
      .roundRect(10, 10, w - 20, h - 20, r - 8)
      .fill(0xe4f0e6);
    this.trayLayer.addChild(innerTray);

    // 左上角柔和高光带
    const sheen = new Graphics();
    sheen
      .roundRect(14, 14, w - 28, h - 28, r - 11)
      .stroke({ color: 0xffffff, width: 3, alpha: 0.55 });
    this.trayLayer.addChild(sheen);

    // 典雅描金边框
    const goldRim = new Graphics();
    goldRim
      .roundRect(1.5, 1.5, w - 3, h - 3, r)
      .stroke({ color: 0xc5a256, width: 3.2, alpha: 0.92 });
    this.trayLayer.addChild(goldRim);
  }

  private buildRings(): void {
    for (const ring of this.engine.state.rings) {
      if (ring.removed) continue;
      const pos = this.cellPos(ring.row, ring.col);

      // 投影
      const shadowTex = getRingShadowTexture(
        Boolean(ring.closed),
        this.ringRadius,
        this.tubeWidth,
        ring.gapAngle
      );
      const shadow = new Sprite(shadowTex);
      shadow.anchor.set(0.5);
      shadow.position.set(pos.x + 3, pos.y + 6);
      shadow.rotation = ring.angle;
      this.shadowLayer.addChild(shadow);

      // 玉环主体容器
      const root = new Container();
      root.position.set(pos.x, pos.y);
      root.eventMode = 'static';
      root.cursor = ring.closed ? 'default' : 'grab';

      // 放大隐形触控热区（比视觉环略大，避免点空）
      const hitAreaGfx = new Graphics();
      hitAreaGfx
        .circle(0, 0, this.ringRadius + this.tubeWidth * 0.72)
        .fill({ color: 0xffffff, alpha: 0.001 });
      root.addChild(hitAreaGfx);

      // 可解/消除高亮光圈
      const glow = new Graphics();
      glow.visible = false;
      root.addChild(glow);

      const tex = getJadeRingTexture(
        ring.color,
        Boolean(ring.closed),
        this.ringRadius,
        this.tubeWidth,
        ring.gapAngle
      );
      const sprite = new Sprite(tex);
      sprite.anchor.set(0.5);
      sprite.rotation = ring.angle;
      root.addChild(sprite);

      const attachedGroup = new Container();
      attachedGroup.position.set(pos.x, pos.y);
      this.claspLayer.addChild(attachedGroup);

      let iceSprite: Sprite | undefined;
      let iceLabel: Text | undefined;
      if ((ring.iceHp ?? 0) > 0) {
        iceSprite = new Sprite(getIceRingTexture(this.ringRadius, this.tubeWidth));
        iceSprite.anchor.set(0.5);
        root.addChild(iceSprite);

        iceLabel = new Text({
          text: `${ring.iceHp}`,
          style: {
            fontFamily: 'GuofengCalligraphy, system-ui, sans-serif',
            fontSize: 22,
            fontWeight: '400',
            fill: '#ffffff',
            stroke: { color: '#2b6f99', width: 4 },
          },
        });
        iceLabel.anchor.set(0.5);
        root.addChild(iceLabel);
      }

      let keySprite: Sprite | undefined;
      if (ring.keyColor) {
        keySprite = new Sprite(getKeyTexture(ring.keyColor));
        keySprite.anchor.set(0.5);
        root.addChild(keySprite);
      }

      let lockSprite: Sprite | undefined;
      let lockRingGfx: Graphics | undefined;
      if (ring.lockedByColor) {
        const lPal = LOCK_PALETTES[ring.lockedByColor];
        lockRingGfx = new Graphics();
        lockRingGfx
          .circle(0, 0, this.ringRadius)
          .stroke({ color: lPal.particle, width: 3, alpha: 0.72 });
        root.addChild(lockRingGfx);

        lockSprite = new Sprite(getLockTexture(ring.lockedByColor));
        lockSprite.anchor.set(0.5);
        root.addChild(lockSprite);
      }

      root.on('pointerdown', (e: FederatedPointerEvent) => {
        this.onRingPointerDown(ring.id, e);
      });

      this.ringLayer.addChild(root);
      this.ringVisuals.set(ring.id, {
        id: ring.id,
        root,
        shadow,
        sprite,
        attachedGroup,
        ownedClaspInitialAngles: [],
        initialAngle: ring.angle,
        glow,
        iceSprite,
        iceLabel,
        keySprite,
        lockSprite,
        lockRingGfx,
        baseX: pos.x,
        baseY: pos.y,
      });
    }
  }

  private buildRods(): void {
    for (const rod of this.engine.state.rods) {
      if (rod.removed) continue;
      const root = new Container();
      root.eventMode = 'static';
      root.cursor = 'grab';

      const anchorPts = rod.anchors.map((a) => {
        const ring = this.engine.getRing(a.ringId)!;
        const c = this.cellPos(ring.row, ring.col);
        const v = dirToVec(a.dir);
        return {
          entryX: c.x + v.x * this.ringRadius,
          entryY: c.y + v.y * this.ringRadius,
          innerX: c.x + v.x * (this.ringRadius * 0.16),
          innerY: c.y + v.y * (this.ringRadius * 0.16),
        };
      });

      // 构建平滑圆角折线点列（支持上下左右 4 个方向的 U 型 / L 型异形玉杆）
      const pts: { x: number; y: number }[] = [];
      const ev = dirToVec(rod.exitDir);
      // 垂直于 exitDir 的切向单位向量（用于 U 杆连桥与 L 杆弯钩）
      const tv = { x: -ev.y, y: ev.x };

      const pushCorner = (
        from: { x: number; y: number },
        corner: { x: number; y: number },
        to: { x: number; y: number },
        cr: number
      ) => {
        const d1x = corner.x - from.x;
        const d1y = corner.y - from.y;
        const l1 = Math.hypot(d1x, d1y) || 1;
        const d2x = to.x - corner.x;
        const d2y = to.y - corner.y;
        const l2 = Math.hypot(d2x, d2y) || 1;
        const pA = {
          x: corner.x - (d1x / l1) * cr,
          y: corner.y - (d1y / l1) * cr,
        };
        const pB = {
          x: corner.x + (d2x / l2) * cr,
          y: corner.y + (d2y / l2) * cr,
        };
        pts.push(pA);
        for (let i = 1; i <= 3; i++) {
          const t = i / 4;
          const omt = 1 - t;
          pts.push({
            x: omt * omt * pA.x + 2 * omt * t * corner.x + t * t * pB.x,
            y: omt * omt * pA.y + 2 * omt * t * corner.y + t * t * pB.y,
          });
        }
        pts.push(pB);
      };

      if (rod.shape === 'U' && anchorPts.length >= 2) {
        const p0 = anchorPts[0];
        const p1 = anchorPts[1];
        const ext = 42;
        const c0 = {
          x: p0.entryX + ev.x * ext,
          y: p0.entryY + ev.y * ext,
        };
        const c1 = {
          x: p1.entryX + ev.x * ext,
          y: p1.entryY + ev.y * ext,
        };
        const cr = 12;
        pts.push({ x: p0.innerX, y: p0.innerY });
        pushCorner({ x: p0.innerX, y: p0.innerY }, c0, c1, cr);
        pushCorner(c0, c1, { x: p1.innerX, y: p1.innerY }, cr);
        pts.push({ x: p1.innerX, y: p1.innerY });
      } else if (anchorPts.length >= 1) {
        const p0 = anchorPts[0];
        const ext = 52;
        const bend = {
          x: p0.entryX + ev.x * ext,
          y: p0.entryY + ev.y * ext,
        };
        // L 杆弯尾默认朝顺时针切向伸展（向右出时向下弯、向左出时向上弯、向下出时向左弯、向上出时向右弯）
        const tail = {
          x: bend.x + tv.x * 48,
          y: bend.y + tv.y * 48,
        };
        pts.push({ x: p0.innerX, y: p0.innerY });
        pushCorner({ x: p0.innerX, y: p0.innerY }, bend, tail, 12);
        pts.push(tail);
      }

      const rodThick = 13.5;
      const shadowGfx = new Graphics();
      pts.forEach((p, idx) => {
        if (idx === 0) shadowGfx.moveTo(p.x + 3, p.y + 6);
        else shadowGfx.lineTo(p.x + 3, p.y + 6);
      });
      shadowGfx.stroke({
        color: 0x1e4030,
        width: rodThick,
        alpha: 0.22,
        cap: 'round',
        join: 'round',
      });

      const { texture, offsetX, offsetY } = getJadeRodTexture(
        rod.color,
        pts,
        rodThick
      );
      const rodSprite = new Sprite(texture);
      rodSprite.position.set(offsetX, offsetY);

      // 隐形加粗热区：只覆盖玉环外侧把手段，避免抢占相邻粉环/蓝环的旋转触控
      const hitGfx = new Graphics();
      const handlePts = pts.slice(1);
      handlePts.forEach((p, idx) => {
        if (idx === 0) hitGfx.moveTo(p.x, p.y);
        else hitGfx.lineTo(p.x, p.y);
      });
      hitGfx.stroke({
        color: 0xffffff,
        width: rodThick + 26,
        alpha: 0.001,
        cap: 'round',
        join: 'round',
      });

      root.addChild(shadowGfx, rodSprite, hitGfx);
      root.on('pointerdown', (e: FederatedPointerEvent) => {
        this.onRodPointerDown(rod.id, e);
      });

      this.rodLayer.addChild(root);
      this.rodVisuals.set(rod.id, {
        id: rod.id,
        root,
        pts,
        baseX: 0,
        baseY: 0,
      });
    }
  }

  private buildClasps(): void {
    for (const clasp of this.engine.state.clasps) {
      if (clasp.removed) continue;

      if (clasp.kind === 'attached') {
        const ownerVis = this.ringVisuals.get(clasp.ownerId);
        const targetRing = this.engine.getRing(clasp.targetId);
        if (!ownerVis || !targetRing) continue;
        const dirA = dirToAngle(clasp.dirFromOwner);
        const tex = getAttachedClaspTexture(26, 20);
        const sprite = new Sprite(tex);
        sprite.anchor.set(0.32, 0.5);
        // 紧贴宿主玉环外缘，银箍套向邻居
        sprite.position.set(
          Math.cos(dirA) * this.ringRadius,
          Math.sin(dirA) * this.ringRadius
        );
        sprite.rotation = dirA;
        ownerVis.attachedGroup.addChild(sprite);
        ownerVis.ownedClaspInitialAngles.push(dirA);
        continue;
      }

      let x = 0;
      let y = 0;
      let rotation = 0;
      let tex;

      if (clasp.kind === 'pair') {
        const a = this.engine.getRing(clasp.aId)!;
        const b = this.engine.getRing(clasp.bId)!;
        const pa = this.cellPos(a.row, a.col);
        const pb = this.cellPos(b.row, b.col);
        x = (pa.x + pb.x) / 2;
        y = (pa.y + pb.y) / 2;
        const isVert = clasp.dirFromA === 'down' || clasp.dirFromA === 'up';
        rotation = isVert ? Math.PI / 2 : 0;
        tex = getSilverClaspTexture('pair', 36, 20);
      } else {
        const ring = this.engine.getRing(clasp.ringId)!;
        const p = this.cellPos(ring.row, ring.col);
        const v = dirToVec(clasp.dirFromRing);
        x = p.x + v.x * (this.ringRadius + 14);
        y = p.y + v.y * (this.ringRadius + 14);
        const isVert = clasp.dirFromRing === 'down' || clasp.dirFromRing === 'up';
        rotation = isVert ? Math.PI / 2 : 0;
        tex = getSilverClaspTexture('rod', 20, 20);
      }

      const sprite = new Sprite(tex);
      sprite.anchor.set(0.5);
      sprite.position.set(x, y);
      sprite.rotation = rotation;
      this.claspLayer.addChild(sprite);

      this.claspVisuals.set(clasp.id, {
        id: clasp.id,
        sprite,
        baseX: x,
        baseY: y,
      });
    }
  }

  // ==================== 交互逻辑 ====================

  private markInteracted(): void {
    if (!this.hasInteracted) {
      this.hasInteracted = true;
      this.callbacks.onFirstInteract?.();
    }
  }

  /** 空白缝隙兜底拾取：手指点在两环边缘缝隙时自动就近命中最近的有效玉环 */
  private onStagePointerDown = (e: FederatedPointerEvent): void => {
    if (this.dragRing || this.dragRod) return;
    const local = this.boardRoot.toLocal(e.global);
    let bestId: string | null = null;
    let bestDist = this.cellSize * 0.56;
    for (const [id, vis] of this.ringVisuals) {
      const ring = this.engine.getRing(id);
      if (!ring || ring.removed) continue;
      const d = Math.hypot(local.x - vis.baseX, local.y - vis.baseY);
      if (d < bestDist) {
        bestDist = d;
        bestId = id;
      }
    }
    if (bestId) {
      this.onRingPointerDown(bestId, e);
    }
  };

  private onRingPointerDown(ringId: string, e: FederatedPointerEvent): void {
    e.stopPropagation();
    this.markInteracted();

    // 立即打断该环正在进行的轻点旋转补间，避免补间与手指抢控制权
    this.tweens.cancelTag(`rot_${ringId}`);

    const ring = this.engine.getRing(ringId);
    if (!ring || ring.removed) return;

    // 消除道具模式：只消除当前点击的这一个玉环
    if (this.removeMode) {
      this.setRemoveMode(false);
      const res = this.engine.forceRemoveRing(ringId);
      if (res) {
        this.callbacks.onRemovePropConsumed?.();
        this.playExtractionEffects(res, ring.angle);
      }
      return;
    }

    // 若该环已无任何卡扣且无冰层（如周围被道具消除后），轻点直接脱出
    if (
      (ring.iceHp ?? 0) <= 0 &&
      this.engine.getActiveClaspsForRing(ringId).length === 0
    ) {
      const freeRes = this.engine.tryExtractRing(ringId, 0.32);
      if (freeRes) {
        this.playExtractionEffects(freeRes, ring.angle);
        return;
      }
    }

    const blockedByOwned =
      !ring.closed &&
      (ring.iceHp ?? 0) <= 0 &&
      !ring.lockedByColor &&
      this.engine.isBlockedByOwnedClasp(ringId);

    if (!this.engine.canRotateRing(ringId) && !blockedByOwned) {
      this.shakeRing(ringId);
      this.callbacks.onMoveFeedback?.('blocked');
      return;
    }

    const local = this.boardRoot.toLocal(e.global);

    this.dragRing = {
      ringId,
      pointerId: e.pointerId,
      startPointer: local.clone(),
      prevPointer: local.clone(),
      prevTime: performance.now(),
      movedDist: 0,
      totalRotated: 0,
      blockedByOwned,
      elasticOffset: 0,
    };
    if (!blockedByOwned) {
      this.callbacks.onDragSound?.('start');
    }
  }

  private onRodPointerDown(rodId: string, e: FederatedPointerEvent): void {
    e.stopPropagation();
    this.markInteracted();
    this.tweens.cancelTag(`rod_${rodId}`);

    const rod = this.engine.getRod(rodId);
    if (!rod || rod.removed) return;

    if (this.removeMode) {
      this.setRemoveMode(false);
      const res = this.engine.pullRod(rodId, true);
      if (res) {
        this.callbacks.onRemovePropConsumed?.();
        this.animateRodRemoval(rod, res);
      }
      return;
    }

    const local = this.boardRoot.toLocal(e.global);
    this.dragRod = {
      rodId,
      pointerId: e.pointerId,
      startLocal: local.clone(),
      prevOffset: 0,
      prevTime: performance.now(),
      pullOffset: 0,
      movedDist: 0,
    };
    this.callbacks.onDragSound?.('start');
  }

  private onStagePointerMove = (e: FederatedPointerEvent): void => {
    const local = this.boardRoot.toLocal(e.global);

    if (this.dragRing) {
      if (e.pointerId !== this.dragRing.pointerId) return;
      const { ringId } = this.dragRing;
      const ring = this.engine.getRing(ringId);
      const vis = this.ringVisuals.get(ringId);
      if (!ring || ring.removed || !vis) {
        this.dragRing = null;
        return;
      }

      const prevP = this.dragRing.prevPointer;
      const stepX = local.x - prevP.x;
      const stepY = local.y - prevP.y;
      this.dragRing.prevPointer = local.clone();

      this.dragRing.movedDist = Math.max(
        this.dragRing.movedDist,
        Math.hypot(
          local.x - this.dragRing.startPointer.x,
          local.y - this.dragRing.startPointer.y
        )
      );

      if (Math.hypot(stepX, stepY) < 0.25) return;

      const nowMs = performance.now();
      const dtSec = Math.max(0.008, (nowMs - this.dragRing.prevTime) / 1000);
      this.dragRing.prevTime = nowMs;

      // 极坐标 + 切向力矩混合算法（r × Δp / max(r², minR²)）：
      // 无圆心死区、无奇点跳变，手指从圆心附近或切线直划都极度跟手
      const rx = (prevP.x + local.x) * 0.5 - vis.baseX;
      const ry = (prevP.y + local.y) * 0.5 - vis.baseY;
      const r2 = rx * rx + ry * ry;
      const minR2 = (this.ringRadius * 0.65) ** 2;
      let delta: number;
      if (r2 >= this.ringRadius * this.ringRadius * 0.45) {
        const a0 = Math.atan2(prevP.y - vis.baseY, prevP.x - vis.baseX);
        const a1 = Math.atan2(local.y - vis.baseY, local.x - vis.baseX);
        delta = shortestAngleDelta(a0, a1) * 1.15;
      } else {
        // 靠近圆心时平滑过渡到切向力矩，手指横划也能自然旋转
        const cross = rx * stepY - ry * stepX;
        delta = (cross / Math.max(r2, minR2)) * 1.35;
      }

      // 单帧限幅防极端跳变
      delta = Math.max(-0.65, Math.min(0.65, delta));

      if (Math.abs(delta) > 0.0008) {
        if (this.dragRing.blockedByOwned) {
          const nextOff = Math.max(
            -0.075,
            Math.min(0.075, this.dragRing.elasticOffset + delta * 0.3)
          );
          this.dragRing.elasticOffset = nextOff;
          const visualAngle = ring.angle + nextOff;
          vis.sprite.rotation = visualAngle;
          vis.shadow.rotation = visualAngle;
          vis.attachedGroup.rotation = visualAngle - vis.initialAngle;
          return;
        }

        // 子步进碰撞贴边：快速甩动时平滑滑到精确碰撞边界，而不是整帧丢弃造成卡顿
        const steps = Math.max(1, Math.ceil(Math.abs(delta) / 0.03));
        const subDelta = delta / steps;
        let finalAngle = ring.angle;
        let hitBoundary = false;
        for (let s = 0; s < steps; s++) {
          const cand = normalizeAngle(finalAngle + subDelta);
          if (this.wouldOwnedClaspCollide(ringId, vis, cand)) {
            hitBoundary = true;
            break;
          }
          finalAngle = cand;
        }

        const applied = shortestAngleDelta(ring.angle, finalAngle);
        if (Math.abs(applied) > 0.0005) {
          this.dragRing.totalRotated += Math.abs(applied);
          this.engine.setRingAngle(ringId, finalAngle);
          vis.sprite.rotation = finalAngle;
          vis.shadow.rotation = finalAngle;
          vis.attachedGroup.rotation = finalAngle - vis.initialAngle;

          const angSpeed = Math.abs(applied) / dtSec;
          this.callbacks.onDragSound?.('move', Math.min(1, angSpeed / 10));

          const loose = this.engine.tryDetachLoosePairClasps(ringId, 0.2);
          if (loose.detachedClaspIds.length > 0) {
            this.animateDetachedClasps(loose.detachedClaspIds, finalAngle);
            if (loose.cascadeResult) {
              this.dragRing = null;
              this.callbacks.onDragSound?.('end');
              this.playExtractionEffects(loose.cascadeResult, finalAngle);
              return;
            }
          }

          this.updateNearAlignGlow(ring, vis);

          const liveRes = this.engine.tryExtractRing(ringId, 0.18);
          if (liveRes) {
            const extractAngle = ring.angle;
            this.dragRing = null;
            this.callbacks.onDragSound?.('end');
            this.playExtractionEffects(liveRes, extractAngle);
            return;
          }
        }

        if (hitBoundary) {
          this.callbacks.onDragSound?.('end');
          this.callbacks.onMoveFeedback?.('blocked');
        }
      }
      return;
    }

    if (this.dragRod) {
      if (e.pointerId !== this.dragRod.pointerId) return;
      const rod = this.engine.getRod(this.dragRod.rodId);
      const vis = this.rodVisuals.get(this.dragRod.rodId);
      if (!rod || rod.removed || !vis) {
        this.dragRod = null;
        return;
      }

      const vec = dirToVec(rod.exitDir);
      const dx = local.x - this.dragRod.startLocal.x;
      const dy = local.y - this.dragRod.startLocal.y;
      const proj = dx * vec.x + dy * vec.y;
      this.dragRod.movedDist = Math.max(this.dragRod.movedDist, Math.hypot(dx, dy));

      const check = this.engine.canPullRod(rod.id);
      if (!check.ok) {
        // 被未对齐的玉环卡住，只能小幅拉动 8px 产生弹性阻力感
        const clamped = Math.max(-4, Math.min(8, proj * 0.25));
        this.dragRod.pullOffset = clamped;
        vis.root.position.set(
          vis.baseX + vec.x * clamped,
          vis.baseY + vec.y * clamped
        );
        return;
      }

      const nowMs = performance.now();
      const dtSec = Math.max(0.008, (nowMs - this.dragRod.prevTime) / 1000);
      this.dragRod.prevTime = nowMs;

      const offset = Math.max(0, Math.min(90, proj));
      const slideSpeed = Math.abs(offset - this.dragRod.prevOffset) / dtSec;
      this.dragRod.prevOffset = offset;
      this.dragRod.pullOffset = offset;
      this.callbacks.onDragSound?.('move', Math.min(1, slideSpeed / 320));

      vis.root.position.set(
        vis.baseX + vec.x * offset,
        vis.baseY + vec.y * offset
      );

      if (offset >= 46) {
        const res = this.engine.pullRod(rod.id);
        this.dragRod = null;
        this.callbacks.onDragSound?.('end');
        if (res) {
          this.animateRodRemoval(rod, res);
        }
      }
    }
  };

  private onStagePointerUp = (e: FederatedPointerEvent): void => {
    if (this.dragRing && e.pointerId !== this.dragRing.pointerId) return;
    if (this.dragRod && e.pointerId !== this.dragRod.pointerId) return;
    this.callbacks.onDragSound?.('end');

    if (this.dragRing) {
      const { ringId, movedDist, totalRotated, blockedByOwned, elasticOffset } =
        this.dragRing;
      this.dragRing = null;

      const ring = this.engine.getRing(ringId);
      const vis = this.ringVisuals.get(ringId);
      if (!ring || ring.removed || !vis) return;
      vis.glow.visible = false;

      // 被自身一体银扣顶住时：播放卡住音效并弹性回正（环与一体银扣同步回弹）
      if (blockedByOwned) {
        this.callbacks.onMoveFeedback?.('blocked');
        const startOff = Math.abs(elasticOffset) > 0.01 ? elasticOffset : 0.08;
        this.tweens.add({
          duration: 0.22,
          ease: Ease.outBack,
          tag: `rot_${ring.id}`,
          onUpdate: (ev) => {
            const curA = ring.angle + startOff * (1 - ev);
            vis.sprite.rotation = curA;
            vis.shadow.rotation = curA;
            vis.attachedGroup.rotation = curA - vis.initialAngle;
          },
          onComplete: () => {
            vis.sprite.rotation = ring.angle;
            vis.shadow.rotation = ring.angle;
            vis.attachedGroup.rotation = ring.angle - vis.initialAngle;
          },
        });
        return;
      }

      // 移动端轻点抖动容差放大至 14px（或旋转角 < 0.14 rad）：
      // 若当前缺口已经对准了唯一卡扣或悬空双扣，轻点直接脱出/甩扣，不再多此一举先转歪 45°！
      if (movedDist < 14 || totalRotated < 0.14) {
        const loose = this.engine.tryDetachLoosePairClasps(ring.id, 0.36);
        if (loose.detachedClaspIds.length > 0) {
          this.animateDetachedClasps(loose.detachedClaspIds, ring.angle);
          if (loose.cascadeResult) {
            this.playExtractionEffects(loose.cascadeResult, ring.angle);
          }
          return;
        }
        const alreadyOk = this.engine.checkRingExtractable(ring.id, 0.36);
        if (alreadyOk) {
          const res = this.engine.tryExtractRing(ring.id, 0.36);
          if (res) {
            this.playExtractionEffects(res, alreadyOk.targetAngle);
            return;
          }
        }

        const cwTarget = normalizeAngle(ring.angle + Math.PI / 4);
        const ccwTarget = normalizeAngle(ring.angle - Math.PI / 4);
        if (!this.wouldOwnedClaspCollide(ring.id, vis, cwTarget)) {
          this.animateRingRotateTo(ring, vis, cwTarget, () => {
            this.handleRingReleaseCheck(ring, vis);
          });
        } else if (!this.wouldOwnedClaspCollide(ring.id, vis, ccwTarget)) {
          this.animateRingRotateTo(ring, vis, ccwTarget, () => {
            this.handleRingReleaseCheck(ring, vis);
          });
        } else {
          this.callbacks.onMoveFeedback?.('blocked');
          this.shakeRing(ring.id);
        }
        return;
      }

      this.handleRingReleaseCheck(ring, vis);
    }

    if (this.dragRod) {
      const { rodId, pullOffset, movedDist } = this.dragRod;
      this.dragRod = null;

      const rod = this.engine.getRod(rodId);
      const vis = this.rodVisuals.get(rodId);
      if (!rod || rod.removed || !vis) return;

      const check = this.engine.canPullRod(rod.id);
      if (check.ok && (pullOffset >= 20 || movedDist < 14)) {
        const res = this.engine.pullRod(rod.id);
        if (res) {
          this.animateRodRemoval(rod, res);
          return;
        }
      }

      // 回弹并提示卡住的环
      if (!check.ok) {
        this.callbacks.onMoveFeedback?.('blocked');
        for (const bid of check.blockingRingIds) {
          this.shakeRing(bid);
        }
      }
      const startX = vis.root.x;
      const startY = vis.root.y;
      this.tweens.add({
        duration: 0.22,
        ease: Ease.outBack,
        tag: `rod_${rod.id}`,
        onUpdate: (e) => {
          vis.root.position.set(
            startX + (vis.baseX - startX) * e,
            startY + (vis.baseY - startY) * e
          );
        },
      });
    }
  };

  private handleRingReleaseCheck(ring: RingEntity, vis: RingVisual): void {
    // 0. 检查松手时是否对准了悬空双头扣
    const loose = this.engine.tryDetachLoosePairClasps(ring.id, 0.36);
    if (loose.detachedClaspIds.length > 0) {
      this.animateDetachedClasps(loose.detachedClaspIds, ring.angle);
      if (loose.cascadeResult) {
        this.playExtractionEffects(loose.cascadeResult, ring.angle);
        return;
      }
    }

    // 1. 磁吸容差检查（松手时放宽至 ~21°）
    const check = this.engine.checkRingExtractable(ring.id, 0.36);
    if (check) {
      this.animateRingRotateTo(ring, vis, check.targetAngle, () => {
        const res = this.engine.tryExtractRing(ring.id, 0.36);
        if (res) {
          this.playExtractionEffects(res, check.targetAngle);
        }
      });
      return;
    }

    // 2. 如果该环有多枚卡扣且当前刚好对准其中一枚，轻微抖动其余挡住的卡扣给予清晰反馈
    const active = this.engine.getActiveClaspsForRing(ring.id);
    if (active.length >= 2) {
      const alignedOne = active.find((a) => angularDiff(ring.angle, a.angle) < 0.32);
      if (alignedOne) {
        for (const other of active) {
          if (other.clasp.id !== alignedOne.clasp.id) {
            this.shakeClasp(other.clasp.id);
          }
        }
        this.callbacks.onMoveFeedback?.('blocked');
      }
    }
  }

  private updateNearAlignGlow(ring: RingEntity, vis: RingVisual): void {
    const anchored = this.engine.getAnchoredClaspsForRing(ring.id);
    if (
      anchored.length === 1 &&
      (anchored[0].clasp.kind === 'pair' ||
        (anchored[0].clasp.kind === 'attached' &&
          anchored[0].clasp.targetId === ring.id)) &&
      angularDiff(ring.angle, anchored[0].angle) <= 0.42
    ) {
      vis.glow.visible = true;
      vis.glow.clear();
      vis.glow
        .circle(0, 0, this.ringRadius + this.tubeWidth * 0.58)
        .stroke({ color: 0xffe885, width: 3.5, alpha: 0.9 });
    } else if (!this.removeMode) {
      vis.glow.visible = false;
    }
  }

  /** 检查该环焊死的一体单头银扣在 candidateAngle 下是否会撞到本环上的其他“仍有邻居锚定”的固定卡扣 */
  private wouldOwnedClaspCollide(
    ringId: string,
    vis: RingVisual,
    candidateAngle: number
  ): boolean {
    if (vis.ownedClaspInitialAngles.length === 0) return false;
    const rotDelta = candidateAngle - vis.initialAngle;
    const activeClasps = this.engine.getActiveClaspsForRing(ringId);
    const minSep = CLASP_COLLISION_MIN_SEP_RAD;

    for (const baseA of vis.ownedClaspInitialAngles) {
      const claspWorldA = normalizeAngle(baseA + rotDelta);
      for (const ref of activeClasps) {
        // 跳过本环自身焊死的单头银扣
        if (ref.clasp.kind === 'attached' && ref.clasp.ownerId === ringId) {
          continue;
        }
        // 另一端玉环已移除的“悬空双头扣”没有外部锚点固定，不会卡死旋转！
        if (ref.clasp.kind === 'pair') {
          const otherId =
            ref.clasp.aId === ringId ? ref.clasp.bId : ref.clasp.aId;
          const other = this.engine.getRing(otherId);
          if (!other || other.removed) continue;
        }
        if (angularDiff(claspWorldA, ref.angle) < minSep) {
          this.shakeClasp(ref.clasp.id);
          return true;
        }
      }
    }
    return false;
  }

  /** 甩掉悬空双头扣的飞出动画 */
  private animateDetachedClasps(claspIds: string[], gapAngle: number): void {
    this.callbacks.onMoveFeedback?.('extract');
    for (const cid of claspIds) {
      const cv = this.claspVisuals.get(cid);
      if (!cv) continue;
      this.claspVisuals.delete(cid);
      const sx = cv.sprite.x;
      const sy = cv.sprite.y;
      const tx = sx + Math.cos(gapAngle) * 75;
      const ty = sy + Math.sin(gapAngle) * 75;
      this.fxLayer.burst(sx, sy, 0xdce6f2, 10);
      this.tweens.add({
        duration: 0.28,
        ease: Ease.outCubic,
        onUpdate: (e) => {
          cv.sprite.position.set(sx + (tx - sx) * e, sy + (ty - sy) * e);
          cv.sprite.alpha = 1 - e;
        },
        onComplete: () => {
          cv.sprite.destroy();
        },
      });
    }
    this.callbacks.onStateChanged?.();
  }

  private animateRingRotateTo(
    ring: RingEntity,
    vis: RingVisual,
    targetAngle: number,
    onDone?: () => void
  ): void {
    if (this.wouldOwnedClaspCollide(ring.id, vis, targetAngle)) {
      this.callbacks.onMoveFeedback?.('blocked');
      return;
    }
    const startA = ring.angle;
    const delta = shortestAngleDelta(startA, targetAngle);
    this.callbacks.onMoveFeedback?.('tick');
    this.tweens.add({
      duration: 0.14,
      ease: Ease.outCubic,
      tag: `rot_${ring.id}`,
      onUpdate: (e) => {
        const a = normalizeAngle(startA + delta * e);
        this.engine.setRingAngle(ring.id, a);
        vis.sprite.rotation = a;
        vis.shadow.rotation = a;
        vis.attachedGroup.rotation = a - vis.initialAngle;
      },
      onComplete: onDone,
    });
  }

  private playExtractionEffects(
    res: ExtractionResult,
    primaryAngle: number
  ): void {
    this.callbacks.onMoveFeedback?.('extract');

    // 移除消失的银扣
    for (const cid of res.removedClaspIds) {
      const cv = this.claspVisuals.get(cid);
      if (!cv) continue;
      this.claspVisuals.delete(cid);
      this.fxLayer.burst(cv.baseX, cv.baseY, 0xdce6f2, 8);
      this.tweens.add({
        duration: 0.2,
        ease: Ease.outCubic,
        onUpdate: (e) => {
          cv.sprite.scale.set(1 + e * 0.35);
          cv.sprite.alpha = 1 - e;
        },
        onComplete: () => {
          cv.sprite.destroy();
        },
      });
    }

    // 抽离飞出的玉环（含连锁自动弹出的自由环）
    let primaryPraisePos: { x: number; y: number } | undefined;
    res.extractedRingIds.forEach((rid, idx) => {
      const vis = this.ringVisuals.get(rid);
      const ring = this.engine.getRing(rid);
      if (!vis || !ring) return;
      if (idx === 0) {
        const gp = this.boardRoot.toGlobal(new Point(vis.baseX, vis.baseY));
        primaryPraisePos = { x: gp.x, y: gp.y };
      }
      this.ringVisuals.delete(rid);

      vis.root.eventMode = 'none';
      const pal = JADE_PALETTES[ring.color];
      const delayRatio = idx * 0.08;

      // 动态计算抽离方向：与缺口朝向相反，确保视觉上缺口正好滑过卡扣
      const exitAngle = idx === 0 ? primaryAngle + Math.PI : -Math.PI / 2;
      const dist = idx === 0 ? 115 : 65;
      const tx = vis.baseX + Math.cos(exitAngle) * dist;
      const ty = vis.baseY + Math.sin(exitAngle) * dist;

      this.fxLayer.sparkleRing(vis.baseX, vis.baseY, this.ringRadius, pal.particle);

      const startX = vis.root.x;
      const startY = vis.root.y;
      this.tweens.add({
        duration: 0.36 + delayRatio,
        ease: Ease.outCubic,
        onUpdate: (e) => {
          vis.root.position.set(
            startX + (tx - startX) * e,
            startY + (ty - startY) * e
          );
          vis.root.scale.set(1 + 0.14 * Math.sin(e * Math.PI) - e * 0.25);
          vis.root.alpha = Math.max(0, 1 - Math.max(0, (e - 0.35) / 0.65));
          vis.attachedGroup.position.set(vis.root.x, vis.root.y);
          vis.attachedGroup.scale.set(vis.root.scale.x, vis.root.scale.y);
          vis.attachedGroup.alpha = vis.root.alpha;
          vis.shadow.alpha = Math.max(0, 1 - e * 1.4);
        },
        onComplete: () => {
          vis.root.destroy({ children: true });
          vis.attachedGroup.destroy({ children: true });
          vis.shadow.destroy();
        },
      });
    });

    // 钥匙飞向同色玉锁的解锁动画
    if (res.unlockedEvents.length > 0) {
      for (const ev of res.unlockedEvents) {
        const fromRing = this.engine.getRing(ev.fromRingId);
        const fromPos = fromRing
          ? this.cellPos(fromRing.row, fromRing.col)
          : { x: this.boardW / 2, y: this.boardH / 2 };
        const lPal = LOCK_PALETTES[ev.color];

        for (const tid of ev.toRingIds) {
          const targetVis = this.ringVisuals.get(tid);
          const targetRing = this.engine.getRing(tid);
          if (!targetRing) continue;
          const toPos = this.cellPos(targetRing.row, targetRing.col);

          const flyKey = new Sprite(getKeyTexture(ev.color));
          flyKey.anchor.set(0.5);
          flyKey.position.set(fromPos.x, fromPos.y);
          this.fxLayer.container.addChild(flyKey);

          const ctrlX = (fromPos.x + toPos.x) / 2;
          const ctrlY = Math.min(fromPos.y, toPos.y) - 48;
          this.tweens.add({
            duration: 0.44,
            ease: Ease.inOutQuad,
            onUpdate: (t) => {
              const omt = 1 - t;
              flyKey.position.set(
                omt * omt * fromPos.x + 2 * omt * t * ctrlX + t * t * toPos.x,
                omt * omt * fromPos.y + 2 * omt * t * ctrlY + t * t * toPos.y
              );
              flyKey.rotation = t * Math.PI * 2;
              flyKey.scale.set(1.1 + 0.25 * Math.sin(t * Math.PI));
            },
            onComplete: () => {
              flyKey.destroy();
              this.fxLayer.burst(toPos.x, toPos.y, lPal.particle, 16);
              this.callbacks.onMoveFeedback?.('ice');
              if (targetVis) {
                if (targetVis.lockSprite) {
                  targetVis.lockSprite.destroy();
                  targetVis.lockSprite = undefined;
                }
                if (targetVis.lockRingGfx) {
                  targetVis.lockRingGfx.destroy();
                  targetVis.lockRingGfx = undefined;
                }
              }
            },
          });
        }
      }
    }

    // 更新冰层融化表现
    if (res.meltedRingIds.length > 0) {
      this.callbacks.onMoveFeedback?.('ice');
      for (const mid of res.meltedRingIds) {
        const ring = this.engine.getRing(mid);
        const vis = this.ringVisuals.get(mid);
        if (!ring || !vis) continue;
        if ((ring.iceHp ?? 0) <= 0) {
          this.fxLayer.burst(vis.baseX, vis.baseY, 0xb8ebff, 14);
          if (vis.iceSprite) {
            vis.iceSprite.destroy();
            vis.iceSprite = undefined;
          }
          if (vis.iceLabel) {
            vis.iceLabel.destroy();
            vis.iceLabel = undefined;
          }
        } else if (vis.iceLabel) {
          vis.iceLabel.text = `${ring.iceHp}`;
          this.fxLayer.burst(vis.baseX, vis.baseY, 0xdcf6ff, 6);
        }
      }
    }

    this.callbacks.onStateChanged?.();
    if (res.extractedRingIds.length > 0) {
      this.callbacks.onClearPraise?.(
        res.extractedRingIds.length,
        this.engine.getRemainingCount(),
        primaryPraisePos
      );
    }
    if (res.won) {
      this.callbacks.onMoveFeedback?.('win');
      setTimeout(() => {
        this.callbacks.onWin?.();
      }, 420);
    }
  }

  private animateRodRemoval(rod: RodEntity, res: ExtractionResult): void {
    this.callbacks.onMoveFeedback?.('rod');
    const vis = this.rodVisuals.get(rod.id);
    let rodPraisePos: { x: number; y: number } | undefined;
    if (vis) {
      this.rodVisuals.delete(rod.id);
      vis.root.eventMode = 'none';
      const vec = dirToVec(rod.exitDir);
      const sx = vis.root.x;
      const sy = vis.root.y;
      const tx = sx + vec.x * 130;
      const ty = sy + vec.y * 130;

      const anchor0 = rod.anchors[0];
      if (anchor0) {
        const r = this.engine.getRing(anchor0.ringId);
        if (r) {
          const p = this.cellPos(r.row, r.col);
          const bx = p.x + vec.x * this.ringRadius;
          const by = p.y + vec.y * this.ringRadius;
          const gp = this.boardRoot.toGlobal(new Point(bx, by));
          rodPraisePos = { x: gp.x, y: gp.y };
          this.fxLayer.burst(
            bx,
            by,
            JADE_PALETTES[rod.color].particle,
            14
          );
        }
      }

      this.tweens.add({
        duration: 0.34,
        ease: Ease.outCubic,
        onUpdate: (e) => {
          vis.root.position.set(sx + (tx - sx) * e, sy + (ty - sy) * e);
          vis.root.alpha = 1 - e;
        },
        onComplete: () => {
          vis.root.destroy({ children: true });
        },
      });
    }

    // 同步处理伴随释放的卡扣、冰层和连锁自由环
    if (res.extractedRingIds.length === 0) {
      this.callbacks.onClearPraise?.(
        1,
        this.engine.getRemainingCount(),
        rodPraisePos
      );
    }
    this.playExtractionEffects(res, 0);
  }

  private shakeRing(ringId: string): void {
    const vis = this.ringVisuals.get(ringId);
    if (!vis) return;
    navigator.vibrate?.(12);
    this.tweens.add({
      duration: 0.24,
      ease: Ease.linear,
      tag: `shake_${ringId}`,
      onUpdate: (t) => {
        const amp = 4.5 * (1 - t);
        vis.root.x = vis.baseX + Math.sin(t * Math.PI * 5) * amp;
        vis.attachedGroup.x = vis.root.x;
      },
      onComplete: () => {
        vis.root.x = vis.baseX;
        vis.attachedGroup.x = vis.baseX;
      },
    });
  }

  private shakeClasp(claspId: string): void {
    const cv = this.claspVisuals.get(claspId);
    if (!cv) return;
    cv.sprite.tint = 0xff9e9e;
    this.tweens.add({
      duration: 0.28,
      ease: Ease.linear,
      tag: `cshake_${claspId}`,
      onUpdate: (t) => {
        const amp = 3.5 * (1 - t);
        cv.sprite.x = cv.baseX + Math.sin(t * Math.PI * 6) * amp;
      },
      onComplete: () => {
        cv.sprite.x = cv.baseX;
        cv.sprite.tint = 0xffffff;
      },
    });
  }

  /** 驱动提示光晕柔和呼吸动画，并实时跟随玉环旋转或玉杆滑动 */
  private updateHintVisual(dtSec: number): void {
    if (!this.activeHint || !this.hintHaloSprite) return;
    this.hintPulseTime += dtSec;
    const pulse = 0.5 + 0.5 * Math.sin(this.hintPulseTime * 4.4);

    if (this.activeHint.type === 'rotate-ring') {
      const ring = this.engine.getRing(this.activeHint.ringId);
      const vis = this.ringVisuals.get(this.activeHint.ringId);
      if (!ring || ring.removed || !vis) {
        this.showHint(null);
        return;
      }
      this.hintHaloSprite.position.set(vis.root.x, vis.root.y);
      this.hintHaloSprite.rotation = vis.sprite.rotation;
      this.hintHaloSprite.alpha = 0.36 + 0.64 * pulse;
      this.hintHaloSprite.scale.set(0.985 + 0.04 * pulse);
    } else if (this.activeHint.type === 'pull-rod') {
      const rod = this.engine.getRod(this.activeHint.rodId);
      const vis = this.rodVisuals.get(this.activeHint.rodId);
      if (!rod || rod.removed || !vis) {
        this.showHint(null);
        return;
      }
      this.hintHaloSprite.alpha = 0.36 + 0.64 * pulse;
    }
  }
}
