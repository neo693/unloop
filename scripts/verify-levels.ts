import { solveLevel } from '../src/core/solver.ts';
import { LEVELS } from '../src/levels/levels.ts';

let allOk = true;
for (const lvl of LEVELS) {
  const res = solveLevel(lvl);
  const status = res.solvable ? '✅ 可解' : '❌ 无解（死局）';
  console.log(
    `[关卡 ${lvl.id} - ${lvl.title}] ${status} | 步数: ${res.moves.length} | 搜索状态数: ${res.exploredStates}`
  );
  if (!res.solvable) {
    allOk = false;
  }
}

if (!allOk) {
  process.exit(1);
}
