import { CanvasSource, Texture } from 'pixi.js';
import type { JadeColor, LockColor } from '../core/types.ts';

type RGB = [number, number, number];

export interface JadePalette {
  /** 深玉边色（边缘浓缩色） */
  edge: RGB;
  /** 浓郁玉脉色（飘花） */
  vein: RGB;
  /** 主体润玉色 */
  mid: RGB;
  /** 冰种透光浅色（水头/棉絮） */
  milk: RGB;
  /** 粒子十六进制色 */
  particle: number;
}

export const JADE_PALETTES: Record<JadeColor, JadePalette> = {
  emerald: {
    edge: [12, 120, 42],
    vein: [22, 172, 62],
    mid: [58, 206, 92],
    milk: [198, 248, 206],
    particle: 0x57e38f,
  },
  teal: {
    edge: [14, 132, 114],
    vein: [36, 186, 160],
    mid: [82, 218, 194],
    milk: [212, 250, 244],
    particle: 0x69e6d8,
  },
  lime: {
    edge: [82, 146, 10],
    vein: [130, 204, 24],
    mid: [176, 232, 54],
    milk: [236, 252, 186],
    particle: 0xb1eb5b,
  },
  pink: {
    edge: [178, 18, 92],
    vein: [232, 50, 134],
    mid: [248, 104, 174],
    milk: [255, 214, 236],
    particle: 0xff7ab8,
  },
  purple: {
    edge: [104, 26, 184],
    vein: [152, 58, 236],
    mid: [186, 108, 248],
    milk: [236, 214, 255],
    particle: 0xc280ff,
  },
  blue: {
    edge: [14, 110, 188],
    vein: [36, 162, 236],
    mid: [86, 202, 250],
    milk: [212, 244, 255],
    particle: 0x6ecbff,
  },
  red: {
    edge: [168, 18, 32],
    vein: [224, 42, 56],
    mid: [244, 92, 104],
    milk: [255, 214, 218],
    particle: 0xff6b77,
  },
};

const texCache = new Map<string, Texture>();

function createCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function makeHiDpiTexture(canvas: HTMLCanvasElement, resolution: number): Texture {
  return new Texture({
    source: new CanvasSource({
      resource: canvas,
      resolution,
    }),
  });
}

// ==================== 确定性 2D FBM 玉石云絮噪声 ====================

function hash2(ix: number, iy: number, seed: number): number {
  let h = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function valueNoise2D(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);

  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x: number, y: number, seed: number): number {
  let v = 0;
  let amp = 0.52;
  let freq = 1;
  for (let i = 0; i < 4; i++) {
    v += amp * valueNoise2D(x * freq, y * freq, seed + i * 31);
    freq *= 2.08;
    amp *= 0.48;
  }
  return v;
}

/** 带域扭曲（Domain Warping）的冰种翡翠云絮纹理 */
function jadeCloudPattern(x: number, y: number, seed: number): {
  cloud: number;
  vein: number;
} {
  const wx = fbm(x * 0.055, y * 0.055, seed);
  const wy = fbm(x * 0.055 + 5.2, y * 0.055 + 1.3, seed + 7);
  const cloud = fbm(x * 0.07 + wx * 1.9, y * 0.07 + wy * 1.9, seed + 19);
  const ridge = 1 - Math.abs(fbm(x * 0.11 + wy * 1.5, y * 0.11 - wx * 1.2, seed + 43) * 2 - 1);
  return { cloud, vein: Math.pow(Math.max(0, ridge), 2.4) };
}

