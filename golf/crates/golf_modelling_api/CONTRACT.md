# golf_modelling_api contract

## Values and errors

- A part owns its kernel part. Named edits change it in place and return `Result<(), ModelError>`. A
  failed edit leaves the last accepted geometry usable. Call `fork()` to edit a second part
  independently. Select faces and edges from the fork. A saved group keeps its original geometry
  when the source part advances. `Part::from_part` takes ownership of a committed part.
- Every operation that can fail returns `Result<T, ModelError>`. A `ModelError` has a kind, the
  operation's name, a message and the ids of the entities it is about: those the kernel names, or
  else those the operation was given.
- A kernel error that a case is not supported, from the operation or from the geometry or surfacing
  under it, is `Unsupported`; invalid input to them is `InvalidArgument`; anything else is `Failed`.
  A face the kernel names on another operand is not named.
- A result that would leave a body open is an `Opened` error, naming the entities the operation was
  given. Its `opened` holds the whole result as an independent part, with each such body turned into
  sheets and the operation's record, and those sheets' handles, read from that part. The part
  operated on is unchanged. Every other error's `opened` is `None`.
- An `EntityId` is written as its kind and key, such as `Face(3v1)`, and read back from that text. A
  mark's id is its face's id and its place in the face's marks, such as `Mark(Face(3v1), 0)`.

## Feature details

- `Part::features(chord, angle)` returns owned `FeatureDetails` records from `golf_features`, with
  entity keys converted to this part's `EntityId`s. It does not retain or change the part. Lists and
  numeric values keep their upstream order and values.
- `chord` is in mm and `angle` in degrees, converted once for mesh preparation. Both must be
  positive and finite; otherwise the error is `InvalidArgument`, operation `features`. These are
  preparation settings, not adjustable feature thresholds. Failed mesh preparation is a modelling
  error, not an empty success.
- `FeatureDetails` contains `thin_walls`, `holes`, `threads`, `pockets`, `occluded`, `sharp_corners`
  and `skipped`. `skipped` is exactly the machined analysis's diagnostics. `preparation_skipped`
  separately contains hints, groups and approaches diagnostics in that stage order, each in source
  order, without deduplication. Diagnostics retain the upstream error's display text.
- A hole's axis runs from its entry into it. Its depth excludes a cone tip; its sections run from
  the entry, including counterbores and countersinks. `HoleSection` records all seven section kinds;
  fields absent from a variant are `None`. Each section's `start` is measured from the entry along
  the axis, and its `length` includes the extent of a cone tip or countersink. An undercut's length
  equals its depth. `tip_angle_radians` and `half_angle_radians` retain radians, unlike modelling
  constructors' angles. Section faces include a flat base's fillet faces.
- Threads are modelled geometry, not cosmetic thread designations. A pocket names its region, its
  floors and upward direction; its `faces` are that region's faces in `Groups`. Occluded groups use
  `FeatureFaces` records. Sharp corners name vertices, faces and edges.
- Thin walls use the strict `0.01 < thickness < 2` mm interval, share no vertex, and exclude faces
  both belonging to one thread. The nearest-point search has a 200-step limit; a found distance can
  be too long. Each wall's two points correspond to its two faces in source order.
- Empty lists do not certify manufacturing safety. `AssemblyFeatures`, sheet-metal and mould
  analysis remain in the Rust kernel, not this modelling adapter or its bindings.

## Placement

- `Location::from(Rigid<Isometry3>)` preserves an already validated rigid pose without allocation.

- `Location::rotation(x, y, z)` turns about x, then about the turned y, then about the turned z, in
  degrees, as build123d's `Rot` does. `a * b` moves by `b`, then by `a`.
- An `Axis` and a `Plane` have unit directions; a zero direction, or a plane's x direction along its
  normal, is refused. A plane's y direction is its normal across its x direction.
- The named planes face as build123d's do: `Plane::XZ` (`FRONT`) faces −y, `Plane::YZ` (`RIGHT`)
  faces +x with x along +y.
- `Plane::moved` takes a location in world coordinates; `Plane::moved_local` one in the plane's own,
  as build123d's `Plane * Location` does.

## Sketches

- A sketch is closed loops of lines, arcs, circles and splines on a plane, held as `golf_sketch`
  wires. A point is inside it where an odd number of its loops are around it: a loop inside another
  is a hole, one inside a hole an island. `curves` gives them back loop by loop.
- The shapes (`rectangle`, `rounded_rectangle`, `circle`, `regular_polygon`, `slot`, `slot_overall`,
  `trapezoid`) are about the origin of the XY plane; `polygon` keeps its corners where they are.
  Sizes that are not positive and finite are refused.
- `area` is exact, to rounding, for lines, arcs and polynomial splines, as `golf_sketch` gives it;
  `bounds` is exact for lines and arcs and found to rounding for splines. `aligned` moves a sketch
  in its plane by its box, axis by axis.
- `from_curves` joins curves whose ends are within a millionth of a millimetre into loops, in any
  order and either way round, as `golf_sketch::wires` joins them; curves that do not close, curves
  of no length, and loops that cross or touch themselves or each other, but where curves that follow
  one another meet at their shared end, are refused. `polygon` leaves out a corner within the join
  distance of the one before it, or of the first where it is the last, and refuses fewer than three
  corners left and sides that cross.
- An operation on a sketch with no curves, or with curves the kernel cannot join, is an
  `InvalidArgument`.
- `moved` moves the sketch's plane in world coordinates. `placed_on(plane)` puts the sketch on
  `plane` where it is on the XY plane.
- `fuse`, `cut` and `intersect` combine sketches on one plane, facing either way, as
  `golf_sketch::combine` combines regions: curves may cross, touch or run along each other. A result
  that would leave a part no wider than the join distance is refused; sketches on different planes
  are refused.
- `fillet_corners` rounds each corner of a sketch's loops, as `golf_sketch::fillet_corners` does, at
  the join distance: a radius too large for the curves beside a corner, or whose arc crosses another
  loop or leaves a hole outside its outline, is an `InvalidArgument`, and a corner beside a spline
  `Unsupported`.
- `offset` grows a sketch by a distance, or shrinks it where the distance is negative, as
  `golf_sketch::offset` does: a sketch that shrinks to nothing is an `InvalidArgument`, and one with
  splines `Unsupported`. `offset_with` takes `Corners::Round` (as `offset`) or `Corners::Extend`, as
  `golf_sketch::offset_with` does.
- `outline` is the band a width wide along a sketch's loops: `OutlineSide::Inside` the sketch cut by
  itself shrunk by the width, `Outside` the sketch grown by the width cut by itself, and `Both` the
  sketch grown cut by the sketch shrunk, both moved as `offset_with` moves them. Where the sketch
  shrinks to nothing, the band inside is the whole sketch; a width that is not positive is an
  `InvalidArgument`.
