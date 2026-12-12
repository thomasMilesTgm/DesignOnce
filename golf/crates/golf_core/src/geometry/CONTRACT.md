# golf_core::geometry contract

The tests in `golf_core/tests/` whose names start with `geometry_` check this contract.

## Placed geometry

- A `Placed` is geometry in its standard position and the isometry that places it in the part. Its
  field `geometry` holds the geometry, by default in an `Arc`, so a clone or `Placed::moved` uses
  the same geometry. `Placed::new` stores new geometry in an `Arc`, `Placed::from_storage` takes an
  `Arc` (or a reference) the caller already holds, and `Placed::borrowing` a reference to the
  geometry. `PlacedOwnerRef` holds a reference to the `Arc` and `PlacedRef` a reference to the
  geometry; `PlacedOwnerRef::retained` gives a `Placed` that shares the `Arc`. `as_geometry` gives
  the geometry whatever holds it (`Stored`). `Placed` does not dereference to its geometry: the
  geometry's `point`, `project` and `normal` are in its standard position, and `Placed`'s in the
  part frame.
- A placed surface's points use the whole isometry, and its derivatives and normals its rotation;
  `project` moves the point into the geometry's frame first.
  `Placed::outward_normal(uv, same_sense)` is the unit normal, reversed where `same_sense` is false,
  and `None` where the surface has none.
- `outward_normal_at(point, same_sense)` returns `NormalError` for failed projection or an undefined
  normal; face normals return `FaceError`. Relations preserve these as `RelationError::Project` or
  `RelationError::NoNormal`; relation computations do not return other face-query errors.
- `same_geometry` is true where both placements hold one geometry allocation, whether through its
  `Arc`, a reference to the `Arc` or a reference to the geometry, and exactly equal isometries.
  Equal geometry made apart, or isometries that differ by a symmetry of the geometry, are not the
  same.

## Coordinate frames

Records store vertex positions and curve and surface placements in the body frame. Record methods
with the suffix `_local` take and return coordinates in this frame. Domains, curve parameters and
face measures also use local geometry.

A query captures its record and its body placement from the same version. Its spatial methods
without the suffix use the part frame. An edit supplies its working frame for loose records. A
handle, or a `Face::uncached` query, supports local queries only: it has no part frame.

Part-frame queries use typed points and vectors. The `typed` module provides `Axis<S>`,
`PlaneFrame<S>`, `Bounds<S>` and `EdgeBounds<S>`. Their points and directions carry the same space
`S`. Use `raw()` to pass these results to a calculation in that space. Use `from_raw` when the
caller knows the space of a raw result. Borrowed curves and surfaces share the stored geometry and
carry its composed placement.

## Keys and handles

- `VertexKey`, `EdgeKey`, `FaceKey`, `ShellKey`, `CurveKey` and `SurfaceKey` are `Key<T>`s of
  `golf_slotmap`, with `T` the record's type: `Vertex`, `Edge`, `Face`, `Shell`, `StoredCurve` and
  `Surface`. A record names its kind through `Keyed`. `SlotMap` and `SecondaryMap` are exported with
  the keys. A key names a record only in the part that made it.
- A `Handle` is a key and an `Arc` of the record. Cloning a handle clones the `Arc`, not the record,
  and its `Debug` output shows only the key. It dereferences to the record.
- `PartKey`, `Key<part::Part>`, names a stream slot and a model version. A stream shares its version
  counter with its candidates. A failed edit consumes the versions it used. Exhausting the counter
  returns an error.
- An `Identity<K>` is a part key and a key `K` in that part version, ordered by part, then by key;
  `part::EntityIdentity` is `Identity<Entity>`. Query identities carry the complete stream slot and
  version; different part versions never bind as the same identity.
- `part::PartView` looks up a part's records by key, lists them with their keys in key order, and
  gives the edges at a vertex, the faces whose loops use an edge and the shells that hold a face. A
  lookup of a key the part has no record for gives `AccessError::Missing` with the part's key; a
  moved view gives its source part's key. `Viewed` is how a query finds and lists each kind of
  record in a view.

Cached face domains can keep their original numerical edge and vertex IDs across a rigid move. Use
`bound_domain().bindings` to resolve those IDs to current handles; interpreting them directly as
current part keys is valid only for an unrekeyed domain. Compatible replacement transfers completed
parameter-space values and refreshes their boundary bindings.

## Records

- `Vertex`, `Edge`, `Face`, `Shell` and `Coedge` are the records. An edge holds its curve and its
  vertices, a face its surface and its loops' edges, and a shell its faces, each through a `Handle`,
  so a record's own queries need no part. No record refers to the records that hold it.
- An `Edge` is a curve, a placement, an increasing range, the vertices at the range's start and end,
  a tolerance, whether that tolerance is a maximum. Its length, `point_at_share` and
  `tangent_at_share` by share of its range, `centre`, `shape`, `axis` and `is_coaxial` use these
  alone. `curve()` borrows its curve placed in the part (`SpaceCurveRef`), and `owned_curve` gives a
  `SpaceCurve` that shares it. `end_points` gives the curve's points at the range's ends, and
  `vertex_positions` the points of the vertices. `precision` gives how far the curve's ends were
  found from the vertices, measured by `new` and kept by `moved`; see [precision.md](precision.md).
- `Edge::is_closed` is true where both ends are one vertex. `other_end` gives the other end of a
  vertex the edge uses, the same vertex for a closed edge, and `None` for a vertex it does not use.
- A `Face` is a surface, a placement, whether its normal is the surface's (`same_sense`), loops of
  coedges, a tolerance, whether that tolerance is a maximum, and its own colour. `surface()` borrows
  its placed surface, and `owned_surface` gives one that shares the surface. `coedges(edge)` gives
  every use of an edge in loop order, both uses of a seam among them, and `edges` gives each edge
  the loops use once, in loop order. A coedge gives the vertices it starts and ends at, the way its
  loop runs. A coedge's `precision` gives how far its edge's curve, and its pcurve, were found from
  the face's surface and the curve, not measured until the face is (`Face::measured`). Copying a
  coedge with `with_edge`, `for_edge` or `flipped` keeps them; setting its pcurve leaves the coedge
  not measured. See [precision.md](precision.md).
- `normal` and `normal_at` give a face's outward unit normal without its domain: at surface
  parameters, and at a point's foot on the surface. `nearest` gives the parameters and point of the
  face nearest a point, on its boundary where the surface projects outside its loops. The queries by
  point (`nearest`, `foot`, `surface_uv`, `holds`, `strictly_holds`) take a mesh face, or a face
  whose domain cannot be made, as all of its surface. A failed projection, a point with no normal
  and an access error are different errors.
- Replacing a raw face's surface recomputes its domain from the new inputs; previously returned
  domains remain usable independently.
- A `Shell` holds its faces in order, a face held twice among them, and its kind:
  `ShellKind::held_by(n)` is `Outer` for an even `n` and `Void` for an odd one.
- Three records own shells, each with a placement into the part, a colour and its first key through
  revisions: a `Body` (`BodyKey`) owns a bounding shell and its void shells, a `Sheet` (`SheetKey`)
  owns one face shell, open or closed, and a `Wireframe` (`WireframeKey`) owns one wire or point
  shell. `Owner` names one of them, and `Entity` has a variant for each.
- `Entity::Mark(face, place)` names the mark at `place` in a face's marks, so that an edge made from
  a mark can record it as its source.
- A `Mark` is a curve on a face that bounds nothing: a pcurve in the face's surface's parameters,
  rebased to origin 0, an increasing range of its `u` and a tolerance. Its ends are points, not
  vertices. `curve_on` raises it onto the face's placed surface; `piece` and `with_pcurve` give a
  part of it and the same mark on mapped parameters. `new` refuses a range that does not increase
  inside the pcurve's domain and a tolerance that is not a finite length.
- `Edge::update` and `Face::update` change a copy of the record in the closure, and put the copy in
  place when the closure returns. A panic leaves the original inputs unchanged. Records contain
  immutable geometry and composition; they contain no face-domain, mesher or aggregate memo slots.

## Retained query results

- `Part::face_record` borrows the stored face inputs. `Face::uncached` creates an independent
  numerical query that computes everything again on each call and keeps nothing beyond itself.
- A face's `FacePrepared` is computed together, by `FacePrepared::of`: its domain with its report,
  the domain's bindings, and each coedge's precision values, one row for each loop. A failed domain
  is kept as its error, with the precision values still made; a binding failure is kept beside a
  usable domain. A part keeps one for each live face in its derived table. A face query reads the
  face's row of that table and its `FaceValues` in the part's cache from one lookup of the part
  view, `FaceRow`. A part that rebuilds its table after a failed edit prepares each face on one
  thread while other readers wait for it. A face moved by `part::PlacedPart` keeps its own, made
  when first asked for from its source face's, bound to its moved records; its query reads the
  source face's two rows when it is made. A `Face::uncached` query keeps its own, made from the
  record. A `FaceQuery` keeps leaves, bounds, measures, tight bounds and distinct edges in the
  face's `FaceValues` when first asked for. Access failures are not kept. `domain_report` reads
  without computing a domain.
- Face, edge and shell queries keep their results in the cells of the part view they were read from:
  the part's cache, or the face values, edge bounds and shell trees a `part::PlacedPart` that moved
  its records keeps for its lifetime. Shell grouping uses the shell query's walls for each outer
  shell.
- `Edge::bounds_uncached_local` computes the box round its curve's leaves over its range, with
  whether their bounds are proven. `EdgeQuery::bounds_local` keeps the result in the part view's
  cell; a handle gives the computation as `handle.bounds_uncached_local()`.
- Cached face queries borrow the live record and its `FaceValues` entry. Readers of the same
  generation initialize each fixed field once and share its result. A panicking initializer can be
  retried. The measurement slot retains the tightest completed agreement. Each query checks its
  originating context, including warm reads from a subsequently aborted candidate. A fork can share
  the entries under its own key. A query can attach only to records its part view holds.
- Replacement transfers only compatible values. Rigid moves retain parameter-space domains, leaves
  and edge plans, binding them to the moved records. World-space bounds, measures and face meshes
  are made again. Metadata changes preserve compatible numerical payloads and bind domain IDs to the
  replacement records.

- `FaceQuery::holds` checks the face's domain within its tolerance. For mesh faces, the evaluated
  point must lie on the triangles. Only the face's boundary loops count as boundary, not internal
  triangle edges. An invalid domain returns an error for mesh and parametric faces alike.

- `FaceQuery::point_inside` gives a point inside the face in the part's frame, or `None`, as for a
  mesh face; it gives the domain's error where the domain cannot be made. `point_inside_local` gives
  the point in the body's frame, and `None` also where the domain cannot be made;
  `try_point_inside_local` gives the domain's error instead.
- `FaceGeometry` accepts borrowed domains through `DomainRef::Borrowed`, or shared domains through
  `DomainRef::Shared`. Prepared face geometry retains its domain and leaves independently of the
  face cache; it borrows only the placed surface and any explicitly supplied leaf parts.
- `FaceQuery::bound_domain` gives the domain with the edge and vertex records its coedges and
  covertices name (`DomainBindings`). The result retains both independently of the face and its
  part. `BoundDomain::edge` and `vertex` give those records with no part, and `Unbound` for a record
  the domain does not name.