function mixRGB(a: RGB, b: RGB, t: number): RGB {
  const k = Math.max(0, Math.min(1, t));
  return [
    a[0] + (b[0] - a[0]) * k,
    a[1] + (b[1] - a[1]) * k,
    a[2] + (b[2] - a[2]) * k,
  ];
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * 晶莹冰种玻璃玉着色器：
 * 1. 杜绝灰黑漫反射（塑料感的根源），全程用高饱和宝石色带表现厚度吸光；
 * 2. 管芯透亮水头 + 管壁浓郁宝石边缘（真实玻璃/翡翠折射壁厚感）；
 * 3. 锐利湿润玻璃主高光 + 对侧折射焦散亮弧（caustic），还原玉石晶莹剔透感。
 */
function shadeJadePixel(
  pal: JadePalette,
  px: number,
  py: number,
  u: number,
  nx: number,
  ny: number,
  seed: number
): [number, number, number, number] {
  const alphaMask = 1 - smoothstep(0.92, 1.03, u);
  if (alphaMask <= 0.002) return [0, 0, 0, 0];

  const nz = Math.sqrt(Math.max(0.02, 1 - Math.min(0.98, u * u)));
  const { cloud, vein } = jadeCloudPattern(px, py, seed);

  // 1. 玻璃玉壁厚折射梯度：中心晶莹透亮，越靠近内外管壁宝石色越浓郁
  const wallThickness = Math.pow(Math.min(1, u), 2.1);
  let col = mixRGB(pal.milk, pal.mid, 0.28 + wallThickness * 0.72);

  // 2. 内部通透冰种飘花（仅在玉体内部轻柔显色，不发灰不浑浊）
  const innerFloss = smoothstep(0.5, 0.82, cloud) * (1 - wallThickness * 0.5);
  col = mixRGB(col, [255, 255, 255], innerFloss * 0.34);

  const jadeVein = smoothstep(0.38, 0.88, vein) * (0.35 + wallThickness * 0.65);
  col = mixRGB(col, pal.vein, jadeVein * 0.48);

  // 3. 浓郁宝石管壁（玻璃/翡翠特有的深色折射边）
  const deepWall = smoothstep(0.58, 0.94, u);
  col = mixRGB(col, pal.edge, deepWall * 0.82);

  // 极细清爽外轮廓（保持高饱和深玉色，绝不发黑）
  const crispRim = smoothstep(0.86, 0.98, u);
  col = mixRGB(
    col,
    [pal.edge[0] * 0.72, pal.edge[1] * 0.72, pal.edge[2] * 0.72],
    crispRim * 0.65
  );

  // 4. 对侧透射焦散光（Caustic Glow）：光线穿透透明玉环在右下管壁聚光变亮，这是“晶莹感”的核心！
  const lx = -0.55;
  const ly = -0.65;
  const lz = 0.52;
  const causticDir = Math.max(0, -(nx * lx + ny * ly) * 0.85 + nz * 0.35);
  const causticBand = Math.pow(causticDir, 3.2) * smoothstep(0.15, 0.75, u) * (1 - smoothstep(0.75, 0.96, u));
  col = mixRGB(col, pal.milk, causticBand * 0.72);
  col = mixRGB(col, [255, 255, 255], Math.pow(causticBand, 1.8) * 0.38);

  // 5. 锐利湿润玻璃釉面主高光（水光感）+ 柔和菲涅尔水润反光
  const hx = lx;
  const hy = ly;
  const hz = lz + 1.05;
  const hLen = Math.hypot(hx, hy, hz);
  const ndoth = Math.max(0, (nx * hx + ny * hy + nz * hz) / hLen);

  // 锐利玻璃高光条（带轻微云絮自然打断）
  const sharpSpec =
    Math.pow(ndoth, 46) * (0.72 + 0.28 * cloud) * (1 - smoothstep(0.72, 0.92, u));
  // 宽幅水润釉光
  const wetGlaze =
    Math.pow(ndoth, 9) * 0.32 * (1 - smoothstep(0.65, 0.94, u));
  col = mixRGB(col, [255, 255, 255], Math.min(0.96, sharpSpec * 1.15 + wetGlaze));

  // 中心微透明，边缘实体，模拟真玉透出底盘清光
  const jadeOpacity = (0.86 + wallThickness * 0.14) * alphaMask;

  return [
    Math.max(0, Math.min(255, Math.round(col[0]))),
    Math.max(0, Math.min(255, Math.round(col[1]))),
    Math.max(0, Math.min(255, Math.round(col[2]))),
    Math.max(0, Math.min(255, Math.round(jadeOpacity * 255))),
  ];
}

const COLOR_SEEDS: Record<JadeColor, number> = {
  emerald: 11,
  teal: 29,
  lime: 47,
  pink: 67,
  purple: 89,
  blue: 113,
  red: 137,
};

/**
 * 生成冰种翡翠玉环高分屏纹理（缺口中心严格朝向 +X 轴 / 0 弧度）
 */
export function getJadeRingTexture(
  color: JadeColor,
  closed: boolean,
  radius: number,
  tubeWidth: number,
  gapAngle: number
): Texture {
  const key = `jade_ring_${color}_${closed}_${Math.round(radius)}_${Math.round(tubeWidth)}_${gapAngle.toFixed(2)}`;
  const cached = texCache.get(key);
  if (cached) return cached;

  const scale = 2;
  const halfTube = tubeWidth / 2;
  const pad = halfTube + 8;
  const logicalSize = Math.ceil((radius + pad) * 2);
  const size = logicalSize * scale;
  const [canvas, ctx] = createCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const pal = JADE_PALETTES[color];
  const seed = COLOR_SEEDS[color];
  const halfGap = gapAngle / 2;

  const capAx = Math.cos(halfGap) * radius;
  const capAy = Math.sin(halfGap) * radius;
  const capBx = Math.cos(-halfGap) * radius;
  const capBy = Math.sin(-halfGap) * radius;
  const cx = logicalSize / 2;
  const cy = logicalSize / 2;

  for (let py = 0; py < size; py++) {
    const ly = py / scale - cy;
    for (let px = 0; px < size; px++) {
      const lx = px / scale - cx;
      const r = Math.hypot(lx, ly);

      // 快速外包围剔除
      if (r > radius + halfTube + 2 || r < radius - halfTube - 2) continue;

      let dist: number;
      let nx = 0;
      let ny = 0;

      if (closed) {
        dist = Math.abs(r - radius);
        if (dist > halfTube + 1.5) continue;
        const sign = r >= radius ? 1 : -1;
        const invR = r > 0.001 ? 1 / r : 0;
        nx = (lx * invR * sign * dist) / halfTube;
        ny = (ly * invR * sign * dist) / halfTube;
      } else {
        const theta = Math.atan2(ly, lx);
        if (Math.abs(theta) >= halfGap) {
          dist = Math.abs(r - radius);
          if (dist > halfTube + 1.5) continue;
          const sign = r >= radius ? 1 : -1;
          const invR = r > 0.001 ? 1 / r : 0;
          nx = (lx * invR * sign * dist) / halfTube;
          ny = (ly * invR * sign * dist) / halfTube;
        } else {
          const da = Math.hypot(lx - capAx, ly - capAy);
          const db = Math.hypot(lx - capBx, ly - capBy);
          if (da <= db) {
            dist = da;
            if (dist > halfTube + 1.5) continue;
            nx = (lx - capAx) / halfTube;
            ny = (ly - capAy) / halfTube;
          } else {
            dist = db;
            if (dist > halfTube + 1.5) continue;
            nx = (lx - capBx) / halfTube;
            ny = (ly - capBy) / halfTube;
          }
        }
      }

      const u = dist / halfTube;
      const [R, G, B, A] = shadeJadePixel(pal, lx + 60, ly + 60, u, nx, ny, seed);
      if (A === 0) continue;

      const idx = (py * size + px) * 4;
      data[idx] = R;
      data[idx + 1] = G;
      data[idx + 2] = B;
      data[idx + 3] = A;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = makeHiDpiTexture(canvas, scale);
  texCache.set(key, tex);
  return tex;
}

/**
 * 基于折线中心线 SDF 生成冰种翡翠异形玉杆（U 型 / L 型）高分屏纹理
 */
export function getJadeRodTexture(
  color: JadeColor,
  points: { x: number; y: number }[],
  tubeWidth: number
): { texture: Texture; offsetX: number; offsetY: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }

  const halfTube = tubeWidth / 2;
  const pad = halfTube + 12;
  const ox = Math.floor(minX - pad);
  const oy = Math.floor(minY - pad);
  const lw = Math.ceil(maxX - minX + pad * 2);
  const lh = Math.ceil(maxY - minY + pad * 2);

  const scale = 2;
  const w = lw * scale;
  const h = lh * scale;
  const [canvas, ctx] = createCanvas(w, h);
  const img = ctx.createImageData(w, h);
  const data = img.data;

  const pal = JADE_PALETTES[color];
  const seed = COLOR_SEEDS[color] + 53;

  // 先在本地坐标转换点列
  const pts = points.map((p) => ({ x: p.x - ox, y: p.y - oy }));

  for (let py = 0; py < h; py++) {
    const ly = py / scale;
    for (let px = 0; px < w; px++) {
      const lx = px / scale;

      let bestDist = Infinity;
      let bestDx = 0;
      let bestDy = 0;

      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const abx = b.x - a.x;
        const aby = b.y - a.y;
        const len2 = abx * abx + aby * aby;
        const t =
          len2 > 0.0001
            ? Math.max(0, Math.min(1, ((lx - a.x) * abx + (ly - a.y) * aby) / len2))
            : 0;
        const cx = a.x + abx * t;
        const cy = a.y + aby * t;
        const dx = lx - cx;
        const dy = ly - cy;
        const d = Math.hypot(dx, dy);
        if (d < bestDist) {
          bestDist = d;
          bestDx = dx;
          bestDy = dy;
        }
      }

      if (bestDist > halfTube + 1.5) continue;

      const u = bestDist / halfTube;
      const nx = bestDx / halfTube;
      const ny = bestDy / halfTube;
      const [R, G, B, A] = shadeJadePixel(pal, lx + 30, ly + 30, u, nx, ny, seed);
      if (A === 0) continue;

      const idx = (py * w + px) * 4;
      data[idx] = R;
      data[idx + 1] = G;
      data[idx + 2] = B;
      data[idx + 3] = A;
    }
  }

  ctx.putImageData(img, 0, 0);
  return {
    texture: makeHiDpiTexture(canvas, scale),
    offsetX: ox,
    offsetY: oy,
  };
}

/**
 * 玉环底部的柔和投影纹理
 */
export function getRingShadowTexture(
  closed: boolean,
  radius: number,
  tubeWidth: number,
  gapAngle: number
): Texture {
  const key = `shadow_${closed}_${Math.round(radius)}_${Math.round(tubeWidth)}_${gapAngle.toFixed(2)}`;
  const cached = texCache.get(key);
  if (cached) return cached;

  const scale = 2;
  const pad = tubeWidth + 16;
  const size = Math.ceil((radius * 2 + pad * 2) * scale);
  const [canvas, ctx] = createCanvas(size, size);
  ctx.scale(scale, scale);

  const cx = size / (2 * scale);
  const cy = size / (2 * scale);
  const startA = closed ? 0 : gapAngle / 2;
  const endA = closed ? Math.PI * 2 : Math.PI * 2 - gapAngle / 2;

  ctx.lineCap = closed ? 'butt' : 'round';
  ctx.shadowColor = 'rgba(26, 62, 46, 0.28)';
  ctx.shadowBlur = 10;
  ctx.strokeStyle = 'rgba(36, 72, 54, 0.2)';
  ctx.lineWidth = tubeWidth * 0.92;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, startA, endA);
  ctx.stroke();

  const tex = makeHiDpiTexture(canvas, scale);
  texCache.set(key, tex);
  return tex;
}

