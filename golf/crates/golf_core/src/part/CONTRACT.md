# golf_core::part contract

The tests in `golf_core/tests/` whose names start with `part_` check this contract.

## Checked operations

- `Part` stores immutable records. `Operation` retains the original accepted part and edits one
  private working store. Only successful `commit` returns an accepted replacement.
- `Batch` commands modify detached drafts. `materialize` installs vertices and geometry, then edges,
  faces and shells, rebuilding each affected record once. Curves on surfaces are installed after
  their supporting surfaces. Unchanged records keep their keys and allocations.
- Geometry registration reuses the same surface/curve `Arc`, or the same pcurve `Arc` on the same
  support and supplied depth. Equal geometry in separate allocations stays distinct. Pending
  removals and replacements cannot cause registration to return a discarded geometry record.
- References belong to one batch. The materialization result resolves surviving references and gives
  replacement/removal mappings for every record kind. The operation composes those mappings across
  its batches.
- Invalid commands poison the operation, including when their errors are ignored. Dropping a batch
  with submitted commands aborts it. An empty batch can be dropped or materialized harmlessly.
- Queries borrow the materialized working part; another batch can begin when those borrows end. Each
  materialized change consumes a part version, including changes in an edit that later fails.
- `Part::face`, `edge`, `shell` and `vertex_query` give `geometry` queries that borrow the part.
  Query identities require the exact part version, including metadata-only edits.
- Surface replacement requires explicitly replacing or removing every curve it supports in the same
  batch. A surface curve's free representation is recomputed for its installed support.
- An edit requires an owned or mutably borrowed part. A callback leaves commit to its caller. Moving
  the operation out of its callback and leaving a replacement revokes its candidates. `snapshot()`
  keeps the same key and makes a read-only part. `fork()` gives the part a new stream and records
  the source key in `origin()`. A fork of a candidate can publish a result or act as an independent
  source only after the originating operation commits. Aborting that operation revokes the candidate
  and its forks. `detach()` is a fork on a stream of its own: every record keeps its key, and it
  stays readable after the operation it came from aborts.
- Commands check supplied placements, ranges and loops immediately. Materialization resolves each
  resulting child against the installed tables. After changing a dependency, call
  `operation.part()?.validate_structure()` to check the resulting edge ranges and loop joins before
  committing. A low-level commit checks complete ownership before publishing.
- `validate` gives the issues of the records, checking each owner by its kind. Every body is closed:
  each edge of a body is used exactly twice (`Unpaired`), each of its shells is closed (`OpenBody`,
  reported where nothing else is wrong) and faces out of it, as `shell_faces_out` finds from that
  shell's faces alone. A sheet is one face shell with at least one face (`SheetShell`), its faces
  joined through edges or vertices they share (`DisconnectedSheet`, and `joined_faces` gives the
  sets of faces that join), each edge used at most twice and the two uses running opposite ways; it
  may be open or closed. A wireframe holds a wire or point shell (`WireframeShell`). An edge of a
  sheet or wireframe may be used fewer than twice.
- No edge of a valid part has more than two uses, and there is no record of an edge or face that two
  solids share. Solids that touch along an edge or at a point are separate shells or owners, each
  with its own edges and vertices there.
- `validate_structure`, `validate_geometry` and `validate_closure` inspect graph/binding/index
  consistency, endpoint agreement and closed edge use independently. `validate` keeps the combined
  checks. Structural inspection reads existing cache bindings without populating geometric caches.
- `vertex_edges`, `edge_faces` and `face_shells` give unique parents in key order. Materialization
  maintains these indexes and geometry registration. Snapshots and forks share the tables until an
  install needs to change them. An exclusive `Part::edit` updates them in place.
- `add_source` records additional origins independently of revision mappings. Reports trace final
  outputs to original input/operand identities through batches, preserving split and merge origins.
  Removed intermediate outputs do not appear as final records. Reporting computes no geometry.
- An `Entity::Mark(face, place)` is a valid source while the part has the face and the face has a
  mark at `place`. It follows its face through revisions; no edit removes or replaces it.
- An explicit face colour change includes the surviving face in `command_targets()`, even when
  another command in the batch replaces that face.
- Sources retain identity/validity without retaining their part store. A source from another
  operation must be committed. `Part::edit_with_report` installs the accepted part and returns its
  report. For a standalone operation, `commit_report` returns the owned part and its report.
