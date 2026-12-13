// Copyright (C) 2026 Admix Pty. Ltd.
// SPDX-License-Identifier: MIT OR Apache-2.0

// The matrix of an instance moved by its `position` and `rotation` styles, without Three.js, for
// the viewer's fit and for picking.

/**
 * An instance's matrix as the scene draws it: occurrence placement times style move times body placement. The style is
 * turned about X, then Y, then Z (as Three.js's `XYZ` order), then moved by `position`. Matrices are
 * column-major.
 */
export function moved(
  placement: readonly number[],
  position: readonly number[],
  rotation: readonly number[],
  bodyToPart?: readonly number[],
): readonly number[] {
  if (position.every((v) => v === 0) && rotation.every((v) => v === 0)) {
    return bodyToPart ? product(placement, bodyToPart) : placement;
  }
  const [a, b, c] = rotation.map((d) => (d * Math.PI) / 180);
  const [ca, sa, cb, sb, cc, sc] = [
    Math.cos(a),
    Math.sin(a),
    Math.cos(b),
    Math.sin(b),
    Math.cos(c),
    Math.sin(c),
  ];
  // Rx · Ry · Rz, by columns.
  const move = [
    cb * cc,
    ca * sc + sa * sb * cc,
    sa * sc - ca * sb * cc,
    0,
    -cb * sc,
    ca * cc - sa * sb * sc,
    sa * cc + ca * sb * sc,
    0,
    sb,
    -sa * cb,
    ca * cb,
    0,
    position[0],
    position[1],
    position[2],
    1,
  ];
  const parent = product(placement, move);
  return bodyToPart ? product(parent, bodyToPart) : parent;
}

/** Multiply column-major matrices. */
export function product(placement: readonly number[], move: readonly number[]): number[] {
  const out = new Array<number>(16);
  for (let col = 0; col < 4; col += 1) {
    for (let row = 0; row < 4; row += 1) {
      let sum = 0;
      for (let k = 0; k < 4; k += 1) sum += placement[k * 4 + row] * move[col * 4 + k];
      out[col * 4 + row] = sum;
    }
  }
  return out;
}
