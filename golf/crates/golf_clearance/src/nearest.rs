/* Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 */

use golf_core::geometry::UVmm;
use golf_spaces::Point3;

use crate::Result;
use crate::TOUCH;
use crate::face::Face;

/// The most damped Gauss–Newton steps taken on both faces' surfaces at once.
const NEWTON_STEPS: usize = 30;
/// The damping of the first Gauss–Newton step, as a share of each parameter's own term, and the
/// most it is raised to before the steps stop.
const FIRST_DAMPING: f64 = 1e-6;
const MOST_DAMPING: f64 = 1e6;
/// The most times the nearest points are moved onto each face in turn.
const REFINE_STEPS: usize = 32;
/// The share of [`TOUCH`] by which the distance between the nearest points must fall for them to
/// be moved again.
const SETTLED: f64 = 1e-3;

/// Nearest points of the two faces near the points `start`: a local minimum of their distance,
/// where the faces touch at a tangent too.
pub(crate) fn refine(a: &Face, b: &Face, start: [Point3; 2]) -> Result<[Point3; 2]> {
    let gap = |[p, q]: &[Point3; 2]| (q - p).length();
    let mut best = [a.closest_point(start[0])?, b.closest_point(start[1])?];
    for _ in 0..REFINE_STEPS {
        if gap(&best) <= TOUCH * SETTLED {
            return Ok(best);
        }
        let p = a.closest_point(best[1])?;
        let next = [p, b.closest_point(p)?];
        if gap(&next) >= gap(&best) - TOUCH * SETTLED {
            if gap(&next) < gap(&best) {
                best = next;
            }
            break;
        }
        best = next;
    }
    if let Some(points) = newton(a, b, best)?
        && gap(&points) < gap(&best)
    {
        return Ok(points);
    }
    // The nearest point of the first face to the second's is no further from it.
    Ok([a.closest_point(best[1])?, best[1]])
}

/// The nearest points of the two faces' surfaces from `start`, by damped Gauss–Newton steps on the
/// four parameters at once, which also settle where the surfaces touch at a tangent; `None` where
/// the points end outside either face.
pub(crate) fn newton(a: &Face, b: &Face, start: [Point3; 2]) -> Result<Option<[Point3; 2]>> {
    let (mut ua, _) = a.surface_uv(start[0])?;
    let (mut ub, _) = b.surface_uv(start[1])?;
    let (mut pa, mut da) = a.surface_at(ua);
    let (mut pb, mut db) = b.surface_at(ub);
    let mut damping = FIRST_DAMPING;
    for _ in 0..NEWTON_STEPS {
        let r = pa - pb;
        if r.length() <= TOUCH * SETTLED {
            break;
        }
        let columns = [da[0], da[1], -db[0], -db[1]];
        let normal = core::array::from_fn(|i| {
            core::array::from_fn(|j| {
                let term = columns[i].dot(columns[j]);
                if i == j { term * (1. + damping) } else { term }
            })
        });
        let Some(step) = solve(normal, columns.map(|c| -c.dot(r))) else {
            break;
        };
        let (va, vb) = (
            UVmm::new(ua.0.x + step[0], ua.0.y + step[1]),
            UVmm::new(ub.0.x + step[2], ub.0.y + step[3]),
        );
        let ((qa, ea), (qb, eb)) = (a.surface_at(va), b.surface_at(vb));
        if (qa - qb).length() < r.length() {
            (ua, ub, pa, pb, da, db) = (va, vb, qa, qb, ea, eb);
            damping /= 10.;
            if (qa - qb).length() >= r.length() - TOUCH * SETTLED {
                break;
            }
        } else if damping >= MOST_DAMPING {
            break;
        } else {
            damping *= 10.;
        }
    }
    Ok((a.holds(ua)? && b.holds(ub)?).then_some([pa, pb]))
}

/// The solution of four linear equations, by elimination with partial pivoting; `None` where they
/// have no single solution.
fn solve(mut m: [[f64; 4]; 4], mut rhs: [f64; 4]) -> Option<[f64; 4]> {
    for col in 0..4 {
        let pivot = (col..4).max_by(|&i, &j| m[i][col].abs().total_cmp(&m[j][col].abs()))?;
        if m[pivot][col].abs() <= f64::MIN_POSITIVE {
            return None;
        }
        m.swap(col, pivot);
        rhs.swap(col, pivot);
        let (top, below) = m.split_at_mut(col + 1);
        let pivot_row = top[col];
        for (offset, row) in below.iter_mut().enumerate() {
            let f = row[col] / pivot_row[col];
            row.iter_mut()
                .zip(pivot_row)
                .skip(col)
                .for_each(|(x, p)| *x -= f * p);
            rhs[col + 1 + offset] -= f * rhs[col];
        }
    }
    let mut x = [0.; 4];
    for row in (0..4).rev() {
        let rest = (row + 1..4).map(|k| m[row][k] * x[k]).sum::<f64>();
        x[row] = (rhs[row] - rest) / m[row][row];
    }
    Some(x)
}

#[cfg(test)]
mod tests;