/**
 * 雕花如意银色卡扣纹理（双头菱花扣 / 单头卷云套）
 */
export function getSilverClaspTexture(
  kind: 'pair' | 'rod',
  width: number,
  height: number
): Texture {
  const key = `silver_clasp_v2_${kind}_${Math.round(width)}_${Math.round(height)}`;
  const cached = texCache.get(key);
  if (cached) return cached;

  const scale = 2;
  const pad = 10;
  const cw = Math.ceil((width + pad * 2) * scale);
  const ch = Math.ceil((height + pad * 2) * scale);
  const [canvas, ctx] = createCanvas(cw, ch);
  ctx.scale(scale, scale);

  const ox = pad;
  const oy = pad;

  // 柔和金属投影
  ctx.save();
  ctx.shadowColor = 'rgba(32, 40, 58, 0.36)';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 2.5;

  // 淡紫银冷金属光泽渐变（贴近参考图古风银饰质感）
  const metalGrad = ctx.createLinearGradient(ox, oy, ox, oy + height);
  metalGrad.addColorStop(0, '#f7f8fc');
  metalGrad.addColorStop(0.24, '#e0e3ef');
  metalGrad.addColorStop(0.52, '#b0b6ca');
  metalGrad.addColorStop(0.78, '#e6e9f5');
  metalGrad.addColorStop(1, '#858ca4');

  drawRoundedRect(ctx, ox, oy, width, height, 5.5);
  ctx.fillStyle = metalGrad;
  ctx.fill();
  ctx.restore();

  // 外轮廓深银描边
  drawRoundedRect(ctx, ox, oy, width, height, 5.5);
  ctx.strokeStyle = '#62687e';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // 内侧明亮高光边
  drawRoundedRect(ctx, ox + 1.4, oy + 1.4, width - 2.8, height - 2.8, 4.2);
  ctx.strokeStyle = 'rgba(255,255,255,0.72)';
  ctx.lineWidth = 1;
  ctx.stroke();

  if (kind === 'pair') {
    const mx = ox + width / 2;
    const my = oy + height / 2;

    // 两侧箍环凹槽
    const inset = width * 0.23;
    ctx.strokeStyle = 'rgba(78, 84, 104, 0.58)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(ox + inset, oy + 2);
    ctx.lineTo(ox + inset, oy + height - 2);
    ctx.moveTo(ox + width - inset, oy + 2);
    ctx.lineTo(ox + width - inset, oy + height - 2);
    ctx.stroke();

    // 两侧微弱高光棱
    ctx.strokeStyle = 'rgba(255,255,255,0.65)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(ox + inset + 1.3, oy + 2.5);
    ctx.lineTo(ox + inset + 1.3, oy + height - 2.5);
    ctx.moveTo(ox + width - inset - 1.3, oy + 2.5);
    ctx.lineTo(ox + width - inset - 1.3, oy + height - 2.5);
    ctx.stroke();

    // 中央雕花如意菱形浮雕 + 四角卷云点
    const dr = Math.min(width, height) * 0.34;
    ctx.fillStyle = '#f4f6fc';
    ctx.strokeStyle = '#5e657c';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(mx, my - dr);
    ctx.quadraticCurveTo(mx + dr * 0.4, my - dr * 0.4, mx + dr, my);
    ctx.quadraticCurveTo(mx + dr * 0.4, my + dr * 0.4, mx, my + dr);
    ctx.quadraticCurveTo(mx - dr * 0.4, my + dr * 0.4, mx - dr, my);
    ctx.quadraticCurveTo(mx - dr * 0.4, my - dr * 0.4, mx, my - dr);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 菱花内蕊
    ctx.fillStyle = '#9aa2ba';
    ctx.beginPath();
    ctx.moveTo(mx, my - dr * 0.42);
    ctx.lineTo(mx + dr * 0.42, my);
    ctx.lineTo(mx, my + dr * 0.42);
    ctx.lineTo(mx - dr * 0.42, my);
    ctx.closePath();
    ctx.fill();
  } else {
    // 玉杆银套：双棱环纹 + 高光
    const mx = ox + width / 2;
    ctx.strokeStyle = 'rgba(72, 78, 96, 0.6)';
    ctx.lineWidth = 1.35;
    ctx.beginPath();
    ctx.moveTo(mx - 3.5, oy + 2.2);
    ctx.lineTo(mx - 3.5, oy + height - 2.2);
    ctx.moveTo(mx + 3.5, oy + 2.2);
    ctx.lineTo(mx + 3.5, oy + height - 2.2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255,255,255,0.7)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(mx - 2.1, oy + 2.5);
    ctx.lineTo(mx - 2.1, oy + height - 2.5);
    ctx.moveTo(mx + 4.9, oy + 2.5);
    ctx.lineTo(mx + 4.9, oy + height - 2.5);
    ctx.stroke();
  }

  const tex = makeHiDpiTexture(canvas, scale);
  texCache.set(key, tex);
  return tex;
}