## Queries

- `Query<'a, T>` is a record of a part and the `part::PartView` it was read from, for vertices,
  edges, faces and shells; `VertexQuery`, `EdgeQuery` and `ShellQuery` name three of them.
  `Part::vertex_query`, `edge` and `shell` (and the same methods of `PartView`) make one.
  `Query::new(key, part)` looks the record up. `attach(handle, part)` takes a handle only where its
  `Arc` is the one the view holds for that key, and otherwise gives `MismatchedRecord`, even where
  the keys are the same. `bind(identity, part)` checks the part key and looks up the versioned key;
  a moved view gives `Detached`. `identity` gives the part and key `bind` takes. `all(part)` gives a
  query of each record of its kind, in key order. A query borrows the part; `handle()` gives the
  record's `Handle`, which keeps the record after the part is dropped. To keep the part too, keep
  the part and ask it again.
- There are two face types. `Query<'a, Face>` is the record read alone, with the methods above.
  `FaceQuery<'a>`, which `Part::face` makes, is the numerical query: making one reads the face's two
  rows, and fails with `Context(Failed)` where a row is missing. `FaceQuery::new`, `attach` and
  `bind` make one as `Query`'s do; `key`, `handle`, `identity`, `shells`, `neighbors`,
  `neighbors_by_edge` and `colour_or_part` are `Detached` on a `Face::uncached` query, which has
  only a record, as is `body_placement`. Read a handle's numerical geometry with
  `handle.uncached()`, for example `handle.uncached().area()`. Keep the returned query for related
  reads to reuse its local results.
- A query dereferences to its record, so the record's methods and fields are the query's. What the
  record gives (points, normals, domains, measures) does not change when the part changes or is
  dropped. A query's own methods give what is next to the record (`incident_edges`,
  `incident_faces`, `uses`, `neighbors`, `neighbors_by_edge`, `shells`, `colour_or_part`, the
  relations below) from the part view, which gives an `AccessError` where it cannot answer, not an
  empty list.
- Direct adjacency lookups return a borrowed `BTreeSet` of keys, in key order; empty for a record
  with no neighbours.
- `VertexQuery::incident_faces` gives each face at the vertex once, in key order. `EdgeQuery::uses`
  counts every coedge that uses the edge, both uses of a seam among them.
  `FaceQuery::colour_or_part` is the face's own colour, or else the part's colour.
  `FaceQuery::neighbors` gives the other faces that use its edges, each once.
- Relations also take records without a part: `Dihedral::compute(edge, faces, eps)`,
  `NormalsAt::compute(edge, faces, t)`, `bend_across(edge, faces)` and
  `convex_between_planes(edge, faces)`. `NormalsAt` gives `parallel`, `smooth`, `convex` and `angle`
  at one parameter. The query methods look up the two faces and call these computations. They read
  the edge, its faces and the two face records only, and do not check the part's edit context.
- `EdgeQuery::faces_around` gives the faces that use the edge as `EdgeFaces`: `Two`, `One` (an edge
  of one face, or a seam, which one face uses twice) or `None` (an edge of no face), and
  `MoreThanTwoFaces` for more. `EdgeQuery::two_faces` gives the two faces that use the edge, and
  `NotTwoFaces` for any other number; the relations below use it. `convex_between_planes`, for an
  edge between two planes, uses the line between the edge's vertices, and is `NotPlane` for other
  faces. `smooth_at_middle`, `sharp_at_middle` and `convex_at_middle` use the tangent and the two
  faces' outward normals at the middle of the range, with normals parallel where their cross product
  is no longer than `parallel`. `smooth_at_middle` is true for parallel normals that point the same
  way, `sharp_at_middle` is `None` for parallel normals either way, and `convex_at_middle` is false
  where the edge is smooth.
- `EdgeQuery::dihedral(t)` is the angle between the two faces at `t`, measured outside the material:
  π plus or minus the angle between their outward normals, more than π where the edge is convex
  there by `convex` with the tangent the way the first face uses the edge, and less where it is
  concave. A box's edge is at 3π/2.
- `EdgeQuery::dihedral_range(eps)` samples that angle at 16 evenly spaced parameters inside the
  edge's range, leaving out points where a face has no normal, and refines the lowest and highest
  samples by a golden-section search within a sample's spacing of each. A change of convexity
  shorter than the spacing may be missed. It is `NoNormal` where no sample has normals.
  `Dihedral::from_range` makes the value: `Smooth` where every angle is within `eps` of π; otherwise
  angles within `eps` of π count as either side, so it is `Convex` or `Concave` with the lowest and
  highest angle, or `Variable` where angles lie beyond `eps` on both sides. Lowest and highest
  angles within `eps` of each other are both their middle, so `is_constant_angle` compares them
  exactly. `range` gives them, and (π, π) for `Smooth`; `any_convex` and `any_concave` include
  `Variable`.
- `EdgeQuery::bend_across` gives the lowest and highest, at the samples `dihedral_range` takes, of
  the sum of the two faces' normal curvatures across the edge, in 1/mm: negative where together they
  bend away from their outward normals, as tangent faces do at a convex join, and positive towards
  them. `bend_across_with_error` also gives the largest estimated absolute error across the samples,
  in 1/mm. Both queries return `NoCurvature` where a face's surface has no second derivatives.
- `FaceQuery::neighbors_by_edge` gives each edge of the face, in its edge order, with each other
  face that uses it: none for a seam, which only the face uses, and two for an edge of three faces.

## Shells and rays

- A shell query's `bounds` is the union of its cached face bounds. Its `face_tree_local`,
  `walls_local` and `parametric_walls_local` reuse the shell's ordered tree. The tree uses face
  positions in the shell. Parametric walls skip mesh faces and faces whose domains cannot be made.
  `closed_by_face_uses` is true when there is a face and its shell's loops use each edge twice.
  `coedge_uses(faces)` counts the coedges of the faces given that use each edge: an edge one face
  uses twice, as a seam, has two.
- `convex(along, n_a, n_b)` is true where faces with outward normals `n_a` and `n_b` meet at a
  convex corner, `along` being the edge's direction in the first face's loop.
- `Walls` and `FaceWalls` count where rays cross faces. `crossed` gives the face of each crossing
  past the tolerance, a face crossed twice given twice, or `None` where the ray touches a face or
  meets a face's boundary within the tolerance in space (in the parameters, the tolerance over the
  least a step of the parameters there moves the surface's point, so a meeting somewhat further from
  the boundary in space may be on it too). `touching` gives the faces near a point, in order.
  `encloses` tries the `RAY_DIRECTIONS` in order and says whether the first ray it can count crosses
  an odd number of times; `None` where it can count none. `FaceWalls` gives faces by key;
  `FaceWalls::with_prepared_trees` casts rays through supplied trees in each shell's face order, and
  `FaceWalls::from_prepared` and `Walls::new` make a tree of their faces' boxes for themselves. A
  ray meets a plane, cylinder, sphere or cone in closed form; any other surface only within the
  parts of the face's leaves, by Newton steps from where the ray enters, crosses the middle of and
  leaves each part's box, kept where they settle inside that part. Where none settles in a part
  whose normals all lean one way along the ray, a change of sign of the distance from the surface
  between the ends of the ray's stretch in its box is a crossing; in any other part, the stretch is
  cut in eight, and each change of sign, or each dip of the distance to within the tolerance of
  zero, is a crossing or a touch. One meeting found twice comes to the same point when settled; two
  others within the tolerance along the ray are a touch.
- `ShellQuery::crossed_off_local` casts rays through the shell's own walls. It tries a point inside
  each face, planes first, then cylinders, cones, spheres and tori together, then the rest, in shell
  order within each group, and gives the faces the first countable ray from it crosses; `None` where
  no ray counts. A face with no interior point is skipped; a face the part view cannot read, as
  after an aborted edit, is an `AccessError`.
- `nesting_of_faces(part, faces, tolerance)` and `ShellQuery::nesting` say whether the part view's
  other faces hold the faces given: `Outer` for an even number of crossings and `Void` for an odd
  one. `grouped_solids(part, tolerance)` gives each outer shell, then each void for which it is the
  deepest outer shell that holds it; `ShellQuery::solid` gives the group of its shell. A record the
  part does not have is `ShellError::Access`, a shell with no point inside a face `NoInteriorPoint`,
  a point from which no ray can be counted `UndecidableRay`, and a void inside no outer shell
  `VoidOutside`.

## Curves

- `point`, `tangent` and `project` agree: projecting a point of a curve gives back its parameter.

- A `NurbsCurve` holds its tolerance, 1e-11 of the size of its control points' box, or
  `DEFAULT_TOLERANCE` for a box of no size. Its `hierarchy` keeps its leaves cut to `NURBS_LIMITS`,
  with a BVH of their boxes. The hierarchy and the spans' second-derivative bounds (`span_bounds`)
  are built the first time they are asked for. Clones share the spline, its hierarchy and its
  bounds, whether a clone was made before or after these were built.

- A NURBS projects from a hint by Newton steps, taken where they reach the point or settle at a
  minimum no other leaf of the curve's hierarchy could beat by more than the tolerance
  (`NurbsCurve::project`); otherwise, and without a hint, from the leaves of its hierarchy that
  could hold a nearer point, nearest first. A hint from which Newton steps reach the point leaves
  its hierarchy unbuilt. An ellipse, a sinusoid, a spiral and a curve of separate coordinates
  project by Newton steps from the hint and from the nearest point `meet::nearest` finds, taking the
  nearer; a spiral and a curve of separate coordinates within their span.

- `plan(range, tolerance)` gives parameters from one end of the range to the other, including both,
  whose chords stray from the curve by no more than its error, and the error is within the chord
  tolerance:

  - a line gives its ends; a circle is spaced by its closed form; an ellipse takes from each point
    the longest step that proven bounds on its derivatives over that step allow, so an arc on its
    flat side is spaced by the curvature there; a polyline gives its corners;
  - a NURBS, a sinusoid and a spiral are spaced by proven bounds on their second derivatives;
  - anything else is spaced by estimates from samples, and says so;
  - each piece takes at most `MOST_STEPS` steps (a circle's or an ellipse's range is one piece, a
    NURBS has one piece per span, so up to its spans times that); where the tolerance asks for more,
    the steps are longer and the error bounds those chords, so it can then be past the chord
    tolerance.

- A polyline is at each of its corners exactly at the corner's parameter.

- `derivatives` gives the point and the next derivatives for lines, conics, sinusoids, spirals and
  NURBS, exactly, orders above the degree included; at an interior knot of a NURBS, those to its
  right. `derivative_breaks` gives where a NURBS's derivatives may jump inside its span, with the
  order of its continuity there; lines, conics, sinusoids and spirals have none. A polyline's
  corners, the breaks of each map of a `Coordinates` curve, and a mapped curve's own map breaks are
  breaks of order 0. A mapped curve's shape's breaks keep their orders, at each `u` where the map
  reaches them; where one of them is at a map break, the lower order is kept. A placed curve and a
  pcurve give them placed.

- `NurbsCurve::approximate(curve, range, tolerance)` fits a clamped cubic to any function of `u`,
  such as a curve's `point`. It passes through the curve's points at the range's ends, and its point
  at each `u` is within half of `tolerance` of the curve's at the fitted points and at the quarters
  and middle of each step between them, the furthest of which is its `error`. It starts with eight
  equal spans and halves each span where it is not within that, until it is. One that needs a span
  shorter than the range over `MOST_APPROXIMATION_SPANS` is `Approximation`, and a point that is not
  finite is `NotFinite`.

