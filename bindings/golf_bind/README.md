# golf_bind

The classes and functions of golf's Python binding (`golf_py`) and JavaScript binding (`golf_js`),
each described once, in Rust, against golf's own API (`golf::modelling_api`). `golf_bind_macro`
writes both bindings from the descriptions:

- with the feature `python`, the module `golf_bind::py`, which `golf_py` registers as a Python
  module;
- with the feature `js`, the module `golf_bind::js`, which `golf_js` exports through wasm-bindgen;
- with neither, `golf_bind::py_stub()`, the text of `golf_py.pyi`.

The Python and JavaScript wrappers of a class `X` are separate types, `PyX` and `JsX`, so a build
with both features on compiles too, as `cargo build --workspace` builds it.

| File                         | What                                                                                                           |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `src/placement.rs`           | `Location`, `Axis`, `Plane`, `Align`                                                                           |
| `src/sketch.rs`              | `SketchCurve`, `Sketch`                                                                                        |
| `src/path.rs`                | `Path`, `PathSplineBuilder`, `EndCondition`, `Spacing`, `Knots`                                                |
| `src/robot.rs`              | URDF robots, link/joint metadata, assembly transfers and reusable poses |
| `src/part.rs`                | `Part`, `Keep`, `Tolerance`                                                                                    |
| `src/topology.rs`            | `Body`, `Sheet`, `Wireframe`, `Face`, `Edge`, `Vertex`, `Filter`, `SortBy`, the kinds and the three selections |
| `src/results.rs`             | `BoundingBox`, `Distance`, `Issue`, `Record`, `RecordSource`, `Mesh`, `StepImport`                             |
| `src/features.rs`            | Holes, walls and steps for scripts and section views                                                           |
| `src/features_extra.rs`      | Threads, pockets and preparation diagnostics                                                                   |
| `src/files.rs`               | Shared STL functions and the JavaScript Group and STEP interface                                               |
| `src/__py/assembly.rs`       | Python assemblies, placements, STEP and transfer I/O                                                           |
| `src/__py.rs`, `src/__js.rs` | What the generated wrappers call: errors, points, colours, ids, list traits                                    |

Python placements retain their target definitions. File-ID lookups follow the current placement
indices. Removing an imported part and placing it elsewhere preserves its file IDs. A new part or
fork has no IDs in that file. Individual placed-part records can be pickled with their part.

Editable assemblies can grow incrementally. Saving, exporting and walking placed occurrences support
up to 256 nested assembly definitions and 1,000,000 expanded nodes and parts. Use
`iter_unique_parts()` to inspect each definition once without expanding the placements.

Python's `import_cad_file(path)` reads Parasolid (`.x_t`, `.x_b`, `.xmt_txt`, `.xmt_bin`),
SolidWorks parts (`.sldprt`) and assemblies (`.sldasm`), Solid Edge parts (`.par`, `.psm`), and NX
parts (`.prt`) with golf's native reader (`golf::modelling_api::import_parasolid_file`). An NX
`.prt` is recognized by its header. Assemblies read component files from their folder. Import
warnings report omitted geometry or components and configuration fallback. STEP and STL have
separate imports.

| Target or command                 | What                                                                                         |
| --------------------------------- | -------------------------------------------------------------------------------------------- |
| `:golf_bind_py`, `:golf_bind_js`  | The crate for `golf_py` and for `golf_js`                                                    |
| `:golf_bind_both`                 | Both features at once, natively: checks the two compile side by side                         |
| `:stub`                           | Prints `golf_py.pyi`: `buck2 run oss//bindings/golf_bind:stub > bindings/python/golf_py.pyi` |
| `bargo lint binding_declarations` | Fails when the committed `golf_py.pyi` is not what `:stub` prints                            |

`oss//bindings/parity:test-parity` builds the same parts through both bindings and checks they give
the same measurements, ids, validation reports, defaults and errors.
`bargo lint binding_declarations` checks that their declarations agree, apart from explicit
language-specific exceptions.

## Features

`part.features(chord=0.1, angle=15.0)` returns `Features` in both languages. Chord is in mm and
angle in degrees; both must be positive and finite. They control mesh preparation, not detection
thresholds. Preparation failures raise modelling errors.

