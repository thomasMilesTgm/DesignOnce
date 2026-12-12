/* Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 */

//! Parts made of mesh faces, from mesh bodies: no fitting, only grouping.

use std::borrow::Cow;
use std::collections::BTreeMap;
use std::collections::HashMap;
use std::sync::Arc;

use golf_facets::FacetBody;
use golf_spaces::Coords;
use golf_spaces::Point3;
use golf_spaces::Vector3;
use golf_spaces::real;
use golf_spaces::rounding;

use crate::geometry::Curve;
use crate::geometry::MeshPatch;
use crate::geometry::Placed;
use crate::geometry::Polyline;
use crate::geometry::SpaceCurve;
use crate::geometry::Surface;
use crate::geometry::Umm;
use crate::part::BASE_TOLERANCE;
use crate::part::BatchRef;
use crate::part::Coedge;
use crate::part::Edge;
use crate::part::Operation;
use crate::part::OperationError;
use crate::part::Part;
use crate::part::PartError;
use crate::part::Vertex;

/// An edge of the mesh, its lower point first.
type MeshEdge = [u32; 2];

fn key(a: u32, b: u32) -> MeshEdge {
    [a.min(b), a.max(b)]
}

/// Each triangle's group: its face id, or the set of triangles joined across edges used by two
/// triangles that turn by less than `angle` radians.
fn groups(facets: &FacetBody, angle: f64) -> Vec<usize> {
    if let Some(ids) = facets.groups() {
        return ids.iter().map(|&g| g as usize).collect();
    }
    let n = facets.triangles().len();
    let normal = |t: usize| {
        let [a, b, c] = facets.triangle(t);
        (b - a).cross(c - a).try_normalize_over(f64::MIN_POSITIVE)
    };
    let mut by_edge: HashMap<MeshEdge, Vec<usize>> = HashMap::new();
    for (t, tri) in facets.triangles().iter().enumerate() {
        for k in 0..3 {
            by_edge
                .entry(key(tri[k], tri[(k + 1) % 3]))
                .or_default()
                .push(t);
        }
    }
    let mut parent = (0..n).collect::<Vec<_>>();
    fn root(parent: &mut [usize], mut i: usize) -> usize {
        while parent[i] != i {
            parent[i] = parent[parent[i]];
            i = parent[i];
        }
        i
    }
    let cos = real::cos(angle);
    let mut edges = by_edge.into_iter().collect::<Vec<_>>();
    edges.sort();
    for (_, ts) in edges {
        let &[s, t] = ts.as_slice() else {
            continue;
        };
        let smooth = match (normal(s), normal(t)) {
            (Some(a), Some(b)) => a.dot(b) >= cos,
            _ => true,
        };
        if smooth {
            let (a, b) = (root(&mut parent, s), root(&mut parent, t));
            parent[a.max(b)] = a.min(b);
        }
    }
    (0..n).map(|t| root(&mut parent, t)).collect()
}