- `OffsetCurve` is a base curve, placed, moved a signed distance along the unit vector `t × n`, `t`
  the base's tangent and `n` a unit normal (`±z` in two dimensions), at the base's parameters: a
  positive distance moves a curve in the plane normal to `n` to its right, seen from `n`'s side.
  `of_offset` moves an offset again. Its points and derivatives are exact for the base's, wherever
  the distance is against the radius of curvature: where the base's radius is smaller than the
  distance on its inner side, the curve runs back on itself and is evaluated all the same. Where the
  base's tangent has no length, its point takes the direction from the second derivative, the limit
  from inside its range; where the direction is along `n`, or has no length either, there is no
  point, and its derivatives need a tangent. `trimmed` sets the range, `reversed` runs the same
  points back through it (the side does not change) and `transformed` moves it. `exact` gives a line
  for a line and a sinusoid for a circle or helix about an axis along `n`, at the same `u`, where
  not reversed and not moved onto its centre; `approximate` fits it over its range as
  `NurbsCurve::approximate` does, and `as_curve` gives either. It is a `meet::Track`, so the curve
  queries work on it.

- `Sinusoid::helix` is a circular helix about z with `u` its length, starting on +x and turning
  anticlockwise about z for a positive number of turns.

- A `Spiral` is `d·u + (a + a1·u) cos ωu + (b + b1·u) sin ωu` for `u` from zero to its span: a
  sinusoid whose amplitudes grow linearly, `a1` and `b1` not both zero. Its `kind` is `Helix`; it
  has no period and no `Curve::sinusoid`, so it has no closed-form meetings and is searched by its
  leaves. `speed_most`, `second_most` and `third_most` bound its derivatives over a range of `u`.
  `Spiral::helix(start_radius, end_radius, pitch, turns)` is a conical helix about z, or a flat
  spiral for a zero pitch, starting at `(start_radius, 0, 0)`, its radius changing evenly with the
  angle, turning anticlockwise for positive turns and rising `pitch` a turn, at a speed of at most
  one. `Curve::helix_tapered` gives `Sinusoid::helix` where the radii are equal and that spiral
  otherwise.

- A line, conic, sinusoid, spiral, polyline, NURBS, mapped curve or curve of coordinate maps built
  on a plane is a free curve with the same parameters (`SpaceCurve::as_free`, `Curve::in_xy_plane`).

- `scaled(by)` gives the curve scaled about its origin at the same `u`, of its own kind but for a
  line, circle or ellipse, whose size sets its rate, which is given as the sinusoid of
  `Curve::sinusoid` scaled. A polyline is `UnsupportedCurve`.

- `sized(by)` gives a line, circle, ellipse, sinusoid, spiral or NURBS curve of the same kind with
  its lengths `by` times as large and its `u` running `by` times as far; `Surface::sized` does the
  same for a plane, cylinder, cone with a radius at `v = 0`, sphere, torus or NURBS surface, both
  parameters running `by` times as far, and `Pcurve::sized` gives a pcurve on such a surface along
  such a curve, scaling its `origin` by `by` as well. Other kinds are `UnsupportedCurve` or
  `UnsupportedSurface`.

- `collapsed(tolerance)` gives a simpler kind within a tenth of the tolerance: an arc flat enough to
  be a line, an ellipse round enough to be a circle, with how far apart they are, measured between
  the two at 1024 points with a thousandth added for what lies between.

- `Curve::recognised(nurbs, tolerance)` and `Surface::recognised` take a NURBS as a simpler kind
  within a tenth of the tolerance, with the furthest it was found from it at samples, as an
  estimated error.

- `Curve::chord_leaves(range, limits)` cuts a curve into leaves, in order along it and in its own
  frame: parts close enough to straight to stand for by their chords. Over a leaf, and over a part
  of one that `Curve::part` gives, the curve is within `sag` of the chord and every tangent within
  `spread` of `heading`. A leaf is flat enough when its sag is at most `limits.sag` times its chord
  and its spread at most `limits.turn`, or when its chord and sag are within the rounding of its
  ends; each leaf meets the limits it was cut to, unless it was halved as far as cutting goes or is
  too narrow to halve.

  - A line, circle, ellipse, sinusoid or spiral is cut into equal parts of at most an eighth of a
    turn, over a range that may run past its span. A line, a circle and a sinusoid of one speed then
    halve every part the same number of times, as many as one part needs to meet the limits; an
    ellipse or a sinusoid whose speed changes halves each part until the bound its second derivative
    gives, `ω² (|a| + |b|)`, meets them, and a spiral until its `second_most` over the part does.
  - A NURBS has the `nurbs` module's chord leaves, a polyline a leaf for each segment, and other
    curves leaves whose bounds are estimated from samples of the tangent. A leaf a range cuts is a
    part.
  - The bounds are exact for lines, circle arcs, ellipse arcs and polylines; proven for sinusoids
    and spirals, from the most their second derivative can be, and for NURBS, from the control
    points while they are cut and from each span's bound on the second derivative for a part; and
    estimated otherwise.

- `Curve::hierarchy` is the curve's leaves over its span, cut to its kind's own limits
  (`Curve::leaf_limits`), with a BVH of their boxes; `proven` says whether the bounds are. A NURBS,
  a mapped curve, a curve of separate coordinates and a polyline keep theirs, built the first time
  it is asked for, and their clones share it, made before or after it was built. Other curves build
  theirs for each call.

- `Surface::hierarchy(lo, hi)` cuts a surface over at least the part of the rectangle from `lo` to
  `hi` inside its own into quad leaves, in its own frame: parts close enough to flat to stand for by
  the bilinear patch through their corners, with a BVH of boxes that hold them. Over a leaf, and
  over a part of one that `Surface::part` gives, every point of the surface is within `sag` of the
  patch and every normal within `spread` of `heading`. A leaf is flat enough when its normals turn
  through at most `limits.turn`, twice its spread, and its sag is at most `limits.sag` times its
  longer diagonal (`QuadLimits`). Each kind has its own limits, and halves a leaf across the way
  whose halves are flatter until it meets them, at most eight times, and only while halving makes it
  flatter.

  - A plane is one leaf. A cylinder, cone, sphere or torus is first cut into equal parts that turn
    through at most its limit round each of its circles, a cone at its apex too. Where the rectangle
    goes round more than once, the leaves cover one turn, from the end of the rectangle nearer zero,
    since the surface repeats after a whole turn. The bounds are exact for planes, cylinders and
    cones, and from the second derivatives for spheres and tori.
  - An extrusion's leaves are its section's own leaves (`Curve::chord_leaves` at
    `Curve::leaf_limits`) along its height, and a revolution's its profile's own leaves times arcs
    round its axis; their bounds come from those leaves, and are proven where those are.
  - A NURBS's leaves are the `nurbs` module's, each keeping its Bézier net. An offset's are its
    certified patches, each keeping its proven bounds on the derivatives. A sweep's and a loft's are
    the grid of cells they project from, their sags from bounds on their second derivatives: proven
    for a sweep, and for a loft between two sections of lines and circles, and estimated otherwise,
    with normals estimated from the corners'.
  - Two leaves share a corner sample only where their points there are the same to the bit.
  - A NURBS, an offset, a sweep and a loft keep their hierarchy over their whole rectangle, built
    the first time it is asked for and shared by their clones, made before or after it was built;
    but a loft whose bounds are estimated builds its leaves for a rectangle short of its own,
    sampled over that rectangle. Other surfaces build theirs for each call. `proven` says whether
    every leaf's sag is proven.

## Edge graphs and composite curves

- `edge_graph::EdgeGraph` holds edges by id, each with the ids of the vertices it starts and ends
  at, of any copyable, ordered types; an id given twice is two edges. `chains` gives every edge in
  one run through vertices where exactly two edge ends meet, each edge with whether it runs
  backwards. A run ends at a vertex where one end, or more than two, meet: where three edges meet,
  each run there ends there. It is closed where it ends where it starts and no other edge meets that
  vertex, so an edge from a vertex back to it is closed alone and open where other edges meet it.
  Runs are in the order of their lowest edges, each running its lowest edge forwards, and a closed
  run starts with it. `chains_among` gives the runs of the edges it picks, with vertices counting
  the ends of every edge. `connected` gives the edges in sets joined through the vertices they
  share, the sets in the order of their lowest edges and each set's edges in id order. `loops` runs
  each edge from its start to its end and gives every edge in one closed loop: each loop starts with
  the lowest edge not yet taken, and each next edge is the lowest one not yet taken that starts
  where the last ends, until an edge ends where the loop starts. It gives `None` when no such edge
  starts where a loop's last edge ends. `golf_sketch` joins a sketch's curves into wires with
  `EdgeGraph`.
- `edge_graph::end_vertices(points, tolerance)` numbers points by vertex: points within the
  tolerance of each other, directly or through other points, share one, numbered in the order of
  their first points.
