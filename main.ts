// Driver: one program answers every instance of a set in one run.
// Reads /input/<id>/cube.txt, writes /output/<id>/solution.txt.
// For each cube it tries the three choices of U/D axis (the two-phase subgroup depends on
// the axis) with a fixed node budget each and keeps the shortest solution; if none is found
// it falls back to the first solution of at most 22 moves. The search is budgeted by node
// count only, never by the clock, so two runs write identical bytes.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildTables, cubeFromFacelets, moveName, rotateFacelets, solveCube, unrotateMoves } from './solver.ts';

const NODES_PER_AXIS = 10_000_000;
const MAX_LENGTH = 20;
const FALLBACK_NODES = 20_000_000;

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildTables();
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  let best: number[] | null = null;
  const cube = cubeFromFacelets(facelets);
  if (cube !== null) {
    for (let axis = 0; axis < 3; axis++) {
      const rotated = cubeFromFacelets(rotateFacelets(facelets, axis));
      if (rotated === null) continue;
      const r = solveCube(rotated, NODES_PER_AXIS, MAX_LENGTH);
      if (r.moves !== null && (best === null || r.moves.length < best.length)) best = unrotateMoves(r.moves, axis);
    }
    if (best === null) {
      const r = solveCube(cube, FALLBACK_NODES, 22, true);
      if (r.moves !== null) best = r.moves;
    }
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (best ?? []).map(moveName).join(' ') + '\n');
}
