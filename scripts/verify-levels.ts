import { angularDiff, dirToAngle } from '../src/core/math.ts';
import { solveLevel } from '../src/core/solver.ts';
import { LEVELS } from '../src/levels/levels.ts';

let allOk = true;
for (const lvl of LEVELS) {
  // 校验一体单头银扣没有焊在宿主环的缺口空气上
  const ringMap = new Map(lvl.rings.map((r) => [r.id, r]));
  const gapErrors: string[] = [];
  for (const c of lvl.clasps) {
    if (c.kind !== 'attached') continue;
    const owner = ringMap.get(c.ownerId);
    if (!owner || owner.closed) continue;
    const claspA = dirToAngle(c.dirFromOwner);
    if (angularDiff(owner.angle, claspA) < owner.gapAngle / 2 + 0.12) {
      gapErrors.push(`${owner.id}@${c.dirFromOwner}`);
    }
  }

  const res = solveLevel(lvl);
  const status = res.solvable && gapErrors.length === 0 ? '✅ 可解' : '❌ 校验失败';
  console.log(
    `[关卡 ${lvl.id} - ${lvl.title}] ${status} | 步数: ${res.moves.length} | 搜索状态数: ${res.exploredStates}` +
      (gapErrors.length > 0 ? ` | ⚠️ 单扣焊在缺口上: ${gapErrors.join(', ')}` : '')
  );
  if (!res.solvable || gapErrors.length > 0) {
    allOk = false;
  }
}

if (!allOk) {
  process.exit(1);
}