- A `CompositeCurve` is `CompositePiece`s joined end to end: each a space curve over an increasing
  range of its parameter, run either way. Its `u` runs from zero through each piece in turn, by the
  piece's own parameter, to the sum of the pieces' spans; at a join it is on the piece after it.
  `point`, `tangent`, `ends`, `gaps` (each piece's end to the next's start, and where closed the
  last's to the first's) and `length` (the pieces' `length_between`) read it, and as a `meet::Track`
  its breaks are the joins and the pieces' own breaks.
- `CompositeCurve::new` takes the pieces in order and refuses none (`Empty`), a range that is not
  finite and increasing (`Range`) and a gap past the tolerance (`Gap`). `CompositeCurve::chain`
  joins loose pieces, in any order and either way round, into the runs of an `EdgeGraph` of their
  ends' `end_vertices` within the tolerance: every piece is in one composite, keeping each
  composite's lowest piece the way it was given.
- `SpaceCurveRef::moments(range, agree)` gives a curve's `CurveMoments` over a range: its length and
  the integrals by arc length of its point (`first`), of `x²`, `y²` and `z²` (`squares`) and of
  `yz`, `zx` and `xy` (`products`), in the part frame. A line or arc of a circle, as `as_free` gives
  it, has them in closed form, to rounding. Other curves are integrated piece by piece between their
  `derivative_breaks` (a curve on a surface with no free form, its pcurve's), by Gauss–Legendre
  rules of 8 to 1024 points, doubling until two in turn agree within `agree` times each integral's
  size (the length times the start's distance from the origin plus the length, to the power of the
  coordinates it multiplies); `converged` says whether every piece did.

## Frames along paths

- A `SweepFrame` gives, along a placed path, an origin on it and three unit axes: x and y across the
  path and the tangent, with their first and second derivatives by the path's `u`.
- `SweepFrame::analytic` takes a circular arc or a circular helix. The x direction given is moved
  into the plane across the path at its start; one along the tangent is refused. In `Frenet` mode
  the axes keep their angle to the path's normal; in `RotationMinimizing` mode they turn about the
  tangent only as much as the path makes them. Other paths are `UnsupportedCurve`.
- `HermiteFrame` takes x directions at parameters along a path whose curvature is continuous, the
  first at its start, the last at its end and one at each knot, and gives x between them from a
  cubic through those directions and their rates, moved across the tangent and normalised. The frame
  and its first derivatives are continuous at the given parameters; its second derivatives there are
  those after them, and at the end those before. An interval on which the speed or the normalisation
  cannot be bounded away from zero is `FrameInterval`.
- `SweepFrame::interpolated` takes a `HermiteFrame`; its `derivative_breaks` are its parameters
  between the ends.
- `SweepFrame::shifted(base, offset)` keeps `base`'s axes and path and moves its origin off the path
  by `offset`'s point at each parameter, along `base`'s x and y; `shift` gives both back. So a
  profile swept along it stays in the planes square to the path, about a centre that need not run
  square to them. `offset` is a pcurve from zero over the path's span whose second derivatives are
  continuous; a frame already shifted is `UndefinedFrame`. Its `derivative_breaks` are the base's
  and the offset's, and its bounds add the offset's derivatives carried by the axes'; it has no
  constant axis.
- `SweepFrame::constant_axis` says which of x and y stays put all along the path, proven from its
  definition: along a circle, an analytic frame whose x is along the axis or across it; an
  interpolated frame along a NURBS whose control points lie in a plane, with every direction it is
  drawn from along the plane's normal (x) or in the plane (y).
- `bounds(from, to)` bounds the size of the origin's and axes' first, second and third derivatives
  over the closed interval, and the origin's speed along the tangent from below: the path's speed,
  less for a shifted frame the offset's reach times the tangent's turning. They are proven, for the
  stored frame. The third derivatives themselves are read only inside the `geometry` module, by an
  `Offset` of a sweep.

## Curve queries

- `meet` answers, in two dimensions or three, over a range of each curve's parameters: the point of
  a curve nearest a point (`nearest`), whether a point is on a curve within an epsilon (`on`), the
  nearest points of two curves (`closest`), and where two curves meet (`intersections`), as points
  that cross or touch, or as stretches where they are one curve. A meeting found twice, or a touch
  along which the curves stay within the epsilon, is one point; two crossings at one place, as where
  a curve crosses itself, are two, and so are two places within the epsilon between which a curve
  goes farther from the other. Between two points, each curve must be within the epsilon of the
  other's stretch between them, not of another part of the other curve, at points sampled along it,
  and within twice the epsilon everywhere along it, so that a touch or a point found twice where the
  curves are the epsilon apart, to rounding, is one point. That is proven from their leaves: the
  stretches are cut into pieces matched from their starts, each a part of one leaf, until each
  pair's ends are within twice the epsilon, less their sags, of the other's chord. Where 256 pieces
  do not prove it, the points are two. The proof is as sure as the leaves' bounds, which are
  estimated for some curves. `one_contact` says whether two meetings, each a pair of parameters, are
  of one contact. A point is left out where it is inside a stretch on both curves, or at one of its
  ends to the rounding of the coordinates. A stretch gives each curve's range the same way along,
  inside its range, so one that runs past where a closed second curve starts is two stretches.
- Lines, circles, ellipses and helices are sinusoids placed by an isometry. A point's nearest point
  on a line or conic, whether a line or conic comes within a distance of a point (`near`), and where
  two lines or conics meet, are solved in closed form.
- Every other case is searched by the curve's leaves over the range: its hierarchy's
  (`Curve::hierarchy`), read in the curve's own frame, into which a query moves the point or the
  other curve's boxes, with the leaves the range cuts made parts. A line, conic or sinusoid builds
  its leaves over the range for the query, and so does a curve whose bounds are estimated, over a
  range short of its span, so that its tangent is sampled over that range. A closed NURBS's
  hierarchy is read once for each turn the range runs into. A track with no curve of its own, as a
  pcurve raised onto a surface is, or a range past its curve's span, builds leaves over the range:
  proven from its sinusoid, straight between its breaks, or estimated from samples. A part of no
  length is one leaf.
- `nearest` takes the leaves that could hold a nearer point than the best found, nearest first, and
  halves those along which the distance could stop falling or rising more than once: unless the
  squared distance is convex by the bound on the second derivative, and for estimated bounds, also
  unless its slope changes sign at most once between samples.
- Two leaves whose tangent cones share no direction meet at most once. `intersections` gives every
  meeting within the epsilon; `closest` stops at the first pair within it, which does not say there
  are no others.
- `stationary` gives every point of a curve over a range where an `Objective` (the distance to a
  point, how far along a direction, or the distance from a point less a radius) is stationary, in
  order: the range's ends as `Boundary`; inside it, each point where the objective's slope changes
  sign, a crease included, as a `Minimum` or `Maximum`, unless within the tolerance along the curve
  of another of its kind; where the slope reaches zero without changing sign, a `Saddle`, where it
  is zero to rounding; an end of the range where the slope is zero to rounding, or where the curve
  passes through the point a distance is measured from, also as one of these; and for the distance
  from a point less a radius, each zero, and each stationary point within the tolerance of zero that
  does not cross it, as a `Root`, roots within the tolerance of each other being one. Lines and
  conics are solved in closed form; other curves by halving the leaves whose bounds allow a zero of
  the slope until each is at most the tolerance across. Where the objective is constant along a
  stretch, what is found there is not specified. `feet` and `at_distance` are its points inside the
  range and its roots. `farthest` and `extent` give the point farthest from a point, and the least
  and greatest points along a direction, each within the tolerance of the extreme value: a range
  end, a stationary point, or a point whose value is within the tolerance of one. They halve a leaf
  only until the objective's values over it are within the tolerance of each other. `farthest_from`
  gives the point of one curve farthest from another, within the tolerance of the largest distance,
  unless more than 4096 halvings of its leaves could hold a farther one.
- `tangents_through(curve, range, p, direction, tolerance)` gives the points inside the range whose
  tangent line, seen along `direction`, passes through `p`: where the angle about `direction` of the
  line from `p` is stationary, as `Minimum`, `Maximum` or `Saddle` as for `stationary`, and where
  the curve passes through the line through `p` along `direction`, to rounding, as `Root`. Each
  value is the distance seen from `p` to the tangent line. Conics are solved in closed form, other
  curves by halving the leaves whose bounds allow a change of sign; along a line, and where every
  tangent passes through the line, what is found is not specified.
- `pivot_touches(c1, ivl1, c2, ivl2, (pivot, axis), tolerance)` gives, for two NURBS curves seen
  along `axis` from the line through `pivot`, the pairs equally far from the axis where the angle
  about it from `c1`'s point to `c2`'s is stationary over such pairs (`Minimum`, `Maximum` or
  `Saddle` along them), and the pairs equally far on a side of the rectangle or a crease of either
  curve (`Boundary`); the ends of a curve's whole domain where it closes smoothly are not sides. A
  pair with a point on the axis is a `Root`. Each value is the angle, in `(-π, π]`. It also gives
  the pairs where `c2`'s point is `c1`'s turned half a turn and the curves seen cross there, so the
  angle goes past π to -π, each proven the only one in a part of the rectangle; rectangles where
  that is not proven (`undecided`); rectangles over which the angle is stationary over more than a
  point (`held`); parts still crowded after their own tests, over which every point of one curve
  seen is within `tolerance` of every point of the other (`coincident`); and rectangles that may
  hold touches not found (`unsearched`): other parts still crowded after their own tests, parts over
  which one equation is zero to rounding where Newton steps settle nowhere, and stretches of a side
  not narrowed to one pair. Each pair is found to rounding from the parts the `nurbs` box solver
  proves hold every one, and `crowded` says where isolated pairs may be missing. For a curve against
  itself, pairs of one point twice are not touches; a second curve with the first's knots and
  weights and its control points within `tolerance` of the first's is taken as the first.
- `Flattened` is a curve's coordinates along axes: `across` a unit direction, along two unit axes
  square to it. The queries in two dimensions answer queries along the direction on it: the nearest
  point seen along a direction is `nearest` on the curve across it, and where two curves seen along
  it cross is `intersections` across it. A line, circle, ellipse or helix flattened is a sinusoid,
  solved in closed form, unless it folds onto a point or a segment to rounding. `Seen` is a curve
  seen from an eye on a plane, in two coordinates of the plane: where the line from the eye through
  each point meets it, with the exact derivative; it is defined off the plane through the eye
  parallel to the view plane, and `defined` gives the stretches of a range further than a margin
  from that plane. `line_hits` gives the points of a curve within the epsilon of a line through a
  point along a unit direction, in order: each point where the distance from the line is least
  nearby, and an end of the range where the distance grows from it into the range, the ends of a
  range whose ends are one point being one; each with how far along the direction from the point it
  is and its distance from the line. `plane_hits` gives where a curve crosses or touches a plane
  through a point (a line, in two dimensions), in order: between each two neighbouring points
  `stationary` gives for the distance along the normal, a crossing, halved to within the epsilon of
  the plane; and each of those points within the epsilon of it.
- `self_intersections` gives where a curve meets itself, from its leaves taken in pairs: all but
  where one leaf runs on into the next, and where a closed curve's ends meet.
- `Raised` is a pcurve raised onto its placed surface, and a curve on a surface is one too: in
  closed form where that is a line, circle or ellipse on a plane, or a line along either parameter
  of a cylinder, cone, sphere or torus: along `u` a circle round the axis, along `v` a line of a
  cylinder or cone, a circle round a sphere's centre or round a torus's tube. A line counts as along
  a parameter where its direction across it is within the rounding of its length, or a NURBS whose
  control points are within the rounding of their coordinates of one value of it, and spread wider
  than that. `Raised::as_free` gives a zero-origin pcurve as a curve of its own with the same
  parameter on a loft: a straight pcurve at a section of a line or an arc is that line or circle,
  and one along `v` from the first section to the last is a NURBS of the loft's cubics there. A
  straight pcurve along `u` or `v` of a NURBS surface is the surface's NURBS curve at the other
  parameter. These straight paths can lean across the other parameter by at most `ACROSS` (`1e-12`)
  times their speed along it. A loft path can miss its section by at most `ACROSS` times the loft's
  height.
- `Ranged` is a curve over a range, which finds its leaves the first time a query needs them and
  keeps them while it lives, for a caller asking many questions of one curve; each free function
  makes one for its query. `Ranged::stationary` and `Ranged::farthest` give what `stationary` and
  `farthest` give over its range. `Ranged::aabb` gives the box round the leaves and `Ranged::proven`
  whether their bounds are proven; `near` says whether the curve may come within a distance of a
  point, and `stretches_near` gives the stretches of the parameter whose leaves come near a set of
  boxes.

## How flat and how smooth a curve is

- `Curve::deviation(flat, precision)` bounds the largest distance of a curve from a `Flat` (a point,
  a line or a plane) from above, at most `precision`, or rounding of the curve's size, above it:
  from the convex hulls of pieces of the curve, halved where they do not settle it. A NURBS's pieces
  are its Bézier spans, a line, conic or sinusoid's arcs of at most an eighth of a turn, a spiral's
  parts of at most an eighth of a turn, each inside its chord grown by the most its second
  derivative lets it stray, and a polyline's its segments. Mapped curves and curves of coordinate
  maps are `UnsupportedCurve`.
- `point_within`, `line_within` and `plane_within(tolerance)` fit a point, line or plane to samples
  of the curve (`Flat::line_through` and `Flat::plane_through`: the middle of the points and the
  direction they spread most or least along) and give it, with its deviation, where the curve is
  within `tolerance` of it.
- `Continuity::between(before, after, tolerance)` compares a point and two derivatives with another:
  `Broken` past the distance, `G0` where a tangent is zero or the tangents' angle is past the angle,
  `G1` where the curvature vectors differ by more than the curvature, and `G2` otherwise.
  `Curve::continuity(u, tolerance)` compares a NURBS's derivatives on the span before `u` with those
  on the span after it (at an end of the domain, both on the span inside it), and `continuities`
  does so at each of its `derivative_breaks`. Lines, conics, sinusoids and spirals compare their
  derivatives at `u` with themselves.
- `NurbsCurve::degenerate_spans(tolerance)` gives runs of consecutive spans whose lengths add up to
  at most `tolerance`, a run taking each next span while it stays within. `without_degenerate_spans`
  cuts them out, joining the parts at the middle of their ends, and gives `None` where they are the
  whole curve.
- `Curve::swept_area` is half the integral of `p × dp` along a curve. `winding::loop_area` adds up
  the placed curves' swept areas, each reversed where asked, and the straight segments that close
  the gaps between them, so it is the vector area of the closed loop: along the normal about which a
  flat loop runs anticlockwise, as long as the area it encloses. `winding::polygon_area` is the same
  for a closed polygon, by Newell's method.

## Axes

- An `Axis` is a point and a unit direction: `new` scales the direction to unit length and refuses
  one shorter than 1e-12 mm with `ZeroAxis`. `moved` places it by an isometry, and `position_of`
  gives how far a point is along it from its origin. `closest_point` gives the point of the axis
  nearest a point, and `angle_to` the angle between two axes' lines in radians, 0 to π/2, the same
  whichever way either points.
- `Axis::nearest_points` gives a closest point on each axis. Axes whose directions' cross product is
  no longer than the given `parallel` count as parallel, and the second point is then the other
  axis's origin; otherwise the closest points are unique.
- Axes are compared by lengths, not angles. `furthest_from(other, span)` is the furthest the points
  of an axis between two positions along it are from another axis, and `span_over` the positions a
  box's corners are at along it. Two axes are `coaxial` within a tolerance over a box where each
  stays that near the other wherever it crosses the box, so a small tilt is coaxial over a small box
  and not over a large one; no two axes are coaxial over an empty box. A unit direction is
  `parallel` to an axis over a reach where a stretch that long along it, from a point of the axis,
  stays within the tolerance of the axis, and `perpendicular` where it stays within the tolerance of
  the plane across the axis.
- `turned_about` gives the axis a placed cylinder, cone, torus or surface of revolution is turned
  about, a sphere's centre, and `None` for other surfaces. For an edge's curve it gives the axis
  through a circle's centre that the circle turns anticlockwise about, and `None` for other curves.

## Surfaces and placed geometry

- `FaceGeometry` is a placed surface and a domain, with the face's bounds, its leaves and their
  parts cut to its box of parameters where they are known, which must be those of that surface and
  domain; it needs no part. `leaf_parts` gives the parts given, or makes them for the call.
  `contains` and `holds` take a point already on the surface, and say whether it is in the face or
  on its boundary within a tolerance in the parameters.

- `RayQuadric` is a cylinder, sphere or cone in its shape's frame. `meetings` gives where a line
  meets it, in order: a meeting at an angle whose sine is at most 1e-6 only touches, and two
  meetings between which the line goes no further past the surface than the distance given are one
  touch.

- `Surface::stationary(objective, domain)` gives every point of the rectangle `domain` where the
  objective is stationary, with its `StationaryKind` and the objective's value there. The objective
  is an `Objective` of the point, or `SurfaceObjective::NormalAlong(d)`, the unit normal's component
  along `d`; where the surface has no normal, that is the normal approached from the rectangle's
  middle (`limit_normal`), and along a side where it has none, its least and greatest are found from
  samples. `SurfaceObjective::AngleAround { axis, from }` is the angle about `axis` from `from` to
  the point, seen along it; where the point is on the axis it has no value (NaN), and a point found
  there is a `Root`. `SurfaceObjective::Directed { along, across }` is `along · S` over the curve
  where `across · S` is zero: inside, the points where it is stationary along that curve, with their
  kind along it; on the sides and creases, the points of that curve, as `Boundary`; no corners. A
  saddle along that curve, or a point where it crosses itself, is found only to the square root of
  the parameters' rounding, so points of one kind inside that close are one. Inside, `Minimum`,
  `Maximum` or `Saddle`; along the sides, where it is stationary along the side, and at the corners
  where it is least or greatest along both sides, and points where a side collapses to a point (for
  `NormalAlong`, any point where the surface has no normal), `Boundary`. A point inside where the
  surface has no normal because its two derivatives are parallel, as along a fold of the difference
  of two curves, has its kind. A side across which the surface closes on itself over the whole
  rectangle is not a side. For `DistanceFrom`, it also gives as `Root` the points of zero on the
  sides and on the line where a parameter that goes round starts, and those inside where `u` is
  least or greatest along a curve of zeros, so that each curve of zeros has one, also one that goes
  all the way round. Each point is found to rounding and given once, in order of value; points at
  different parameters are different points even where the surface passes through one place twice,
  as the difference of two curves does, except where a side collapses to that place. On a NURBS
  every isolated point is found, from the `nurbs` box solver: each is the only one in a part of a
  Bézier patch proven to hold no other, or in a part no wider than the error of a solved parameter,
  which gives the point Newton steps settle on in it or else its middle. That holds unless the parts
  of a patch are crowded, as the box solver says, as along a curve of stationary points; then the
  parts it gives are searched by Newton steps from their middles and corners, and isolated points
  there may be missed; the result's `crowded` then says so. The result is a `Searched`: the points
  `found`, and `crowded`. On a cylinder, cone, sphere, torus or surface of revolution, from the
  meridians through the point or direction, on an extrusion, from the row at the point's height, and
  on a plane in closed form, with the iso lines searched from samples; on other surfaces, from a
  grid of starts. Where the objective is stationary along a curve or over an area, some of its
  points are given. `farthest`, `normal_points` (inside, the line to the point normal to the
  surface), `at_distance` (the roots) and `farthest_along` are made from it, each with its
  `crowded`. For a certified global maximum, `farthest` returns `crowded` false. Along a crease of a
  NURBS, or of the NURBS profile of a surface of revolution or section of an extrusion, the points
  where the objective is stationary along it, and where it meets another crease or a side and is
  least or greatest along both, are `Boundary` too.

- `stationary_pair` takes Newton steps from a guess on each of two placed surfaces to points where
  the distance between them is stationary (`PairObjective::Distance`: the line between them normal
  to both, or the points the same) or where the line between them is along a direction and their
  normals are parallel (`PairObjective::Along`); `None` where the steps do not settle on such points
  inside the surfaces' domains. `greatest_distance` gives the point of a curve over a range farthest
  from its nearest point of a surface over a domain, with that nearest point: within a tolerance the
  caller gives below the greatest distance, unless more than 4096 halvings of the curve's leaves
  could hold a farther point. The ends of the range and the curve's breaks are among the points
  tried, and the distance given is the nearest distance from the point given. `Greatest::crowded`
  says whether a search for a nearest point was crowded, so that a nearer point may be missing and
  the distance too great.

- `meeting_on_plane` takes Newton steps from a guess on each of two placed surfaces to the point
  where they meet on a plane, and `meeting_of_three` from a guess on each of three to the point
  where they meet. Each step is cut back onto the domains. They give parameters inside the domains
  where every coordinate of the differences of the points, and the distance from the plane, is zero
  to the rounding of the points; `None` where the steps do not settle on such a point, or the
  plane's normal is zero. Where the surfaces meet at more than one point near the guesses, they give
  one of them.

- `UVmm::into_window` moves parameters by whole periods into the half-open window one period wide
  that starts at the corner given. A parameter with no period is left as it is.

- `Mirror` reflects placed curves and surfaces in a plane, each of its own kind with a proper
  isometry. A curve keeps its parameters: reflected across its own plane where it has one, and with
  its points, vectors or coordinate maps reflected otherwise (`Map::negated`). A plane, NURBS
  surface or loft keeps its parameters; a cylinder, cone, sphere, torus or surface of revolution has
  its `u` negated, and an extrusion its `v` (`UvMap`), and `UvMap::pcurve` maps a pcurve to match. A
  sweep keeps its parameters: its frame reflected (`SweepFrame::mirrored`, the frame's y turned
  round so that it stays right-handed, and a shifted frame's offset reflected across its x axis)
  carries its profile reflected across its x axis. An offset takes its base's map, with its distance
  negated where that map keeps the parameters. Meshes are `UnsupportedSurface`. `Mirror::conjugate`
  gives a placement as seen in the mirror, an isometry that moves a reflected point to the
  reflection of the point the placement moves it to.

- `second_bounds(lo, hi)` bounds `|S_uu|`, `|S_uv|` and `|S_vv|` over the box: proven for planes,
  cylinders, cones, spheres, tori, NURBS, sweeps, offsets, and extrusions of lines, circles,
  ellipses, sinusoids, spirals and NURBS (a NURBS that is not periodic only within its span),
  estimated otherwise and marked so. On a periodic NURBS the box is taken into the base period, in
  two parts where it crosses the end. `costly_bounds` says whether they take many evaluations of the
  surface: for revolutions, lofts, sweeps, offsets and extrusions whose bounds are estimated.

- `curvature_bound(lo, hi)` is a proven bound on the absolute principal curvatures over the box: for
  planes, cylinders, spheres, tori that are not spindles, cones off their apex over the box, and
  NURBS whose `S_u × S_v` is proven away from zero there; `None` otherwise.

- `box_derivative_bounds(lo, hi)` gives proven bounds on `|S_u|`, `|S_v|`, `|S_uu|`, `|S_uv|` and
  `|S_vv|` over the box, rounding included, for planes, offsets, and extrusions, revolutions, lofts
  and sweeps whose curves have bounds there. Along a periodic parameter a box past the range is
  taken as the whole period; a box that leaves the range of a parameter that is not periodic gives
  `None`, as does any other kind.

- `speed_bound(lo, hi)` bounds `|S_u|` and `|S_v|` over the box: proven for planes, cylinders,
  spheres, cones, tori, sweeps, offsets and extrusions of lines, circles, ellipses, sinusoids,
  spirals and NURBS, sampled otherwise.

- `spacing(lo, hi, tolerance)` gives the largest step in `u` and in `v` over the box that keeps a
  flat triangle within the chord tolerance (`INFINITY` for no limit); a step from the angle rests on
  sampled slowest speeds and is never proven, and one from the longest side is proven only where the
  fastest speeds are. A side whose slowest speed moves it across the box by no more than the
  rounding of the surface's points is singular and sets no angle step. Each step is at least the
  box's width over `MOST_STEPS`; where that is longer than the tolerance asks, the error holds how
  far past the chord tolerance its triangles may stray, and is not proven where the angle or the
  longest side asked for a shorter step.

- `row(v)` gives the surface along `u` at one `v`, and `row_u(u)` a `u` prepared for rows: each
  gives the point and first derivatives `point_and_derivatives` gives, to rounding. A NURBS works
  out its `v` basis once for a row and its `u` basis once for a prepared `u`, and a surface of
  revolution its profile once for a row and its angle's sine and cosine once for a prepared `u`;
  other surfaces evaluate each point alone. The integrals of `area`, `centre` and `measure` evaluate
  the surface a row at a time.

- A `NurbsSurface` holds its tolerance, 1e-11 of the size of its control points' box, or
  `DEFAULT_TOLERANCE` for a box of no size. Its `hierarchy` keeps its leaves cut to
  `NURBS_SURFACE_LIMITS`, with a BVH of their nets' boxes. The hierarchy, the patches'
  second-derivative bounds (`patch_bounds`) and the edges that collapse to a point within its
  tolerance are built the first time they are asked for. Clones share the spline, its canal record
  and these, whether a clone was made before or after these were built.
  `newton_steps(p, hint, tolerance)` takes Newton steps towards the nearest point from the hint,
  wrapped or clamped into the domain, to `tolerance`, stepping off those collapsed edges; it looks
  at no other leaf.

- `NurbsSurface::imported(surface, tolerance)` takes a NURBS surface read from a file into standard
  position, as `NurbsSurface::standardised` does: closed in each parameter whose two end edges are
  within `tolerance` of each other at eleven points along them, and with each clamped edge whose
  control points are within `tolerance` of its first collapsed to one point, edges that share a
  corner to the same point. It gives the isometry that moves it back, and the furthest collapsing
  the edges moved a control point from where it was. A parameter whose end edges do not meet and
  whose knots are not clamped at that end is an error.

- `project_within(p, hint, tolerance)` gives the nearest point's parameters; a NURBS refines from
  the hint and searches the whole surface where the refined point is not certainly the nearest. A
  NURBS is searched through its hierarchy: from the leaf whose bilinear patch comes nearest the
  point, then from the leaves, and parts of them split from their nets, that could still hold a
  nearer point, nearest first, until none could by more than the tolerance. A hint from which Newton
  steps reach the point leaves its hierarchy unbuilt. `refine_from(p, hint, tolerance)` only refines
  from the hint, for a point whose nearest point is known to be beside it: a NURBS, and a loft,
  sweep or offset by Newton steps from the hint without looking at their other leaves, unless those
  steps do not settle.

- `comes_within(p, distance)` says whether some point of the surface is within `distance` of `p`. A
  NURBS, loft, sweep or offset answers from the leaves of its hierarchy that could hold such a
  point, to rounding: yes where Newton steps from the seed of one of the eight nearest reach one,
  and no where none could and the leaves' bounds are proven. Otherwise, and for other surfaces, the
  nearest point `project` finds says.

- `singularities(tolerance)` gives the value of a parameter at each side where the surface collapses
  to a point: a sphere's poles, a cone's apex, the ends of a revolution's profile on its axis, and
  the sides of a NURBS within the tolerance of one point. `singular_points` gives those points.

- `Surface::crease_lines` gives the values of `u` and of `v` where a NURBS surface, or the NURBS
  section of an extrusion or profile of a surface of revolution, has a crease inside its domain or
  at the start of a closed one. Other surfaces have none.

- `Revolution` turns a profile in the plane of distance from z and height about z. Some point of the
  profile is on the positive side of the axis; a point past it turns on the far side, so the surface
  passes through itself where the profile crosses the axis. `Revolution::torus(major, minor)` is the
  whole circle turned, for any positive radii: a spindle or horn torus where `Torus`, a ring torus
  only, refuses them. Its point and derivatives are the torus formula's, and its projection gives
  the nearer of the two sheets. Its angular scale uses the largest sampled positive radius. If the
  samples miss a positive lobe, the scale uses the profile’s positive radial extent.

- `Extrusion` is a curve in the plane z = 0 moved along z without end: `u` is the curve's and `v`
  the height. Its point, derivatives and projection agree at any height, and its projection is the
  curve's own, so it is exact where the curve's is. `Surface::extruded(profile, along, tolerance)`
  gives a NURBS profile moved along a direction as a plane where its section across the direction is
  a line, a cylinder where the section is a circle, and otherwise an extrusion of the section, as an
  ellipse where it is one, each recognised within a tenth of the tolerance, with how far it was
  found from the section as an estimated error. A section no longer than the tolerance is refused.

- `Extrusion::regular` takes a line, circle, ellipse or NURBS section whose tangent does not jump,
  and refuses other sections with `UnsupportedCurve`. A NURBS section's speed has a proven bound
  from its spans' control points.

- `Surface::Mesh` holds a mesh face's triangles, measured by summing over them. For generic code
  only, its `point`, `derivatives` and `project` use each triangle's own plane coordinates, laid
  side by side along `u`: they agree, and the normal at a point is its nearest triangle's, so it
  faces out wherever the patch is.

- `Loft` is the surface through section curves: exactly each section at its `v`, blended linearly
  between two and by the interpolating spline through more, the same share of the way along each at
  one `u`. The spline is given to `Loft::new` (`golf_surfacing::loft_spline` makes it), which checks
  its size and refuses a degree above 3, knots that are closed or not clamped at both ends, and a
  domain that does not hold every section's `v`. It goes all the way round in `u` when each section
  is a whole closed curve. Past its first and last sections it runs on straight in `v`, however many
  sections it has. Its point, derivatives and projection agree, and a projection that does not
  settle is `ProjectError::Unsettled`. Between two sections of lines and circles its bounds on the
  second derivatives are proven; otherwise they are sampled. `Loft::piece` makes another piece of a
  loft, through other sections at the same `v`; `Loft::same_loft` holds for a loft, its copies and
  its pieces, and for no loft made apart from it.

- A loft projects inside its range of parameters by Newton steps from the hint and from the leaves
  of its hierarchy, nearest first, until no leaf could hold a nearer point, or eight have been tried
  past the first answer, as for a point near an axis that many are about as near.

- A `Sweep` is a line, circle, ellipse or NURBS profile whose tangent does not jump, in a
  `SweepFrame`'s x and y plane, carried along the frame over a range of its path: `u` is the
  profile's and `v` the path's. It refuses a profile whose `S_u × S_v` cannot be shown not to vanish
  over the range (`SweepRegularity`), taking only the profile's reach across a frame axis that stays
  put; whether it meets itself is not checked. Outside its rectangle of parameters `u` is clamped,
  or wrapped where the profile is a whole circle or ellipse, and `v` is clamped;
  `Surface::clamped_rectangle` gives the rectangle a projection onto a NURBS surface (its domain), a
  loft, a sweep, an offset or an extrusion of an open NURBS section (its span along `u`, every `v`)
  stays inside. Its `derivative_bounds` are proven. It projects as a loft does, from the leaves of
  its hierarchy: a grid of cells fine enough that it strays from each by at most a quarter of the
  profile's reach from the path, at most 1024 each way.

- `Surface::extended(margin)` carries a NURBS surface, or an extrusion of a NURBS section, on by
  `margin` past each side of its parameters that does not close on itself, along its end spans'
  polynomials, and gives how far its `u` and `v` moved; over the old parameters, moved by that, it
  is the same surface to rounding. Other kinds give `None`.

- `partial_derivatives` gives the point and its mixed derivatives by `u` and `v` together, exactly,
  for planes, cylinders, cones, spheres, tori, revolutions, extrusions, NURBS, sweeps (up to the
  second) and offsets, from the right at a knot; lofts and meshes give `None`.

- `offset_surface(base, distance, range)` moves a surface over a rectangle of its parameters along
  its normal, `S_u × S_v` normalised. A plane, cylinder, cone, sphere or ring torus moves to the
  same kind, with a map from the base's parameters to the result's (`OffsetParameters`) that keeps a
  pcurve's own parameter and says whether the face's sense turns over. `OffsetSurface::turned_over`
  says along how many principal directions of the surface moved (of an offset's own base, where it
  moves as that base) the result is past the radius of curvature, for every kind. A surface of
  revolution of an arc moves to the revolution of the arc about the same centre, its radius grown by
  the distance where the arc turns anticlockwise and shrunk where it turns clockwise. A range past
  an open side of a NURBS's domain or past a sphere's poles is cut back to it. A distance of zero
  gives the base. A base `OffsetOptions::bases` takes gives an `Offset`, and any other base
  `UnsupportedOffset`. With `OffsetBases::Every`, an offset moves as its own base moved by the sum
  of the distances (the second distance reversed where the offset's normal is its base's reversed),
  over the part of the range inside its rectangle; and a range past the sides an extrusion,
  revolution, loft or sweep has bounds over is cut back to them. An offset that reaches an axis or
  an apex, or shrinks an arc to its centre, is `OffsetRegularity`; but a cone's range may end at its
  apex where the move takes the cone in towards its axis, which gives the cone with its apex further
  along the axis, and none where it would open the apex.

- An `Offset` is the offset of a base over a rectangle inside its domain. With
  `OffsetBases::TorusAndSmoothNurbs` (the default) the base is a torus or a NURBS whose second
  derivatives are continuous inside the rectangle. With `OffsetBases::Every` it may also be a NURBS
  whose first derivatives are continuous there, or an extrusion, revolution, loft or sweep whose
  curves have derivatives (lines, conics, sinusoids, spirals and NURBS) and whose tangents do not
  jump inside the rectangle (`OffsetContinuity` otherwise); where its second derivatives jump, its
  own first derivatives do, which `derivative_breaks` gives. The seam of a periodic curve is a break
  as its other knots are. Where a closed loft's `u` comes round, a section that is not periodic over
  its range is a break if its ends meet with equal first derivatives (equal vectors, not only one
  direction), to rounding, and otherwise may turn a corner, so a rectangle across that seam or round
  a whole period of it is `OffsetContinuity`. Other bases, meshes among them, are
  `UnsupportedOffset`. Its `S_u × S_v` is proven not to vanish, by halving the rectangle until
  bounds from the base's derivatives show it, at most `max_patches` boxes; for an extrusion,
  revolution, loft or sweep the bounds come from bounds on the derivatives of its curves, of a
  loft's weights and of a sweep's frame up to the third, each split at the base's breaks (a loft's
  also from its sections summed with its weights' coefficients at a box's middle, which keeps their
  cancelling); whether it meets itself is not checked. Where such an offset is not proven, the error
  says why: `OffsetBaseIrregular` where the base's `S_u × S_v` vanishes at a corner of a piece
  between breaks or a box's centre, `OffsetRegularity` where the boxes run out after the offset is
  turned over at one (it folds) or where it is turned over a different number of ways in two boxes
  (it folds along a break between them), and `OffsetPatchLimit` where the boxes run out with neither
  seen. Along how many of its base's principal directions a regular offset is past the radius of
  curvature is the same all over, which `turned_over` gives: past one, its normal is its base's
  reversed; past both, which only a base curved both ways allows, its normal is its base's and the
  surface is turned inside out. `normal_sense` gives which way its normal points. `TurnedOver::of`
  says the same of any parallel surface's tangents against those of the surface it is moved from, at
  the same parameters. An offset of an extrusion, revolution, loft or sweep whose rectangle spans
  exactly one of the base's periods has that period, and its parameters go round there instead of
  being clamped. Outside its rectangle the parameters are clamped, and at its far ends the base's
  derivatives are taken from inside. Its `derivative_bounds` are proven. It projects as a loft does,
  from the leaves of its hierarchy.

- A `SpaceCurve` is a placed free curve, or a zero-origin pcurve on a placed surface (`OnSurface`),
  each held through an `Arc`, so it needs no part; `SpaceCurve::on_surface` rejects a shifted pcurve
  with `GeometryError::Start`. A `SpaceCurveRef` is the same with its parts borrowed, and gives the
  same points, tangents, projections and plans. `same_curve` is true where both hold the same
  allocations, the same depth and exactly equal isometries; equal curves made apart are not the
  same.

- A `StoredCurve` is a curve as a store keeps it, before the edge's placement: a free curve in its
  standard position, or a pcurve with the handle of the surface it lies on. `StoredCurve::placed`
  and `borrowed` give it placed by an isometry.

- A `SpaceCurve::OnSurface` lies exactly on its surface, and projects back to its own parameter.
  Where `Raised::as_free` gives it as a curve of its own, its points, tangents, closed form and
  leaves over its span are that curve's, and `SpaceCurve::as_free` returns it. Outside its span,
  points and tangents follow the original pcurve and surface, including clamping or extrapolation.
  Its plan is its pcurve's, over the box the pcurve fills. Its error, the pcurve's chord error times
  the surface's speed plus the surface's bend between plan points, is within the chord tolerance:
  where the whole tolerance for the pcurve leaves the sum over, the pcurve takes half and its steps
  are short enough to keep the bend within the other half. It is proven only where the speed and
  second derivatives are.

- Geometry built on other geometry is one deeper than its parts (`Depth`), and refused past
  `MAX_DEPTH`: mapped curves, lofts, revolutions and extrusions check when built, and a placed
  geometry is as deep as its geometry. A curve on a surface given its depth
  (`SpaceCurve::on_surface_at_depth`) is refused past `MAX_DEPTH`, and refused as `ShallowDepth`
  where the depth is not more than the surface's.

- `collapsed(tolerance, v_range)` turns a cone steep enough over the range into a cylinder.

## Surface checks

- `Surface::closure(rectangle, across, tolerance, angle)` says whether a NURBS surface or a plane
  over the rectangle meets itself across one parameter: its boundary curves at the two ends of that
  parameter are within `tolerance` of each other everywhere. Where they are, it gives the
  `SeamContinuity` across the seam, its geometric and parametric orders up to 2, from samples at the
  seam's knots and between them. Other surfaces are `UnsupportedSurface`, and a NURBS's rectangle
  outside its domain is `SurfaceDomain`.
- `NurbsSurface::with_canal(surface, record)` keeps with a NURBS surface the `CanalRecord` of the
  balls along a line it was built from, in its frame, its `u` the distance along the line;
  `NurbsSurface::canal` gives it back. The surface is the balls' envelope, or, where
  `NurbsSurface::chords` says so, of degree one in `v`, the ruled surface between their two
  contacts. A record whose numbers are not finite, whose directions are not unit, or whose pieces
  are empty or do not run on from each other is `CanalRecord`. Copies and placements keep the
  record, as they keep the surface; a surface built from another, such as `Surface::extended`, has
  none.
- `NurbsSurface::iso_circle_axis(fixed, tolerance)` gives the axis that the iso curves at fixed
  values of one parameter are circles about, from the iso curves at each knot and between them;
  `None` where one is not such a circle.
- `Surface::limit_normal(uv, toward)` and `limit_normal(derivatives, toward)` give the unit normal
  approached from a direction in the parameters, from the first derivative of `Su x Sv` along it
  that is not zero: at a regular point the unit `Su x Sv`, and at a pole or a collapsed edge the
  limit there. The normals of placed surfaces and faces stay `None` at such points.

## Pcurves

- A `Pcurve` holds a 2D `Curve<Vector2>`, its 2D `Isometry<2>` placement, and a finite parameter
  `origin` (zero for `Pcurve::new`, set and validated by `Pcurve::at_origin`) so `pcurve.point(u)`
  evaluates the inner curve at `u - origin` over `pcurve.domain() == (origin, origin + span)`.
  `Pcurve::defined_over(range)` reports whether the pcurve is defined over a finite ordered range
  (any range up to one period wide for a periodic inner curve, or within `domain()` up to
  operand-scaled parameter rounding otherwise). Supported curves (`SpaceCurve::OnSurface`) and
  surface profiles (`Extrusion::regular`, `Sweep::new`) require `origin == 0.`.

- `Pcurve::trimmed` gives the part of a zero-origin line, circle, ellipse, polyline or NURBS pcurve
  between two of its parameters, running along the same points with `u` from zero; other curves are
  `UnsupportedCurve`, and shifted pcurves are `Start`. `Pcurve::piece` trims any line, circle,
  ellipse, polyline or non-wrapping NURBS pcurve (shifted or unshifted) to `[from, to]` in edge
  parameters while preserving the edge parameter frame (`origin = from`); its domain ends at `from`
  plus its length, which may round to a neighbour of `to`.

- `Fitted` holds its fitted `Pcurve` directly (embedding both curve, placement and origin).

- `fit_pcurve` gives a pcurve sharing its edge's `u`, exact where a closed form exists (lines,
  circles, ellipses, sinusoids, turning and angle maps, polylines on planes), and otherwise fitted
  to `FitOptions::target()`: the larger of `tolerance` (default `1e-9 mm`) and 10% of the larger
  curve or surface uncertainty. `fit_pcurve_range` and `exact_pcurve_range` fit strictly over a
  validated parameter range `(from, to)` (validated by `check_parameter_range`), setting the
  returned `Pcurve`'s `origin` to `from` and measuring `error` and `gap` over `[from, to]` only.
  `tolerance`, here and in `exact_pcurve` / `fit_pcurve_range` / `exact_pcurve_range`, is raised to
  at least `rounding::floor` (16 times `f64::EPSILON`) times the furthest the edge's sampled points
  and the two frames' origins are from the origin, as points so far out are rounded to about that.
  The default minimum is 10% of the NURBS default tolerance (`1e-8 mm`). Each span's target is
  raised to the curve's gap from the surface measured at its samples, up to the larger uncertainty,
  as the curve's place is not known more closely than that; a fit within a target so raised does not
  meet `target()`. Once within input uncertainty, an unproductive refinement returns the preceding
  spline, rechecked against the denser samples. A refinement is useful if it reduces the maximum
  checked error by at least the preferred target. Marching chooses initial intervals within input
  uncertainty; the fitted curve determines whether finer intervals are useful. Error checks use half
  the target or allowance to leave room between checked points. Zero input tolerances request strict
  fitting to `tolerance`.

- Where no exact or straight pcurve is within the target, `fit_pcurve` takes the first of them,
  exact before straight, that is within the input uncertainty, where the curve or the surface has
  one: the edge's gap from the surface is within twice the larger uncertainty (the gap is measured
  at other points than the uncertainty was), and the pcurve raised onto the surface is no further
  from the edge, at the samples and halfway between them, than the gap there and half that
  uncertainty. Turning-rate lines, sinusoids and a cylinder's angle maps are taken by the same rule.
  Where the edge's nearest points do not run straight, a limit of a NURBS surface's parameters that
  does not wrap is the line their rate is fitted along, where at least one of them is on the limit
  and every one moved onto it passes that rule: an edge that passes just outside the surface's edge
  and back runs along the limit, and a sample at a side the surface collapses to a point is moved
  onto it as any other. The cubic rate along such a line takes a point by the same rule as well as
  by its target.