/// The part made from `facets`: a mesh face for each face id, or, where it has none, for each set
/// of triangles joined across edges that turn by less than `angle` radians. The boundaries between
/// faces are polyline edges, from vertex to vertex where they branch, or round on themselves from
/// one vertex. A face with no boundary, such as a smooth closed mesh, has no loops. An edge used
/// more than once the same way is an error.
pub fn from_facets(facets: &FacetBody, angle: f64) -> Result<Part, OperationError> {
    let (shells, count) = facets.shells();
    let mut operation = Operation::construction()?;
    let mut edit = operation.batch()?;
    let components = if count == 1 {
        vec![Cow::Borrowed(facets)]
    } else {
        let mut members = vec![Vec::new(); count];
        for (triangle, shell) in shells.into_iter().enumerate() {
            members[shell].push(triangle);
        }
        members
            .iter()
            .map(|triangles| facets.keep_triangles(triangles).map(Cow::Owned))
            .collect::<Result<Vec<_>, _>>()
            .map_err(PartError::from)?
    };
    let mut solids = Vec::new();
    let mut voids = Vec::new();
    let mut owners = vec![None; count];
    for (index, mesh) in components.iter().enumerate() {
        if mesh.is_closed() && faces_in(mesh)? {
            voids.push(index);
        } else {
            owners[index] = Some(index);
            if mesh.is_closed() {
                solids.push(index);
            }
        }
    }
    let mut holes = vec![Vec::new(); count];
    for &index in &voids {
        let void = &components[index];
        let mut nearest = solids.iter().copied().filter(|&s| {
            let outer = &components[s];
            strictly_contains(outer, void)
                && !voids.iter().any(|&v| {
                    v != index
                        && strictly_contains(outer, &components[v])
                        && strictly_contains(&components[v], void)
                })
        });
        let owner = nearest
            .next()
            .filter(|_| nearest.next().is_none())
            .ok_or(PartError::Facets("a void has no unique bounding shell"))?;
        if holes[owner].iter().any(|&i: &usize| {
            let other = &components[i];
            void.distance(other) <= BASE_TOLERANCE || encloses(void, other) || encloses(other, void)
        }) {
            return Err(PartError::Facets("voids intersect or enclose one another").into());
        }
        holes[owner].push(index);
        owners[index] = Some(owner);
    }
    let mut frames = BTreeMap::new();
    let mut shells = Vec::with_capacity(count);
    for (index, mesh) in components.iter().enumerate() {
        let owner = owners[index].ok_or(PartError::Facets("a shell has no bounding body"))?;
        let frame = match frames.entry(owner) {
            std::collections::btree_map::Entry::Occupied(entry) => *entry.get(),
            std::collections::btree_map::Entry::Vacant(entry) => {
                *entry.insert(edit.reserve_body(golf_spaces::typed::Isometry::identity())?)
            }
        };
        edit.stage_in_frame(frame)?;
        shells.push(add_mesh_shell(&mut edit, mesh, angle)?);
    }
    for (outer, frame) in frames {
        if components[outer].is_closed() {
            let voids = holes[outer].iter().map(|&i| shells[i]).collect();
            edit.finish_body(frame, shells[outer], voids, None)?;
        } else {
            edit.finish_sheet(frame, shells[outer], None)?;
        }
    }
    edit.materialize()?;
    operation.commit().map(|(part, _)| part)
}

/// Whether a closed mesh encloses a volume below zero by more than the volume's rounding.
fn faces_in(mesh: &FacetBody) -> Result<bool, PartError> {
    Ok(rounding::sign(mesh.volume()?, mesh.volume_rounding()) == rounding::Sign::Negative)
}

// The winding number inside a closed shell is one in magnitude, for either orientation.
const INSIDE_WINDING: f64 = 0.5;

fn encloses(outer: &FacetBody, inner: &FacetBody) -> bool {
    outer.winding(&inner.triangle(0)[0]).abs() > INSIDE_WINDING
}

fn strictly_contains(outer: &FacetBody, inner: &FacetBody) -> bool {
    encloses(outer, inner) && outer.distance(inner) > BASE_TOLERANCE
}