- `split` keeps the part of a sketch on one side of a line in its plane, its left for `Keep::Above`
  and its right for `Keep::Below`, as `intersect` with a rectangle on that side reaching past the
  sketch. `Keep::Both`, a line with no direction, and a side with nothing on it are refused.
- `fuse_all` and `cut_all` fuse or cut several sketches in turn; `placed_at` fuses copies moved to
  each location, given in the sketch's plane's coordinates.

## Parts

- `cuboid`, `cylinder`, `cone`, `sphere` and `torus` are centred on the origin, the round ones about
  the z axis. `align` moves a part by its bounding box.
- `num_solids` counts the part's solids: its shells that face out, a void inside one not counted.
  `num_sheets` and `num_wireframes` count its sheets and wireframes. `solids` gives each as a part
  of its own, with the voids inside it and the ids it had; a part of one solid still gives an
  independent output stream. `num_faces`, `num_edges` and `num_vertices` count the rest.
- `volume`, `area` and `centre` come from one integration over the faces, done once for each part. A
  part with an edge not used twice has an area but no volume or centre. `converged` says whether
  every face's integrals agreed before halving ran out or stopped lowering their errors.
  `bounding_box` refines each side of each face's box to the furthest point found. The first
  closedness check counts coedge occurrences for each edge. Volume and centre require exactly two
  uses per used edge. Diff reports edges with an odd count. Reads of the same Part reuse both
  counts. Area can be read before checking closedness.
- The same script gives the same ids on every run. An operation keeps the ids of the entities it
  does not change, so `face(id)` finds them in its result; an id the part has no entity for is
  `NotFound`. Replacing a geometry record gives it and its parents new ids. For example, replacing
  an edge gives its faces and their shells new ids. A metadata edit keeps every entity id.
- Python's `pickle.dumps(part)` saves the geometry and the populated mass, closedness and bounding
  box caches. It also saves the retained edge plans and face meshes. An unmeshed part can be saved
  directly. `pickle.loads(data)` restores an independent editable part with a new operation history.
  Use this cache with the build that wrote it.
- `Part::from_part` wraps an already accepted kernel part without another publication or rekey. It
  takes ownership of the supplied part and its cache.
- A part owns its kernel part. Named edits update the part in place and return nothing. A failed
  edit leaves the last accepted geometry and its handles usable. Fork a part to edit an independent
  branch. A snapshot keeps the original state and shares its geometry and cached values.
- `fuse`, `cut`, `intersect`, `exclusive_or`, `pieces`, `fuse_all`, `cut_all`, `union`,
  `difference`, `intersection`, `difference_at` and `intersection_at` keep a result whose only issue
  is that shells touch, cross or have the wrong containment, as where a void touches the outside of
  its solid: `validate` lists those as `ShellContainment` and `is_valid` is false. Other operations
  that change the geometry, such as `fillet` and `chamfer`, refuse such a result.
- `union(parts)`, `difference(first, tools)` and `intersection(first, second)` return an independent
  result. Exact diff and overlap regions have unnamed parts. Boolean tools keep the domains computed
  during the operation.
- `set_name` changes the display name and advances the part version. All entity keys stay valid.
- `record` gives what an accepted operation did: entities made, changed and removed, and each made
  or changed entity's sources qualified by their complete source part slot and version.
  `set_face_colour` records the changed face with its existing id. Both `set_colour` and `set_name`
  give an empty entity report. An identity move changes nothing: the part keeps its version and
  record. A part wrapped without an operation report gives `None`.
- Entities of another part than the one operated on are `WrongPart`. An input the kernel does not
  handle is `Unsupported`, naming the entities given.
- `mirror_by` reflects a part in a plane and advances its stream with replacement record keys; like
  a moved part, it has no operation record. A handle for a replaced record gives `NotFound` on the
  edited part. A part with mesh faces is `Unsupported`.
- `scaled` gives a new part, the part scaled about the origin, whose entities come from the part's.
  A part with a surface or curve the kernel cannot scale with its parameters is `Unsupported`.
- `heal` joins faces and edges and takes out seams, as `golf_ops::heal` does.
- `remove_faces` takes out the feature the faces make, as `golf_ops::remove_faces` does.
- `split_face(face, sketch)` splits the face along the placed sketch's curves where they are inside
  it, as `golf_ops::split_faces` does. Each curve must lie on the face's surface within the base
  tolerance (`InvalidArgument` otherwise); a sketch's closed loops may run outside the face. A part
  of a curve that bounds no piece, as one that ends inside the face, becomes a mark of the piece it
  lies in, and `split_face` returns the marks made; the face's marks are cut with the curves, a part
  that bounds a piece becoming an edge. A cut that ends near the face's boundary or near another cut
  without meeting it is `Unsupported`.
- `imprint(other)` cuts the part's faces where `other`'s faces cross them and along `other`'s edges
  on them, as `golf_ops::imprint` does, and returns `Imprinted`: the new edges and the pieces of the
  faces cut, as entities of the edited part. `heal` joins the pieces again. Either part may hold
  sheets; a wire in either is `Unsupported`. A cut that ends inside a face, as where a sheet's edge
  stops part way across it, is a mark of that face, and `Imprinted::marks` lists the marks made.
- `project(sketch)` splits the part's faces where the placed sketch's curves, projected along the
  normal of the sketch's plane either way, land on them first (`golf_ops::project_onto_faces`), and
  keeps every piece, as `split_faces` does: a sheet stays one sheet and a solid stays closed. The
  lines reach across the part's bounding box. A projection that lands on no face is
  `InvalidArgument`; a part of one that ends inside a face is a mark of it. Other directions and
  curves in space are `golf_ops` only.
- `shell` hollows solids inside their faces and `shell_outward` walls them outside their faces, as
  `golf_ops::shell` and `golf_ops::shell_outward` do; sheets stay as they are.
- A part's `offset` rounds the edges it opens and `offset_sharp` extends the faces until they meet,
  as `golf_ops::offset` and `golf_ops::offset_sharp` do; `shell_outward_sharp` walls a solid with
  its sharp outward offset, as `golf_ops::shell_outward_sharp` does.
- `chamfer_two_distances` bevels `first` along its reference face and `second` along each edge's
  other face; two different distances with no reference face, or an edge not of it, are invalid.
- `chamfer_offsets` bevels by a face `first` from its reference face and `second` from each edge's
  other face, measured along the faces' normals, as `golf_ops::chamfer_offsets` does: on edges
  between faces of any kind that `fillet` rounds, with chains and corners of two or three; the same
  distances are invalid as for `chamfer_two_distances`.