- Where an edge starts or ends at a side the surface collapses to a point, its samples there take
  the free parameter from the samples beside them: the first is found with no hint at a sample away
  from the points the surface collapses to, where the edge has one, and the samples before it each
  from the one after.

- `Fitted::target_met` distinguishes reaching the preferred target from accepting a fit within input
  uncertainty. Both are `converged`; a span limit or stalled fit can also accept a result within
  uncertainty. Where neither limit is met, `keep_best` retains the nearest fit with `converged` and
  `target_met` false, or fitting fails. `error` estimates distance to the projected curve; `gap`
  estimates distance from the input curve to the surface.

- `Fitted::toleranced` gives the pcurve with its error, estimated at the points it was checked.

- `FitOptions::method` selects least squares or Hermite for numerical fits; `sampling` selects
  uniform subdivision or adaptive marching. The defaults are least squares and adaptive marching.
  Both return spline representations, preserve the edge parameter, and use the same spatial error
  checks. `Fitted::method` identifies numerical results; exact and specialised results use `None`.
  Marching reserves spans for the remaining curve, so a small budget still covers the full parameter
  range.

## Face domains

- `DomainCovertex::uv` is a `Vector2` in the surface's parameters. Its optional vertex identifier
  names the record at that corner.

- `face_domain` keeps the pcurves construction gave, leaves out seams (an edge used twice in
  opposite directions over the same range, a whole number of periods apart or coinciding at a
  slit/pole), chooses periodic parameter cuts from unwrapped coarse samples, slices and fits missing
  pcurves over each piece's parameter range (trying whole-range `exact` and `straight` first for
  edges turning at most one period, and otherwise refining periodic crossings in 3D before fitting
  each piece inside its cell), and closes the loops inside one period of each periodic parameter,
  with coedges along period cuts and singular limits that say where they are. Known pcurves split at
  a cut are trimmed with `Pcurve::piece` where supported (keeping the edge parameter frame) and
  otherwise kept as shifted clones over `range: Some(..)`. `Domain::limits` lists them: a face runs
  along a period cut of a parameter, and `wraps` it, only where it goes all the way round that
  period, and along a singular limit only where it reaches a pole or an apex.

