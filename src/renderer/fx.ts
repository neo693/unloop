import { Container, Graphics } from 'pixi.js';

interface Particle {
  gfx: Graphics;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  rotSpeed: number;
}

export class FxLayer {
  readonly container = new Container();
  private particles: Particle[] = [];

  burst(x: number, y: number, color: number, count = 16): void {
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
      const speed = 75 + Math.random() * 145;
      const size = 3 + Math.random() * 4.5;

      const gfx = new Graphics();
      if (i % 3 === 0) {
        // 菱形玉屑
        gfx.poly([0, -size, size * 0.7, 0, 0, size, -size * 0.7, 0]).fill(color);
      } else {
        gfx.circle(0, 0, size * 0.65).fill(i % 2 === 0 ? color : 0xffffff);
      }
      gfx.position.set(x, y);
      this.container.addChild(gfx);

      this.particles.push({
        gfx,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 25,
        life: 0,
        maxLife: 0.42 + Math.random() * 0.28,
        rotSpeed: (Math.random() - 0.5) * 10,
      });
    }
  }

  sparkleRing(x: number, y: number, radius: number, color: number): void {
    const count = 14;
    for (let i = 0; i < count; i++) {
      const a = (Math.PI * 2 * i) / count;
      const px = x + Math.cos(a) * radius;
      const py = y + Math.sin(a) * radius;
      const gfx = new Graphics();
      gfx.circle(0, 0, 3.2).fill(i % 2 === 0 ? color : 0xfff8d6);
      gfx.position.set(px, py);
      this.container.addChild(gfx);

      this.particles.push({
        gfx,
        vx: Math.cos(a) * (40 + Math.random() * 55),
        vy: Math.sin(a) * (40 + Math.random() * 55),
        life: 0,
        maxLife: 0.38 + Math.random() * 0.2,
        rotSpeed: 4,
      });
    }
  }

  update(dtSec: number): void {
    if (this.particles.length === 0) return;
    const alive: Particle[] = [];
    for (const p of this.particles) {
      p.life += dtSec;
      if (p.life >= p.maxLife) {
        this.container.removeChild(p.gfx);
        p.gfx.destroy();
        continue;
      }
      p.vy += 260 * dtSec;
      p.gfx.x += p.vx * dtSec;
      p.gfx.y += p.vy * dtSec;
      p.gfx.rotation += p.rotSpeed * dtSec;
      const t = 1 - p.life / p.maxLife;
      p.gfx.alpha = t;
      p.gfx.scale.set(0.4 + 0.6 * t);
      alive.push(p);
    }
    this.particles = alive;
  }

  clear(): void {
    for (const p of this.particles) {
      this.container.removeChild(p.gfx);
      p.gfx.destroy();
    }
    this.particles = [];
  }
}
