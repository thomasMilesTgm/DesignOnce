# golf_core::part

The boundary representation store.

A `Part` keeps the `geometry` module's records in tables, gives them their versioned keys, and keeps
the indexes of which records use which. Operations construct, edit, move and mirror parts. The
records and the queries on them are in `geometry`, and read a part through `PartView`.

`from_facets` infers mesh faces and solid topology. `from_facet_surface` instead retains every
triangle in one sheet face, including nonmanifold triangle junctions, without inferring a solid.