- Tolerance events retain command order and qualified historical targets independently of final
  provenance. Raise-only helpers keep maximum marks and record their reasons; they never lower a
  tolerance. Explicit field replacements have no modelling reason. Drafts discarded before they
  acquire an installed key contribute no event.
- `step` guards shared-session helpers: errors and unwinding fail the outer operation even when
  caught. `remove_unused` uses that boundary and one explicit removal batch. It removes unused
  edges/vertices and their unused curves/surfaces, keeps every face/shell and retains live curve
  supports. Pruning is never an automatic materialization policy.

See [Writing checked operations](editing.md) for the batch/query cycle and failure behavior.

## Records and keys

- A `Part` holds vertices, edges, faces and shells, and the curves and surfaces they use, in
  `golf_slotmap` tables. Building a part the same way gives the same keys. Keys follow the order the
  records were made in as long as nothing is removed: the slot of a removed record is used again by
  the next record made, under a new key.
- A record key identifies its inputs and descendants within one valid stream lineage. An explicit
  fork creates a new part slot; edits version that slot. Retained snapshots stay readable. Raw
  record keys from unrelated streams are not interchangeable.
- Every vertex, edge and face stores its own tolerance in millimetres. A record's slotmap key
  contains its version; materialization changes the key when the record or any dependency changes.
- Each coedge's distances from its face (the `geometry` module's
  [precision.md](../geometry/precision.md)) are made with the face's domain and read with
  `part.face(f)?.precision()`, one row for each loop.
- An edge is a stored curve (`Arc<StoredCurve>`) with a placement, and an increasing range of it,
  from its first vertex at the range's start to its second at the end. `Edge::length` is its length,
  integrated along the range.
- A face is a placed surface, whether its normal is the surface's, and loops of coedges, each with
  the pcurve construction gave, where it gave one. `Face::normal` gives the face's outward unit
  normal at surface parameters, in the part frame; `None` where the surface has no normal.
- A lone closed shell can have an orientation that cannot be measured. `validate_with_warnings()`
  identifies that shell. It also identifies shell pairs whose boundary separation is undecided. A
  measured inward bounding shell is invalid.
- Three records own shells, each with its own table and key type: a `Body` owns a bounding shell and
  its ordered void shells, a `Sheet` (`SheetKey`) owns one face shell, and a `Wireframe`
  (`WireframeKey`) owns one wire or point shell. `Owner` names any of the three. Each owned shell
  belongs to one owner. `bodies`, `sheets`, `wireframes` and `owners` list them in key order, bodies
  first in `owners`. `shell_owner`, `shell_body`, `shell_sheet` and `shell_wireframe` read the
  shell-to-owner index.
- A shell revision revises its owner under a new key that keeps the owner's first key, and updates
  the shell-to-owner index. So does a new placement or colour. Snapshots and forks keep the previous
  owner and index. A checked rigid placement maps an owner's local coordinates into the part frame.
- `successors_since(before)` follows each owner of `before` through committed revisions to its
  current keys. A successor can be of another kind than the owner it replaces.
- `Operation::with_owners` and `Part::fork_owners` take any bodies, sheets and wireframes, as
  `with_bodies` and `fork_bodies` take bodies.
- In `Operation::with_bodies`, replacing a shared curve or surface copies it for the selected uses.
  Other bodies, and every sheet and wireframe, keep their original support, even when the edit
  removes all selected uses. A support used only by the selection follows the usual replacement
  rules.
- A wire shell holds one connected set of distinct edges. A point shell holds one vertex. Cleanup
  retains their records, and their bounds contribute to the part box.
- A published face belongs to one shell, and a published shell belongs to one body, sheet or
  wireframe.
- An edit can stage loose records and empty shells between batches. Before publication, assign each
  record to a body, sheet or wireframe and remove each empty shell and owner. Snapshot and fork
  check ownership. A reserved frame finishes as a body, sheet or wireframe (`finish_body`,
  `finish_sheet`, `finish_wireframe`) at the frame's placement.
- Building refuses an edge whose range leaves its curve, or is longer than one period of a periodic
  curve, a loop with no coedges or whose coedges do not join, and a tolerance that is not a finite
  length of zero or more.