- Each closed loop says whether it is an outer or inner bound, by which way it runs in the surface's
  sense: anticlockwise for an outer loop, clockwise for an inner one, from the signed crossings of a
  ray from a point inside it, with no sampling. An inner loop a point of which is inside none of the
  face's outer loops, nor within the tolerance of one, is `DomainError::LooseInner`, naming the loop
  by its place in the loops given. A face with no outer loop keeps its loops as they are, and so
  does one whose outer loops are all inside inner ones, its loops all run the wrong way.

- `face_domain` takes each edge's range of its curve and fits missing pcurves strictly over that
  range (or per cut piece on periodic surfaces). An edge with no curve of its own, as one built on
  another surface, needs a known pcurve. Each edge supplies its curve uncertainty; the fit options
  supply the surface uncertainty. Loop-closing tolerance does not relax fitting targets.

- Where an edge gives where its vertices are (`DomainEdge::points`), each corner of two edge coedges
  at a vertex has one covertex: the vertex projected onto the surface beside the coedge's start, and
  onto a side of a NURBS surface that does not wrap round where a coedge there runs along that side.
  Elsewhere, as beside a coedge along a cut or a pole, and at a corner either of whose pcurves
  cannot be moved, it is where the loop has the coedges meet. Each edge's pcurve whose ends are more
  than operand-scaled UV rounding from their covertices is moved by the similarity that takes its
  ends there, where that moves no point of the coedge more than the tolerance; so the coedges at
  each corner meet at its covertex. The pcurve keeps its shape, as `Curve::scaled` keeps it, or is
  left unscaled where both its ends land within the rounding so. A polyline, and a loop of one edge
  whose ends are together, is left as it is.