`thin_walls()`, `holes()`, `threads()`, `pockets()`, `occluded()` and `sharp_corners()` return
lists. Holes and thin walls keep face handles, the analysed part key and their measurements. In
Python, pass them to `render(show_features=...)`. `skipped()` returns error descriptions;
`preparation_skipped()` lists `Hints`, `Groups`, then `Approaches` diagnostics. Occluded groups use
`FeatureFaces.faces()`.

A hole's axis points into it from its entry, its depth excludes a cone tip, and its steps run from
the entry, including counterbores and countersinks. Optional step fields are absent when
inapplicable. Every step's `start()` is measured from the entry along the axis, and `length()`
includes the extent of cone tips and countersinks. An undercut's length equals its depth.
`tip_angle()` and `half_angle()` are in radians. Threads are modelled geometry, not cosmetic
designations; pockets expose region faces, floors and an upward direction. Thin-wall nearest points
correspond to their two faces.

Thin walls use the strict `0.01 < thickness < 2` mm interval, share no vertex, and exclude faces
both of one thread. The nearest-point search stops after at most 200 steps; a found distance can be
too long. Empty lists do not certify manufacturing safety. `AssemblyFeatures`, sheet-metal and mould
analysis remain Rust-only. See the modelling API and `golf_features` contracts for details.

## Binding a new method

Add it to its class's description, then rewrite the stub:

```rust
#[class(wraps = api::Part, list)]
impl Part {
    /// The edges rounded to `radius`.
    fn fillet(&self, edges: Vec<api::Edge>, radius: f64) -> api::Result<api::Part> {
        self.fillet(&edges, radius)
    }
}
```

- The method body is written against the API's own types. `self` is the wrapped value, here an
  `&api::Part`.
- A class taken by reference (`&api::Axis`) is a class; a wrapped type taken by value (`api::Keep`)
  is an enumeration.
- The wrapper of `api::X` is the class `X`; a selection `ShapeList<api::X>` is `XList`. A class is
  written with its module, so a name the table does not have is an error and not taken for a class.
  A generic API type gets a type alias named after its class, in a module
  (`generic::PathSplineBuilder` for `api::SplineBuilder<Vector3>`).
- A Boolean takes its tools as `&api::Part` or `Vec<&api::Part>`. The bindings borrow the tool
  values for the call. When a Part is also the target of a named edit, its tool argument reads a
  snapshot of the original model. Named edits return nothing. A JavaScript `PartList` keeps
  snapshots on insertion and gives independent forks on extraction.
- Doc comments become the doc strings of both bindings and the stub, so they describe what golf
  does.

Options of a method, as `#[bind(...)]`: `constructor`; `constant`, a named value (Python class
attribute, JavaScript static property); `repr`, Python's `repr` only; `operator = "+"` (also `-`,
`&`, `*`), a Python operator for the method; `python_only`; `js_only`. A method has at most one of
the first three, and not both of the last two. An argument may have `#[bind(default = <value>)]`. A
`python_only` and a `js_only` method may share a name, to give the two languages different
arguments; each method body is compiled only with its language's feature.

Options of a class, as `#[class(...)]`: `wraps = <API type>`; `eq` and `hash`, by the API type's;
`list`, a JavaScript list class `XList` for passing several; `selection = XList`, the selection
class that holds several; `sequence(item = <API type>)`, for a selection class itself; `mutable`, a
class whose methods take `&mut self`; `python_only`, a class JavaScript does not have. Use
`unsendable` for Python objects that must stay on their creating thread, and
`snapshot` for an independently editable class whose lists store snapshots and return forks.

`#[enumeration(wraps = <API type>)]` describes an enum of the API, and `#[function]` a module-level
function (`#[function(python_only)]` for one Python alone has). `module!` in `lib.rs` lists every
class and function, the Python-only functions in its `python_only:` list and the Python-only classes
marked `#[python_only]` in its `classes:` list, and fails to compile where the lists and the marks
disagree. Python draws images (`Renderer`, `Rendered`, `RenderedView`, `Run.render` and the renderer
arguments of `Session.check_run` and `Session.handle`); JavaScript does not.

## Rules

How each kind of value is passed. The type table is in `golf_bind_macro/src/ty.rs`; a type not in it
is a compile error.