- `vertex_edges(v)`, `edge_faces(e)` and `face_shells(f)` read maintained indexes. Unknown keys
  return an error. The returned `BTreeSet` borrows the unique, sorted keys from the part; it is
  empty for a record with no neighbours. Each relation stores both directions. Replacing a parent
  key moves its child set and updates the inverse memberships. Face boundary order and repeated
  coedge uses come from the loops.
- `Part::records` lists, by entity, the records of the approximations and repairs behind the derived
  values already computed: each face's pcurve fits and the seams its domain leaves out. Leaf
  geometry types carry records without keys; the part names the entity.
- A face may hold marks (`geometry::Mark`): curves on it that bound nothing, in no loop, so nothing
  that reads loops, edges or vertices sees them. `face_marks(face)` lists a face's marks, `marks()`
  every marked face in key order, and `Batch::set_face_marks` replaces a face's marks. A face's
  marks follow it through revisions that keep its surface and its placement, or move it rigidly; a
  revision that changes either drops them, unless the batch sets them. Mirroring maps them onto the
  mirrored surface's parameters. Snapshots, forks and scoped edits keep them.
- `validate_marks()` lists marks held for a face the part does not have (`MarkFace`), marks that
  leave their face's domain or meet its loops other than at their ends (`MarkOutside`), run along
  one of its edges (`MarkAlong`), or meet another mark of the face other than at their ends
  (`MarksCross`). `validate` does not check marks. `mark_meets` gives where a mark meets its face's
  edges and other marks, `at_mark_end` whether a point of it is at one of its ends, and
  `locate_on_face` where a point of it lies against the face's domain.
- `Operation::record_dropped_marks` records marks of a source face an operation left out; the report
  lists them in `dropped_marks`.
- `Face::point_inside` gives a point inside a face, with its parameters, stepped in from its loops
  along one line across them; `None` for a mesh face or a face with no loops.
- `validate()` lists the disagreements it finds between the records:
  - an edge, face or shell that refers to a vertex, curve, edge, surface or face the part does not
    have, or that holds another record than the part has under that key;
  - a curve on a surface the part does not have (`NoSupportingSurface` and `CurveSupport` both), or
    on another record than the part has under that key (`CurveSupport`);
  - an edge's range that does not increase or leaves its curve, a vertex further from its edge's end
    than their tolerances allow, and a loop that does not join;
  - an edge used more than twice, or twice the same way along it, and an edge of a body used other
    than twice;
  - a sheet whose shell is not a face shell or whose faces do not all join, and a wireframe whose
    shell is not a wire or point shell;
  - the index of faces by edge, of shells by face or of edges by vertex, where it disagrees with the
    records;
  - a face's kept edges or domain records that name records the face does not use, or that the part
    holds differently.

## Construction and edits

- Every model change uses `Operation` and `Batch`. No mutable table, mutable stored record, separate
  publication call or unchecked part constructor is exposed.
- `Batch::add_surface`, `add_free_curve` and `add_surface_curve_at_depth` register immutable
  geometry; `add_placed_curve`, `add_placed_edge` and `add_placed_face` register their geometry and
  placements. Additions and replacements return typed batch references, resolved only after
  materialization.
- Curves and surfaces no record uses remain until an explicit pruning operation removes them.
- `Operation::raise_polyline_gaps` explicitly raises polyline edge tolerances to their gaps from a
  face: exact corner distances for planes, corner and midpoint samples for other surfaces. A point
  that cannot project rejects the operation. Structural construction does not invoke this repair.
- `Operation::split_edge` preserves its curve and maximum marks, inserts an on-curve vertex and
  rewrites both loop directions. `split_face` preserves metadata and adds the new face to every
  shell containing the input face.
- `merge_faces` requires shared edges, the same placed surface and sense, and keeps the first face's
  colour and the larger tolerance. `join_edges` requires exactly two edges at the joint and matching
  parent faces; its callback supplies each resulting coedge's pcurve.
- Tolerance setters validate finite, nonnegative lengths. Raise helpers only increase tolerances and
  preserve maximum marks. Face and edge placements must be finite and rigid.
- Removing a referenced record requires explicitly updating or removing its dependents in that
  batch. A published shell may have a free sheet boundary.
- `Part::edit` returns the closure value and the revision map. To move or reflect the part, call
  `move_by` or `mirror_by` on the operation. Moves and `express_in_frame` place every body, sheet
  and wireframe. A fork can be edited independently.