- Colours are kept on the part and on each face: a face shows its own colour, or else the part's.
- `mesh` gives triangles within the chord tolerance of the faces, plus how far the faces' boundaries
  are off them, each triangle's face by id, the sides of triangles that leave it open, and what
  keeps it from being a closed surface (`MeshIssue`: a side not used once each way, a point whose
  triangles form more than one fan, a collapsed or bad triangle, a point that is not finite; and,
  for a mesh closed by its indices, two points that are one in single precision, as STL and GLB
  files hold them, zero and minus zero being one, where the mesh with them joined, less the
  triangles that become lines, has an issue by the same rules), each with the faces whose triangles
  it is in and, but for a bad triangle or a point that is not finite, where it is. The issues are
  those the mesher lists for each body and sheet, by its kind: a body's mesh is expected closed, so
  every side of it used once is an issue; a sheet's side used once is not an issue where its two
  points are next to each other along one of the sheet's free edges (the edges its faces use once),
  as it is the sheet's boundary, and is still in `open_edges`. A side used once across a sheet's
  face is an issue, though both its ends are on one free edge.
- `mesh` meshes what it can. A face that cannot be meshed has no triangles and is a `FaceNotMeshed`
  issue naming it and why; a point a face cannot take from the faces beside it is left out of it and
  is a `PointNotJoined` issue naming the face and the edge, at the point. These come first in
  `issues`, followed by the issues of the triangles. `mesh` fails only where no mesh can be made at
  all. `closed_mesh` gives `mesh`'s mesh where it has no issues and no `open_edges`, as
  `Mesh::single_precision` gives it (points that are one in single precision joined, and triangles
  that become lines left out), and otherwise fails with `Failed`, counting the issues by kind, as
  `Mesh::counted_issues` does, and naming their faces and edges, or, where only sheets' free edges
  leave it open, naming the open sheets.
- `validate` gives each disagreement between the part's records as an `Issue` with a kind, a message
  naming the entities by id, and the entities. A mark that leaves its face, meets the face's loops
  or another of its marks other than at its ends, or runs along an edge is an `IssueKind::Mark`.
- Marks are curves on faces that bound nothing (`ModellingMark`, named by its face and its place in
  the face's marks). `add_mark(face, chain)` and `add_mark_sketch(face, sketch)` add the parts of
  the curves inside the face as marks, as `golf_ops::add_mark` does, and return them: a curve is
  split where it crosses the face's loops or other marks, which are split there too, and parts
  outside the face or along its edges or marks are left out; a chain or sketch with no part inside
  the face is `InvalidArgument`. `Part::marks` and `ModellingFace::marks` list them; a mark gives
  its face, `point_at` by share of its parameter, `ends`, `is_closed` and `id`. An edge that a
  split, imprint or slice makes from a mark names the mark's id among its record's `sources`. A mark
  is in no loop: the face's area, the part's mass, meshes, edges and contacts do not include it.
- Every operation that edits a part carries its marks onto the faces it makes, as
  `golf_ops::settle_marks` does: a face kept on its surface keeps the parts of its marks inside it,
  so a fillet or chamfer clips the marks of a face it trims, and a Boolean, split, shell, thicken or
  sew gives each face the marks of the face it came from, clipped to it. A move, `placed_at`,
  `scaled` and `mirror_by` move the marks with their faces. A face moved off its surface, as by
  `offset`, or removed, drops its marks, and the record's `dropped_marks` names each source face
  with how many of its marks the result does not keep whole as marks: removed, cut short, or now
  part of a boundary.

## Sheets and wireframes

- `sheets` and `wireframes` list a part's sheets (connected face shells, open or closed, with no
  inside) and wireframes (wires and lone points) in key order; `sheet(id)` and `wireframe(id)` find
  one, or are `NotFound`. Their handles check the part they are given as face handles do.
- A sheet gives its faces in its shell's order, its edges and vertices each once in key order, its
  area (the sum of its faces'), the box round its faces, whether it is closed (each edge of its
  faces used twice), its placement and its own colour. A wireframe gives the same but faces, area
  and closure; its box is round its edges or its point.
- `move_by` moves one sheet or wireframe in its part and returns its revised handle; the old handle
  is then `NotFound`.
- `ModellingBody::into_sheet` turns a body into sheets in its part, as `golf_ops::into_sheet` does,
  and returns their handles. It always succeeds on a body of the part.
- `ModellingSheet::from_faces(part, faces)` gives a new part holding copies of the faces, all of
  `part`, as sheets: one for each set of one body's or sheet's faces that join through edges or
  vertices, with its placement and colour (`golf_ops::apply_sheets_from_faces`). The copies keep the
  faces' ids and the part's name; `part` is unchanged. No faces is `InvalidArgument`.
- `Part::sew(parts, tolerance)` gives a new part of the sheets that every face of `parts` sews into,
  and `Part::sew_solid` the same with each sheet a solid, as `golf_ops::sew` and `sew_solid` do. An
  edge on one face is first split at each vertex within `tolerance` of a point inside it, so a
  face's side that meets the middle of another face's edge joins it; `sew_solid` and `into_solid`
  split as `sew` does. An open sheet makes `sew_solid` an `Opened` error.
  `ModellingSheet::into_solid(part, tolerance)` replaces the sheet with a solid in its part and
  returns the solid's handle, as `golf_ops::into_solid` does; where the sheet does not close it is
  an `Opened` error whose part is the part as it was, with that sheet, and `part` is unchanged. No
  faces, a tolerance that is not positive and finite, and more than two faces on an edge are
  `InvalidArgument`. Each takes a `Tolerance` or a number of millimetres; `Tolerance::Default` lets
  golf pick it, as `golf_ops::sew` does.
- `Part::sew_limited(parts, tolerance, vertices, edges)` is `Part::sew` as `golf_ops::sew_limited`
  limits it: two vertices join only if one is in `vertices`, two edges only if one is in `edges`,
  and what joins a listed one is listed from then on. Only an edge in `edges` is split at a vertex
  on it. Listing every vertex and edge of `parts` is `Part::sew`. A vertex or edge of none of
  `parts` is `WrongPart`.
- `ModellingSheet::trim(part, sketch, keep)` projects the placed sketch's curves onto the sheet's
  faces, as `Part::project` does, and keeps the side joined, other than across them, to the face
  nearest `keep` (`golf_ops::trim_sheet` with `TrimKeep::Containing`). It returns the one sheet
  kept, the piece containing that face: this one, revised. A projection that lands on no face, or
  leaves the sheet in one piece, is `InvalidArgument`.
- `fuse_sheets(other)`, `cut_sheets(other)` and `intersect_sheets(other)` replace the part's sheets
  with the area inside either part's sheets, inside this part's and outside `other`'s, or inside
  both, as `golf_ops::combine_sheets` makes it: one sheet of one face for each separate area, in the
  plane of the first sheet face, facing as it does. Every face of both parts' sheets must lie in one
  plane, or the call is `Unsupported`; no sheet in either part is `InvalidArgument`. Solids are kept
  as they are.