/**
 * 单头一体如意银扣纹理（左半为焊在宿主环上的雕花如意底座，右半为套住邻居环的银箍，朝向 +X）
 */
export function getAttachedClaspTexture(
  width: number,
  height: number
): Texture {
  const key = `attached_clasp_v2_${Math.round(width)}_${Math.round(height)}`;
  const cached = texCache.get(key);
  if (cached) return cached;

  const scale = 2;
  const pad = 10;
  const cw = Math.ceil((width + pad * 2) * scale);
  const ch = Math.ceil((height + pad * 2) * scale);
  const [canvas, ctx] = createCanvas(cw, ch);
  ctx.scale(scale, scale);

  const ox = pad;
  const oy = pad;
  const headW = width * 0.44;
  const sleeveX = ox + headW - 1;
  const sleeveW = width - headW + 1;
  const my = oy + height / 2;

  ctx.save();
  ctx.shadowColor = 'rgba(32, 40, 58, 0.36)';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 2.5;

  // 1. 左侧宿主环雕花如意底座
  ctx.beginPath();
  ctx.moveTo(sleeveX + 1, oy + 1.5);
  ctx.quadraticCurveTo(ox, oy + 1.5, ox, my);
  ctx.quadraticCurveTo(ox, oy + height - 1.5, sleeveX + 1, oy + height - 1.5);
  ctx.closePath();
  ctx.fillStyle = '#edf0f8';
  ctx.fill();

  // 2. 右侧伸向邻居环的银箍套筒
  const metalGrad = ctx.createLinearGradient(sleeveX, oy, sleeveX, oy + height);
  metalGrad.addColorStop(0, '#f7f8fc');
  metalGrad.addColorStop(0.25, '#dfe3ef');
  metalGrad.addColorStop(0.55, '#aeb5ca');
  metalGrad.addColorStop(0.82, '#e6eaf5');
  metalGrad.addColorStop(1, '#8289a2');

  drawRoundedRect(ctx, sleeveX, oy, sleeveW, height, 4.5);
  ctx.fillStyle = metalGrad;
  ctx.fill();
  ctx.restore();

  // 描边
  ctx.beginPath();
  ctx.moveTo(sleeveX + 1, oy + 1.5);
  ctx.quadraticCurveTo(ox, oy + 1.5, ox, my);
  ctx.quadraticCurveTo(ox, oy + height - 1.5, sleeveX + 1, oy + height - 1.5);
  ctx.closePath();
  ctx.strokeStyle = '#60677d';
  ctx.lineWidth = 1.45;
  ctx.stroke();

  drawRoundedRect(ctx, sleeveX, oy, sleeveW, height, 4.5);
  ctx.strokeStyle = '#60677d';
  ctx.lineWidth = 1.45;
  ctx.stroke();

  // 银箍高光棱线
  ctx.strokeStyle = 'rgba(255,255,255,0.72)';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(sleeveX + sleeveW - 3.5, oy + 2.5);
  ctx.lineTo(sleeveX + sleeveW - 3.5, oy + height - 2.5);
  ctx.stroke();

  // 左侧如意卷云纹装饰
  const cx = ox + headW * 0.56;
  ctx.strokeStyle = '#6a7188';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.arc(cx + 0.5, my - 3.5, 2.2, Math.PI * 1.5, Math.PI * 2.8);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx + 0.5, my + 3.5, 2.2, Math.PI * 0.2, Math.PI * 1.5);
  ctx.stroke();

  ctx.fillStyle = '#9aa2ba';
  ctx.beginPath();
  ctx.arc(cx - 2.2, my, 2.0, 0, Math.PI * 2);
  ctx.fill();

  const tex = makeHiDpiTexture(canvas, scale);
  texCache.set(key, tex);
  return tex;
}