- Rigid moves compose placements and replace affected records, transferring completed
  parameter-space domains and plans. Numerical domain IDs resolve through `bound_domain` to the
  current records.
- Mirroring reflects geometry and pcurves, reverses loop directions to preserve outward faces and
  conservatively discards derived values. Unsupported geometry fails the complete operation.
- `ChangeMap::then` composes exactly consecutive version mappings. `convert` checks the full input
  part identity; aborted or unrelated mappings are errors. Operation reports include the complete
  revision map and source identities qualified by part slot and version.

## Views

- `edge`, `face`, `shell` and `vertex_query` give `geometry` queries that borrow the part. A
  `Handle` (`vertex_handle`, `edge_handle`, `face_handle`, `surface_handle`, or a query's
  `handle()`) keeps a record after the part is dropped. `vertices`, `edges`, `faces` and `shells`
  give the records in the tables, in key order.

- `owner_members(owner)` and `shell_members(shells)` give `Members`: the shells and their vertices,
  edges and faces, each once, in key order. A face shell gives its faces, their coedges' edges and
  those edges' ends; a wire its edges and their ends; a point its vertex. `supports(&members)` gives
  `Supports`: each edge's curve, that curve's supporting surface where it has one, and each face's
  surface.

- `Part::view` gives a `PartView`, which reads the part's records, cache and identity.
  `PlacedPart::in_frame` reads a part in another frame: where the frame or a body placement is not
  the identity, it copies the vertices, edges, faces and shells with the placements composed into
  them, and its view reads those copies with identity body placements, no part identity
  (`PartView::key` is `None`) and no part cache. Curves, surfaces, adjacency and colours are the
  source part's. Otherwise its view is the part's own.

- A read of a part (a record, adjacency, an owner, a handle or a query) returns
  `geometry::AccessError`. An edit returns `OperationError`: it reports a failed read as
  `OperationError::Access`, and an aborted context as `OperationError::Context`.

- A record key read at one version names the same record in later versions of the same stream while
  the record is unchanged; a changed or removed record's key is `Missing`. Compare `key().index()`
  to know whether two versions are of one stream. Changed records require an explicit revision map;
  forks require checked rebinding. Plain identities require the exact part version.

- Borrowed queries can read a materialized candidate. `Operation::snapshot` retains that version for
  reading and shares its records and cache. The snapshot keeps the operation's validity.

- `shell` borrows the verified shell and its cache from the read session. Its `bounds` uses the face
  entries. Its `face_tree_local`, `walls_local` and `parametric_walls_local` use the shell's tree
  kept in the part's cache. `shell_record` returns raw inputs for topology reads. Shell trees
  transfer only when ordered face bounds inputs are unchanged. Body metadata changes can reuse them.
  `release_shell_trees` removes the selected owner's trees without invalidating retained results.
  Snapshots and forks share completed trees. Releasing trees separates the cache of the caller. A
  tree depends on face order, surface allocations and placements, boundary incidence, loop
  directions and pcurves, edge geometry and ranges, and face, edge and endpoint tolerances. It has
  no request quality. Movement invalidates placed boxes. A colour edit keeps the same boxes.

- `face_walls_local` gives the walls of every face, in their bodies' frames: through each shell's
  kept tree where every face is in one shell, else through one tree of all the faces' boxes.
  `shell_walls_local` gives the walls of the selected shells through their kept trees. Both check
  the read session and return its `AccessError`.

- `edge` borrows its record and cache owner for the lifetime of the read session. Its bounds use
  that owner, as does `edge_plans`, the edge's kept mesh plans. Use `edge_record(key)` to borrow the
  stored curve, range or endpoints. A raw record computes bounds explicitly with
  `Edge::bounds_uncached_local`. Changing only endpoint metadata, tolerances or maximum marks
  preserves bounds when the placed curve and its range are unchanged. Changed curve inputs
  recompute. Edge-point release preserves bounds. A completed parameter plan or an explicit record
  handle can outlive the session.

## Derived levels

A part's data is in levels. Level 0 is stored by building. Level 2 is made when a batch installs a
face and kept with the part's derived tables. The levels above it are made from the ones below when
first needed. The code names the levels by number.