- `Domain`'s methods `locate`, `placement`, `winding`, `interior_point`, `interior`, `widest_along`,
  `coedges_near`, `loops_cross`, `loop_crossings`, `period_window`, `parameter_box` and `ends_box`
  use the loops alone. `area`, `centre`, `measure` and `face_bounds` use the surface and the domain
  alone.

- `locate`, `placement`, `interior_point`, `widest_along`, `coedges_near`, `loops_cross` and
  `loop_crossings` work on the loops' pcurves as leaves, as `meet` makes them, in one BVH built
  once. Each coedge's leaves run from its start to the next coedge's start, the stray bound grown by
  the move, so a loop whose pcurves' ends differ by rounding is still closed.

- `locate` puts a point within the tolerance of a leaf, by its nearest point, on the boundary;
  otherwise the signed crossings of a ray along +u say whether it is inside. A leaf wholly beyond
  the point along the ray is counted from its ends, and one whose tangent is never level crosses the
  ray at most once; other leaves near the ray are halved.

- `placement` gives `On`, or `Inside` or `Outside` with the distance to the nearest leaf: in closed
  form along a line or conic, and by halving the leaf along any other curve.

- `winding` counts how many times the loops wind anticlockwise round a point, less how many
  clockwise, by the same ray.

- `interior_point` finds a point inside the face: the middle of the widest stretch inside of a line
  of constant `v`. The lines are placed by the loops' range of `v` alone, not by their leaves: 0.382
  of the way across it, then the same share of the way across each stretch the lines before leave,
  up to 63 lines, none where the range is no wider than rounding; then the line across the middle of
  the longest coedge, by its length in the parameters (`DomainCoedge::length`).