/**
 * 冰层覆盖纹理
 */
export function getIceRingTexture(radius: number, tubeWidth: number): Texture {
  const key = `ice_${Math.round(radius)}_${Math.round(tubeWidth)}`;
  const cached = texCache.get(key);
  if (cached) return cached;

  const scale = 2;
  const pad = tubeWidth + 12;
  const size = Math.ceil((radius * 2 + pad * 2) * scale);
  const [canvas, ctx] = createCanvas(size, size);
  ctx.scale(scale, scale);

  const cx = size / (2 * scale);
  const cy = size / (2 * scale);

  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(180, 232, 255, 0.72)';
  ctx.lineWidth = tubeWidth + 5;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.lineWidth = 2.2;
  ctx.setLineDash([8, 6]);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
  ctx.lineWidth = 1.6;
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3 + 0.3;
    const x1 = cx + Math.cos(a) * (radius - tubeWidth * 0.45);
    const y1 = cy + Math.sin(a) * (radius - tubeWidth * 0.45);
    const x2 = cx + Math.cos(a + 0.12) * (radius + tubeWidth * 0.45);
    const y2 = cy + Math.sin(a + 0.12) * (radius + tubeWidth * 0.45);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  const tex = makeHiDpiTexture(canvas, scale);
  texCache.set(key, tex);
  return tex;
}

