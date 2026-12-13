// Copyright (C) 2026 Admix Pty. Ltd.
// SPDX-License-Identifier: MIT OR Apache-2.0

import { invalid } from './errors.ts';

// Bound used by the kernel for rotation components rounded through Float32 transport.
const ROTATION_ROUNDING = 1e-6;

/** Validate a packed, column-major rigid placement, allowing Float32 rounding. */
export function checkPlacement(
  m: ArrayLike<number>,
  offset: number,
  where = 'setPlacements',
): void {
  const at = (i: number) => m[offset + i];
  const dot = (i: number, j: number) =>
    at(i) * at(j) + at(i + 1) * at(j + 1) + at(i + 2) * at(j + 2);
  const determinant =
    at(0) * (at(5) * at(10) - at(6) * at(9)) +
    at(1) * (at(6) * at(8) - at(4) * at(10)) +
    at(2) * (at(4) * at(9) - at(5) * at(8));
  for (let i = 0; i < 16; i++)
    if (!Number.isFinite(at(i))) throw invalid(where, 'needs finite matrices');
  if (
    at(3) !== 0 ||
    at(7) !== 0 ||
    at(11) !== 0 ||
    at(15) !== 1 ||
    ![0, 4, 8].every((i) => Math.abs(dot(i, i) - 1) <= ROTATION_ROUNDING) ||
    ![dot(0, 4), dot(4, 8), dot(8, 0)].every((d) => Math.abs(d) <= ROTATION_ROUNDING) ||
    determinant <= 0
  )
    throw invalid(where, 'needs proper rigid matrices (no scale, shear or reflection)');
}

/** Invert a rigid, column-major placement. */
export function inversePlacement(m: readonly number[]): number[] {
  const inverse = [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, 0, 0, 0, 1];
  for (let k = 0; k < 3; k++)
    inverse[12 + k] = -(inverse[k] * m[12] + inverse[4 + k] * m[13] + inverse[8 + k] * m[14]);
  return inverse;
}