- `widest_along` gives the middle and length of the widest stretch inside the face of a line in any
  direction, by where it crosses the leaves, found as `locate` finds a ray's crossings. For a line
  of constant `v`, the crossings are those `locate` and `interior_point` find.

- `coedges_near` gives each coedge with a point within a distance of a point, and its distance, by
  the same distance as `placement`.

- `interior` gives `interior_point`, its distance from the boundary as `placement` gives it, and the
  length of the shortest coedge by its pcurve's length (`DomainCoedge::length`), found once for the
  domain and kept.

- `loops_cross` is true where two leaves cross other than at the ends of their coedges, or where any
  two leaves run along each other, as a loop turning back on itself does. Leaves that only touch do
  not cross. `loop_crossings` gives each such place: `LoopCrossing::At` the point where two cross,
  and `LoopCrossing::Along` 17 points evenly along the stretch where two run along each other, end
  to end.

- `centre` is `None`, and a face's `centre` a `NoArea` error, where the area is zero.

- `area`, `centre` and `measure` are integrated round the boundary (Green's theorem). A gap along
  `v` between the end of a pcurve and the start of the next in its loop is closed by a line, so the
  result does not depend on where the inner integral starts. The boundary is cut where the integrand
  is not smooth: at pcurve knots and corners, the breaks of mapped and coordinate pcurves' maps, and
  where it crosses the surface's knot lines, its singular lines and the inner rule's grid. Each
  piece has a Gauss–Kronrod error estimate, and the worst are halved until the errors sum within the
  agreement the caller gives of each component's size, judged against the sizes of what each term is
  made from, so a volume share that cancels to nothing is held to its inputs' rounding. Halving
  stops short of the agreement when the pieces have grown to twice their count, plus 64, since the
  error last halved. At an agreement of 1e-6 or looser the integral starts from coarser pieces: the
  inner grid has 4 even cells, NURBS pcurves are cut only at knots repeated as often as their
  degree, and maps' breaks are not cut. `area` and `centre` use `MEASURE_AGREEMENT`, 1e-10. The
  inner integral along `u` is a fixed grid: one cell on a plane, which is exact there, and the
  surface's knots and 16 even cells otherwise. Its error is estimated on each pcurve, at its middle,
  against the grid with every cell halved. A NURBS surface's knot lines are its knots, an
  extrusion's are its NURBS section's knots along `u`, and a surface of revolution's are its NURBS
  profile's knots along `v`. On a periodic surface the knot lines are those of every period the face
  reaches. `measure` gives a face's area and first moment of area, its share of a part's volume and
  first moment, the estimated errors of the area and the volume share (the boundary rule's and the
  inner rule's), the agreement asked for, and whether every component's boundary rule error came
  within it with every value and error finite. A face's public volume and volume moment use the part
  origin. Obtain its measure from `FaceQuery::measure_to` or `measure`. `FaceMeasure::enclosed`
  shifts all supplied faces to the given box centre before summing. It returns signed volume, centre
  of mass and estimated volume error. For a nonempty group without a finite box the error is
  infinite. Face queries include measured trim gaps in the estimate. The samples can miss gaps
  between them and changes made during trim closure. A bare parametric domain has no topological
  edges to measure against.

- A `Domain`'s loops do not change once it is made: `loops()` reads them, and the leaves `locate`
  uses, and the box of their ends, are kept on it. The period window has the loops in the middle by
  that box.

- `face_leaves` gives the leaves of the face's surface that may hold part of it, in the surface's
  frame: over a box of parameters holding every pcurve (exact for lines and polylines, grown by the
  most an arc or a sinusoid strays from its chords, the control points for NURBS, and the ranges of
  mapped and coordinate curves' maps, a NURBS map's from its control points cut to the range, to
  their rounding), the surface's hierarchy (`Surface::hierarchy`) is asked for, and of its leaves,
  each moved by whole periods into the box where the surface is closed, those a box round a leaf of
  the boundary reaches (the leaves `locate` uses, each box its chord grown by how far the leaf
  strays from it), and connected groups untouched by those boxes whose first leaf's middle is not
  outside the face, are kept. `FaceLeafParts` cuts them to the box, each a part of its leaf
  (`Surface::part`). `face_bounds` is the union of their boxes placed in the part's frame; it holds
  the face where the hierarchy's bounds are proven. `extent_along` gives the lowest and highest
  positions along a unit direction of the face's points: the least and greatest of the stationary
  points of the position over the face's parameter box (`Surface::stationary`) that are on the face,
  within the rounding of its parameters, and of its coedges' ends and the extremes along them
  (`meet::extent`), along the coedge's edge's 3D curve where the caller gives it, as `FaceQuery`
  does, and otherwise along its pcurve raised onto the surface. The extremes along a coedge that is
  a line along `u` or `v`, or within the base tolerance of one on the surface, are found by
  `Surface::stationary` too: along a side of the box, or of a narrow rectangle on each side of the
  coedge where its raised curve is not in closed form. A NURBS whose control points are all within
  the rounding of their coordinates of one position gives the least and greatest of theirs. The
  extremes along a coedge are found to a tenth of the base tolerance. It is as exact as
  `Surface::stationary` and `meet::extent` are on the surface and its coedges. Where a
  `Surface::stationary` search it makes is crowded, and so may miss an isolated extreme, it gives
  instead a range that holds every point of the face: the least and greatest along the direction of
  the corners of the face's leaf parts (`FaceLeafParts`), grown by their sags, and on a NURBS cut to
  those of its control points, each grown by the rounding of the positions. Only a NURBS search is
  crowded. `tight_face_bounds` is its extent along each axis, for reports.

- `angular_range` is how far round its axis, in radians, a face of a cylinder, cone, sphere, torus
  or surface of revolution turns: a whole turn where it wraps round, and otherwise the range of `u`
  of its parameter box over the `u` of a radian, exact where its loops are lines of constant `u`.

- `curvature` says which way a face bends against its outward normal: `Flat`, `Convex` (away from
  the normal, as a boss or ball does), `Concave` (towards it, as a bore or an inside fillet does),
  `Saddle`, or `Varies` from point to point. A principal curvature counts as level where an arc of
  it across the diagonal of the face's parameter box strays no more than the tolerance from its
  chord. A cylinder, cone or sphere is found at a point inside. A torus face whose parameter box
  reaches both halves of the tube, the outer where it bends one way along and round it and the inner
  where it bends both ways, `Varies`; the box may be wider than the face where a loop curves round
  the tube. Other surfaces, and a torus face within one half, are judged at a grid of points inside
  the face, which may miss a region between them. A sample needs second derivatives and a normal
  resolved at the scale of the two first derivatives. The squared Jacobian must also exceed rounding
  of the product of their squared lengths. A sample is skipped if rounding in the principal
  curvatures leaves the bend within tolerance uncertain. If no sample qualifies, the result is
  `None`.

- `FaceQuery::parameter_box` is its domain's `parameter_box`, and `None` for a mesh face.

- `FaceQuery::radial_range` is the least and greatest distance from its axis of a face of a
  cylinder, cone or torus, in closed form over the range of `v` of its parameter box, which may be
  wider than the face where a loop curves in `v`. Other surfaces, a mesh face and a face with no
  loops give `None`.

- `FaceQuery::normal_extent_along` is the lowest and highest of its outward normal's component along
  a unit direction. A plane gives its one value; a cylinder or cone its closed form over the range
  of `u` of its parameter box, a whole turn where it wraps round; a sphere its `extent_along` from
  its centre over its radius. On other surfaces it is the least and greatest of the points inside
  the face where `NormalAlong` is stationary, and along creases inside it, as `Surface::stationary`
  finds them, and of the values along each coedge: its ends, its pcurve's breaks, and the extremes
  between 33 samples where the slope changes sign beyond rounding, found by golden-section search.
  On a NURBS every isolated extreme inside is found; along a coedge an extreme narrower than the
  samples may be missed. A mesh face and a face with no loops give `None`.

## Inspection queries

- `inspection::distance` estimates the minimum or maximum distance between two targets: placed
  curves over given ranges, trimmed faces, mesh faces, points, axes and planes. It does not mesh
  curves or surfaces. It searches from several starts on each target, alternating projections from
  one target to the other, then refines each start's pair by Newton steps on both points together. A
  point on a face's boundary moves along its boundary coedge; a point on a mesh does not move. The
  result is an estimate: it may miss a better pair that no start leads to.
- For a maximum, the point of a curve farthest from a point is the farthest a curve's `farthest`
  finds over its range, and the point of a face farthest from a point is the farthest of the points
  inside its trim that `Surface::stationary` finds over the box round its parameters and the points
  that `farthest` finds along each boundary coedge; each `farthest` is given the agreement as its
  tolerance. So the maximum distance from a point to a curve or a face is found as those searches
  find it, and between two curves or faces it is an estimate, as above. `Distance::crowded` says
  whether a `Surface::stationary` search for a farthest point was crowded, so that a farther point
  may be missing.
- `SearchBudget` counts the search's own steps and its calls to projections and curve queries, not
  the work inside those calls.
- A witness gives the curve parameter, surface parameters, boundary coedge and its parameter, or
  mesh triangle where its point is. Points on a face pass the face's trim test, holes included, or
  are on its boundary coedges.
- Pairs of axes and planes use closed forms. Two axes or two planes count as parallel where their
  directions' cross product is no longer than 1e-12, and an axis and a plane where the dot product
  of the axis's direction and the plane's normal is no larger: rounding leaves parallel directions
  so. The maximum distance to an axis or plane is unbounded, and is `None`; so is a search with an
  empty target, or with no candidate when the budget runs out. A `Geometry::Plane`'s normal is a
  unit vector, and the agreement is positive.

API migration notes are in [geometry-migration.md](../../../../geometry-migration.md).