/**
 * 提示用柔和呼吸发光光晕纹理（与当前玉环同色的柔焦辉光）
 */
export function getRingHaloTexture(
  color: JadeColor,
  closed: boolean,
  radius: number,
  tubeWidth: number,
  gapAngle: number
): Texture {
  const key = `halo_${color}_${closed}_${Math.round(radius)}_${Math.round(tubeWidth)}_${gapAngle.toFixed(2)}`;
  const cached = texCache.get(key);
  if (cached) return cached;

  const scale = 2;
  const pad = tubeWidth + 28;
  const size = Math.ceil((radius * 2 + pad * 2) * scale);
  const [canvas, ctx] = createCanvas(size, size);
  ctx.scale(scale, scale);

  const cx = size / (2 * scale);
  const cy = size / (2 * scale);
  const startA = closed ? 0 : gapAngle / 2;
  const endA = closed ? Math.PI * 2 : Math.PI * 2 - gapAngle / 2;
  const pal = JADE_PALETTES[color];
  const [vr, vg, vb] = pal.vein;
  const [mr, mg, mb] = pal.milk;

  ctx.lineCap = closed ? 'butt' : 'round';

  // 外层同色柔焦辉光
  ctx.save();
  ctx.shadowColor = `rgba(${vr}, ${vg}, ${vb}, 0.95)`;
  ctx.shadowBlur = 20;
  ctx.strokeStyle = `rgba(${vr}, ${vg}, ${vb}, 0.82)`;
  ctx.lineWidth = tubeWidth + 11;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, startA, endA);
  ctx.stroke();
  ctx.restore();

  // 内层同色亮晕边
  ctx.save();
  ctx.shadowColor = `rgba(${mr}, ${mg}, ${mb}, 0.95)`;
  ctx.shadowBlur = 10;
  ctx.strokeStyle = `rgba(${mr}, ${mg}, ${mb}, 0.9)`;
  ctx.lineWidth = tubeWidth + 6;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, startA, endA);
  ctx.stroke();
  ctx.restore();

  const tex = makeHiDpiTexture(canvas, scale);
  texCache.set(key, tex);
  return tex;
}

