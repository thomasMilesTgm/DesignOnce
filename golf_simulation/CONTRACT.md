# golf_simulation contract

- Public lengths use millimetres, angles use degrees, mass uses kilograms, and time uses seconds.
- Gravity defaults to zero. `Settings::gravity_mm_s2` sets it explicitly for load-dependent motion.
- `add_part` meshes a closed CAD part. Fixed fixtures use its surface mesh for physics. Dynamic
  parts use convex decomposition. The supplied location transforms the original CAD coordinates.
  Invalid geometry or inputs return errors.
- Dynamic decomposition can lose small holes or gaps. `add_part_with_shape` also offers a convex
  hull, which fills all concavities. Motion checks describe these collision approximations. Meshing
  tolerance does not bound decomposition error.
- Assembly checks always use the CAD surface meshes, independently of the physics collision
  approximation. They also detect initial solid containment, including parts whose surfaces do not
  intersect.
- Assembly checks sweep the full straight translation against every other part, including the start
  and endpoint. They stop at the first obstruction. Unsupported or inconclusive queries return
  errors. Rotation, joint constraints, insertion forces, friction, and automatic path planning are
  outside this check.
- Dynamic bodies stay awake so slow motors can settle to their targets.
- Motion advances with a configured timestep and a shorter final step when necessary. Reports
  include the initial frame and every completed step, with named part poses and joint positions.
- `MotionReport::append` combines consecutive segments without duplicate boundary samples. Nonempty
  segments must meet at the same time. Python reports provide the same `append` method.
- Motion collisions include overlaps at recorded frames and solver contacts that exert an impulse.
  `allow_contact` exempts a named pair from reports without disabling physical contact response. It
  does not exempt the pair from assembly checks. Motion collision reports do not certify every
  intermediate rotational pose.
- Failed assertions return structured errors with the part or joint name and measured result. Joint
  targets outside their limits return errors before simulation.

Run the workflow tests:

```sh
buck2 test oss//golf_simulation:test-physics
```

The tests cover blocked paths with clear endpoints, assembly order, clearance, hinge targets, a
slider blocked by a stop, explicit contact permissions, and invalid inputs.

## Kinematic robots

- `physics::robot::Robot` assembles parts in a tree by adding each child after its parent. Link and
  joint names are unique. Fixed and mimic joints consume no position input.
- URDF import keeps visual and collision geometry separately. Queries use collision geometry, or
  visuals only when collisions are absent. Display uses visuals, or collisions when visuals are absent.
  Inline and named material colours are retained, including opacity. Root materials are available
  first; inline definitions are shared by later visuals in document order, with existing names
  taking precedence. Undefined material references return the link and material names. Boxes, cylinders and spheres
  become golf primitives at their origins;
  meshes use golf's STL reader. Unsupported or malformed elements return named errors. Mesh
  coordinates and origins use URDF metres, converted to mm; joint angles and angular rates convert
  from radians to degrees. A custom resolver handles URIs.
- Robot geometry must have certified face enclosures. Unsupported geometry returns a named error;
  display tessellation is not used as a certificate. Empty links represent frames without geometry.
- Mimic positions equal multiplier times target position plus offset, including chains and targets
  later in the link order. Missing targets, cycles and non-finite parameters return named errors.
  Positions outside either joint's limits return errors; continuous joints accept any finite angle.
  Mimic speed bounds propagate the absolute multiplier times the target's speed, without reducing
  that bound to the mimic's declared velocity limit.
- `RobotState::update` composes parent, joint origin, then joint motion. Updates and queries do not
  allocate, including failures. Query errors carry robot/link indices and static reasons. Callers
  resolve link or joint names outside the real-time loop. Invalid positions or overflow invalidate
  the state until a successful update. The immutable model outlives every state and cannot change
  underneath it.
- `Robot::speed_bounds` bounds every point of each link in mm/s across all allowed poses, including
  prismatic travel. Each revolute contribution is angular rate times a bound on distance to its
  axis. Ancestor distances use the triangle inequality along the chain; base rotation adds the full
  reach from the base. Translation and joint contributions add by the velocity triangle inequality.
  The link's own joint uses its geometry's radial extent, not capsule extent.
- Clearance returns a lower bound on Euclidean separation between the unions of link geometry, each
  grown by its supplied nonnegative distance in mm. Internal fitted capsules contain every enclosed
  point: distance to a segment is convex, so enclosing vertices suffice. Their distance minus radii
  and growth is a lower bound; a nonpositive result is inconclusive, not penetration. The returned
  indices identify the pair determining the bound, not necessarily the nearest CAD surfaces. Tests
  compare random placed parts against `golf::clearance` via `Part::distance_to`.
- `RobotState::displacement_bounds` returns upper bounds on every point's rigid displacement between
  two states of the same model. The norm of an affine displacement is convex, so its maximum on a
  polytope occurs at a vertex. STL hull vertices therefore give the exact maximum apart from outward
  rounding; curved geometry uses enclosing vertices and can be looser. A bound at most d certifies
  containment in the earlier geometry grown by d. Failure of that sufficient condition does not
  prove escape. No sampling or claim about the intervening motion is involved.

Robot mimic import rejects raw or converted multiplier magnitudes above 1,000,000. Accepted mimic
relationships carry conversion and evaluation uncertainty into limits, clearance and displacement; a
pose is rejected if its uncertainty interval cannot certify its limits. Revolute placement reduces
degrees modulo 360 before radians conversion and preserves unwrapped positions for mimics and
limits. Mesh motion geometry includes only vertices referenced by triangles.

`RobotState::enclosures` exposes clearance capsules in world coordinates without allocating.
It omits empty links, preserves link order and refuses invalid states. Growth and query-specific
arithmetic allowances are not included.

`Robot::speed_bounds_with(base, rates)` accepts enforced independent joint rate limits in
state-position order, in degrees/s or mm/s. Rates must be finite and nonnegative, with one entry
per independent joint; invalid inputs return named errors. Mimic joints follow their targets.
`speed_bounds` uses the imported joint limits. Both methods round bounds outward, including
positive subnormal rates. Callers must enforce the rates used to construct their bounds.

- Display packaging creates one named part per link, retaining overlapping bodies and sheets
  without a Boolean union. Empty links retain an empty named part.
- Assembly transfer export retains link names and the kinematic hierarchy, with one part occurrence
  per link. Part indices follow link order. The pose has zero independent joint positions and mimic
  offsets; invalid zero positions return an error. Chord and angle tolerances are caller parameters,
  in millimetres and degrees. Visual and collision assemblies are independently selectable.
- `OwnedRobotState` does not borrow `Robot`. Successful updates give exactly the same placements
  as `RobotState`, and packed column-major `[f64; 16]` world matrices in link order, in millimetres.
  Updates and accessors allocate nothing, including failures. A different robot link count is
  rejected. Both placement accessors reject a failed state until a successful update.
- The physics crate builds for `wasm32-unknown-unknown`. In-memory URDF import and owned placement
  updates run without filesystem access; the caller supplies mesh bytes through its resolver.
