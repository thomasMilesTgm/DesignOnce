# golf's API in scripts

- [Parts](#parts)
- [Sketches, in their plane (XY unless placed)](#sketches-in-their-plane-xy-unless-placed)
- [Features](#features)
- [Placement](#placement)
- [Selecting faces, edges and vertices](#selecting-faces-edges-and-vertices)
- [Measuring with `Inspection`](#measuring-with-inspection)
- [Files](#files)
- [Paths, for sweeps](#paths-for-sweeps)
- [Images](#images)
- [Differences](#differences)
- [Overlaps](#overlaps)
- [URDF robots](#urdf-robots)
- [Engineering simulations](#engineering-simulations)
- [System models](#system-models)
- [Assembly comparison](#assembly-comparison)

Lengths are in millimetres, angles in degrees, and points and vectors are tuples. Use methods such
as `part.name()`, `box.min()` and `mesh.points()`. Named constants such as `Axis.Z` are attributes.

A Part edit changes the receiver and returns nothing. After `alias = plate`, an edit through either
name changes the same part. To keep both versions, call `branch = plate.fork()` and select from the
branch before editing it. A handle still works after an edit if its entity survives. If you catch a
failed edit, you can continue with the same part.

```python
def build():
    plate = Part.cuboid(40, 30, 5)
    plate.fillet(plate.edges().parallel_to(plate, Axis.Z), 3)
    corners = [Location.translation(x, y, 2.5) for x in (-15, 15) for y in (-10, 10)]
    plate.hole(corners, radius=2)
    boss = Part.cylinder(6, 10, at=Location.translation(0, 0, 7.5))
    plate.fuse(boss)
    return {"bracket": plate}
```

For the choice between `diff`, `match_faces`, assembly movement, `contacts`, `overlap`, `features()`
and `Inspection`, read [comparison guidance](../../golf-review/reference/compare.md). The entries
below give their APIs.

## Parts

- `Part.cuboid(x, y, z)`, `cylinder(radius, height)`, `cone(bottom, top, height)`, `sphere(radius)`,
  `torus(major, minor)` take an optional `at=location` after centring. Either cone radius, but not
  both, may be zero.
- `Part.loft([sketch, ...], match_curves=False, ruled=False)`, which matches the outlines at equal
  shares of their lengths, or with `match_curves=True` curve to curve (lines to lines and arcs to
  arcs; every sketch needs as many curves). Through more than two sketches the sides follow a smooth
  spline; `ruled=True` rules them from each sketch to the next, with edges between.
- `Part.skin([PathLoop([path, ...]), ...], match_curves=False, ruled=False, capped=True)` lofts
  closed loops of paths in space, each path taken either way along, in order round its loop. A
  `PathLoop`'s paths may close several loops: the largest is the outer one, the rest holes, matched
  loop to loop. Sections that are open runs give an uncapped sheet. Each capped end is a plane where
  its paths lie in one, otherwise an exact NURBS surface (the ruled surface between two paths, or a
  Coons patch); a cap that would fold is refused. `capped=False` gives the sides as a sheet.
  `Path.nurbs(degree, points, weights, knots)` makes a path from a clamped NURBS curve's data,
  `weights=None` for one that is not rational.
- `part.fuse(other)`, `cut(other)`, `intersect(other)`, and `part.fuse_all([others])` /
  `cut_all([others])` edit the receiver. So does `exclusive_or(other)`, which keeps what is inside
  exactly one of the two, each part less the other as solids of their own.
- `part.pieces(other)` changes neither part and returns `Pieces`: `part()` is a new part with this
  part less `other`, what they share, and `other` less this part, each a solid of its own;
  `pieces()` gives a `Piece` for each solid in that order: its `body()`, with `in_target()` and
  `in_tool()` saying which parts it lies in; `shared()` gives a `SharedFaces` for each pair of faces
  `a()` and `b()` of two solids that lie on each other, facing opposite ways. Each call of `part()`
  gives a new fork to edit; read the faces and bodies on it before editing it. Where `other` holds
  only sheets, `pieces()` are this part's solids cut by them, as `split_by` cuts them, `shared()`
  the two faces on each cut, and `sheets()` the parts of the sheets outside this part, as sheets of
  `part()`; sheets that `split_by` refuses raise `UnsupportedError`. Sheets in this part raise
  `UnsupportedError`.
- `part.extrude_entities(faces, edges, vertices, direction, distance)` sweeps the part's own
  entities beside it and returns `Pieces`: each planar face a solid, each line or arc edge a sheet,
  each vertex a wire line. `part.revolve_entities(faces, edges, vertices, axis, angle)` turns them
  by `angle` degrees about any axis: a vertex sweeps an arc, a line skew to the axis part of a
  hyperboloid, and a face the space it passes through. Each face's solid is a piece of its own,
  split where it overlaps another's or the part's as `pieces` does; a face of a sheet becomes what
  it sweeps, and an edge or vertex of a face swept adds nothing. A sweep that stays in a plane gives
  what it covers: a face moved along its plane or turned about its normal a sheet, an edge moved
  along itself a line, a vertex on the axis a point. Faces must be planar and edges lines or arcs;
  an arc across an axis through its centre, turned more than 180 degrees, raises `UnsupportedError`.
  Pass `[]` for a kind you do not sweep; the part is unchanged.
- `part.cookie_cut(tool, Combine.Cut)` edits the receiver: it keeps the part's faces that the
  Boolean (`Combine.Fuse`, `Combine.Cut` or `Combine.Intersect`) with `tool` keeps, cut where
  `tool`'s faces cross them, as sheets in place of its solids. It keeps no part of `tool`'s faces,
  where the Boolean joins one with a face of the part too. It returns the sheets; none, leaving the
  part empty, where the Boolean keeps none of its faces.
- `part.imprint(other)` edits the receiver: its faces are cut where `other`'s faces cross them and
  along `other`'s edges that lie on them, keeping every piece and the volume; `other` does not
  change. It returns `Imprinted`: `edges()` the new edges and `faces()` the pieces of the faces cut,
  to select from. `heal()` joins the pieces again. Either part may hold sheets. A wire in either
  part raises `UnsupportedError`. A cut that ends inside a face, as along a sheet's edge, becomes a
  mark there.
- A Boolean keeps a result whose shells touch, as a ball cut from the box it just fits: its
  validation report lists `ShellContainment`, and a later `fillet`, `chamfer` or other operation
  that is not a Boolean refuses the part. Make a void clear the outside by more than the tolerance
  where the part must be valid.
- `Part.union(parts)`, `Part.difference(first, tools)` and `Part.intersection(first, second)` give
  independent parts. A union needs at least one part. A difference with no tools forks the first
  part.
- `fillet(edges, radius)`, `chamfer(edges, distance)` and
  `chamfer_two_distances(edges, a, b, reference)` take one `Edge` or a list or selection of edges.
  `a` runs along the face `reference`, which each edge must bound, and `b` along the other. `fillet`
  uses blending only; request `fillet_cut(edges, radius)` separately for the cutting strategy. A
  failed strategy never triggers another strategy automatically.
- `fillet` and `chamfer` round or bevel edges convex or concave (inside corners too): lines between
  planes, whole circles between a plane and a coaxial cylinder or cone, and chains of lines and arcs
  that meet tangentially, as round an extruded rounded rectangle. `fillet` also rounds other edges
  between faces of any kind, such as the ellipse where a plane cuts a cylinder aslant, the curve
  where two cylinders meet, or a line between a plane and a cylinder, and chains of such edges that
  run on through vertices where the faces beside them meet smoothly, as round the top of a rounded
  box, with corners where two or three of them meet (three close the corner with a ball). A round
  ending at a vertex of more faces is cut by each of them; one ending where a face runs on smoothly
  past it is cut by the face beyond, or closed by a flat end square to the edge. `fillet` also
  rounds edges of sheets, ending each round where the sheet ends, rounds convex and concave edges
  that meet at a vertex (the concave ones first, the convex ones then carried round them), and
  leaves seam edges as they are, refusing one along which its face creases. `chamfer` refuses those
  edges, and convex and concave blends that meet at one vertex (round those in two calls where they
  do not meet). Both refuse a radius larger than a corner's (equal to it closes the corner with a
  sphere), larger than a curved face's radius, or one that reaches a whole circle's axis.
  `fillet_cut` takes lines and arcs, but not more than two blends at a vertex, concave blends that
  meet, or convex and concave edges in one call.
- `fillet_varying(edges, start_radius, end_radius)` rounds each edge by a radius that changes
  linearly from its start, the first point of `edge.ends(part)`, to its end. Equal radii round the
  edges as `fillet` does. Different radii take lines between two planes whose end vertices are
  corners of three planes that no other chosen edge shares.
- `fillet_law(edges, knots, radii)` rounds each edge by a radius that follows a B-spline law of
  degree 1 to 3: `radii` are its control values over the clamped `knots`, the first knot at the
  edge's start and the last at its end, in proportion to length. For example
  `knots=[0, 0, 0, 1, 1, 1]`, `radii=[4, 2, 4]` narrows to the middle and widens again. Equal radii
  round as `fillet` does. Other laws take the edges `fillet_varying` takes. A smooth law gives one
  exact face; where the slope rises at a knot a band of the ball joins two faces, and where it drops
  between linear stretches the two faces meet in a crease. A law whose slope drops at a knot next to
  a curved stretch, or that bends too sharply for its balls, is refused.
- `chamfer_law(edges, knots, distances)` bevels each edge back along each face by a distance that
  follows a law, given as `fillet_law` takes its radii: one flat-sectioned face along the edge,
  split where the law's slope jumps. The end faces of a varying chamfer must be square to its edge.
- `chamfer_offsets(edges, first, second, reference=None)` bevels with a face `first` from
  `reference` and `second` from each edge's other face, measured along each face's normal, where
  `chamfer_two_distances` measures along the faces. Unequal distances need `reference`. It takes the
  edges `fillet` rounds, between faces of any kind: chains, closed rims such as the ellipse where a
  leaning cylinder meets a plane, corners of two or three chamfers, corners where convex and concave
  edges meet (the concave edge first), and a sheet's edges, ending where the sheet ends.
- `Part.fillet_between(first, a, second, b, radius, side_a=FilletSide.Front, side_b=FilletSide.Front, section=FilletSection.Circle, arc=FilletArc.Short)`
  gives a new part holding, as sheets, the fillet between face `a` of `first` and face `b` of
  `second` (the same part twice works). The ball is on each face's front (where its normal points)
  or `FilletSide.Back`, and the fillet runs only where the ball touches both faces inside their
  bounds. `FilletSection.Flat` gives the straight section between the contacts. `arc` picks the arc
  of the round section: `FilletArc.Mirror` reflects it about the line between the contacts, a groove
  that crosses the faces instead of meeting them smoothly; `FilletArc.Complement` takes the longer
  arc of the ball's circle; `FilletArc.MirrorComplement` the longer arc of the mirrored one. A
  mirrored arc works between any two faces the round one does, unless its circles reach past the
  ball centres' radius of curvature. The faces are not changed.
- `shell(thickness, openings)`, `shell_outward(thickness, openings)`, `offset(distance)`,
  `draft(faces, plane, angle)`, `mirror_by(plane)`, `split(plane, Keep.Above)`, `Keep.Below`, or
  `Keep.Both` for each side as a solid of its own in one part (`part.solids()` gives them); each
  edits the part. `scaled(factor)` gives a new part scaled about the origin; it refuses lofts,
  sweeps and other surfaces it cannot scale. Shell hollows the bodies that own the opening faces. An
  empty list hollows every solid. `shell_outward` puts the wall outside the faces instead, so the
  solid becomes the cavity: the wall is rounded round each convex edge with the thickness as radius,
  and ends level with each opening. Both leave sheets as they are; `offset` moves them too.
- `offset_sharp(distance)` and `shell_outward_sharp(thickness, openings)` are `offset` and
  `shell_outward` with no rounding: each edge and corner is where the moved faces, extended, meet,
  so a box offset by 1 is a box 2 bigger each way. They refuse a face the move shrinks to nothing or
  takes past a neighbour, a corner whose moved faces do not meet in one point, and a sheet crease
  whose faces move apart.
- `part.split_by(tool, Keep.Above)` edits the part: it cuts the part's solids by `tool`'s sheets,
  keeping the side the sheets' faces point to, or `Keep.Below` or `Keep.Both`. Sheets that stop
  inside a solid, only touch it or lie along one of its faces, solids or wires in `tool`, and a tool
  that cuts no solid, raise `UnsupportedError`. With `Keep.Above` or `Keep.Below`, so does a solid
  between two sheets that face the same way, which is on both sides of the tool; `Keep.Both` takes
  it. A solid the sheets do not cut, beside ones they do, takes the side of the tool face whose
  surface, extended past the face's edges, is nearest it. `split` and `split_by` cut only solids:
  they leave the part's sheets and wires as they are, whatever the `Keep`.
- `heal()` joins faces on one surface and edges along one curve, and takes out seams, without
  changing the shape. Run it on an imported part when an operation refuses its split faces or arcs.
- `part.split_face(face, sketch)` edits the part: it splits `face` along the curves of `sketch`
  where they are inside it, keeping every piece; a sheet stays one sheet and a solid stays closed.
  The curves must lie on the face's surface. A curve, or the part of one, that does not reach the
  face's edges at both ends becomes a mark.
- `part.project(sketch)` edits the part: it splits each face where the placed sketch's curves,
  projected along the normal of the sketch's plane either way, land on it first, keeping every
  piece. A projection that lands on no face raises `InvalidArgumentError`; one that ends inside a
  face becomes a mark there.
- `remove_faces(faces)` takes a feature out: give it the faces of a hole, boss or pocket and the
  faces beside it close over where it was. It refuses faces that meet the rest of the part other
  than along whole inner loops of the faces beside them, such as a fillet between two walls.
- `offset`, `shell`, `shell_outward` and `draft` move faces. They support planes, cylinders, cones,
  spheres and tori whose edges are lines and circles, at vertices of three faces, or of more where
  the moved faces still meet in one point and no edge there is rounded. They refuse other edges,
  loft and sweep faces, and other vertices of more than three faces. The sharp forms round no edges,
  so they take any vertex of more than three faces where the moved faces still meet in one point, as
  at a square pyramid's apex. A curved `fillet_law` face moves exactly to the fillet of the same
  balls grown or shrunk by the distance, so `offset` and `shell` work on such parts both ways:
  moving out, the edge where the fillet meets an end face is rounded by a pipe of the distance about
  where it was. `thicken` and sheet offsets move such faces too. Shrinking a ball to no radius is
  refused. A `chamfer_law` face moves exactly with `offset` inward and `shell`; `offset` outward
  refuses it. Where they refuse, build the offset shape again from its sketch, offset with
  `sketch.offset(d)`.
- `hole(locations, radius, depth=None)`: a hole at each location, going along the location's -z from
  its origin, `depth` deep or through the part when `depth` is `None`. Put the locations on the face
  to drill, such as `Location.translation(x, y, top)`.
- `counter_bore_hole(locations, radius, bore_radius, bore_depth, depth=None)` and
  `counter_sink_hole(locations, radius, sink_radius, depth=None, angle=90)`, placed the same way.
- `part.move_by(location)` and `part.align(x, y, z)` edit the part. Use `Align.Min`, `Align.Centre`
  or `Align.Max` for alignment. `placed_at(locations)` gives a new part at each location.
  `sketch.moved(location)`, `plane.moved(location)` and `axis.moved(location)` return new values.
- `volume()`, `area()`, `centre()`, `bounding_box()` (a `BoundingBox`: `min()`, `max()`, `size()`,
  `centre()`), `converged()` (whether every face's integrals for those agreed).
- `validate()` gives a list of `Issue`s (`kind()`, an `IssueKind`; `message()`; `entities()`), empty
  for a valid part; `is_valid()`.
- `mesh(chord, angle)` gives a `Mesh`: `points()`, `triangles()`, `faces()` (each triangle's face
  id), `deviation()`, `open_edges()` and `issues()`, each a `MeshIssue` (`kind()`, a
  `MeshIssueKind`; `message()`, `position()`, `faces()`, `edges()`). `closed_mesh(chord, angle)`
  raises unless the mesh is a closed surface.
- `part.match_faces(other, tolerance)` compares two parts in the same place, such as two reads of
  one design: a list of `FaceMatch`, each with its `change()` (a `FaceChange`: `Identical`,
  `Reshaped`, `Flipped`, `Split`, `Merged`, `Regrouped`, `Added` or `Removed`) and the face ids
  `faces(0)` (this part's) and `faces(1)` (`other`'s). Faces on one surface within `tolerance` mm
  are the same; `0.01` suits two exports from CAD. Leave out the tolerance to use golf's base
  tolerance, or more for a very large model.
- `distance_to(other)` gives a `Distance`: `distance()`, the nearest `points()` and the `faces()`
  they are on, measured on the faces. Use `face.distance_to(part, other, other_part=None)` or
  `face.closest_point(part, p)` for a face.
- `part.difference_at(location, other, other_location)` and
  `part.intersection_at(location, other, other_location)` return independent exact Boolean parts at
  the supplied placements. They read both inputs and change neither.
- `solids()` gives each solid as a part of its own, and `num_solids()` how many there are.
  `num_sheets()` and `num_wireframes()` count sheets and wireframes.
- A part can contain several bodies. A solid with a cavity is one body. A cut that separates two
  pieces leaves two bodies in the same part. `part.bodies()` returns their `Body` handles in
  ascending body-key order. Use `body.id()` to name a body and `body.colour(part)` to read its own
  colour. Use `body = body.move_by(part, location)` to move only that body and keep its new handle.
  The move keeps the face and edge IDs. Read them against the edited part for their new positions.
  After a split, get the new handles from the edited part. A fork has its own body handles.
- Every body is a closed solid. A sheet is a connected set of faces, open or closed, with no inside,
  such as a STEP surface model or an open STL mesh reads as; a wireframe is a wire or a lone point.
  `part.sheets()` and `part.wireframes()` give their `Sheet` and `Wireframe` handles beside
  `part.bodies()`; `part.sheet(id)` and `part.wireframe(id)` find one by id. A sheet gives
  `faces(part)`, `edges(part)`, `vertices(part)`, `area(part)`, `bounding_box(part)`,
  `is_closed(part)` (no free edges), `placement(part)`, `colour(part)` and
  `move_by(part, location)`; a wireframe the same but faces, area and `is_closed`. Solid operations
  leave sheets alone, but for `offset`, and Booleans refuse a part that holds one. Show a part with
  sheets with `sheets=n`, as `solids=n` for solids; a sheet's free edges are not findings.
- `body.into_sheet(part)` turns a body into sheets in its part and returns them.
  `Sheet.from_faces(part, faces)` gives a new part holding copies of faces of `part` as sheets, one
  for each set of faces that join; the copies keep the faces' ids and `part` is unchanged.
- `Part.sew(parts, tolerance)` gives a new part of the sheets that every face of `parts` sews into:
  edges and vertices within `tolerance` become one, each set of joined faces is one sheet facing one
  way, and a closed sheet faces out. An edge on one face is first split at each vertex within
  `tolerance` of a point inside it, so a face's side that meets the middle of another face's edge
  joins it. `Part.sew_solid(parts, tolerance)` sews and splits as `sew` does and makes each sheet a
  solid. `Part.sew_limited(parts, tolerance, vertices, edges)` sews as `sew` does, but two vertices
  join only if one of them is in `vertices`, and two edges only if one is in `edges`; what joins a
  listed one counts as listed after; only an edge in `edges` is split at a vertex. Pass every vertex
  or edge of `parts` to leave that kind unlimited. `sheet.into_solid(part, tolerance)` sews a
  sheet's free edges as `sew` does, makes it a solid in its part and returns the solid. Where the
  result does not close, both raise `OpenedError`; for `into_solid` its `part` is the part as it
  was, its `sheets` the sheet, and `part` is unchanged. More than two faces on one edge is refused.
- A tolerance argument (`sew`, `sew_solid`, `into_solid`, `match_faces`) is a number of millimetres
  or a `Tolerance`. Leave it out, or pass `Tolerance.DEFAULT`, to let golf pick it: its base
  tolerance, or more for a very large model. `Tolerance.given(mm)` is the same as passing `mm`.
  Zero, a negative number, NaN, infinity and any other value raise `InvalidArgumentError`.
- `part.thicken(distance)` replaces each sheet of the part with a solid between the sheet and its
  faces moved `distance` along their normals, against them where negative; solids stay as they are.
  `part.offset(distance)` moves each sheet `distance` along its normals, and it stays a sheet. Where
  faces meet at a crease, as at the corner of a box's faces, both round the moved faces about the
  crease where they move apart and trim them where they move into each other; a corner where a
  crease that opens meets one that closes is refused. `thicken` also needs boundary edges that are
  lines or circles on planes, cylinders or cones, or any edges on planes, and refuses a part with no
  sheets.
- `sheet.trim(part, sketch, keep)` trims the sheet along the placed sketch's curves, projected as by
  `project`, keeping the side joined to the face nearest the point `keep`. It returns a list of the
  one sheet kept, the piece containing that face: this one, revised.
- `part.fuse_sheets(other)`, `part.cut_sheets(other)` and `part.intersect_sheets(other)` combine
  flat sheets: every face of both parts' sheets must lie in one plane. They replace the part's
  sheets with one sheet of one face for each separate area, and keep its solids as they are. Sheets
  in more than one plane raise `UnsupportedError`. `sketch.face()` makes sheets to combine.
- An operation whose result would leave a body open raises `OpenedError`, a `FailedError`: its
  `part` is that result with each open body turned into sheets, and its `sheets` are those sheets.
  The part operated on is unchanged.
- `part_key()` gives the complete part stream slot and version, matching qualified record sources.
- `name()`, `set_name(name)`; `colour()`, `set_colour((r, g, b))` or `(r, g, b, opacity)`, from 0 to
  1, or `None` to clear it; `set_face_colour(face, colour)` colours one face.
- A mark is a curve on a face that bounds nothing, such as a scribed line or a circle to drill on:
  it is in none of the face's loops, so the face's area, mesh and edges do not include it.
  `part.add_mark(face, chain)` and `part.add_mark_sketch(face, sketch)` edit the part: they add the
  parts of the placed curves that lie inside `face` as marks and return them. The curves must lie on
  the face's surface; they are split where they cross the face's edges or other marks. A chain with
  no part inside the face raises `InvalidArgumentError`. `part.marks()` gives every mark and
  `face.marks(part)` a face's. A `Mark` has `id()` (such as `Mark(Face(3v1), 0)`), `face()`,
  `index()` (its place in the face's marks), `point_at(part, t)` (`t` from 0 to 1), `ends(part)` and
  `is_closed(part)`. An edge made from a mark has the mark's id in its record's `sources()`.
- Operations carry marks with their faces: a move, `placed_at`, `scaled` or `mirror_by` moves them;
  a Boolean, `split`, `shell`, `thicken` or `sew` keeps them on faces on the same surface, cut to
  what is left of the face; a fillet or chamfer cuts them where it trims their face. A mark on a
  face that is removed or moved off its surface, as by `offset`, is dropped, and so is one that
  becomes part of a new edge. Marks are written to STEP files as curves, not linked to their faces.
- `record()` gives a `Record` of the accepted operation, or `None` where no operation report is
  attached: the ids it `made()`, `changed()` and `removed()`, and `sources()`. Each `RecordSource`
  gives its `entity()`, the full source stream slot and version as `part()`, and `from_entity()`. A
  rename or part colour edit replaces the previous record with an empty entity report. A face
  recolour advances the part version and lists the face under its existing id. Face and shell
  handles stay valid. For a Boolean result, `target_bodies()` and `tool_bodies()` list the source
  bodies in operand order. Each row names its result body and the contributing input body.
  `dropped_marks()` lists the faces whose marks the operation dropped, as `RecordSource`s, and
  `dropped_mark_counts()` how many each lost, in the same order.

## Sketches, in their plane (XY unless placed)

- `Sketch.rectangle(w, h)`, `rounded_rectangle(w, h, r)`, `circle(r)`, `polygon([(x, y), ...])`,
  `regular_polygon(r, sides)`, `slot(centre_distance, width)`, `slot_overall(length, width)`,
  `trapezoid(w, h, left_angle, right_angle)`. A polygon's repeated corners are left out.
- `Sketch.from_curves([curve, ...])`: the regions closed loops of `SketchCurve`s bound, on XY.
  Curves join where their ends meet; loops that cross or touch are refused.
  `SketchCurve.line(a, b)`, `arc(centre, start, angle)` (anticlockwise, clockwise where negative),
  `arc_through(a, b, c)`, `circle(centre, r)`, `spline(points, tangents=None)`, all with `(x, y)`
  points.
- `sketch.translated(x, y)`, `rotated(angle)`, `moved(location)`, `aligned(x, y)`,
  `placed_on(Plane.XZ)`, `placed_at(locations)`, the Sketch Boolean operators `+`, `-` and `&`.
- `fillet_corners(r)` rounds every corner of the outlines and holes; `offset(d)` grows by `d`, with
  round corners, or shrinks where `d` is negative; `split((x, y), (dx, dy), Keep.Above)` keeps the
  part left of the line through `(x, y)` along `(dx, dy)` (`Keep.Below` the right). A corner beside
  a spline is not supported yet; an offset moves a spline as a cubic within 1e-6 mm.
- `offset_with(d, Corners.Extend)` keeps corners sharp: each corner the outline moves away from gets
  two lines on along the moved sides to where they meet (`Corners.Round` is `offset(d)`).
  `outline(width, OutlineSide.Inside, corners)` is the band `width` wide inside the outlines and
  holes, `OutlineSide.Outside` outside them, `OutlineSide.Both` on each side: a wall or a frame
  drawn from its profile. Where the sketch shrunk by `width` leaves nothing, the band inside is the
  whole sketch.
- `plane()`, `curves()`, `area()`, `bounds()` (lowest and highest corners in the plane).
- `extrude(distance)`, `extrude_both_ways(d)`, `extrude_along(direction, d)` (the direction along
  the plane's normal, either way), `revolve(axis, angle=360)`, `sweep(path, frenet=False)`.
- `sweep_translated(path)` carries the sketch along the path without turning it: each point follows
  the path moved to start there. The path must keep rising along the sketch's normal, or keep
  falling; a helix is refused. `sweep_translated_open(path)`, on a sketch or a `Chain`, gives its
  faces without the sketch at the path's ends, as sheets and no solid.
- `face()` gives one sheet for each region: the flat face it bounds, with its holes, all in one part
  with no solid.
- `extrude_open(distance)`, `revolve_open(axis, angle=360)`, `sweep_open(path, frenet=False)` and
  `Part.loft_open(sections, match_curves=False)` give the same faces without the caps, as sheets and
  no solid. A full turn, or a sweep along a closed path, gives each region closed sheets.
- `Chain.polyline(points)` or `Chain.from_curves(curves)` makes an open chain of curves, which
  bounds no area; curves that close a loop are refused. It has `placed_on`, `moved`, `translated`
  and `rotated`, and `extrude_open`, `revolve_open` and `sweep_open` sweep it into one sheet, as for
  a sketch. The edges a chain's ends sweep stay open, also all the way round, unless the end is on
  the axis of a revolution. `Part.loft_open_chains(chains, match_curves=False)` lofts a sheet
  through chains.
- `chain.offset(d, Corners.Round)` moves a chain `d` to its LEFT, seen from the side its plane's
  normal points to (above XY), or to its right where `d` is negative;
  `chain.offset_both(d, corners)` moves it both ways (`d` positive). Each corner the moved curves
  part at gets an arc, or two lines to where they meet for `Corners.Extend`; the chain's ends get no
  caps. The moved curves are cut where they cross, parts nearer the chain than `d` are left out, and
  the rest come back as a `ChainOffset`: `.chains()`, the open chains, which run the chain's way,
  and `.loops()`, a `Sketch` for each part that closes on itself (a pocket behind a neck narrower
  than `2 * d`). Where the offset touches itself without crossing, as across a neck exactly `2 * d`
  wide, it splits there: the part between its two passes through the touch is a loop, and the rest
  stays a chain, or is a loop too if it closes. Where it lies on itself along a stretch, as along a
  slot exactly `2 * d` wide, that stretch bounds nothing and is left out. An offset that still
  crosses itself is an error. Both lists are empty where nothing is left. A path for a slot of width
  `w` along a chain: `chain.offset_both(w / 2, Corners.Round).chains()`.
- `trim_offsets(curves, chains, d)` keeps the parts of `SketchCurve`s, in the chains' plane's
  coordinates, at least `d` from every curve of the chains, each curve cut where it crosses itself
  or another.
- `extrude_tapered(distance, angle)` leans the sides in by `angle` degrees, out where negative; a
  sketch with splines is not supported yet. `extrude_tapered_rounded(distance, angle)` fills each
  corner the sides move apart at with a cone whose tip is at the corner, so a rectangle leaning out
  has round corners at the top; corners the sides close in at stay sharp.
- `revolve_about(axis, start, angle=360)` turns a profile drawn on XY, x out from the axis and y
  along it, about an `Axis` anywhere, starting towards `start`: a bore's profile, for example.

## Features

`part.features(chord=0.1, angle=15.0)` analyzes a part on demand. Positive finite chord (mm) and
angle (degrees) control mesh preparation, not feature thresholds. The returned `Features` has
`holes()`, `thin_walls()`, `threads()`, `pockets()`, `occluded()` and `sharp_corners()` lists,
`skipped()` descriptions and `preparation_skipped()` diagnostics. A hole or thin wall keeps its face
handles and measurements from analysis. `belongs_to(part)` checks whether the part still has the
faces. After an edit, run `features()` again for current measurements. Show the analysed part on the
renderer stage and use its section and highlight controls to inspect a feature. The feature's
`axis()`, `entry()` and `faces()` identify the section and faces to inspect. See
[golf-pages' Cinema JS API](../../golf-pages/reference/cinema-api.md) for stage section controls.

A `Hole` has `faces()` (faces of its part), `axis()` (an `Axis` pointing inward), `entry()` (the
axis origin), `depth()` and `diameter()` in millimetres, `kind()` (`Through`, `BlindFlat`,
`BlindCone` or `Complex`) and ordered `steps()`. Each `HoleStep` has `kind()`, `faces()`, optional
`min_radius()`, `max_radius()` and `depth()` in millimetres, and optional `half_angle()` and
`tip_angle()` in radians. `start()` gives a step's distance from the entry along the axis;
`length()` gives its axial extent, including cone tips and countersinks. A `Hole` also has
`entry_occluded()` and `exit_occluded()`. A `ThinWall` has `faces()` (two faces of its part),
`thickness()` in millimetres and `nearest_points()` (the matching two points).

A `Thread` gives `axis()`, `major_diameter()`, `minor_diameter()`, `major_faces()`, `minor_faces()`,
`flanks()` and `faces()`. A `Pocket` gives `region()`, `floors()`, `up()` and `faces()`.
`SharpCorner` and `FeatureFaces` give their entity ids. `FeatureDiagnostic` gives `stage()`
(`FeatureStage.Hints`, `Groups` or `Approaches`), `entity()` and `message()`. Preparation failures
raise modelling errors; empty lists do not certify manufacturing safety.

## Placement

- `Location.translation(x, y, z)`, `rotation(x, y, z)`, `about(axis, angle)`, `grid(...)`,
  `polar(radius, count)`; `a * b` (or `a.mul(b)`) applies `b` within `a`. `location.position()`,
  `matrix()`, `inverse()`, `point(p)` and `vector(v)` (`v` turned, not moved).
- `rotation(x, y, z)` turns by `x` degrees about the x axis, then `y` about the turned y axis, then
  `z` about the turned z axis. `about(axis, angle)` turns anticlockwise, looking against the axis's
  direction (right-handed).
- `Axis.X`, `Axis.Y`, `Axis.Z`, `Axis(origin, direction)`; `axis.origin()`, `direction()`,
  `moved(location)`, `position_of(p)`, `closest_point(p)` and `angle_to(other)` (degrees, 0 when
  parallel either way): `face.axis(part).angle_to(Axis.Z) < 0.01` finds vertical bores. An axis's
  origin can be anywhere along it, so compare two axes by the `closest_point` of the same point, not
  by their origins. A face's `centre(part)` moves when its trim changes (a countersink added to a
  bore), so compare holes by their axes and radii.
- `Plane.XY`, `Plane.XZ`, `Plane.YZ`, `Plane(origin, x_dir, z_dir)`,
  `Plane.from_location(location)`; `plane.origin()`, `x_dir()`, `y_dir()`, `z_dir()`, `location()`,
  `offset(d)`, `moved(location)`, `moved_local(location)` (in the plane's coordinates),
  `to_world(p)` and `to_local(p)`.

## Selecting faces, edges and vertices

- `part.faces()`, `edges()`, `vertices()` give a `FaceList`, `EdgeList` or `VertexList`, which index
  and slice like lists; `len(selection)` gives how many there are, and `ids()` their ids. (A part's
  `num_faces()`, `num_edges()` and `num_vertices()` count the whole part.)
- `parallel_to(part, Axis.Z)`, `parallel_to_plane(part, Plane.XY)`,
  `of_kind(part, SurfaceKind.Cylinder)` or `of_kind(part, CurveKind.Circle)`,
  `highest(part, Axis.Z)`, `lowest(part, Axis.Z)`, `sort_along(part, Axis.Z)`,
  `group_along(part, Axis.Z)`, `reversed()`.
- `filter_by(part, filter)` keeps, and `filter_out(part, filter)` drops, what a filter matches. A
  filter is a `Filter`: `Filter.parallel(axis)`, `Filter.parallel_to_plane(plane)`,
  `Filter.surface(SurfaceKind.Plane)`, `Filter.curve(CurveKind.Line)`; or a function of one shape,
  such as `edges.filter_by(part, lambda e: e.length(part) > 5)`. Edit the part after the filter
  returns.
- `sort_by(part, by)` sorts, lowest first, and `group_by(part, by)` gives groups whose values agree
  to six decimals, by a `SortBy`: `SortBy.LENGTH`, `AREA`, `RADIUS` (those with none left out),
  `DISTANCE` (of the centre from the origin), or `SortBy.axis(axis)`.
- `a + b` (or `a.union(b)`) joins two selections: `a`'s shapes, then `b`'s not already in it.
  `a - b` (or `a.difference(b)`) keeps `a`'s shapes that are not in `b`.
- `highest` and `lowest` keep every shape at the extreme, so an inner edge level with an outer one
  is kept too; narrow it with `filter_by_position(part, axis, min, max)`.
- To see what a selection holds before using it, `print(selection)` in the script: its ids appear in
  the run's `output`, and `inspect` with those ids gives where each one is.
- `part.face("Face(3v1)")`, `edge(id)`, `vertex(id)` find an entity by the id `inspect` gives.
- A `Face` has `id()`, `kind(part)`, `area(part)`, `centre(part)`, `normal(part)`,
  `normal_at(part, p)`, `plane(part)`, `radius(part)`, `axis(part)`, `colour(part)`, `edges(part)`,
  `vertices(part)`, `bounding_box(part)`, `marks(part)`. An `Edge` has `id()`, `kind(part)`,
  `length(part)`, `point_at(part, t)` and `tangent_at(part, t)` (`t` from 0 to 1), `ends(part)`,
  `centre(part)` (half way along the curve; a circle's centre is `axis(part).origin()`),
  `radius(part)`, `axis(part)`, `faces(part)`, `vertices(part)`, `is_boundary(part)` (one face uses
  it once, as along the edge of a sheet; a seam is not a boundary) and `is_free(part)` (no face uses
  it, as for a wire's edge). `edge.moments(part)` gives a `CurveMoments`: its `length()`, and the
  integrals along it of its point, `first()`, of x², y² and z², `squares()`, and of yz, zx and xy,
  `products()`; so `first()` over `length()` is a wire's centre of mass. They are the centre line's:
  times `pi * r**2` they put all of a rod of radius `r` on its centre line, which leaves out its
  section's own inertia, `pi * r**4 / 4` per unit length about the centre line, and the shift of its
  centroid where the edge bends. `converged()` is false where the integrals did not agree. A
  `Vertex` has `id()`, `point(part)`, `edges(part)`.
- To read a face's shape: `extent_along(part, axis)` gives `[lowest, highest]` of its points along
  an axis, from the axis's origin, so a bore's depth is the difference; `angular_range(part)` how
  far round its axis a round face turns, in degrees (360 for a whole bore, 90 for a quarter-round
  fillet); `curvature(part)` a `Curvature`: `Flat`, `Convex` (a boss), `Concave` (a bore or an
  inside fillet), `Saddle` or `Varies`. `face.is_coaxial(part, other, other_part=None)` says whether
  two round faces share an axis, and `edge.is_coaxial(part, other, other_part=None)` whether two
  circles do, both within the faces' or edges' tolerances.

## Measuring with `Inspection`

An `Inspection` measures parts where they are placed, without moving them (it is not the `inspect`
command, which describes ids):

```python
check = Inspection()
a = check.add_part(bracket, Location.IDENTITY)          # an occurrence number
b = check.add_part(pin, Location.translation(0, 0, 12))
check.entity(a, bore.id())                              # a selection number
check.part(b)
for m in check.run().pairs()[0].measurements():          # two selections make one pair
    print(m.field(), m.value(), m.status())
```

- Select with `part(occurrence)`, `entity(occurrence, id)` (a face, edge or vertex),
  `edge_point(occurrence, id, u)` (`u` the edge's own parameter), `face_point(occurrence, id, uv)`,
  and `point(p)`, `axis(axis)`, `plane(plane)` or `path(path)` (a `Path`'s lines, arcs, helix or
  spline as free curves, not part of any part), each with an optional occurrence. Each gives a
  selection number.
- With exactly two selections, `run()` measures them as a pair; otherwise name pairs with
  `pair(first, second)`, or turn pairing off with `clear_pairs()`. `maximum(True)` adds the maximum
  distance. `properties(False)` skips each selection's own properties, `properties(True, False)`
  skips areas and volumes. `trust_solid(occurrence)` states the part is a closed solid, so it gets a
  `Volume`; without it, an unchecked `SignedVolume`. `precision(significant_figures)`,
  `relations(distance_tolerance, angular_tolerance)` and `limits(search, integration)` tune the
  work.
- `run()` gives an `InspectionReport`: `items()`, one `InspectionItem` per selection (`selection()`,
  `kind()`, an `InspectionShapeKind`; `measurements()`, `position()`, `endpoints()`, `direction()`,
  `curvature()`, `tolerance()`); `totals()`; `pairs()`, each an `InspectionPair` (`selections()`,
  `measurements()`); `diagnostics()`, each an `InspectionDiagnostic` (`selection()`, `kind()`, an
  `InspectionDiagnosticKind`; `message()`); and the work done: `search_used()` and `integrations()`.
- An `InspectionMeasurement` has `field()`, an `InspectionField` such as `MinimumDistance`, `Angle`,
  `AxisSeparation`, `Radius` or `Area`; `unit()` (`mm`, `mm²`, `mm³`, `°`, `count` or `unitless`);
  `value()`, `None` where unknown; `estimated_error()`; `status()`, an `InspectionStatus`:
  `ClosedForm` is exact, `Estimated` is from a search or integration; and `witnesses()`.
- An `InspectionWitness` is a point a measurement was taken at: `selection()`, `occurrence()`,
  `entity()` (an id), `point()` in the shared frame and `local()` in the part's own, `tolerance()`,
  `derived()` (true for a relation's reference point), and where it is: `u()`, `uv()`, `triangle()`,
  or `boundary_by_construction()` with `loop_index()` and `coedge()`.
- Angles are in degrees. Distances, extents and lengths that are not closed forms are estimates.

## Files

Read a STEP assembly with `import_step_file(path).assembly` or `import_step(data).assembly`. Read an
STL as a mesh part with `import_stl_file(path)` or `import_stl(data)`.

For an `Assembly` named `frame`, the tuple `frame.placements` contains its direct children in order.
Each `Placement` holds an editable part or assembly. Use `frame.remove(index)` to detach one. Use
`frame.reorder(index, new_index)` to move a placement within the tuple. Editing a shared part
updates every placement. Moving one placement changes its local transform. Assign
`placement.target = placement.target.fork()` before editing just that instance. An assembly fork
copies its direct placements and shares their targets.

```python
frame = Assembly("frame")
left = frame.place(bolt, "left")
right = frame.place(bolt, "right", Location.translation(12, 0, 0))
valid = all(part.is_valid() for part in frame.iter_unique_parts())
centres = [(use.path, use.location.point(use.part.centre())) for use in frame.iter_placed_parts()]
```

Each `PlacedPart` gives the part, its composed location and its path. The path is a tuple of indices
from the traversed assembly. Reordering placements changes their paths. You can return both `frame`
and `bolt` from a build. Saving and loading that return preserves their shared reference.

On a returned `StepImport`, `is_complete()` reports whether conversion and the STEP reader kept the
source geometry. If it returns false, read `warnings()` for details.

`import_cad_file(path)` gives a `StepImport` from golf's native reader for Parasolid (`.x_t`,
`.x_b`, `.xmt_txt`, `.xmt_bin`), SolidWorks parts (`.sldprt`) and assemblies (`.sldasm`), Solid Edge
parts (`.par`, `.psm`) and NX parts (`.prt`, recognized by the file header). Assemblies read
component files from their folder. Faces that could not be built and components that could not be
read are left out and named in `warnings()`. Use `import_step_file` for STEP and `import_stl_file`
for STL.

Reading a STEP file can repair it: a face narrower than the file's tolerance is collapsed to an
edge, or kept at a tighter tolerance where collapsing it would not join its neighbours; an edge
shorter than the tolerance is kept at a tighter tolerance, or left out where it is too short for
that; a gap is covered by a larger tolerance. The `StepImport` gives `warnings()` and counts of what
was read and repaired: `num_faces()`, `faces_skipped()`, `num_edges()`, `recognised()`,
`surfaces_recognised()`, `largest_recognised()`, `tolerances_raised()`, `largest_gap()`,
`tolerances_raised_to_faces()`, `largest_face_gap()`, `tolerances_capped()`,
`largest_stated_tolerance()`, `edges_lowered()`, `slivers_collapsed()`, `widest_sliver()`,
`slivers_kept()`. The run's `warnings` has a line for each file read with warnings, `step_imports`
gives each file's parts, warnings by kind and those counts, and `step_imports.json` in the version's
folder lists every warning with the STEP instance (`#n`) it names. A repaired part can still be
valid: its validation report says.

A STEP file with absurd sizes reads in seconds rather than hours: a length, radius or coordinate
over 10 km is left out with a warning naming its instance, and a solid whose search for a nearest
point on a surface examines more than 100,000 parts of it is left out with a warning. Pass
`max_length=` (in millimetres) or `search_limit=` to `import_step_file` or `import_step` to change
these limits for a file that needs it.

`export_transfer(assembly, chord=0.1, angle=15.)` returns bytes containing exact geometry, meshes,
shared definitions and local placements. Keep an explicit fork when comparing successive edits.

```python
before = part.fork()
saved = Assembly("before")
saved.place(before)
model = export_transfer(saved)
part.move_by(Location.translation(10, 0, 0))
updated = apply_transfer_change(model, transfer_change(before, part))
```

An unedited fork can supply the earlier state of its source stream. For an independent Boolean such
as `after = Part.difference(before, [tool])`, pass its recorded input and result before editing the
result again. A rename or recolour replaces the Boolean record and ends that input/result pair.

`import_transfer(data)` returns a `TransferImport`. Its `assembly` property holds the editable
assembly. Its `warnings()` method lists import warnings and `display()` returns display JSON or
`None`. For an imported occurrence path, `file_ids(path)` lists the identifiers in the file and
`entity_ids(path)` lists their matching local identifiers. Pass `preserve_ids=True` to
`export_transfer` to retain topology keys.

`export_step(value)` returns STEP bytes. `export_step_file(value, path)` writes them to disk. Both
accept an assembly, a part or a sequence of parts. For a part or sequence of parts,
`step_text(parts)` returns STEP text. Use `golf export step` for a saved build.

`record_operations()` starts recording each call that makes a part or sketch or edits a part.
`take_operations()` stops it and gives the calls as JSON: for each, its `owner` class (or "" for a
function), `name`, `args`, the script's `file` and `line`, `millis`, `made` or `error`, and the
parts it took (`inputs`) and made (`output`) as indexes into `recorded_parts()`. A failed edit has
no output. Each call to `recorded_parts()` gives fresh editable forks of the recorded states.

Errors raise `GolfError` with `kind`, `operation` and `entities` (ids). Each kind has its own
subclass: `InvalidArgumentError`, `UnsupportedError`, `FailedError`, `WrongPartError`,
`NotFoundError`, `IoError`.

`golf_py.compat` keeps build123d's names over golf, to run an existing build123d script with
`from golf_py.compat import *`. It follows the same explicit `fork()` and `fillet_cut` rules. New
scripts use golf's names above.

## Paths, for sweeps

- `Path.line(a, b)`, `polyline(points)`, `arc(centre, axis, start, angle)`, `arc_through(a, b, c)`,
  `helix(pitch, height, radius)`, `helix_placed(radius, pitch, height, location)`,
  `helix_about(axis, start, radius, pitch, height)`, `spline(points, tangents=None)`; `a.then(b)` or
  `a + b` joins lines and arcs. `start()`, `end()`, `start_direction()`.
- `helix_tapered(pitch, height, start_radius, end_radius)`,
  `helix_tapered_placed(start_radius, end_radius, pitch, height, location)` and
  `helix_tapered_about(axis, start, start_radius, end_radius, pitch, height)` are the helices above
  with a radius that changes linearly with the angle, from the start to the end. A tapered helix
  reports `CurveKind.Helix`, as a helix does.
- `Path.spline_from(builder)` with a `PathSplineBuilder()`, set by `point(p)`, `points(ps)`,
  `point_at(p, parameter)`, `degree(n)`, `spacing(Spacing.Uniform)` (or `ChordLength`,
  `Centripetal`), `knots(Knots.AtParameters)` (or `Averaged`), and `start(c)` / `end(c)` with
  `EndCondition.FREE`, `ESTIMATED` or `derivative(v)`; `parameters()` gives each point's.

Show visual results on the renderer stage. For differences, publish a revision analysis and use its
slider.

## Images

`render(parts, *, views=None, size=(800, 600), sheet=None, highlight=(), faint=(), hidden=(), opaque=(), frame=None, frame_box=None, show_hidden_edges=False, section=None, section_ghost=False, show_features=(), renderer=None, path=None)`
returns an `Image`. Pass one part, a list of parts, or a dictionary of named parts.

`Image.png` is a PNG byte string. `Image.views` lists the view labels. `Image.renderer`,
`Image.warnings` gives information about the render. `Image.resolved_render` gives the effective
render options, including the numeric section plane. `image.save(path)` writes the PNG.
`_repr_png_()` is the notebook representation.

`views=["top", "front"]` selects named views. Several views tile into one PNG by default.
`sheet=True` with no views draws top, front, right and iso. With no views and the default sheet
setting, it draws one iso view. `sheet=False` accepts one view only. If a section has no `views`,
golf draws views towards the plane and at an angle. `path` also writes the PNG.

Images from `render` are drawn on the CPU by `Renderer.cpu()`; `Image.renderer` is
`{"name": "golf_render"}`. `Renderer.unavailable()` draws none. `default_renderer()` takes `cpu` or
`none` from `GOLF_RENDERER`, then `GOLF_LIVE_RENDERER`, else `cpu`. Use
`set_default_renderer(renderer)` to replace it, or pass `renderer=` for one call. The `golf render`
command draws with Cinema JS instead (see [live commands](live-commands.md)).

`render(parts, section=...)` accepts a plane or four numbers `[nx, ny, nz, d]`. Each plane keeps
material where `n·p ≥ d`. `section_ghost=True` draws the excluded material faintly.

For low-level rendering, `rendered = run.render(request, renderer)` returns a `Rendered` result. Its
`views()` method gives a `RenderedView` for each view. Use `label()` and `png()` on each view. Use
`rendered.sheet_png()` to tile those views into one PNG.

## Differences

- `a.diff(b)` or `diff(a, b)` gives a `Diff`: `removed()` (in `a`, not `b`), `added()` (in `b`, not
  `a`) and `common()` (in both), each a list of `DiffRegion`s, largest first, with `points()`,
  `triangles()` (a closed mesh), `volume()`, `centre()`, `bounding_box()`, `depth()` and `part()`.
  `totals()` gives a `DiffTotals`. With `totals = d.totals()`, `totals.added()`, `totals.removed()`,
  `totals.common()` and `totals.net()` give added, removed, common and added minus removed volume.
  `is_same()` is true where nothing is removed, added or `ignored()`; `summary()` (also `str(d)`)
  lists it all.

- It tries `cut` and `intersect` first and checks their results and volumes. Where they fail it uses
  Booleans of the parts' meshes, which work where the parts share most of their faces. `method()`
  says which (`"exact"` or `"mesh"`), and `fallback()` why the exact ones were not used.

- The mesh Booleans are accurate to about `deviation()`, how far the meshes may be from the faces. A
  change thinner than about twice that can be missing. A region no deeper than `deviation()`, a
  region of no volume, and a removed and an added region that fill the same space are left out, and
  `ignored()` counts these regions. A mesh region's `sources()` gives a `RegionFace` for each face
  of its `part()`, with its `face()` id and the source face ids from `sources(0)` and `sources(1)`.
  A surface shared by both parts is one region face. If face matching fails, every source face
  remains separate and `d.face_matching_fallback()` gives the reason.

- `method="exact"` or `"mesh"` forces one; `chord` and `angle` set the meshes. `chord` defaults to a
  thousandth of the larger part's box diagonal, from 0.001 to 0.25.

Return volume totals from an analysis that takes both saved models.

```python
def analyse(before, after):
    totals = before["bracket"].diff(after["bracket"]).totals()
    return {"added": totals.added(), "removed": totals.removed(), "common": totals.common()}
```

Totals support the explanation. They do not replace the revision report and its slider.

## Overlaps

- `a.overlap(b)` gives a `Clash`, what two parts enclose together, such as a clash in an assembly:
  `regions()` (each a `DiffRegion`, largest first), `volume()`, `method()` (`"exact"` or `"mesh"`),
  `fallback()` and `uncertainty()`. It takes the exact intersection where it passes the kernel's
  checks, and otherwise intersects the parts' meshes, at `chord`, by default 3e-5 of the larger
  part's box diagonal, from 0.001 to 0.05. A mesh region's `sources()` gives the face of either part
  each of its faces lies on. Parts whose faces only lie on each other enclose nothing: no regions
  and a volume of 0.

- `uncertainty()` is how far the volume may be from what the faces enclose: none for the exact
  method; for the mesh method, each triangle's area times its face's mesh deviation, none for flat
  faces and faces of triangles. A finer `chord` lowers it on curved faces. `contacts` estimates an
  overlap whose intersection fails the same way.

## URDF robots

`Robot.from_urdf(xml, mesh_names, mesh_bytes)` imports in-memory URDF and STL data synchronously.
Mesh names match filename attributes exactly; supply one byte string per name. Errors name the
invalid link or joint. `robot.links()` returns `RobotLink` values with `name()` and `parent()`
(parent index, or `None`). `robot.joints()` returns independent `RobotJoint` values in position
order, with `name()`, `kind()` and inclusive `limits()`. Revolute positions use degrees, prismatic
positions use mm; fixed and mimic joints consume no input.

`robot.visual_assembly(chord, angle)` and `robot.collision_assembly(chord, angle)` return assembly
transfer bytes, with one named part per link. Chord uses mm and angle uses degrees. Import those
bytes with `import_transfer` to use the assembly in a builder, or load them in Cinema JS.

`robot.pose()` creates a `RobotPose`. `pose.update(positions, base)` takes independent positions
and `[x, y, z, yawDegrees]` in mm and degrees. `pose.placements()` returns packed column-major 4×4
world matrices in link order. Assembly export and pose creation require valid zero positions.
A failed update invalidates placement access until a successful update. These classes also exist
in golf_js; its update inputs and reused placement output are `Float64Array` values. Python returns
a new list. Neither interface performs collision queries or exposes clearance enclosures.

## Engineering simulations

These classes are Python-only and bundled in `golf_py`. Public lengths use millimetres, angles use
degrees, mass uses kilograms, and time uses seconds. Rapier remains internal.

```python
robot = Simulation()
robot.add_part("base", Part.cuboid(5, 5, 5), SimulationBody.fixed())
robot.add_part("arm", Part.cuboid(80, 5, 5), SimulationBody.dynamic(0.2), Location.translation(50, 0, 0))
robot.add_joint("shoulder", "base", "arm", SimulationJoint.revolute(Axis.Z, -90, 90))
robot.drive_joint("shoulder", 60, SimulationMotor(10))
motion = robot.run_for(2)
motion.check_joint_position("shoulder", 60, 0.1)
motion.check_no_collisions()
```

`SimulationSettings(timestep_seconds=1/240, gravity_mm_s2=(0, 0, 0))` sets the timestep and gravity.
`with_meshing(chord_mm, angle_degrees)` and `with_contact_error(contact_error_mm)` return modified
settings. Pass these to `Simulation(settings=None)`. Gravity defaults to zero.

`SimulationBody.fixed()` creates a fixture. `SimulationBody.dynamic(mass_kg)` creates a moving body.
`SimulationJoint.revolute(axis, minimum_degrees, maximum_degrees)` defines a hinge.
`SimulationJoint.prismatic(axis, minimum_mm, maximum_mm)` defines a slider. Axes use world
coordinates at joint creation. The initial relative placement defines zero. Limits must include
zero; hinge limits stay strictly inside -180 to 180 degrees.

`SimulationMotor(max_effort, response_hz=5, damping_ratio=1)` sets the motor's effort and response.
Effort uses N m for hinges and N for sliders.
`SimulationInsertion(part, displacement_mm, clearance_mm=0)` defines a straight assembly move.

| Simulation method                                                        | Result                                                                                   |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `add_part(name, part, body, location=None, collision_shape="automatic")` | Adds a CAD snapshot at the supplied location; `None` uses identity.                      |
| `part(name)`                                                             | Returns an independent source CAD snapshot.                                              |
| `add_joint(name, parent, child, joint)`                                  | Connects two named parts.                                                                |
| `drive_joint(name, target, motor)`                                       | Commands a joint position within its limits.                                             |
| `allow_contact(first, second)`                                           | Exempts a pair from collision reports; physical contact remains active.                  |
| `frame()`                                                                | Returns the current `MotionFrame`.                                                       |
| `run_for(seconds)`                                                       | Advances physics and returns a `MotionReport`.                                           |
| `check_assembly(steps)`                                                  | Returns an `AssemblyReport` without changing the simulation.                             |
| `motion_recording(report)`                                               | Returns CinemaJS recording JSON with CAD geometry, poses, joints, and collision markers. |
| `assembly_recording(report, seconds_per_step=1)`                         | Returns recording JSON with insertion endpoints and obstruction markers.                 |

Automatic physics shapes use surface meshes for fixtures and convex decomposition for dynamic parts.
`collision_shape` also accepts `"convex_decomposition"` or `"convex_hull"`. These approximations can
fill holes or gaps. Assembly checks always use the CAD surface meshes and detect initial
containment. Assembly checks sweep straight translations with clearance; they do not simulate
insertion forces, friction, rotation, joint constraints, or automatic path planning.

| Report type           | Methods                                                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `MotionReport`        | `append(next)`, `frames()`, `collisions()`, `check_no_collisions()`, `check_joint_position(name, target, tolerance)`                        |
| `AssemblyReport`      | `completed_steps()`, `obstruction()`, `frames()`, `check_clear()`                                                                           |
| `MotionFrame`         | `time_seconds()`, `parts()`, `joints()`                                                                                                     |
| `AssemblyFrame`       | `step()`, `path_fraction()`, `parts()`                                                                                                      |
| `PartPose`            | `name()`, `location()`                                                                                                                      |
| `JointPosition`       | `name()`, `kind()`, `position()`, `target()`, `max_effort()`, `response_hz()`, `damping_ratio()`, `motor_effort()`, `anchor_mm()`, `axis()` |
| `SimulationCollision` | `time_seconds()`, `first()`, `second()`                                                                                                     |
| `AssemblyObstruction` | `step()`, `part()`, `obstacle()`, `path_fraction()`                                                                                         |

`motion.frames()` includes the initial frame and each completed integration step. `frame.parts()`
returns named `PartPose` values for motion and assembly frames. `frame.joints()` returns
`JointPosition` values; `kind()` is `"revolute"` or `"prismatic"`. `assembly.obstruction()` returns
`None` for a clear procedure. Steps use zero-based indices. The assertion methods raise existing
golf errors with the failed part or joint and measured result. Motion collision reports include
recorded overlaps and solver contacts; they do not certify every intermediate rotational pose.

For a `MotionReport` value, `append(next)` adds a consecutive segment without duplicate boundary
samples. Nonempty segments must meet at the same time. The method changes the receiving report and
leaves `next` unchanged.

For a `JointPosition` value, `motor_effort()` gives signed motor force in N for sliders or torque in
N m for hinges. Positive effort acts on the child along the positive joint axis. It samples the
final solver substep and returns `None` before the first step or without a motor. It does not report
constraint reactions. `anchor_mm()` and `axis()` give the joint's world-space anchor and unit
direction. `target()`, `max_effort()`, `response_hz()`, and `damping_ratio()` describe the motor
command in that frame. They return `None` without a motor. Targets use mm for sliders and degrees
for hinges.

CinemaJS `loadSimulation(viewer, JSON.parse(recording))` loads exported recordings. Its playback
provides `play(speed=1)`, `pause()`, `seek(seconds)`, and `dispose()`. It interpolates positions and
quaternion rotations for display without adding collision checks. Assembly timing describes
presentation timing, not physical movement.

## System models

`SystemModel.compile(spec_json)` checks a `golf_simulation::system` model spec, given as JSON, and
compiles it. `metadata_json()` gives the hierarchy, variables, units, parameters, connections,
owners and digests as JSON. `model_digest()` is the digest of the spec without its parameter values,
and `parameter_digest()` is the digest of the parameter values.

`SystemRun(model)` runs a compiled model. A call runs to its end without releasing the interpreter,
so advance in bounded chunks where the host must stay responsive. `advance(seconds)` and
`advance_steps(steps)` return the progress as JSON; `time()` gives seconds. `values(ids)` gives
variables in their declared units. `set_input(id, value)` holds until set again.
`set_parameter(id, value)` returns `"live"`, or `"reinitialized"` when the change reset the run.
`reset()` returns to time 0 and keeps the current parameters and inputs. `checkpoint()` gives the
state as JSON, including recordings, events, monitors and the optional initial operating point.
`restore(checkpoint)` restores that snapshot and discards any later observations. Checkpoints from
an older schema, with inconsistent recording history, or whose parameter digest is not that of their
parameter values are not accepted.

Read results with `monitors_json()`, `recording_json()`, `events_json()`, `energy_json()`,
`diagnostics_json()` and `status_json()`; `parameter_digest()` gives the run's parameter digest.
`operating_point(spec_json)` solves for an operating point without changing the run, and
`apply_operating_point(point_json, initial=False)` puts the result into the run; with `initial`,
`reset()` puts it in again.

`export_json(spec_json)` gives the run so far as a system recording file (JSON, format
`golf-system-recording`, version 2): the metadata, the recording, the monitors, the energy, and the
spec's `parts`, `bodies` and `views`. The recording has `interval`, `timestep` and `end_time` (the
run's time at export) in s; each series is a list of `segments`
`{start, min, max, last, min_step, max_step}`, value k for interval `start + k`, with the extremum
at `(start + k)·interval + step·timestep`. Series are for display; record a variable at full rate
for exact values. In `golf_py.system`,
`Run.export(path=None, parts=(), bodies=(), views=None, precision=None, compact=True)` builds the
spec and returns the JSON text; with `path` it also writes the file, replacing it whole. `precision`
rounds recorded values to that many significant figures. A part is `(name, transfer)`,
`{"name", "transfer"}` with the transfer file as bytes or base64 text, or `{"name", "transfer_url"}`
with a URL relative to the file. A body is `Body(part, motions, parent=None)`: the motions apply in
order after the placement of the parent, which must be an earlier body.
`Motion.translate(variable, axis, offset=0)` needs a variable in m and
`Motion.rotate(variable, axis, origin_mm=(0, 0, 0), offset=0)` one in rad; the file converts them to
mm and rad. Each variable that a motion or scope reads must be recorded by `System.record`, as a
series or at full rate. `System.record(vars, interval, full_rate, windows=())` records the full-rate
variables only inside the `(start, end)` windows when they are given, and records a variable named
twice once.

Version 2 compresses numeric columns without changing recorded values. CinemaJS reads versions 1 and
2\. For an older viewer, set `compact=False` in Python or `compact: false` in the export spec.
Playback follows elapsed wall time, independent of sample count. Delayed refreshes skip intermediate
states. Plots retain the recorded samples and extrema. The viewer loads the complete recording
before playback.

`views` has `scopes`, `measures`, `traces` and `exaggeration`; each entry is an object or a
dictionary of its arguments. `Scope(title, variables=(), series=(), unit=None, limits=())` plots
`variables`, or `series` of `ScopeSeries(variable, label=None, style=None, colour=None)` with style
`"solid"` or `"dashed"` and any CSS colour text, such as `light-dark(#000, #fff)` or `var(--x)`.
`limits` are `Limit(value, label=None)` or numbers, in the scope's unit; without `unit`, the
variables must share one unit. A measure is a dictionary of `label`, `monitor`, `limit` and `sense`
(`"max"` or `"min"`). `Trace(part, point_mm, label=None)` draws the path of a point fixed in a
body's part. `Exaggeration(label, motions, factor, about=0.0)` names `(part, motion index)` pairs
whose values the page may scale, up to `factor`: at factor k a motion shows
`about + (value - about)·k`, then applies its offset and scale. `about` is in each motion's variable
unit, such as a spring's rest position; the offset only places the part. The metadata's `groups`
list the mechanical nodes that ideal transformers join, and those that each lock joins. A monitor
without a unit reports in the unit of the variable it reads when its expression is that variable,
its negation or its absolute value.

In `golf_py.system`, an event action takes `after` and `name`. `after` is seconds, or a quantity or
expression of time that is evaluated when the event fires, so a parameter changed during the run
changes later delays. A negative delay fails the run. The value of a delayed assignment is evaluated
when that action fires, not when the event queues it. A delayed action is logged when it fires under
`<event>.<name>`, or under the event's id without a name. Its record's `scheduled_by` names the
event, and the queued entry's `queued_as` gives that id.

Components with arguments for these cases:

- `Dissipator(parent, name, a, b=None, value=..., ra=None, rb=None)` is a force or torque whose
  power is booked as dissipation. `value` is an expression, or a function of the relative velocity w
  = ra·v_a − rb·v_b.
- `Rope(..., preload=None)` gives F = max(0, k·d + c·ḋ + preload).
- `Transmission(..., base=node)` acts on ratio·pos_in − (pos_out − pos_base), with +F on the output
  and −F on the base, for a drive whose housing moves. It needs `stiffness`.
- `Brake(..., delay, release_delay, damping=None)`: the delays are seconds, quantities (live
  parameters) or expressions. `damping` is the friction brake's presliding damping.
- `Friction(..., reaction=False)` acts on `a` only, at the slip velocity relative to `b`. The
  network counts the work of the reaction that `b` does not carry as external work. In
  `element(..., terms=[(node, ratio, False)])` the same applies to any force element.

## Assembly comparison

Python-only
`golf_py.compare_assemblies_json(old: bytes, new: bytes, corrections: str | None = None, options: str | None = None) -> str`
returns the complete `golf_matching` report as JSON from the original STEP bytes. Corrections and
options are JSON objects encoded as strings; corrections replace the complete set for that request.
This byte API has no project path checks. For file comparisons and their limits, read
[comparison guidance](../../golf-review/reference/compare.md).