/**
 * 提示用异形玉杆同色柔和发光光晕纹理
 */
export function getRodHaloTexture(
  color: JadeColor,
  points: { x: number; y: number }[],
  tubeWidth: number
): { texture: Texture; offsetX: number; offsetY: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }

  const pad = tubeWidth + 28;
  const ox = Math.floor(minX - pad);
  const oy = Math.floor(minY - pad);
  const lw = Math.ceil(maxX - minX + pad * 2);
  const lh = Math.ceil(maxY - minY + pad * 2);

  const scale = 2;
  const [canvas, ctx] = createCanvas(lw * scale, lh * scale);
  ctx.scale(scale, scale);

  const pal = JADE_PALETTES[color];
  const [vr, vg, vb] = pal.vein;
  const [mr, mg, mb] = pal.milk;

  const trace = () => {
    ctx.beginPath();
    points.forEach((p, idx) => {
      if (idx === 0) ctx.moveTo(p.x - ox, p.y - oy);
      else ctx.lineTo(p.x - ox, p.y - oy);
    });
  };

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.save();
  ctx.shadowColor = `rgba(${vr}, ${vg}, ${vb}, 0.95)`;
  ctx.shadowBlur = 20;
  ctx.strokeStyle = `rgba(${vr}, ${vg}, ${vb}, 0.82)`;
  ctx.lineWidth = tubeWidth + 11;
  trace();
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.shadowColor = `rgba(${mr}, ${mg}, ${mb}, 0.95)`;
  ctx.shadowBlur = 10;
  ctx.strokeStyle = `rgba(${mr}, ${mg}, ${mb}, 0.9)`;
  ctx.lineWidth = tubeWidth + 6;
  trace();
  ctx.stroke();
  ctx.restore();

  return {
    texture: makeHiDpiTexture(canvas, scale),
    offsetX: ox,
    offsetY: oy,
  };
}

export const LOCK_PALETTES: Record<
  LockColor,
  { main: string; light: string; dark: string; particle: number }