| Level | What                                                                       | Kept on             |
| ----- | -------------------------------------------------------------------------- | ------------------- |
| 0     | Vertices, edges with their curves, faces as a surface and loops of coedges | the part            |
| 1     | Projection indices and derivative bounds                                   | the geometry        |
| 2     | A face's domain: a pcurve for each coedge, closed inside one period        | the derived tables  |
| 3a    | An edge's mesh points, kept as parameters along its curve                  | the cache owner     |
| 3b    | A face's own mesh, with any extra points it put on its edges               | the cache owner     |
| 3c    | An owner's mesh: its face meshes joined, their extra points shared         | made when asked for |

- Each batch makes level 2 for every face it installs before `materialize` returns: the face's
  domain with its report, the domain's bindings to the face's edges and vertices, and each coedge's
  precision values. A face whose domain cannot be made keeps the error, which every read of the
  domain returns; the batch does not fail. The faces are computed in parallel when there is enough
  estimated work. A replaced face keeps these values where nothing it depends on changed, rebinds
  them after a rigid motion or where its bounds did not change, and otherwise computes them again. A
  stored error is computed again whenever the face is replaced. The derived tables hold exactly one
  entry for each live face.
- `Part::edit` carries the warm cache and derived tables through each batch and installs the
  successor on success. A failed or unwound edit keeps the accepted records and leaves both empty.
  The first read that needs the derived tables rebuilds them in full from those records, level 2
  included. Structural validation reports a missing dependency if the rebuild fails. A refusal to
  start an edit keeps the receiver warm.
- Snapshots and forks share the cache for the same records. Either holder can fill an entry. The
  first install or release on a shared cache copies the completed cells and shares their payloads. A
  cell still computing in the source starts empty in the copy.
- The first computing read or materialized edit prepares the entries of a cold cache. `records()`
  and `holds()` can inspect a cold cache without preparing entries.
- Rigid movement transfers domains, leaves and edge plans and binds them to the moved records;
  world-space bounds, measures and face meshes are made again. Curves retain their intrinsic
  hierarchies. Mirroring makes domains again and discards plans and meshes.
- `part.face(f)?.area()` uses the part's cache. `part.face_record(f)?` reads the stored inputs, and
  `record.uncached()` creates an independent query.
- `part.face(f)?.domain()` gives the face's domain, made from known pcurves, pcurves of edges built
  on the face's own surface, and fitting otherwise. A face fits each edge once, over its whole
  curve; a seam's two uses share the fit. It gives each edge's vertices' points, so its pcurves meet
  at their covertices where moving them there is within the tolerance (the `geometry` module's
  contract). Each fit targets 10% of the larger edge or face tolerance, at least `1e-9 mm`, raised
  along the edge to its measured gap from the face up to that tolerance, and may stop within that
  input uncertainty when refinement is unproductive. Closing loops uses the face, edge and vertex
  tolerances together. `leaves()` (`geometry::face_leaves`), `bounds()`, `measure()`, `area()`,
  `centre()` and `tight_bounds()` come from it, each made the first time it is asked for and kept in
  the cache owner, also through a replacement that carries the face's domain without moving it; a
  move drops all but the leaves, which are in the domain's parameters, and a replacement that makes
  the domain again drops them all. `measure_to(agree)` integrates to the agreement given, and
  `measure()`, `area()` and `centre()` to `geometry::MEASURE_AGREEMENT`. The tightest measure made
  is kept, and given for any agreement it meets. `Part::bounds()` caches the box round its faces'
  `bounds()`, or `None` where none has one. It returns `AccessError::Context(Aborted)` for an
  aborted context, and the read's `AccessError` where a face or shell cannot be read. `holds_bounds`
  only inspects the selected cache; `release_bounds` clears it for all users of that owner. A face's
  distinct edges are kept until its loops change.
- A face also gives, from its domain each time it is asked: `extent_along(direction)`
  (`geometry::extent_along`, or a mesh face's triangles' corners), `angular_range()`
  (`geometry::angular_range`) and `curvature()` against the face's outward normal at its tolerance
  (`geometry::curvature`); a mesh face has neither of the last two.
- `domain_failures(faces)` gives the faces whose domains could not be made, with why, and
  `records()` the approximations and repairs behind each face's domain.