- `Part::fillet_between(first, a, second, b, radius, sides, section, arc)` gives a new part holding
  the fillet between face `a` of `first` and face `b` of `second` as sheets, each face where its
  part places it (`golf_ops::fillet_between`, with `FilletSide`, `FilletSection` and `FilletArc`:
  the ball's shorter arc, that arc mirrored about the line between the contacts, or the longer arc
  of either circle). Neither part changes. Its errors name both faces; a radius that is not
  positive, or a `Flat` section with an arc other than `Short`, is `InvalidArgument`.

## Faces, edges and selectors

- A part lists its faces, edges and vertices in key order. Each handle is a copyable pair of an
  entity key and the part key where it was selected. Pass a part to read geometry and topology, for
  example `face.area(&part)`. This reads the supplied part's cache. A handle from another stream
  gives `WrongPart`. A missing key gives `NotFound` with the original and current versions.
- Handles compare and hash by entity kind, entity key and stream slot. A surviving entity keeps its
  identity across edits. Selectors that read geometry, including callback filters, take the part
  first. Set operations, ids and reversing use only the handles.
- `ModellingEdge::uses` counts the coedges of the edge. A closed part uses an edge twice, including
  both uses of a seam by one face. `is_boundary` is true for an edge one face uses once, as along a
  sheet's opening, and false for a seam; `is_free` is true for an edge no face uses, as in a wire.
- `ModellingEdge::moments` gives the edge's `CurveMoments` over its range in the part's frame
  (`golf_core::geometry::SpaceCurveRef::moments` at `MEASURE_AGREEMENT`): its length and the
  integrals by arc length of its point and of the products of its coordinates, the mass properties
  of a wire of unit mass per unit length. Times `2πr`, or `πr²`, they are the centre line's moments
  with all of a tube's surface, or a rod's material, taken to be on the centre line: the length then
  gives the exact area or volume, but the second moments leave out the section's own inertia
  (`πr⁴/4` per unit length about the centre line, for a rod) and, where the edge bends, the shift of
  the section's centroid. `converged` is false where an integrated curve's rules did not agree. Face
  distance and face or edge coaxiality can take a second part for a handle selected from a different
  part.