fn add_mesh_shell(
    edit: &mut crate::part::Batch<'_>,
    facets: &FacetBody,
    angle: f64,
) -> Result<BatchRef<crate::part::Shell>, OperationError> {
    let group = groups(facets, angle);
    let triangles = facets.triangles();
    let points = facets.points();
    // Each half-edge's triangle, by its points in the triangle's order. A half-edge used twice
    // means an edge used by more than two triangles, or two triangles facing opposite ways.
    let mut half: HashMap<MeshEdge, usize> = HashMap::new();
    for (t, tri) in triangles.iter().enumerate() {
        for k in 0..3 {
            if half.insert([tri[k], tri[(k + 1) % 3]], t).is_some() {
                return Err(PartError::Facets(
                    "an edge of the mesh used more than once the same way",
                )
                .into());
            }
        }
    }
    // Each group's triangles, in order.
    let mut members: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
    for (t, &g) in group.iter().enumerate() {
        members.entry(g).or_default().push(t);
    }
    // The half-edges between groups, or on the mesh's own boundary, by group.
    let mut boundary: BTreeMap<usize, Vec<MeshEdge>> = BTreeMap::new();
    // Each boundary edge's groups either side, the second `None` on an open mesh's boundary.
    let mut sides: BTreeMap<MeshEdge, (usize, Option<usize>)> = BTreeMap::new();
    for (t, tri) in triangles.iter().enumerate() {
        for k in 0..3 {
            let (a, b) = (tri[k], tri[(k + 1) % 3]);
            let across = half.get(&[b, a]).map(|&u| group[u]);
            if across != Some(group[t]) {
                boundary.entry(group[t]).or_default().push([a, b]);
                let entry = sides.entry(key(a, b)).or_insert((group[t], across));
                if entry.0 != group[t] {
                    entry.1 = Some(group[t]);
                }
            }
        }
    }
    // Corners: where boundary edges branch, or the faces either side change.
    let mut at_point: BTreeMap<u32, Vec<MeshEdge>> = BTreeMap::new();
    for e in sides.keys() {
        at_point.entry(e[0]).or_default().push(*e);
        at_point.entry(e[1]).or_default().push(*e);
    }
    let pair = |e: &MeshEdge| {
        let (a, b) = sides[e];
        let b = b.unwrap_or(usize::MAX);
        (a.min(b), a.max(b))
    };
    let corner = |p: u32| match at_point[&p].as_slice() {
        [e, f] => pair(e) != pair(f),
        _ => true,
    };
    // The chains of boundary edges between corners, or round on themselves.
    let mut used: HashMap<MeshEdge, bool> = sides.keys().map(|e| (*e, false)).collect();
    let mut chains: Vec<Vec<u32>> = Vec::new();
    let walk = |start: u32, first: MeshEdge, used: &mut HashMap<MeshEdge, bool>| {
        let mut chain = vec![start];
        let (mut at, mut edge) = (start, first);
        loop {
            used.insert(edge, true);
            let next = if edge[0] == at { edge[1] } else { edge[0] };
            chain.push(next);
            if corner(next) || next == start {
                break chain;
            }
            let Some(&e) = at_point[&next].iter().find(|e| !used[*e]) else {
                break chain;
            };
            (at, edge) = (next, e);
        }
    };
    let corners = at_point
        .keys()
        .copied()
        .filter(|&p| corner(p))
        .collect::<Vec<_>>();
    for &p in &corners {
        for e in at_point[&p].clone() {
            if !used[&e] {
                chains.push(walk(p, e, &mut used));
            }
        }
    }
    let rest = sides.keys().copied().collect::<Vec<_>>();
    for e in rest {
        if !used[&e] {
            chains.push(walk(e[0], e, &mut used));
        }
    }
    let mut vertices: HashMap<u32, BatchRef<Vertex>> = HashMap::new();
    let mut vertex = |edit: &mut crate::part::Batch<'_>, p: u32| match vertices.get(&p) {
        Some(&v) => Ok(v),
        None => {
            let v = edit.add_vertex(points[p as usize], BASE_TOLERANCE)?;
            vertices.insert(p, v);
            Ok::<_, OperationError>(v)
        }
    };
    // Each mesh edge, the chain's way along it, with its part edge and chain.
    let mut along: HashMap<[u32; 2], (BatchRef<Edge>, usize)> = HashMap::new();
    for (c, chain) in chains.iter().enumerate() {
        let line = chain
            .iter()
            .map(|&p| points[p as usize])
            .collect::<Vec<Point3>>();
        let polyline = Polyline::new(line)
            .map_err(|_| PartError::Facets("a boundary between faces of no length"))?;
        let span = Curve::<Vector3>::Polyline(polyline.clone()).span();
        let curve = Arc::new(SpaceCurve::free(
            Curve::Polyline(polyline),
            golf_spaces::Rigid::IDENTITY,
        ));
        let ends = [
            vertex(edit, chain[0])?,
            vertex(edit, chain[chain.len() - 1])?,
        ];
        let e = edit.add_placed_edge(&curve, (Umm(0.), Umm(span)), ends, BASE_TOLERANCE)?;
        for w in chain.windows(2) {
            along.insert([w[0], w[1]], (e, c));
        }
    }
    let mut faces = Vec::new();
    for (&g, ts) in &members {
        let patch = facets.keep_triangles(ts).map_err(PartError::from)?;
        let loops = match boundary.get(&g) {
            Some(halves) => face_loops(halves, &along, &vertices)?,
            None => Vec::new(),
        };
        let surface = Arc::new(Placed::new(
            Surface::Mesh(Arc::new(MeshPatch::new(patch))),
            golf_spaces::Rigid::IDENTITY,
        ));
        faces.push(edit.add_placed_face(&surface, true, loops, BASE_TOLERANCE)?);
    }
    edit.add_shell(faces)
}