> = {
  gold: {
    main: '#e8a825',
    light: '#fff0a8',
    dark: '#8f5808',
    particle: 0xffd24d,
  },
  crimson: {
    main: '#dc3b4d',
    light: '#ffb8c0',
    dark: '#7d1422',
    particle: 0xff6b7d,
  },
  azure: {
    main: '#2e8fe0',
    light: '#b8e4ff',
    dark: '#144c85',
    particle: 0x69c4ff,
  },
};

/**
 * 雕花古风钥匙纹理（挂载在钥匙环中央）
 */
export function getKeyTexture(color: LockColor): Texture {
  const key = `key_icon_${color}`;
  const cached = texCache.get(key);
  if (cached) return cached;

  const scale = 2;
  const logical = 44;
  const [canvas, ctx] = createCanvas(logical * scale, logical * scale);
  ctx.scale(scale, scale);

  const pal = LOCK_PALETTES[color];
  ctx.save();
  ctx.translate(logical / 2, logical / 2);
  ctx.rotate(-Math.PI / 5);

  ctx.shadowColor = 'rgba(30, 22, 10, 0.35)';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 2;

  const grad = ctx.createLinearGradient(-16, -10, 16, 10);
  grad.addColorStop(0, pal.light);
  grad.addColorStop(0.5, pal.main);
  grad.addColorStop(1, pal.dark);

  // 钥匙柄圆环
  ctx.beginPath();
  ctx.arc(-8, 0, 7, 0, Math.PI * 2);
  ctx.strokeStyle = pal.dark;
  ctx.lineWidth = 5.5;
  ctx.stroke();
  ctx.strokeStyle = grad;
  ctx.lineWidth = 3.5;
  ctx.stroke();

  // 钥匙杆 + 齿
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(-1, 0);
  ctx.lineTo(14, 0);
  ctx.moveTo(9, 0);
  ctx.lineTo(9, 5.5);
  ctx.moveTo(13, 0);
  ctx.lineTo(13, 4.5);
  ctx.strokeStyle = pal.dark;
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.strokeStyle = grad;
  ctx.lineWidth = 3;
  ctx.stroke();

  // 高光点
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(-10, -4, 1.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const tex = makeHiDpiTexture(canvas, scale);
  texCache.set(key, tex);
  return tex;
}

/**
 * 雕花古风同色挂锁纹理（挂载在被锁玉环中央）
 */
export function getLockTexture(color: LockColor): Texture {
  const key = `lock_icon_${color}`;
  const cached = texCache.get(key);
  if (cached) return cached;

  const scale = 2;
  const logical = 44;
  const [canvas, ctx] = createCanvas(logical * scale, logical * scale);
  ctx.scale(scale, scale);

  const pal = LOCK_PALETTES[color];
  const cx = logical / 2;
  const cy = logical / 2 + 3;

  ctx.save();
  ctx.shadowColor = 'rgba(26, 22, 16, 0.38)';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 2;

  // 锁梁（U 形金属环）
  ctx.beginPath();
  ctx.arc(cx, cy - 8, 6.5, Math.PI, 0);
  ctx.lineTo(cx + 6.5, cy - 3);
  ctx.moveTo(cx - 6.5, cy - 8);
  ctx.lineTo(cx - 6.5, cy - 3);
  ctx.strokeStyle = pal.dark;
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.strokeStyle = pal.light;
  ctx.lineWidth = 2.6;
  ctx.stroke();

  // 锁身
  const grad = ctx.createLinearGradient(cx - 10, cy - 4, cx + 10, cy + 12);
  grad.addColorStop(0, pal.light);
  grad.addColorStop(0.45, pal.main);
  grad.addColorStop(1, pal.dark);

  drawRoundedRect(ctx, cx - 10.5, cy - 4, 21, 16.5, 4.5);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.restore();

  drawRoundedRect(ctx, cx - 10.5, cy - 4, 21, 16.5, 4.5);
  ctx.strokeStyle = pal.dark;
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // 锁孔
  ctx.fillStyle = '#332012';
  ctx.beginPath();
  ctx.arc(cx, cy + 2.5, 2.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx - 1.2, cy + 3.5);
  ctx.lineTo(cx + 1.2, cy + 3.5);
  ctx.lineTo(cx + 1.8, cy + 8.5);
  ctx.lineTo(cx - 1.8, cy + 8.5);
  ctx.closePath();
  ctx.fill();

  const tex = makeHiDpiTexture(canvas, scale);
  texCache.set(key, tex);
  return tex;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}