- A face gives its surface's kind (sweeps and offsets among them), area, centre, outward normal,
  plane (flat faces only), radius (cylinders and spheres), axis (cylinders, cones, tori and surfaces
  of revolution, its origin where the centre of the face's bounding box is nearest), edges and
  vertices. An edge gives its curve's kind, length, ends, points and tangents by share of its
  parameter, radius and axis (circles, the axis through the centre, the edge anticlockwise about
  it), faces and vertices. An edge built on a surface is named by what it is there: a straight
  pcurve on a plane is a line, and one round the axis of a cylinder, cone, sphere, torus or surface
  of revolution is a circle with its radius.
- `ModellingFace::closest_point` and `normal_at` take a face whose domain cannot be made as all of
  its surface. `CurveKind` and `SurfaceKind` are `golf_core::geometry`'s.
- A face's `extent_along` an axis is the lowest and highest positions of its points along it from
  its origin (`golf_core::geometry::extent_along`), or a range that holds them where the search on a
  NURBS face is crowded. `angular_range` is how far round its axis, in degrees, a face of a
  cylinder, cone, sphere, torus or surface of revolution turns, 360 where it goes all the way round.
  `curvature` says which way the face bends against its outward normal at its tolerance: `Flat`,
  `Convex` (a boss or ball), `Concave` (a bore or an inside fillet), `Saddle` or `Varies`
  (`golf_core::geometry::curvature`).
- Two faces are `is_coaxial` where they turn about one axis within the larger of their tolerances
  over the box round both, a sphere about its centre on the other's axis or at the other sphere's
  centre; two edges where they are circles whose axes keep within the larger of their tolerances of
  each other, along each from either circle's centre out by the larger radius. Other faces and edges
  are not coaxial.
- A face's `centre` is integrated over its area. Selectors place a face, and `plane` takes its
  origin, at the centre of its bounding box, so they integrate nothing; a plane's origin is the
  point of the plane nearest that centre. `normal` is at a point inside the face.
- `filter_by` keeps, in order, the shapes a `Filter` matches: flat faces whose normal, or straight
  edges whose direction, is along an axis either way; flat faces, or lines, circles and ellipses,
  parallel to a plane; or a surface or curve kind. `filter_out` keeps the rest. `filter_by_position`
  keeps the shapes placed from one value to another along an axis, both included, sorted along it.
- `sort_by` sorts by position along an axis, length, area, radius or distance from the origin,
  lowest first, keeping the order of equal shapes; shapes with no radius are left out of a sort by
  radius, and a measure a shape cannot have is refused. `group_by` groups shapes whose values agree
  to six decimal places. `highest` and `lowest` give the group furthest along an axis either way.
  `union` gives one selection's shapes, then the other's that are not among them, each once;
  `difference` gives one selection's shapes that are not among the other's, in order.
- `filter_with` keeps, in order, the shapes a function keeps; the function's first error is
  returned, and it is not called again.
- `closest_point` gives the point of a face nearest a point: on its surface, or on its edges where
  the nearest point of the surface is outside the face. Where more than one point of the surface is
  nearest, as for a point on a cylinder's axis, it is the one nearest a point inside the face.
  `normal_at` is the normal there.

## Matching faces

- `Part::match_faces(other, tolerance)` sorts every face of both parts, which must be in the same
  place, as `golf_ops::Mapping::fill_within` relates them: faces on one surface, within `tolerance`
  or the larger of their own tolerances, whose boxes overlap, are the same. Faces joined through the
  surfaces they share are one `FaceMatch`: one face each side is `Identical` where each edge of
  either runs all along an edge of the other and a point inside the first is inside the second,
  `Reshaped` where they face the same way otherwise, and `Flipped` where they face opposite ways;
  one face of the first part and several of the second is `Split`, the other way round `Merged`, and
  several each side `Regrouped`. A face on no surface of the other part is `Removed` from the first
  or `Added` in the second. Groups come in the order of the first part's faces, then the first
  part's faces alone, then the second's. The tolerance is a `Tolerance` or a number of millimetres;
  `Tolerance::Default` is `BASE_TOLERANCE`, or the rounding of both parts' largest coordinate where
  that is larger. Zero, a negative tolerance and one that is not finite are `InvalidArgument`.

## Distances and contacts

- These are `golf_clearance`'s, with faces named by their ids, its warnings written out as text and
  its errors as `ModelError`s.
- `MeshedFaces` keeps the part version it measured. The mesh and its part share one snapshot. A
  distance query on two live parts borrows both parts and can reuse their cached geometry.
- `MeshedFaces` is a part, or some of its faces, with a mesh of it. `distance` finds the nearest
  triangles of two, and, for each pair of faces whose triangles are near enough to hold the nearest
  points, a local minimum of the faces' distance near them, settling where faces touch at a tangent
  too; it gives the least. A projection that fails is an error. Of pairs as near as each other, it
  names the faces whose normals lie most along the line between the points. `Part::distance_to` and
  `ModellingFace::distance_to` mesh the parts at a hundredth of the diagonal of their boxes.
- `contacts` gives the state of two parts, their nearest points, what they enclose together, each
  pair of their faces within a distance of each other on their faces or whose shapes overlap, and a
  warning for each pair of faces measured on the meshes, left out, or whose nearest points did not
  settle. `contacts_within` gives `None` where the parts are apart by more than that distance.
- Nearest points have settled where moving either across its face, where it is not on the face's
  boundary, could bring them nearer by no more than the faces' touching distance, as far as the line
  between them leans from the face's normal there allows.
- Faces touch within the larger of their tolerances and a millionth of a millimetre. Two parts
  overlap where their intersection encloses volume and its box, where it has one, is thicker than
  that; where a piece of one is inside the other with no faces crossing; where a pair of faces lies
  across each other with a gap below it, even where the intersection failed; or where faces cross
  and the intersection failed or was not found. The intersection is found where the meshes cross or
  faces cross; where it encloses nothing, faces found to cross are `Other`. Where it fails, the
  meshes' intersection gives an `Estimate`: a Boolean of the parts' meshes at `Part::overlap`'s
  default chord, else of the meshes given (`MeshedFaces::estimate_overlap`), with its volume, its
  box, and its uncertainty, each of its triangles' area times the deviation of the face it came
  from, none for a flat face or a face of triangles; the parts overlap where the volume is more than
  the uncertainty and the box is thicker than the touching distance. Parts are `Unclear` where the
  intersection fails and the estimate does not show an overlap, or where their nearest points did
  not settle, and otherwise touch or are apart.
- `Part::overlap` reads both parts and changes neither. It gives a `Clash`: what two parts enclose
  together as solids, largest first, by the exact intersection where it passes `validate`, else by a
  Boolean of the parts' meshes at `chord`, by default 3e-5 of the larger box diagonal, from 0.001 to
  0.05, with the volume's uncertainty as an `Estimate` gives it. A mesh solid's `sources` gives the
  face of either part each of its faces lies on. Solids of the meshes' intersection no thicker on
  average than 1e-9, as where faces lie on each other, are left out, and a result of only those is
  no overlap.
- Faces lie across each other where nearest points, settled from points near both, are inside both
  faces, further than their tolerances from their boundaries, and as far apart as the faces' gap or
  distance. The points tried are, for pairs of triangles near each other, the middle of the part of
  one that the other covers, seen along its normal, or else its middle. Faces that do not lie across
  each other are `Edge`: they meet or come nearest only at a boundary of one.
- Faces that lie across each other are `Coaxial` cylinders, with a radial gap where one faces out
  and the other in; `Facing` flat faces in parallel planes, with the gap along the first's normal; a
  `CylinderAlongPlane` facing out with its axis parallel to a flat face; `Crossing`, meeting where
  their normals differ by more than a thousandth of a radian; or `Other`. A gap below zero is an
  overlap. Where the parts' meshes or intersection were measured, a shape gap below zero deeper than
  the meshes' deviation is not one, and those faces are `Other`: the face is the far side of a body
  too thin to reach the other part, as a plate's upper face is for a rod under it. Faces of each
  part that bound the parts' intersection, and are not near each other, are listed where their
  shapes give a gap below zero: how deep one face lies inside the other part.

## Construction

- `extrude` sweeps every region of a sketch, with its holes, along the plane's normal, or against it
  for a negative distance; `extrude_both_ways` goes the distance either way; `extrude_along` takes a
  direction, which must be along the normal. Regions apart are fused into one part.
- `face` makes a sheet for each region of a sketch: the face of the sketch's plane the region
  bounds, with a hole for each of its holes and an edge for each curve, its normal the plane's. The
  sheets are gathered into one part, not fused, and the part has no solid.
- `extrude_tapered` extrudes, then turns the sides about where they meet the sketch's plane by the
  angle, as `golf_ops::draft` turns faces: in, so that the part narrows away from the sketch, where
  the angle is positive, and out where it is negative. Holes widen where the outside narrows. A
  sketch with splines is `Unsupported`, and a taper that takes sides past each other is refused.
- `extrude_tapered_rounded` is `extrude_tapered` with each corner that the sides move apart at
  filled by a cone about the sketch's normal with its apex at the corner
  (`golf_ops::extrude_tapered_rounded`), so that each section across the normal is the sketch grown,
  or shrunk, with round corners. Where no corner opens it is `extrude_tapered`. Sides that close in
  at a corner meet along a line, or a conic where one is an arc.
- `revolve` turns a sketch about an axis in its plane by a positive angle in degrees, all the way
  round for 360 or more; an axis off the plane, or one the sketch lies on both sides of, is refused.
- `revolve_about` puts the sketch on the plane through an axis anywhere, as it is on the XY plane,
  with its x out from the axis towards the part of a start direction across it and its y along the
  axis, then revolves it about the axis. A start along the axis is refused.
- A `Path` is lines and arcs end to end, a helix, a tapered helix, or a spline. A helix or a spline
  joins no other path (`then` is `Unsupported`).
- A helix is right-handed. `Path::helix_placed` takes its radius, its pitch (the rise each turn) and
  its height, and a `Location` that moves it from its standard position: about the z axis, starting
  at `(radius, 0, 0)` and turning anticlockwise about +z as it rises. `Path::helix_about` puts it
  about an `Axis`, starting from the axis's origin towards a direction, which must not be along the
  axis. A radius, pitch or height that is not positive and finite is refused; a negative pitch,
  which would make it left-handed, is `Unsupported`.
- `Path::helix_tapered_placed`, `Path::helix_tapered_about` and `Path::helix_tapered` take a start
  and an end radius in place of the radius, and are otherwise `helix_placed`, `helix_about` and
  `helix`. The distance from the axis changes linearly with the angle, from the start radius at the
  start to the end radius at the end, so the helix lies on a cone (`golf_core::geometry::Spiral`).
  Equal radii give the same path as the helix of that radius; radii that differ at all give a
  tapered one. Both radii must be positive and finite.
- `Path::helix(pitch, height, radius, centre, direction)` is build123d's `Helix`: about the axis
  through the centre, rising along the direction, or falling against it for a negative height. It
  starts where build123d's does. That start has no component along the axis where the direction is
  smallest, y being chosen over x and x over z where they tie. Of the other two axes, along the one
  where the direction is larger the start is minus the direction along the other, and along the
  other it is the direction along the larger; where they tie, the later axis counts as larger.
- `Path::spline` and `SketchCurve::spline` are build123d's `Spline(*points, tangents=...)`, in 3D
  and in a sketch's plane, to rounding; see "Splines" below. `Path::spline_from` takes a
  `SplineBuilder`.
- `sweep` turns the sketch about the path's start so that its plane is across the path there, then
  carries it along the path: along lines and arcs keeping the plane of each arc; along a helix, a
  tapered helix or a spline in a frame that turns as little as it can, as build123d's default does.
  `sweep_with` takes the frame: `FrameMode::Frenet` follows a helix's Frenet frame, as build123d's
  `is_frenet` does; along a spline or a tapered helix it is taken only for a circle, which any frame
  carries alike. Along a helix of either kind or a spline the profile is one circle or a convex
  polygon whose plane passes through the path's start, carried by `golf_ops::sweep_framed`, which
  makes a side that stays in one plane a plane.
- `sweep_translated` moves the sketch along a path of lines, arcs or a spline without turning it,
  from where it is drawn (`golf_ops::sweep_translated`): the volume is the sketch's area times the
  path's rise along its normal. A path that does not keep rising, or keep falling, along the normal
  is `InvalidArgument`; a helix or a tapered helix is `Unsupported`. `sweep_translated_open` makes
  its faces without the sketch at the path's ends (`golf_ops::sweep_translated_open`): sheets, one
  for each loop of each region and one for each open chain, gathered and not fused, so they have no
  volume and their area is the solid's less two of the sketch's. `Chain::sweep_translated_open`
  sweeps a chain the same way.
- `Part::fillet_varying(edges, start_radius, end_radius)` rounds each edge with a radius that
  changes linearly from `start_radius` at the first of the edge's `ends` to `end_radius` at the
  other (`golf_ops::fillet_linear`). Equal radii round the edges as `Part::fillet` does; with
  different radii each edge is a line between two planes whose vertices no other edge given shares,
  and other edges are `Unsupported`.
- `Part::fillet_law(edges, knots, radii)` rounds each edge with a radius that follows a B-spline of
  degree 1 to 3 along it (`golf_ops::fillet_law`): `radii` over the clamped `knots`, the first knot
  at the first of the edge's `ends` and the last at the other, in proportion to length. Malformed
  knots or a control radius that is not positive is `InvalidArgument`. Equal radii round the edges
  as `Part::fillet` does; otherwise each edge is a line between two planes whose vertices no other
  edge given shares. A smooth law makes one face along the edge, exact; a knot where the law's slope
  rises makes a band of the ball there between two faces. Where the slope drops at a knot between
  two linear stretches, their cones or cylinders meet in a crease, a plane curve; a drop where
  either stretch is curved, or whose crease would run past a stretch beside it, is `Unsupported`. A
  law that bends too sharply for its balls, or whose radius would reach zero where the fillet runs
  on to meet an end face, is refused.
- `Part::chamfer_law(edges, knots, distances)` bevels each edge back along each face by a distance
  that follows a B-spline law, taken as `Part::fillet_law` takes its radii
  (`golf_ops::chamfer_law`): one exact ruled face along the edge for each stretch where the law's
  slope does not jump, meeting the next along a line. A varying chamfer's end faces must be square
  to its edge.
- `Part::loft` joins sketches of one region each, in order, matching their outlines at equal shares
  of their lengths (`LoftMatching::Length`) or curve to curve (`LoftMatching::Curves`), which needs
  sketches of as many curves. `Part::loft_with` takes a `LoftPath` too: `Smooth`, `loft`'s, or
  `Ruled`, ruled from each sketch to the next with edges round the sketches between.
- `Part::skin` joins `PathLoop`s, closed loops of paths in space each taken either way along, as
  `loft_with` joins sketches: a section's paths may close several loops, the largest the outer one
  and the rest holes, matched loop to loop, and a section may be one open run, which gives a sheet.
  Capped, each end is a plane where its paths lie in one, and otherwise an exact NURBS surface: the
  ruled surface between two paths, or a Coons patch of one path's quarters, of three paths, or of
  more with the paths between the four sharpest corners as its sides. A cap whose surface may fold
  is unsupported. `Path::nurbs` makes a path of a clamped NURBS curve from its degree, control
  points, weights and knots.
- `Sketch::extrude_open`, `revolve_open`, `sweep_open` and `sweep_open_with`, and `Part::loft_open`,
  take the arguments of the capped forms and refuse what they refuse, but make sheets and no solid:
  the capped solid's faces other than its caps, as `golf_ops`' open builders make them. A region's
  holes give sheets of their own. Regions apart are gathered into one part, not fused. A whole
  revolution, or a sweep along a closed path, gives a region closed sheets, which stay sheets.
- A `Chain` is curves on a plane joined end to end into one open chain, which bounds no area, made
  with `Chain::from_curves` or `Chain::polyline`. Curves that close a loop, make more than one
  chain, or cross or touch away from their joins are refused. `Chain::extrude_open`, `revolve_open`,
  `sweep_open` and `sweep_open_with`, and `Part::loft_open_chains`, sweep chains into one sheet each
  as the open forms sweep a sketch; a chain is never capped. The edges a chain's ends sweep bound
  its sheet, also all the way round, unless the end is on the axis of a revolution.
- `Chain::offset` moves a chain a distance to its left, seen from the side its plane's normal points
  to, or to its right where the distance is negative; `Chain::offset_both` moves it both ways at
  once and refuses a distance that is not positive. It is `golf_sketch::offset_wires` at the join
  distance: `Sides::Left` for `offset` (golf_sketch moves a positive distance to the right) and
  `Sides::Both` for `offset_both`. A stretch of a piece left that a moved curve or corner fill
  (`golf_sketch::raw_offsets`) runs along the other way, within the join distance, bounds nothing
  and is left out. The pieces left join end to start, as `golf_sketch::offset_chains` joins them,
  into the `ChainOffset`'s chains, which run the chain's way, and its loops, a `Sketch` of one loop
  each, whose curves run the chain's way; nothing left is no chains and no loops. A chain or loop so
  joined that touches itself is split at the touch: where two of its curves that do not follow one
  another meet with parallel tangents, or where its two passes through a point they meet at, each
  with two arms out of it, do not cross, to the rounding of the arms' directions. The part between
  its passes through the touch is a loop, and the rest keeps its ends, or is a loop where it is
  closed, the part holding its start first. One that still crosses itself or meets itself along a
  stretch is an `InvalidArgument`. A distance that is not finite is an `InvalidArgument`.
- `trim_offsets` is `golf_sketch::trim_offsets` at the join distance on curves in a plane's
  coordinates, none naming an original, against every curve of the chains given; the parts come back
  as sketch curves that run the way their curves do. Chains on different planes are an
  `InvalidArgument`.
- `Location::grid` and `Location::polar` place locations as build123d's `GridLocations` and
  `PolarLocations` do. `Part::placed_at` copies a part to each, in world coordinates, and
  `Sketch::placed_at` a sketch, in its plane's coordinates.

## Splines

- A `SplineBuilder` makes a `golf_core::nurbs::Spline` through points, in 2D or 3D. It starts cubic,
  with chord-length parameters, knots at the parameters and free ends. Points are added with or
  without parameters: with them for every point or for none.
- Without given parameters, the first point is at zero and each step is one (`Spacing::Uniform`),
  the distance between the points (`ChordLength`) or its square root (`Centripetal`).
- `Knots::AtParameters` puts a knot at each parameter between the first and last, which needs one
  end derivative fewer than the degree: two for a cubic. `Knots::Averaged` places them as
  `Spline::interpolate` does, for any number of end derivatives.
- Each end is `Free`, takes a `Derivative` with respect to the parameters, or is `Estimated`: the
  derivative of the polynomial through the points nearest it, one more than the degree, at their
  parameters.
- Fewer than two points, a point within the join distance of the one before, parameters that do not
  increase, values that are not finite, and settings that do not fix one curve are refused as
  `InvalidArgument`.
- build123d's spline, which `Path::spline` and `SketchCurve::spline` give, has chord-length
  parameters from zero. Without tangents, it is the line through two points, the parabola through
  three, and through four or more the cubic with knots at the parameters whose end derivatives are
  those of the cubics through the first four and the last four points. With tangents, it is that
  cubic for any number of points, with each end derivative along its tangent; a tangent's length is
  ignored. The derivative's length is set so that the sum of the sizes of its components equals that
  sum for the slope, at that end's parameter, of the polynomial through the first three points, or
  the line through two. A tangent of no length is refused.

## Holes and splits

- `hole`, `counter_bore_hole` and `counter_sink_hole` cut a hole at each location, along its -z: as
  deep as asked, or through the whole part. As build123d's do, each is also open above its location
  as far as it goes below. A counterbore widens the hole to a radius for a depth, which may be
  deeper than the hole; a countersink widens it by a cone from a radius at the location, its sides
  an angle apart, down to the cone's tip even past the hole's floor. A bore or sink no wider than
  the hole is refused.
- `exclusive_or(other)` keeps what is inside exactly one of the parts: this part less `other` and
  `other` less this part, each a solid of its own in the one part, not combined where they touch.
- `pieces(other)` returns `Pieces`: a new `part` of this part less `other`, what they share, and
  `other` less this part, each a solid of its own that shares no records with the others
  (`golf_ops::pieces`); `pieces`, each solid's body in that order with whether it lies in this part
  (`in_target`) and in `other` (`in_tool`), empty ones left out; and `shared`, each pair of faces of
  two solids on one surface, facing opposite ways, over the same area. Neither input changes. Where
  `other` holds only sheets, `pieces` are this part's solids cut by them as `split_by` cuts them,
  each with `in_target` only, `shared` the two faces on each part of the sheets inside a solid, and
  `sheets` the parts of `other`'s sheets outside this part, as sheets of `part`; what `split_by`
  refuses is `Unsupported`. Otherwise `sheets` is empty. A sheet, wire or point in this part, a wire
  or point in `other`, and sheets beside solids in `other` are `Unsupported`.
- `cookie_cut(tool, op)` keeps the part's faces that the Boolean `op` (`Combine::Fuse`, `Cut` or
  `Intersect`) with `tool` keeps, cut where `tool`'s faces cross them, without `tool`'s faces, as
  sheets in place of the part's solids (`golf_ops::cookie_cut`), and returns the sheets. No part of
  a face of `tool` is kept, where the Boolean joins it with one of the part's faces too. Where the
  Boolean keeps none of the part's faces, the part is left empty. What the Booleans refuse is
  refused.