/// A group's boundary half-edges chained into loops, each run of half-edges along one part edge
/// one coedge, each loop starting at a vertex.
fn face_loops(
    halves: &[MeshEdge],
    along: &HashMap<[u32; 2], (BatchRef<Edge>, usize)>,
    vertices: &HashMap<u32, BatchRef<Vertex>>,
) -> Result<Vec<Vec<Coedge<BatchRef<Edge>>>>, PartError> {
    let unjoined = || PartError::Facets("a face's boundary that does not close");
    let mut from: HashMap<u32, Vec<MeshEdge>> = HashMap::new();
    for h in halves {
        from.entry(h[0]).or_default().push(*h);
    }
    let mut used: HashMap<MeshEdge, bool> = halves.iter().map(|h| (*h, false)).collect();
    let mut loops = Vec::new();
    let mut order = halves.to_vec();
    order.sort();
    for start in order {
        if used[&start] {
            continue;
        }
        let mut cycle = Vec::new();
        let mut h = start;
        loop {
            used.insert(h, true);
            cycle.push(h);
            let Some(&next) = from.get(&h[1]).and_then(|hs| hs.iter().find(|n| !used[*n])) else {
                break;
            };
            h = next;
        }
        if cycle[cycle.len() - 1][1] != cycle[0][0] {
            return Err(unjoined());
        }
        // Start at a vertex.
        let first = cycle
            .iter()
            .position(|h| vertices.contains_key(&h[0]))
            .ok_or_else(unjoined)?;
        cycle.rotate_left(first);
        let mut coedges: Vec<Coedge<BatchRef<Edge>>> = Vec::new();
        let mut last: Option<(usize, bool)> = None;
        for h in &cycle {
            let (edge, chain, forward) = match along.get(h) {
                Some(&(e, c)) => (e, c, true),
                None => {
                    let &(e, c) = along.get(&[h[1], h[0]]).ok_or_else(unjoined)?;
                    (e, c, false)
                }
            };
            // A loop starts at a vertex and passes along each chain once, so a coedge ends where the
            // chain or the way along it changes.
            if last != Some((chain, forward)) {
                coedges.push(Coedge::new(edge, !forward));
            }
            last = Some((chain, forward));
        }
        loops.push(coedges);
    }
    Ok(loops)
}

/// A sheet retaining all triangles as one mesh face, without inferring solid topology or joining
/// triangle edges.
/// Duplicate triangles and nonmanifold triangle junctions retain their coordinates and winding.
///
/// # Errors
/// [`OperationError`] when the sheet cannot be committed.
pub fn from_facet_surface(facets: FacetBody) -> Result<Part, OperationError> {
    let mut operation = Operation::construction()?;
    let mut edit = operation.batch()?;
    let frame = edit.reserve_body(golf_spaces::typed::Isometry::identity())?;
    edit.stage_in_frame(frame)?;
    let surface = Arc::new(Placed::new(
        Surface::Mesh(Arc::new(MeshPatch::new(facets))),
        golf_spaces::Rigid::IDENTITY,
    ));
    let face = edit.add_placed_face(&surface, true, Vec::new(), BASE_TOLERANCE)?;
    let shell = edit.add_shell(vec![face])?;
    edit.finish_sheet(frame, shell, None)?;
    edit.materialize()?;
    operation.commit().map(|(part, _)| part)
}
