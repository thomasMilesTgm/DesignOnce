# golf_clearance contract

- `MeshedFaces` is a part, or some of its faces, with a mesh of it: points, triangles and the face
  of each, and how far the mesh may be from the faces, or else a hundredth of the diagonal of the
  box of its points. `MeshedFaces::of_part` meshes the part at a hundredth of the diagonal of its
  faces' box, and no finer than a thousandth of a millimetre, with normals turning at most 15
  degrees across a triangle. A face without triangles is left out. `moved` places the part and its
  mesh by an isometry, keeping its faces' keys.
- `distance` finds the nearest triangles of two, and, for each pair of faces whose triangles are
  near enough to hold the nearest points, a local minimum of the faces' distance near them, settling
  where faces touch at a tangent too; it gives the least. A projection that fails is an error. Of
  pairs as near as each other, it names the faces whose normals lie most along the line between the
  points. Mesh sheets retain their finite triangle extents during refinement.
- `contacts` gives the state of two parts, their nearest points, what they enclose together, each
  pair of their faces within a distance of each other on their faces or whose shapes overlap, and a
  `Warning` for each pair of faces measured on the meshes, left out, or whose nearest points did not
  settle. `contacts_within` gives `None` where the parts are apart by more than that distance. A
  distance below zero or not finite is `ClearanceError::Invalid`.
- Nearest points have settled where moving either across its face, where it is not on the face's
  boundary, could bring them nearer by no more than the faces' touching distance, as far as the line
  between them leans from the face's normal there allows.
- Faces touch within the larger of their tolerances and a millionth of a millimetre. Two parts
  overlap where their intersection encloses volume and its box, where it has one, is thicker than
  that; where a piece of one is inside the other with no faces crossing; where a pair of faces lies
  across each other with a gap below it, even where the intersection failed; or where faces cross
  and the intersection failed or was not found. The intersection, a `golf_ops` Boolean, is found
  where the meshes cross or faces cross, and only where both parts are whole; where it encloses
  nothing, faces found to cross are `Other`. Where it fails, the meshes' intersection, by a Boolean
  of the meshes (`MeshedFaces::estimate_overlap`), gives an `Estimate`: its volume, its box, and its
  uncertainty, each intersection triangle's area times its source face's mesh deviation, zero for
  flat faces and mesh faces. Unknown sources use the larger mesh deviation. The estimate first uses
  a chord of 3e-5 of the larger part box diagonal, clamped to 0.001–0.05 mm, then the supplied
  meshes where that fails. The parts overlap where the volume is more than the uncertainty and the
  box is thicker than the touching distance. Parts are `Unclear` where the intersection fails and
  the estimate does not show an overlap, or where their nearest points did not settle, and otherwise
  touch or are apart.
- Faces lie across each other where nearest points, settled from points near both, are inside both
  faces, further than their tolerances from their boundaries, and as far apart as the faces' gap or
  distance. The points tried are, for pairs of triangles near each other, the middle of the part of
  one that the other covers, seen along its normal, or else its middle. Faces that do not lie across
  each other are `Edge`: they meet or come nearest only at a boundary of one.
- Faces that lie across each other are `Coaxial` cylinders, with a radial gap where one faces out
  and the other in; `Facing` flat faces in parallel planes, with the gap along the first's normal; a
  `CylinderAlongPlane` facing out with its axis parallel to a flat face; `Crossing`, meeting where
  their normals differ by more than a thousandth of a radian; or `Other`. A gap below zero is an
  overlap. Faces of each part that bound the parts' intersection, and are not near each other, are
  listed where their shapes give a gap below zero: how deep one face lies inside the other part.
- An intersection that encloses volume, and an `Estimate`, give its `pieces`, in the order of their
  boxes' lowest corners. Those of the intersection are its solids that enclose some volume and whose
  boxes are thicker than a millionth of a millimetre, each with its volume, its area, its box and a
  point on its boundary; where it cannot be split, the whole of it is one piece. Those of an
  estimate are the solids of the meshes' intersection that each enclose more than their uncertainty,
  computed from their source triangles, with a point on one of their triangles. `common_pieces`
  gives the pieces of the intersection of two parts on its own.