- `extrude_entities(faces, edges, vertices, direction, distance)` and
  `revolve_entities(faces, edges, vertices, axis, angle)` return `Pieces` from
  `golf_ops::sweep_entities`: a new `part` of this part with each face swept into a solid, each edge
  into a sheet and each vertex into a wireframe line or arc, beside it; a sweep that stays in a
  plane gives the sheet of the area it covers, a line, or a point. `pieces` lists the solids, each
  face's solid a piece of its own, split against the others' and this part's as `pieces(other)`
  splits two parts, with `in_target` for those inside this part and `in_tool` for those inside a
  face's solid, and `shared` the pairs of their faces on each other. The angle is in degrees,
  anticlockwise looking against the axis. The part does not change. A selection of another part is
  `WrongPart`; the kernel's refusals keep their kinds: faces must be planar and edges lines or arcs,
  and an arc across an axis through its centre, turned more than 180 degrees, is `Unsupported`.
- `split` keeps the part's solids above or below a plane, above being the side its normal points to:
  each solid whole, or none of it, where the plane does not cross it. `Keep::Both` keeps both, each
  side a solid of its own in the one part. It slices by a sheet on the plane, as
  `golf_ops::slice_by_surface` does, and its solids are what intersecting them with a box on that
  side gives. A plane that only touches a solid, or lies along one of its faces, leaves it whole
  there.