| What                                                     | Python                                                                                                                                                                                                                                                                                                                                      | JavaScript                                                                                                                                             |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Names                                                    | golf's, `snake_case`                                                                                                                                                                                                                                                                                                                        | the same                                                                                                                                               |
| Points and vectors                                       | given as any sequence of numbers, returned as tuples                                                                                                                                                                                                                                                                                        | arrays of numbers                                                                                                                                      |
| Lists of points                                          | lists of tuples                                                                                                                                                                                                                                                                                                                             | one flat array                                                                                                                                         |
| Colours                                                  | given as 3 or 4 numbers, returned as `(r, g, b, a or None)`                                                                                                                                                                                                                                                                                 | given as 3 or 4 numbers, returned as an array of 3 or 4                                                                                                |
| Several objects                                          | one, a list or a selection                                                                                                                                                                                                                                                                                                                  | the list classes (`PartList`, `EdgeList`, ...), filled by `push`, which leaves each value usable; wasm-bindgen would take the objects of a plain array |
| Values (`Axis.origin()`, `Mesh.points()`, `Part.name()`) | methods                                                                                                                                                                                                                                                                                                                                     | methods                                                                                                                                                |
| Named values                                             | class attributes (`Axis.Z`)                                                                                                                                                                                                                                                                                                                 | static properties (`Axis.Z`)                                                                                                                           |
| Default arguments                                        | defaults, which `None` does not stand for; an `Option` argument defaults to `None` where every later one has a default                                                                                                                                                                                                                      | optional arguments, the same default, which `undefined` also gives                                                                                     |
| Operators                                                | `+`, `-`, `&`, `*`, `==`, `hash`, `repr`, `len`, `[]`                                                                                                                                                                                                                                                                                       | the named methods; `equals` for `==`                                                                                                                   |
| Counts                                                   | `int`                                                                                                                                                                                                                                                                                                                                       | a whole number                                                                                                                                         |
| Tolerances                                               | a number of millimetres or a `Tolerance` (`Tolerance.DEFAULT`, `Tolerance.given(mm)`); a number that is not finite and above zero, or any other value, is an `InvalidArgument` error                                                                                                                                                        | the same, a number or a `Tolerance`                                                                                                                    |
| Selections                                               | Python's sequences: `len`, `[i]`, iteration, `in`, `index`, `count`, and `[a:b]`, which gives the same class; `filter_by` and `filter_out` with a `Filter` or a function given each shape (an exception it raises is raised as it is), `-` for `difference`, and `parallel_to`, `parallel_to_plane`, `of_kind`, `sort_along`, `group_along` | `length`, `get(i)`, `to_array()`; the same selectors, filtering by a `Filter` alone                                                                    |
| Files                                                    | bytes; also `*_file` functions that take a path                                                                                                                                                                                                                                                                                             | bytes                                                                                                                                                  |
| Errors                                                   | a `GolfError` subclass per kind, also the built-in exception                                                                                                                                                                                                                                                                                | an `Error` named `GolfError`                                                                                                                           |

Both carry `kind`, `operation` and `entities` (ids as text) on an error. An error of kind `Opened`
(Python's `OpenedError`, a `FailedError`) also carries `part`, the result the operation would have
given with each open body turned into sheets, and `sheets`, those sheets' `Sheet` handles. A point,
colour, count or id of the wrong length or range (a colour's numbers are from 0 to 1), or a number
that is not finite, is an `InvalidArgument` error in both, naming the method it was given to
(`golf_bind/src/__convert.rs`).

`Inspection` exposes the same placed selections, reports, statuses and limits in Python and
JavaScript. Register a part with `add_part(part, location)`, select its `part(occurrence)` or
`entity(occurrence, id)`, then call `run()`. `pair(first, second)` starts an explicit pair list;
`clear_pairs()` disables pairing. Edge-point parameters are native parameters, not fractions.
Inspection angles, and the angular tolerance of `relations`, are in degrees. Increments left out of
`precision` keep their current values.

`Vec<Vec<u8>>` arguments accept a sequence of bytes in Python and an array of `Uint8Array` in
JavaScript. `js_only` methods may use `js_sys::Float64Array` directly to retain a JS array without
copying it through a Rust `Vec`; the description owns validation and storage reuse. Paired
`python_only` methods supply the corresponding Python sequence interface. The Robot contract is
in [golf_js](../wasm/golf_js/README.md#robots).