- `mass_properties_to(agree)` measures every face to `agree`, and `mass_properties()` to
  `geometry::MEASURE_AGREEMENT`. They sum each body's faces about its own box centre, including
  cavity shells. Faces outside every body add no volume. The volume error includes quadrature,
  placement rounding, and the larger of two closure estimates. One uses residual oriented area. The
  other sums absolute flux estimates for trim-to-edge strips. Each strip uses sampled offsets or,
  for unmeasured coedges including mesh coedges, the edge tolerance. Sampling can miss gaps between
  samples and changes made during trim closure. The convergence flag describes the face integrals.
  They give no centre where the volume is zero, as for a part with no faces.
- `face_meshes` and `edge_plans` give a face's or an edge's `MeshEntry` in the part's cache, which
  keeps two completed results of the mesher (`mesh::KeptFaceMesh`, `mesh::EdgePlan`) as a `Kept<T>`:
  `base`, made at the owner's base tolerance, and `refined`, made at any other tolerance, which a
  later one replaces. `kept` and `find` read them; only the mesher writes them, one of the two at a
  time, so a writer never replaces the other. An entry of an ended edit refuses reads and writes
  with `Context(Aborted)`. Completed results are owned Arcs: retaining one does not retain its part
  or record.
- `snapshot_caches(events)` saves the part's cached values with both kept results of every edge and
  face, and `restore_snapshot_caches(snapshot, events)` installs them on a part rebuilt from the
  same records, so that the mesher reuses them as before.
- `release(level, faces)` drops the meshes of `faces` (`Level::FaceMesh`) or the parameter plans of
  their edges (`Level::EdgePoints`). It changes no model versions, keys or record allocations.
  Release requires exclusive access to the session. Drop the borrowed query before releasing its
  entry. A returned tree or mesh Arc remains usable after release. `holds(level, face)` inspects the
  selected session. For `Level::EdgePoints` it checks every boundary edge's parameter plan.

A query reads its part's key and edit validity through its `PartView`. A fork can share the same
cache under a different key. Aborting an edit revokes its readers, including readers of a warm
cache.

## Assemblies

- `store_part` stores a committed part version once. `place_body` places one of its bodies, sheets
  or wireframes (`PlacedBody::owner`) under a node. Each leaf has its own name, colour and
  placement. A stored owner can have zero or more leaves.
- `body_instances()` lists leaves in depth-first order with their world placements.
- `replace_part` advances all leaves of a source version. `replace_part_for` advances the selected
  leaves. Both check every selected owner against the revision map before changing the assembly.
- Use `retarget_leaf` for a split. One replacement keeps the leaf id. Several replacements get new
  ids. `split_replacements` returns the replacement ids. `make_unique` forks the selected leaf's
  part version.
- `remove_leaf` removes a placement and records its key with an empty replacement list. Later
  placements always receive a fresh key.
- `instance_face_colour` checks the face, leaf, owner and part colours in that order. If all are
  absent, it uses the nearest ancestor colour. Colours use sRGB and optional opacity.

## Mesh faces

- A face on a `Surface::Mesh` is a mesh face: its domain is `FaceDomain::Facets`, its loops' points
  matched to its triangles' points, with the point each coedge starts at and that start's vertex,
  and its area, centre, box and share of a part's volume are summed over its triangles. Each
  triangle keeps its input face id when the mesh supplies one.
- A loop's point is matched only to a point on the triangles' open sides, within ten times the
  larger of the face's tolerance and the base tolerance: the nearest one that a nearer pair has not
  taken, so a point exactly there is always taken, and two loop points near two patch points take
  one each. A loop point whose near points were all taken takes its nearest. The order of the
  patch's points decides only between two equal points. A loop point with none near is the error
  `OffMesh`.
- `from_facets(facets, angle)` makes a part made of mesh faces: one per shell for each face id, or,
  without ids, for each set of triangles joined across edges that turn by less than `angle`. The
  boundaries between faces are polyline edges from vertex to vertex where they branch, or round on
  themselves from one vertex. No fitting is done. A group with no boundary, such as a smooth closed
  mesh, is one closed face with no loops. An edge of the mesh used more than once the same way, as
  where more than two triangles share it, is an error. Each group's triangles and each shell are
  found once, with no search over all of them. Triangles in a shell connect through shared edges.
  Each open shell is a sheet. A closed shell with negative signed volume is a void.

- `from_facet_surface` preserves all supplied triangles in one mesh face owned by a sheet,
  including duplicate triangles and nonmanifold junctions. It does not infer a solid or join
  triangle edges into B-rep topology. Coordinates, indices, and winding are retained.