- `split_by(tool, keep)` slices the part's solids by `tool`'s sheets, as `golf_ops::slice` does,
  keeping the side `keep` says, above being the side the sheets' faces point to, or both. Sheets
  that stop inside a solid, only touch it or lie along one of its faces, solids or wires in `tool`,
  and a tool that cuts no solid, are `Unsupported`. With `Above` or `Below`, a solid between two
  sheets that face the same way, which is on both sides of the tool, is `Unsupported` as well;
  `Both` needs no sides and takes it. A solid the sheets do not cut, beside ones they do, takes the
  side of the tool face whose surface, extended past the face's edges, is nearest it.
- `split` and `split_by` leave the part's sheets and wires as they are, whatever `keep` says.

## Differences

- `difference_at(location, other, other_location)` and `intersection_at(...)` return independent
  exact Boolean results at the supplied placements. They read their inputs and change neither.
- `diff(other, options)` gives what is in this part and not `other` (`removed`), in `other` and not
  this part (`added`), and in both (`common`), each as its solids, largest first. Each region has a
  closed mesh, anticlockwise about its outside, its volume, centre and box, and `part()`.
  `is_same()` is true where no region is removed or added and none was left out as `ignored`. Diff
  reads both parts and changes neither. `totals()` sums the existing region volumes for `added`,
  `removed` and `common` in mm³; `net` is added minus removed. Empty lists sum to zero.
- `DiffMethod::Exact` takes `cut` both ways and `intersect`. It fails where one fails or panics,
  where a result fails `validate`, where a result's mesh has an issue other than triangles with
  corners on one line, or where the removed and common volumes are not the first part's, or the
  added and common volumes the second's, each within 1e-6 of that part's volume and within the
  combined estimated errors plus rounding. A non-finite error fails this check. Where the common
  volume is about zero and the parts' boxes meet, it also fails where a point of either part's mesh
  is inside the other's mesh by more than its deviation. Its regions' measures are the solids' own,
  and `part()` gives the solid.
- `DiffMethod::Mesh` takes `golf_facets::boolean` of the parts' meshes. A mesh is first repaired
  where it is not closed or has triangles that cross: where they cross and each side is used as many
  times each way, each triangle with the mesh's inside on both sides, at one of a few distances up
  to twice the deviation, that crosses another or joins one that does through such triangles, is
  dropped, as a wall inside the solid; each point of an open edge is joined to its nearest such
  point within the deviation where each is the other's nearest; triangles left with a repeated
  corner, and pairs over the same corners facing both ways, are dropped; and each loop of open edges
  left is filled, split where it passes a point twice, where it is a crack: its fill's area at most
  its perimeter times the deviation. Where sides are then still used more than once each way, as
  where solids touch along a line, each fan of triangles round a point gets a point of its own,
  moved 1e-6 of the box diagonal into its solid. Only these meshes are repaired, not the parts. A
  part with an edge its faces use an odd number of times is not closed, and an invalid argument to
  any method. A part whose mesh leaves out a face that could not be meshed, or is still open, is an
  error.
- The mesh Booleans' `deviation` is the larger of the two meshes' deviations, or the chord for a
  mesh that has none, each at least 1e-6 of its mesh's box diagonal. `removed` and `added` cut the
  other mesh moved outward, each point along its angle-weighted normal by twice `deviation`, or
  further where that moves one of its triangles' planes out less than a quarter of that, as at an
  edge sharper than about 30 degrees, but at most four times that, so faces the parts share leave no
  slivers, and then put the region's points on the moved mesh back: a point on one face's triangles
  to the same place on that face's triangle before it moved, and a point on several faces' onto
  their triangles' planes. Where that turns a region's triangle over or leaves it no volume, each
  point goes to the same place on its triangle before it moved, and where that does too, the region
  keeps the moved points. A region no deeper than `deviation` from the other mesh is left out and
  counted in `ignored`; a difference shallower than twice `deviation` can be missing. A removed or
  added region whose volume is not positive is left out and counted in `ignored`, and so is each
  pair of a removed and an added region whose boxes and centres are within `deviation` of each
  other, whose volumes differ by no more than `deviation` times the area of the box, and whose mesh
  vertices are each within twice `deviation` of the other's triangles: a region cannot be both
  outside and inside the second part, so such a pair comes from a moved mesh that crosses itself at
  a thin wedge both parts have. `common` is the first mesh's common with the same moved mesh, with
  its points put back the same way, so that with `removed` it makes up the first mesh. A closed
  sheet the Boolean leaves where faces lie on each other is not a region; a removed or added one is
  counted in `ignored`. A mesh region's `part()` has a face for each set of faces of the two parts
  that `match_faces` puts together within 0.01, so a face of each part on one surface is one face,
  and `sources()` gives each face with those faces of each part. If face matching fails, each source
  face keeps its own group and `face_matching_fallback` gives the reason.
- `DiffMethod::Auto`, the default, takes the exact Booleans where they pass and otherwise the mesh
  Booleans, with the reason in `fallback`. The chord defaults to a thousandth of the larger part's
  box diagonal, from 0.001 to 0.25.

## Files

- `transfer_change` accepts two committed versions in forward order on one edit stream. Across
  streams it accepts an edit result paired with the exact input version named in its operation
  record.
- `export_step` writes parts as the parts of one STEP file, named by their names or else `part<i>`,
  with their colours; `import_step` reads every placed instance back as a part where it is placed.
  `StepImport.group` preserves the product tree with the same placed parts and nested assembly
  names. Text that is not a STEP file is an `Io` error.
- `import_step` takes the reader's `ReadOptions`: lengths past `max_length` and surface searches
  past `search_limit` leave geometry out with warnings, so that a file with absurd sizes reads
  quickly.
- A written STEP or transfer file has a leaf for each body, sheet and wireframe of each part, and
  each is read back as a part of its own, keeping its kind.
- `import_parasolid_file(path)` returns a `StepImport` of Parasolid (`.x_t`, `.x_b`, `.xmt_txt`,
  `.xmt_bin`), SolidWorks (`.sldprt`, `.sldasm`), Solid Edge (`.par`, `.psm`) or NX (`.prt`) files.
  It reads an assembly's components from its folder and reports omitted faces and components or
  configuration fallback in the warnings. A file it cannot read is an `Io` error. The bindings'
  `import_cad_file` calls it for these formats.
- `import_read` gives the parts and product tree of another reader's assembly as `import_step` gives
  a STEP file's.
- `export_group` writes a `Group` of parts and groups, nested to any depth, as nested assemblies
  named by the groups' names. A part is named by its name, or else `part<i>` by its place among its
  group's members.
- `Group::write_view_transfer` writes a public transfer with part IDs local to the file. Restoring
  the same model in a different process of the same build does not change the transfer bytes.
- `Part::pickle_bytes` and `Group::pickle_bytes` write private, versioned snapshots without
  compression. A snapshot keeps exact geometry, vertex, edge and face IDs, and populated query
  caches. A group snapshot keeps the member order, nested groups, labels and colours. Repeated uses
  of one part snapshot share a part again after restore. The readers reject unknown versions.
- Python assemblies use `AssemblyModel` at the native boundary. Its private snapshot stores each
  part and assembly definition once and records the display roots. Placements reference their target
  by index and carry their local transform, name and colour.
- `Group::fork_part` gives an independently editable copy of the direct part. The copy keeps the
  topology IDs and query caches of the direct part. The index does not count nested groups.
- `import_stl` reads an STL file as a part made of mesh faces, grouping triangles that meet at edges
  turning by less than the angle given.

## Inspection

- `Inspection` places parts at `Location`s, and selects whole parts, entities by ID, points at edge
  and face parameters, free points, axes and planes, and paths: a `Path`'s pieces as curves that are
  no part's edges, measured as edges are. `run` returns the selections' properties, totals, the
  measurements between pairs, witnesses in the part's coordinates and the report's, and diagnostics.
  It does not move or copy a part's geometry. Explicit pairs replace the default pair of a
  two-selection request.
- Inspection angles, and its angular tolerance, are in degrees. Values keep full floating-point
  precision; the precision options set how hard estimates work. General distances, extremes and
  lengths are estimates. A spent work limit gives a partial report; invalid options fail. Inspecting
  curves and surfaces does not make body meshes.
- `trust_solid` states that a part is closed and outward; it is not checked. Without it, a part's
  volume is an unchecked signed boundary integral. The clearance and contact methods are separate
  from inspection.
