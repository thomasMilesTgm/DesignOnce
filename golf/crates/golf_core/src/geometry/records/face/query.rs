/* Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 */

use std::ops::Deref;
use std::sync::Arc;
use std::sync::OnceLock;

use golf_bvh::Aabb;
use golf_spaces::Point3;
use golf_spaces::Vector3;

use crate::geometry::AccessError;
use crate::geometry::DomainError;
use crate::geometry::Face;
use crate::geometry::FaceDomain;
use crate::geometry::FaceKey;
use crate::geometry::FaceMeasure;
use crate::geometry::FacePrepared;
use crate::geometry::FaceValues;
use crate::geometry::PreparedGeometry;
use crate::geometry::precision::CoedgePrecision;
use crate::part::PartView;

/// A face record with the part view it was read from, and the values worked out for it.
///
/// A query reads as its [`Face`] through [`Deref`]. Values that take work, such as the face's
/// domain, bounds and measure, are worked out when first asked for and kept in the part's cache;
/// a [`Face::uncached`] query keeps them only for its own life. Methods ending in `_local` give
/// values in the frame of the body, sheet or wireframe that owns the face; the others give them in
/// the part's frame.
pub struct FaceQuery<'a> {
    record: &'a Face,
    values: Entry<'a>,
    placement: Result<crate::geometry::BodyPlacement, AccessError>,
}

impl Deref for FaceQuery<'_> {
    type Target = Face;

    fn deref(&self) -> &Face {
        self.record
    }
}

/// A face's rows as one part view reads them.
pub(crate) enum FaceRow<'a> {
    /// A part's face: its lazy values in the part cache and its row of the derived table.
    Part {
        values: &'a FaceValues,
        prepared: &'a FacePrepared,
    },
    /// A moved face: its own lazy values and prepared cell, and the source face's two rows.
    Moved {
        values: &'a FaceValues,
        prepared: &'a OnceLock<Box<FacePrepared>>,
        source: (&'a FaceValues, &'a FacePrepared),
    },
}

enum Entry<'a> {
    Read {
        key: FaceKey,
        record: &'a Arc<Face>,
        part: PartView<'a>,
        row: FaceRow<'a>,
    },
    /// A [`Face::uncached`] query's own values and prepared cell.
    Detached(Box<(FaceValues, OnceLock<Box<FacePrepared>>)>),
}

impl Deref for Entry<'_> {
    type Target = FaceValues;

    fn deref(&self) -> &FaceValues {
        match self {
            Self::Read {
                row: FaceRow::Part { values, .. } | FaceRow::Moved { values, .. },
                ..
            } => values,
            Self::Detached(entry) => &entry.0,
        }
    }
}

impl Face {
    /// A query that computes everything afresh from this record, keeping nothing beyond itself.
    pub fn uncached(&self) -> FaceQuery<'_> {
        FaceQuery {
            record: self,
            values: Entry::Detached(Box::default()),
            placement: Err(AccessError::Detached),
        }
    }
}

impl<'a> FaceQuery<'a> {
    /// The face of `part` for `key`.
    ///
    /// # Errors
    ///
    /// [`AccessError::Context`] when the part's edit was aborted, and [`AccessError::Missing`]
    /// when the part has no face for `key`.
    pub fn new(key: FaceKey, part: PartView<'a>) -> Result<Self, AccessError> {
        part.validate_read()?;
        let record = <Face as crate::geometry::Viewed>::find(part, key)?;
        Self::with_part_placement(record, key, part)
    }

    /// The face of `part` that `handle` holds.
    ///
    /// # Errors
    ///
    /// As [`new`](Self::new), and [`AccessError::MismatchedRecord`] unless the handle's record is
    /// the one the view holds for its key.
    pub fn attach(
        handle: &crate::geometry::FaceHandle,
        part: PartView<'a>,
    ) -> Result<Self, AccessError> {
        part.validate_read()?;
        let record = <Face as crate::geometry::Viewed>::find(part, handle.key)?;
        if !Arc::ptr_eq(&handle.pointer, record) {
            return Err(AccessError::MismatchedRecord(
                crate::geometry::Entity::Face(handle.key),
            ));
        }
        Self::with_part_placement(record, handle.key, part)
    }

    /// The face of `part` that `identity` names.
    ///
    /// # Errors
    ///
    /// [`AccessError::Detached`] on a moved view, else [`AccessError::OtherPart`] unless the
    /// view's key is the identity's part. Only then the errors of [`new`](Self::new).
    pub fn bind(
        identity: crate::geometry::Identity<FaceKey>,
        part: PartView<'a>,
    ) -> Result<Self, AccessError> {
        if part.key().ok_or(AccessError::Detached)? != identity.part {
            return Err(AccessError::OtherPart);
        }
        Self::new(identity.key, part)
    }

    fn with_part_placement(
        record: &'a Arc<Face>,
        key: FaceKey,
        part: PartView<'a>,
    ) -> Result<Self, AccessError> {
        Ok(Self::cached(record, key, part)?
            .with_placement(part.body_placement(crate::geometry::Entity::Face(key))))
    }

    /// A query of a face record the view holds, with no body placement.
    pub(in crate::geometry) fn cached(
        record: &'a Arc<Face>,
        key: FaceKey,
        part: PartView<'a>,
    ) -> Result<Self, AccessError> {
        Ok(Self {
            record,
            values: Entry::Read {
                key,
                record,
                part,
                row: part.face_row(key)?,
            },
            placement: Err(AccessError::MissingFrame(crate::geometry::Entity::Face(
                key,
            ))),
        })
    }

    fn read(&self) -> Result<(FaceKey, &'a Arc<Face>, PartView<'a>), AccessError> {
        match self.values {
            Entry::Read {
                key, record, part, ..
            } => Ok((key, record, part)),
            Entry::Detached(_) => Err(AccessError::Detached),
        }
    }

    /// The face's [key](crate::part#terms).
    ///
    /// # Errors
    ///
    /// [`AccessError::Detached`] on a [`Face::uncached`] query.
    pub fn key(&self) -> Result<FaceKey, AccessError> {
        Ok(self.read()?.0)
    }

    /// The record with its key, kept independently of the part borrow.
    ///
    /// # Errors
    ///
    /// [`AccessError::Detached`] on a [`Face::uncached`] query.
    pub fn handle(&self) -> Result<crate::geometry::FaceHandle, AccessError> {
        let (key, record, _) = self.read()?;
        Ok(crate::geometry::Handle::new(key, record.clone()))
    }

    /// The part version and the face's key.
    ///
    /// # Errors
    ///
    /// [`AccessError::Detached`] on a [`Face::uncached`] query and on a moved view, and
    /// [`AccessError::Context`] when the part's edit was aborted.
    pub fn identity(&self) -> Result<crate::geometry::Identity<FaceKey>, AccessError> {
        let (key, _, part) = self.read()?;
        part.validate_read()?;
        Ok(crate::geometry::Identity {
            part: part.key().ok_or(AccessError::Detached)?,
            key,
        })
    }

    /// The shells that hold the face, in key order.
    pub fn shells(
        &self,
    ) -> Result<&'a std::collections::BTreeSet<crate::geometry::ShellKey>, AccessError> {
        let (key, _, part) = self.read()?;
        part.face_shells(key)
    }

    /// The other faces that use the face's edges, each once, in the face's edge order.
    pub fn neighbors(&self) -> Result<Vec<FaceKey>, AccessError> {
        let (key, _, part) = self.read()?;
        part.validate_read()?;
        self.record
            .edges_uncached()
            .into_iter()
            .try_fold(Vec::new(), |mut found, edge| {
                part.edge_faces(edge)?
                    .iter()
                    .copied()
                    .filter(|&face| face != key)
                    .for_each(|face| {
                        if !found.contains(&face) {
                            found.push(face);
                        }
                    });
                Ok(found)
            })
    }

    /// Each edge of the face with each other face that uses it, in the face's edge order: nothing
    /// for a seam, which only this face uses, and two pairs for an edge of three faces.
    pub fn neighbors_by_edge(
        &self,
    ) -> Result<Vec<(crate::geometry::EdgeKey, FaceKey)>, AccessError> {
        let (key, _, part) = self.read()?;
        part.validate_read()?;
        self.record
            .edges_uncached()
            .into_iter()
            .try_fold(Vec::new(), |mut pairs, edge| {
                pairs.extend(
                    part.edge_faces(edge)?
                        .iter()
                        .copied()
                        .filter(|&face| face != key)
                        .map(|face| (edge, face)),
                );
                Ok(pairs)
            })
    }

    /// The face's own colour, or else the part's colour.
    pub fn colour_or_part(&self) -> Result<Option<crate::geometry::Colour>, AccessError> {
        let (key, _, part) = self.read()?;
        part.colour_or_part(key)
    }

    fn with_placement(
        mut self,
        placement: Result<crate::geometry::BodyPlacement, AccessError>,
    ) -> Self {
        self.placement = placement;
        self
    }

    /// The placement that takes the face's owner frame into the part's frame.
    ///
    /// # Errors
    ///
    /// [`AccessError::Context`] when the part's edit was aborted, and
    /// [`AccessError::MissingFrame`] when no body or edit frame gives the placement, as for a
    /// [`Face::uncached`] query.
    pub fn body_placement(&self) -> Result<crate::geometry::BodyPlacement, AccessError> {
        self.validate()?;
        self.placement
    }

    /// The face record, borrowed for as long as the part view.
    pub fn record(&self) -> &'a Face {
        self.record
    }

    /// The face's surface, placed in the owner's frame. It borrows the record, not the query, so
    /// it may outlive this query.
    pub fn surface_local(&self) -> crate::geometry::PlacedOwnerRef<'a, crate::geometry::Surface> {
        self.record.surface_local()
    }

    pub(super) fn validate(&self) -> Result<(), AccessError> {
        match &self.values {
            Entry::Read { part, .. } => part.validate_read(),
            Entry::Detached(_) => Ok(()),
        }
    }

    /// The face's measure if one has already been worked out, without working one out.
    ///
    /// # Errors
    ///
    /// [`AccessError::Context`] when the part's edit was aborted.
    pub fn held_measure_local(&self) -> Result<Option<FaceMeasure>, AccessError> {
        self.validate()?;
        Ok(self.values.measure())
    }

    /// The prepared values the part keeps for this face, or, for a moved or detached face, those
    /// computed for it when first asked for.
    pub fn prepared(&self) -> Result<&FacePrepared, AccessError> {
        self.validate()?;
        let (cell, source) = match &self.values {
            Entry::Read {
                row: FaceRow::Part { prepared, .. },
                ..
            } => return Ok(prepared),
            Entry::Read {
                row:
                    FaceRow::Moved {
                        prepared,
                        source: (_, source),
                        ..
                    },
                ..
            } => (*prepared, Some(*source)),
            Entry::Detached(entry) => (&entry.1, None),
        };
        if let Some(held) = cell.get() {
            return Ok(held.as_ref());
        }
        let made = match source {
            Some(source) => moved(self.record, source),
            None => FacePrepared::of(self.record),
        };
        self.validate()?;
        Ok(cell.get_or_init(|| Box::new(made)).as_ref())
    }

    /// The prepared values already made for this face, computing none.
    fn held_prepared(&self) -> Option<&FacePrepared> {
        match &self.values {
            Entry::Read {
                row: FaceRow::Part { prepared, .. },
                ..
            } => Some(prepared),
            Entry::Read {
                row: FaceRow::Moved { prepared, .. },
                ..
            } => prepared.get().map(Box::as_ref),
            Entry::Detached(entry) => entry.1.get().map(Box::as_ref),
        }
    }

    fn geometry(&self) -> Result<&PreparedGeometry, DomainError> {
        self.prepared()?.geometry.as_ref().map_err(Clone::clone)
    }

    /// The face's loops as a domain of its surface's parameters, or as facets for a mesh face.
    ///
    /// # Errors
    ///
    /// A [`DomainError`] when the part cannot be read or the face's loops do not make a domain.
    pub fn domain(&self) -> Result<Arc<FaceDomain>, DomainError> {
        Ok(self.geometry()?.domain.clone())
    }

    /// The face's [`domain`](Self::domain), with the edge and vertex records its ids stand for.
    ///
    /// # Errors
    ///
    /// The errors of [`domain`](Self::domain), and [`AccessError::Unbound`] when an id has no
    /// record.
    pub fn bound_domain(&self) -> Result<crate::geometry::BoundDomain, DomainError> {
        let geometry = self.geometry()?;
        Ok(crate::geometry::BoundDomain {
            domain: geometry.domain.clone(),
            bindings: geometry.bindings.clone()?,
        })
    }

    /// The face's leaves: for a moved face, those its source holds for the same domain.
    pub fn leaves(&self) -> Result<Arc<crate::geometry::FaceLeaves>, DomainError> {
        self.validate()?;
        if let Some(held) = self.values.leaves.get() {
            return Ok(held.clone());
        }
        let domain = self.domain()?;
        let made = match self.source_leaves(&domain) {
            Some(leaves) => leaves,
            None => Arc::new(match domain.as_ref() {
                FaceDomain::Parametric(domain) => crate::geometry::face_leaves(
                    self.record.surface_local().geometry.as_ref(),
                    &domain.domain,
                ),
                FaceDomain::Facets(_) => crate::geometry::FaceLeaves::default(),
            }),
        };
        self.validate()?;
        Ok(self.values.leaves.get_or_init(|| made).clone())
    }

    /// The leaves the source of a moved face holds, where they were made for `domain`.
    fn source_leaves(&self, domain: &Arc<FaceDomain>) -> Option<Arc<crate::geometry::FaceLeaves>> {
        let Entry::Read {
            row:
                FaceRow::Moved {
                    source: (values, prepared),
                    ..
                },
            ..
        } = &self.values
        else {
            return None;
        };
        let same_domain = prepared
            .domain()
            .is_ok_and(|held| Arc::ptr_eq(held, domain));
        same_domain.then(|| values.leaves.get().cloned()).flatten()
    }

    /// A box that holds the whole face. It may be larger than the face needs; see
    /// [`tight_bounds_local`](Self::tight_bounds_local).
    ///
    /// # Errors
    ///
    /// A [`DomainError`] when the part cannot be read or the face's loops do not make a domain.
    pub fn bounds_local(&self) -> Result<Aabb<Vector3>, DomainError> {
        self.validate()?;
        if let Some(held) = self.values.bounds.get() {
            return Ok(*held);
        }
        let domain = self.domain()?;
        let surface = self.record.surface_local();
        let made = match (domain.as_ref(), surface.geometry.as_ref()) {
            (FaceDomain::Parametric(_), geometry) => {
                self.leaves()?.bounds(geometry, surface.isometry)
            }
            (FaceDomain::Facets(_), crate::geometry::Surface::Mesh(patch)) => {
                patch.bounds(&surface.isometry)
            }
            (FaceDomain::Facets(_), _) => return Err(DomainError::FacetsOffMesh),
        };
        self.validate()?;
        Ok(*self.values.bounds.get_or_init(|| made))
    }

    /// Each coedge's precision values, one row for each of the record's loops.
    pub fn precision(&self) -> Result<Arc<[Vec<CoedgePrecision>]>, AccessError> {
        Ok(self.prepared()?.precision.clone())
    }

    pub(super) fn placed_bounds_cache(&self) -> &super::kept::PlacedBounds {
        &self.values.placed_tight_bounds
    }

    /// The box round the face, through its extreme points along each axis, for reports.
    ///
    /// # Errors
    ///
    /// A [`DomainError`] when the part cannot be read or the face's loops do not make a domain.
    pub fn tight_bounds_local(&self) -> Result<Aabb<Vector3>, DomainError> {
        self.validate()?;
        if let Some(held) = self.values.tight_bounds.get() {
            return Ok(*held);
        }
        let domain = self.domain()?;
        let surface = self.record.surface_local();
        let bounds = match (domain.as_ref(), surface.geometry.as_ref()) {
            (FaceDomain::Parametric(domain), geometry) => {
                self.values.tight_bounds.get_or_init(|| {
                    crate::geometry::tight_face_bounds(
                        geometry,
                        &surface.isometry,
                        &domain.domain,
                        &|id| self.edge_curve_local(id),
                    )
                })
            }
            (FaceDomain::Facets(_), crate::geometry::Surface::Mesh(_)) => {
                let bounds = self.bounds_local()?;
                self.values.tight_bounds.get_or_init(|| bounds)
            }
            (FaceDomain::Facets(_), _) => return Err(DomainError::FacetsOffMesh),
        };
        self.validate()?;
        Ok(*bounds)
    }

    /// The face's area and what it adds to the volume of a closed part, each integral's estimated
    /// error within `agree` as a share of the size of its terms. A measure already worked out to
    /// that agreement or better is reused.
    ///
    /// # Errors
    ///
    /// A [`DomainError`] when the part cannot be read or the face's loops do not make a domain.
    pub fn measure_to_local(&self, agree: f64) -> Result<FaceMeasure, DomainError> {
        self.validate()?;
        if let Some(held) = self.values.measure().filter(|m| m.agreement <= agree) {
            return Ok(held);
        }
        let domain = self.domain()?;
        let surface = self.record.surface_local();
        let precision = self.precision()?;
        let strips = || {
            self.record
                .loops()
                .iter()
                .enumerate()
                .flat_map(|(i, row)| {
                    let precision = &precision;
                    row.iter().enumerate().filter_map(move |(j, coedge)| {
                        let edge = &coedge.edge;
                        let measured = precision.get(i).and_then(|row| row.get(j));
                        let samples = measured.and_then(|p| p.strip);
                        let gap = measured
                            .and_then(|p| p.pcurve_to_curve)
                            .unwrap_or_else(|| edge.tolerance());
                        if gap == 0. {
                            return None;
                        }
                        let length = edge.length();
                        let [a, b] = edge.end_points_local();
                        let centre = a + (b - a) / 2.;
                        let radius = edge.bounds_uncached_local().filter(|b| b.proven).map_or(
                            length / 2.,
                            |b| {
                                let corner =
                                    (b.aabb.max - centre).abs().max((b.aabb.min - centre).abs());
                                (length / 2.).min(corner.length())
                            },
                        ) + gap;
                        Some(crate::geometry::domain::BoundaryStrip {
                            centre,
                            radius,
                            vector: samples.map(|s| surface.isometry.rotation() * s.vector),
                            area: samples.map_or(length * gap, |s| s.area),
                        })
                    })
                })
                .collect()
        };
        let made = match domain.as_ref() {
            FaceDomain::Parametric(domain) => self.values.measure_to(agree, || {
                let mut measure = crate::geometry::measure(
                    surface.geometry.as_ref(),
                    &surface.isometry,
                    self.record.same_sense(),
                    &domain.domain,
                    agree,
                );
                measure.strips = strips();
                measure
            }),
            FaceDomain::Facets(_) => {
                let patch = self.record.patch().ok_or(DomainError::FacetsOffMesh)?;
                self.values.measure_to(agree, || {
                    let flux = patch.flux(&surface.isometry, self.record.same_sense());
                    let (volume, moment, _) = flux.about(Point3::ZERO);
                    let area = patch.area();
                    FaceMeasure {
                        strips: strips(),
                        flux,
                        area,
                        area_moment: patch.centre(&surface.isometry) * area,
                        volume,
                        moment,
                        area_error: 0.,
                        volume_error: 0.,
                        agreement: 0.,
                        converged: true,
                    }
                })
            }
        };
        self.validate()?;
        Ok(made)
    }

    /// The face's [`measure_to_local`](Self::measure_to_local), to
    /// [`MEASURE_AGREEMENT`](crate::geometry::MEASURE_AGREEMENT).
    ///
    /// # Errors
    ///
    /// A [`DomainError`] when the part cannot be read or the face's loops do not make a domain.
    pub fn measure_local(&self) -> Result<FaceMeasure, DomainError> {
        self.measure_to_local(crate::geometry::MEASURE_AGREEMENT)
    }

    /// The face's area, in square millimetres.
    ///
    /// # Errors
    ///
    /// A [`DomainError`] when the part cannot be read or the face's loops do not make a domain.
    pub fn area(&self) -> Result<f64, DomainError> {
        self.measure_local().map(|measure| measure.area)
    }

    /// The face's centre of area.
    ///
    /// # Errors
    ///
    /// A [`DomainError`] when the part cannot be read or the face's loops do not make a domain,
    /// and [`DomainError::NoArea`] when the face's area is zero.
    pub fn centre_local(&self) -> Result<Point3, DomainError> {
        self.measure_local()?.centre().ok_or(DomainError::NoArea)
    }

    /// A point inside the face, with its surface parameters. `None` for a mesh face, a face with
    /// no loops, or where no point inside is found.
    ///
    /// # Errors
    ///
    /// A [`DomainError`] when the part cannot be read or the face's loops do not make a domain.
    pub fn try_point_inside_local(
        &self,
    ) -> Result<Option<(crate::geometry::UVmm, Point3)>, DomainError> {
        let domain = self.domain()?;
        Ok(match domain.as_ref() {
            FaceDomain::Parametric(domain) => domain
                .domain
                .interior_point()
                .map(|uv| (uv, self.record.surface_local().point(uv))),
            FaceDomain::Facets(_) => None,
        })
    }

    /// The [`try_point_inside_local`](Self::try_point_inside_local), with `None` in place of an
    /// error.
    pub fn point_inside_local(&self) -> Option<(crate::geometry::UVmm, Point3)> {
        self.try_point_inside_local().ok().flatten()
    }

    /// The face's surface, domain and box, or `None` for a mesh face or where they cannot be
    /// worked out.
    pub fn parametric_geometry_local(&self) -> Option<crate::geometry::FaceGeometry<'a>> {
        self.try_parametric_geometry_local().ok().flatten()
    }

    pub(super) fn try_parametric_geometry_local(
        &self,
    ) -> Result<Option<crate::geometry::FaceGeometry<'a>>, AccessError> {
        let Some(domain) = crate::geometry::domain::available_geometry(self.domain())? else {
            return Ok(None);
        };
        let Some(parameters) = domain.parametric() else {
            return Ok(None);
        };
        let bounds = crate::geometry::domain::available_geometry(self.bounds_local())?;
        Ok(Some(crate::geometry::FaceGeometry {
            surface: self.record.surface_local(),
            domain: parameters.domain.clone().into(),
            bounds,
            leaves: self.values.leaves.get().cloned(),
            parts: None,
        }))
    }

    /// The [`parametric_geometry_local`](Self::parametric_geometry_local) with the face's leaves,
    /// ready for ray tests, or `None` where they cannot be worked out.
    pub fn ray_geometry_local(&self) -> Option<crate::geometry::FaceGeometry<'a>> {
        self.try_ray_geometry_local().ok().flatten()
    }

    pub(in crate::geometry) fn try_ray_geometry_local(
        &self,
    ) -> Result<Option<crate::geometry::FaceGeometry<'a>>, AccessError> {
        let Some(mut geometry) = self.try_parametric_geometry_local()? else {
            return Ok(None);
        };
        if geometry.leaves.is_none() {
            let Some(leaves) = crate::geometry::domain::available_geometry(self.leaves())? else {
                return Ok(None);
            };
            geometry.leaves = Some(leaves);
        } else {
            self.validate()?;
        }
        Ok(Some(geometry))
    }

    /// The curve, in the body's frame, of the face's edge a domain names by `id`, where the face
    /// uses it.
    pub(super) fn edge_curve_local(
        &self,
        id: crate::geometry::EdgeId,
    ) -> Option<crate::geometry::SpaceCurveRef<'a>> {
        let key = crate::geometry::domain::edge_key(id);
        self.record
            .loops
            .iter()
            .flatten()
            .find(|c| c.edge.key == key)
            .map(|c| c.edge.pointer.curve_local())
    }

    /// The edges the face's loops use, in loop order, each once.
    ///
    /// # Errors
    ///
    /// [`AccessError::Context`] when the part's edit was aborted.
    pub fn edges(&self) -> Result<Arc<Vec<crate::geometry::EdgeKey>>, AccessError> {
        self.validate()?;
        if let Some(held) = self.values.edges.get() {
            return Ok(held.clone());
        }
        let edges = self
            .values
            .edges
            .get_or_init(|| Arc::new(self.record.edges_uncached()));
        self.validate()?;
        Ok(edges.clone())
    }

    /// The approximations and repairs behind the face's domain, read without computing it: empty
    /// where a reader that computes values when asked for has not yet computed it.
    pub fn domain_report(&self) -> Result<golf_spaces::Record, DomainError> {
        self.validate()?;
        Ok(self
            .held_prepared()
            .map(FacePrepared::report)
            .unwrap_or_default())
    }
    /// The least and greatest of `p · direction` over the points `p` of the face, or `None` for a
    /// face with no loops. `direction` is not normalised.
    ///
    /// # Errors
    ///
    /// A [`DomainError`] when the part cannot be read or the face's loops do not make a domain.
    pub fn extent_along_local(
        &self,
        direction: Vector3,
    ) -> Result<Option<(f64, f64)>, DomainError> {
        let domain = self.domain()?;
        let surface = self.record.surface_local();
        Ok(match (domain.as_ref(), surface.geometry.as_ref()) {
            (FaceDomain::Parametric(domain), geometry) => crate::geometry::extent_along(
                geometry,
                &surface.isometry,
                &domain.domain,
                direction,
                &|id| self.edge_curve_local(id),
            ),
            (FaceDomain::Facets(_), crate::geometry::Surface::Mesh(patch)) => patch
                .facets()
                .points()
                .iter()
                .map(|point| (surface.isometry * *point).dot(direction))
                .fold(None, |range, value| {
                    Some(range.map_or((value, value), |(low, high): (f64, f64)| {
                        (low.min(value), high.max(value))
                    }))
                }),
            (FaceDomain::Facets(_), _) => return Err(DomainError::FacetsOffMesh),
        })
    }

    /// How far round its axis, in radians, a face of a cylinder, cone, sphere, torus or surface of
    /// revolution turns. `None` for other surfaces, a mesh face, or a face with no loops.
    ///
    /// # Errors
    ///
    /// A [`DomainError`] when the part cannot be read or the face's loops do not make a domain.
    pub fn angular_range(&self) -> Result<Option<f64>, DomainError> {
        Ok(match self.domain()?.as_ref() {
            FaceDomain::Parametric(d) => {
                crate::geometry::angular_range(self.record.surface_local().geometry, &d.domain)
            }
            FaceDomain::Facets(_) => None,
        })
    }

    /// Which way the face bends against its outward normal, with flat directions judged within
    /// the face's tolerance. `None` for a mesh face, a face with no loops, or a surface with no
    /// second derivatives.
    ///
    /// # Errors
    ///
    /// A [`DomainError`] when the part cannot be read or the face's loops do not make a domain.
    pub fn curvature(&self) -> Result<Option<crate::geometry::Curvature>, DomainError> {
        Ok(match self.domain()?.as_ref() {
            FaceDomain::Parametric(d) => crate::geometry::curvature(
                self.record.surface_local().geometry,
                self.record.same_sense(),
                &d.domain,
                self.record.tolerance(),
            ),
            FaceDomain::Facets(_) => None,
        })
    }

    /// The lowest and highest corners of a box of the surface's parameters that holds every loop.
    /// `None` for a mesh face or a face with no loops.
    ///
    /// # Errors
    ///
    /// A [`DomainError`] when the part cannot be read or the face's loops do not make a domain.
    pub fn parameter_box(
        &self,
    ) -> Result<Option<(golf_spaces::Point2, golf_spaces::Point2)>, DomainError> {
        Ok(match self.domain()?.as_ref() {
            FaceDomain::Parametric(d) => d.domain.parameter_box(),
            FaceDomain::Facets(_) => None,
        })
    }

    /// The least and greatest distance, in millimetres, from the axis of a cylinder, cone or
    /// torus face. `None` for other surfaces, a mesh face, or a face with no loops.
    ///
    /// # Errors
    ///
    /// A [`DomainError`] when the part cannot be read or the face's loops do not make a domain.
    pub fn radial_range(&self) -> Result<Option<(f64, f64)>, DomainError> {
        Ok(match self.domain()?.as_ref() {
            FaceDomain::Parametric(d) => crate::geometry::domain::radial_range(
                self.record.surface_local().geometry,
                &d.domain,
            ),
            FaceDomain::Facets(_) => None,
        })
    }

    /// The least and greatest of `n · direction` over the face's outward unit normals `n`, or
    /// `None` for a mesh face or a face with no loops.
    ///
    /// # Errors
    ///
    /// A [`DomainError`] when the part cannot be read or the face's loops do not make a domain.
    pub fn normal_extent_along_local(
        &self,
        direction: Vector3,
    ) -> Result<Option<(f64, f64)>, DomainError> {
        let surface = self.record.surface_local();
        Ok(match self.domain()?.as_ref() {
            FaceDomain::Parametric(d) => crate::geometry::domain::normal_extent_along(
                surface.geometry,
                &surface.isometry,
                self.record.same_sense(),
                &d.domain,
                direction,
                &|id| self.edge_curve_local(id),
            ),
            FaceDomain::Facets(_) => None,
        })
    }
    fn parametric_domain(
        &self,
    ) -> Result<Option<Arc<crate::geometry::Domain>>, crate::geometry::FaceError> {
        match self.domain() {
            Ok(domain) => Ok(domain.parametric().map(|domain| domain.domain.clone())),
            Err(DomainError::Access(error)) => Err(error.into()),
            Err(_) => Ok(None),
        }
    }

    fn located(
        &self,
        uv: crate::geometry::UVmm,
    ) -> Result<(crate::geometry::UVmm, crate::geometry::Location), crate::geometry::FaceError>
    {
        use crate::geometry::Location;

        let surface = self.record.surface_local();
        let tolerance = self.record.tolerance();
        match (self.domain()?.as_ref(), surface.geometry.as_ref()) {
            (FaceDomain::Parametric(domain), geometry) => {
                let uv = domain.domain.in_period_window(geometry.periods(), uv);
                Ok((uv, domain.domain.locate(uv, tolerance)))
            }
            (FaceDomain::Facets(domain), crate::geometry::Surface::Mesh(patch)) => {
                let point = patch.point(uv);
                if !point.is_finite()
                    || !patch
                        .facets()
                        .closest(&point)
                        .is_some_and(|near| (near.point - point).length() <= tolerance)
                {
                    return Ok((uv, Location::Outside));
                }
                let on_boundary = domain.loops.iter().any(|boundary| {
                    boundary
                        .iter()
                        .zip(boundary.iter().cycle().skip(1))
                        .any(|(&a, &b)| {
                            let ends = [a, b].map(|i| patch.facets().points()[i as usize]);
                            golf_spaces::segment_distance(&ends, point) <= tolerance
                        })
                });
                Ok((
                    uv,
                    if on_boundary {
                        Location::On
                    } else {
                        Location::Inside
                    },
                ))
            }
            (FaceDomain::Facets(_), _) => Err(DomainError::FacetsOffMesh.into()),
        }
    }

    fn project(
        &self,
        point: Point3,
        request: crate::geometry::ProjectionRequest,
    ) -> Result<crate::geometry::UVmm, crate::geometry::FaceError> {
        self.validate().map_err(DomainError::from)?;
        let surface = self.record.surface_local();
        let local = surface.isometry.inverse_transform_point(point);
        let project = |hint| {
            surface
                .geometry
                .project_for_or_within(&local, hint, request, 0.)
        };
        match project(None) {
            Err(crate::geometry::ProjectError::Ambiguous) => {
                let inside = self
                    .parametric_domain()?
                    .and_then(|domain| domain.interior_point());
                Ok(project(inside)?)
            }
            found => Ok(found?),
        }
    }

    /// The surface parameters of the point of the surface nearest `point`, and whether that point
    /// is on the face, within the face's tolerance.
    ///
    /// # Errors
    ///
    /// A [`FaceError`](crate::geometry::FaceError) when the part cannot be read, the face's loops
    /// do not make a domain, or the nearest point on the surface cannot be found.
    pub fn surface_uv_local(
        &self,
        point: Point3,
    ) -> Result<(crate::geometry::UVmm, bool), crate::geometry::FaceError> {
        let uv = self.project(
            point,
            crate::geometry::ProjectionRequest::Foot(self.record.tolerance()),
        )?;
        let (uv, location) = self.located(uv)?;
        Ok((uv, location != crate::geometry::Location::Outside))
    }

    /// The nearest point of the face to `point`, with its surface parameters. When the nearest
    /// point of the surface is off the face, it is the nearest point of the face's edges.
    ///
    /// # Errors
    ///
    /// A [`FaceError`](crate::geometry::FaceError) when the part cannot be read, the face's loops
    /// do not make a domain, or the nearest point on the surface cannot be found.
    pub fn nearest_local(
        &self,
        point: Point3,
    ) -> Result<(crate::geometry::UVmm, Point3), crate::geometry::FaceError> {
        let request = crate::geometry::ProjectionRequest::Foot(self.record.tolerance());
        let (uv, location) = self.located(self.project(point, request)?)?;
        if location == crate::geometry::Location::Outside
            && let Some(edge) = self.record.nearest_edge_point_local(point)
        {
            return Ok((self.project(edge, request)?, edge));
        }
        Ok((uv, self.record.surface_local().point(uv)))
    }

    /// The nearest point of the surface to `point`, or `None` when it is off the face or when
    /// more than one surface point is equally near.
    ///
    /// # Errors
    ///
    /// A [`FaceError`](crate::geometry::FaceError) when the part cannot be read, the face's loops
    /// do not make a domain, or the nearest point on the surface cannot be found.
    pub fn foot_local(&self, point: Point3) -> Result<Option<Point3>, crate::geometry::FaceError> {
        self.validate().map_err(DomainError::from)?;
        let surface = self.record.surface_local();
        let uv = match surface.geometry.project_for_or_within(
            &surface.isometry.inverse_transform_point(point),
            None,
            crate::geometry::ProjectionRequest::Foot(self.record.tolerance()),
            0.,
        ) {
            Ok(uv) => uv,
            Err(crate::geometry::ProjectError::Ambiguous) => return Ok(None),
            Err(error) => return Err(error.into()),
        };
        let (uv, location) = self.located(uv)?;
        Ok((location != crate::geometry::Location::Outside).then(|| surface.point(uv)))
    }

    /// Whether the surface parameters `uv` are inside the face or on its boundary, within the
    /// face's tolerance. Mesh parameters must evaluate to a point on the mesh.
    ///
    /// # Errors
    ///
    /// A [`FaceError`](crate::geometry::FaceError) when the part cannot be read, the face's loops
    /// do not make a domain, or the nearest point on the surface cannot be found.
    pub fn holds(&self, uv: crate::geometry::UVmm) -> Result<bool, crate::geometry::FaceError> {
        Ok(self.located(uv)?.1 != crate::geometry::Location::Outside)
    }

    /// Whether the nearest point of the surface to `point` is inside the face and not on its
    /// boundary, within the face's tolerance.
    ///
    /// # Errors
    ///
    /// A [`FaceError`](crate::geometry::FaceError) when the part cannot be read, the face's loops
    /// do not make a domain, or the nearest point on the surface cannot be found.
    pub fn strictly_holds_local(&self, point: Point3) -> Result<bool, crate::geometry::FaceError> {
        self.validate().map_err(DomainError::from)?;
        let surface = self.record.surface_local();
        let uv = surface.geometry.project_for_or_within(
            &surface.isometry.inverse_transform_point(point),
            None,
            crate::geometry::ProjectionRequest::Foot(self.record.tolerance()),
            0.,
        )?;
        Ok(self.located(uv)?.1 == crate::geometry::Location::Inside)
    }

    /// For a plane face, a frame with its origin on the plane at the middle of the face's box, the
    /// plane's first axis, and the face's outward normal. `None` for other surfaces.
    ///
    /// # Errors
    ///
    /// [`FaceError::BoundingBox`](crate::geometry::FaceError::BoundingBox) when the face's box
    /// cannot be found.
    pub fn plane_frame_local(
        &self,
    ) -> Result<Option<crate::geometry::PlaneFrame>, crate::geometry::FaceError> {
        self.validate().map_err(DomainError::from)?;
        Self::plane_from_bounds(self.record.surface_local(), self.same_sense(), || {
            self.tight_bounds_local()
        })
    }

    pub(super) fn plane_from_bounds(
        surface: crate::geometry::PlacedOwnerRef<'_, crate::geometry::Surface>,
        same_sense: bool,
        bounds: impl FnOnce() -> Result<golf_bvh::Aabb<Vector3>, DomainError>,
    ) -> Result<Option<crate::geometry::PlaneFrame>, crate::geometry::FaceError> {
        if !matches!(surface.as_geometry(), crate::geometry::Surface::Plane(_)) {
            return Ok(None);
        }
        let z = surface.isometry.transform_vector(Vector3::Z);
        let x = surface.isometry.transform_vector(Vector3::X);
        let z = if same_sense { z } else { -z };
        let bounds = bounds().map_err(crate::geometry::FaceError::BoundingBox)?;
        let middle = (bounds.min + bounds.max) / 2.;
        let origin = middle - z * (middle - surface.isometry.translation()).dot(z);
        Ok(Some(crate::geometry::PlaneFrame {
            origin,
            x_dir: x,
            z_dir: z,
        }))
    }

    /// The axis a face of a surface of revolution turns about, with its origin level with the
    /// middle of the face's box. `None` for other surfaces.
    ///
    /// # Errors
    ///
    /// [`FaceError::BoundingBox`](crate::geometry::FaceError::BoundingBox) when the face's box
    /// cannot be found.
    pub fn axis_local(&self) -> Result<Option<crate::geometry::Axis>, crate::geometry::FaceError> {
        self.validate().map_err(DomainError::from)?;
        Self::axis_from_bounds(self.record.surface_local(), || self.tight_bounds_local())
    }

    pub(super) fn axis_from_bounds(
        surface: crate::geometry::PlacedOwnerRef<'_, crate::geometry::Surface>,
        bounds: impl FnOnce() -> Result<golf_bvh::Aabb<Vector3>, DomainError>,
    ) -> Result<Option<crate::geometry::Axis>, crate::geometry::FaceError> {
        let Some(crate::geometry::Turned::Axis(axis)) = surface.turned_about() else {
            return Ok(None);
        };
        let bounds = bounds().map_err(crate::geometry::FaceError::BoundingBox)?;
        let middle = (bounds.min + bounds.max) / 2.;
        let origin = axis.origin() + axis.direction() * axis.position_of(middle);
        Ok(Some(crate::geometry::Axis::new(origin, axis.direction())?))
    }

    /// The least and greatest distance along `axis` from its origin over the face, or `None` for a
    /// face with no loops.
    ///
    /// # Errors
    ///
    /// [`FaceError::Domain`](crate::geometry::FaceError::Domain) when the part cannot be read or
    /// the face's loops do not make a domain.
    pub fn extent_along_axis_local(
        &self,
        axis: &crate::geometry::Axis,
    ) -> Result<Option<(f64, f64)>, crate::geometry::FaceError> {
        let Some((low, high)) = self.extent_along_local(axis.direction())? else {
            return Ok(None);
        };
        let at = axis.origin().dot(axis.direction());
        Ok(Some((low - at, high - at)))
    }
    /// Whether both faces turn about one axis or centre, within the larger of their tolerances.
    /// `false` when either surface does not turn about an axis or centre.
    ///
    /// # Errors
    ///
    /// A [`FaceError`](crate::geometry::FaceError) when either part cannot be read or a face's box
    /// cannot be found.
    pub fn is_coaxial_local(&self, other: &Self) -> Result<bool, crate::geometry::FaceError> {
        self.validate().map_err(DomainError::from)?;
        other.validate().map_err(DomainError::from)?;
        let (Some(a), Some(b)) = (
            self.record.surface_local().turned_about(),
            other.record.surface_local().turned_about(),
        ) else {
            return Ok(false);
        };
        let tolerance = self.record.tolerance().max(other.record.tolerance());
        Self::coaxial(a, b, tolerance, || {
            Ok(self.bounds_local()?.union(&other.bounds_local()?))
        })
    }

    pub(super) fn coaxial(
        a: crate::geometry::Turned,
        b: crate::geometry::Turned,
        tolerance: f64,
        bounds: impl FnOnce() -> Result<Aabb<Vector3>, DomainError>,
    ) -> Result<bool, crate::geometry::FaceError> {
        Ok(match (a, b) {
            (crate::geometry::Turned::Axis(a), crate::geometry::Turned::Axis(b)) => {
                a.coaxial(&b, &bounds()?, tolerance)
            }
            (crate::geometry::Turned::Axis(axis), crate::geometry::Turned::Centre(centre))
            | (crate::geometry::Turned::Centre(centre), crate::geometry::Turned::Axis(axis)) => {
                axis.distance_to(centre) <= tolerance
            }
            (crate::geometry::Turned::Centre(a), crate::geometry::Turned::Centre(b)) => {
                (a - b).length() <= tolerance
            }
        })
    }
}

/// `source`, the prepared values of the face `record` was moved from, bound to `record`'s edges and
/// vertices, or made again from `record` where they cannot be bound.
fn moved(record: &Face, source: &FacePrepared) -> FacePrepared {
    if source.geometry.is_err() {
        return source.clone();
    }
    let handles = crate::geometry::domain::bindings::FaceHandles::of(record);
    source
        .rebind(
            |key| handles.edges.get(&key).cloned(),
            |key| handles.vertices.get(&key).cloned(),
        )
        .unwrap_or_else(|| FacePrepared::of(record))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A standalone query's own prepared cell.
    fn prepared_cell<'q>(query: &'q FaceQuery<'_>) -> &'q OnceLock<Box<FacePrepared>> {
        let Entry::Detached(entry) = &query.values else {
            panic!("a standalone query keeps its prepared values itself");
        };
        &entry.1
    }

    #[test]
    fn leaves_and_bounds_are_made_only_when_asked_for() {
        let face = Face::new(
            crate::geometry::Handle::new(
                crate::geometry::SurfaceKey::from_parts(1, 1).expect("a nonzero key"),
                Arc::new(crate::geometry::Surface::Torus(
                    crate::geometry::Torus::new(2., 1.).expect("the ring torus is regular"),
                )),
            ),
            golf_spaces::Rigid::IDENTITY,
            true,
            Vec::new(),
            crate::geometry::BASE_TOLERANCE,
        );
        let query = face.uncached();
        assert!(query.domain().is_ok());
        assert!(query.precision().is_ok());
        assert!(query.values.leaves.get().is_none());
        assert!(query.values.bounds.get().is_none());
        let bounds = query.bounds_local().expect("bounds");
        assert_eq!(query.values.bounds.get(), Some(&bounds));
        let leaves = query
            .values
            .leaves
            .get()
            .expect("bounds are made from the leaves");
        assert!(Arc::ptr_eq(
            leaves,
            &query.leaves().expect("the kept leaves")
        ));
        let parametric = query
            .parametric_geometry_local()
            .expect("the torus has parametric geometry");
        assert!(Arc::ptr_eq(
            leaves,
            parametric
                .leaves
                .as_ref()
                .expect("parametric geometry carries held leaves")
        ));
    }

    #[test]
    fn a_plane_without_a_valid_domain_does_not_accept_parameters() {
        let (plane, placement) =
            crate::geometry::Plane::through(Point3::ZERO, Point3::X, Point3::Y)
                .expect("three noncollinear points");
        let face = Face::new(
            crate::geometry::Handle::new(
                crate::geometry::SurfaceKey::from_parts(1, 1).expect("a nonzero key"),
                Arc::new(crate::geometry::Surface::Plane(plane)),
            ),
            golf_spaces::Rigid::new(placement).expect("a rigid plane frame"),
            true,
            Vec::new(),
            crate::geometry::BASE_TOLERANCE,
        );
        assert!(matches!(
            face.uncached().holds(crate::geometry::UVmm::new(0., 0.)),
            Err(crate::geometry::FaceError::Domain(DomainError::NoOuterLoop))
        ));
    }

    #[test]
    fn mesh_membership_checks_triangles_and_only_the_face_boundary() {
        use crate::geometry::UVmm;

        for offset in [Point3::ZERO, Point3::splat(1e6)] {
            let corners = [Point3::ZERO, Point3::X, Point3::new(1., 1., 0.), Point3::Y]
                .map(|point| point + offset);
            let facets = golf_facets::FacetBody::new(corners.to_vec(), vec![[0, 1, 2], [0, 2, 3]])
                .expect("a square mesh");
            let part = crate::part::from_facets(&facets, 0.).expect("a square sheet");
            let (key, _) = part.faces().next().expect("a square face");
            let face = part.face(key).expect("the face exists");
            let tolerance = face.tolerance();
            for (uv, expected) in [
                (UVmm::new(0.75, 0.25), crate::geometry::Location::Inside),
                (UVmm::new(0.5, 0.5), crate::geometry::Location::Inside),
                (UVmm::new(0.5, 0.), crate::geometry::Location::On),
                (
                    UVmm::new(0.5, -tolerance / 2.),
                    crate::geometry::Location::On,
                ),
                (
                    UVmm::new(0.5, -2. * tolerance),
                    crate::geometry::Location::Outside,
                ),
                (UVmm::new(10., 10.), crate::geometry::Location::Outside),
                (UVmm::new(f64::NAN, 0.), crate::geometry::Location::Outside),
            ] {
                assert_eq!(face.located(uv).expect("a valid mesh domain").1, expected);
                assert_eq!(
                    face.holds(uv).expect("mesh membership"),
                    expected != crate::geometry::Location::Outside
                );
            }
        }
    }

    #[test]
    fn a_standalone_query_keeps_a_failed_domain_for_its_next_call() {
        let facets = golf_facets::FacetBody::new(
            vec![
                Point3::new(10., 10., 10.),
                Point3::new(11., 10., 10.),
                Point3::new(10., 11., 10.),
            ],
            vec![[0, 1, 2]],
        )
        .expect("valid triangle facets");
        let surface = crate::geometry::Handle::new(
            crate::geometry::SurfaceKey::from_parts(1, 1).expect("a nonzero key"),
            Arc::new(crate::geometry::Surface::Mesh(Arc::new(
                crate::geometry::MeshPatch::new(facets),
            ))),
        );
        // A triangle of lines away from the mesh, so no point of its loop is on the mesh.
        let corners = [Point3::ZERO, Point3::X, Point3::Y];
        let vertices = corners.map(|point| {
            Arc::new(crate::geometry::Vertex {
                point_local: point,
                tolerance: crate::geometry::BASE_TOLERANCE,
                maximum: false,
            })
        });
        let coedges = (0..3)
            .map(|i| {
                let j = (i + 1) % 3;
                let key =
                    crate::geometry::EdgeKey::from_parts(i as u32 + 1, 1).expect("a nonzero key");
                let (line, placement) = crate::geometry::Line::between(&corners[i], &corners[j])
                    .expect("the corners differ");
                let length = line.length();
                let curve = crate::geometry::Handle::new(
                    crate::geometry::CurveKey::from_parts(i as u32 + 1, 1).expect("a nonzero key"),
                    Arc::new(crate::geometry::StoredCurve::Free(Arc::new(
                        crate::geometry::Curve::Line(line),
                    ))),
                );
                let ends = [i, j].map(|k| {
                    crate::geometry::Handle::new(
                        crate::geometry::VertexKey::from_parts(k as u32 + 1, 1)
                            .expect("a nonzero key"),
                        vertices[k].clone(),
                    )
                });
                let edge = crate::geometry::Edge::new(
                    curve,
                    golf_spaces::Rigid::new(placement).expect("finite edge placement"),
                    (crate::geometry::Umm(0.), crate::geometry::Umm(length)),
                    ends,
                    crate::geometry::BASE_TOLERANCE,
                    false,
                );
                crate::geometry::Coedge::new(
                    crate::geometry::Handle::new(key, Arc::new(edge)),
                    false,
                )
            })
            .collect::<Vec<_>>();
        let first_edge = coedges[0].edge.key;
        let face = Face::new(
            surface,
            golf_spaces::Rigid::IDENTITY,
            true,
            vec![coedges],
            crate::geometry::BASE_TOLERANCE,
        );
        let query = face.uncached();
        let expected = DomainError::OffMesh(crate::geometry::edge_id(first_edge));
        assert!(matches!(query.domain(), Err(error) if error == expected));
        let kept = prepared_cell(&query)
            .get()
            .expect("the failed domain is kept")
            .as_ref();
        assert!(matches!(query.domain(), Err(error) if error == expected));
        assert!(std::ptr::eq(
            kept,
            prepared_cell(&query)
                .get()
                .expect("the failed domain is still kept")
                .as_ref()
        ));
        // A query given kept values with another error returns that error, not the one the face
        // would make, so a kept result is read and not made again.
        let held = face.uncached();
        prepared_cell(&held)
            .set(Box::new(FacePrepared {
                geometry: Err(DomainError::NoOuterLoop),
                precision: kept.precision.clone(),
            }))
            .expect("an empty cell");
        assert!(matches!(held.domain(), Err(DomainError::NoOuterLoop)));
        assert!(matches!(
            held.holds(crate::geometry::UVmm::new(0., 0.)),
            Err(crate::geometry::FaceError::Domain(DomainError::NoOuterLoop))
        ));
    }

    #[test]
    fn mesh_tight_bounds_reuses_and_populates_ordinary_bounds() {
        let facets = golf_facets::FacetBody::new(
            vec![
                Point3::new(0., 0., 0.),
                Point3::new(2., 0., 0.),
                Point3::new(0., 3., 0.),
            ],
            vec![[0, 1, 2]],
        )
        .expect("valid triangle facets");
        let patch = Arc::new(crate::geometry::MeshPatch::new(facets));
        let surface = crate::geometry::Handle::new(
            crate::geometry::SurfaceKey::from_parts(1, 1).expect("a nonzero key"),
            Arc::new(crate::geometry::Surface::Mesh(patch)),
        );
        let face = Face::new(
            surface,
            golf_spaces::Rigid::new(golf_spaces::Isometry3::translation(1., 2., 3.))
                .expect("valid test placement"),
            true,
            Vec::new(),
            crate::geometry::BASE_TOLERANCE,
        );
        let expected = Aabb {
            min: Vector3::new(1., 2., 3.),
            max: Vector3::new(3., 5., 3.),
        };

        let tight_first = face.uncached();
        assert_eq!(tight_first.tight_bounds_local(), Ok(expected));
        assert_eq!(tight_first.values.bounds.get(), Some(&expected));
        assert_eq!(tight_first.values.tight_bounds.get(), Some(&expected));

        let bounds_first = face.uncached();
        assert_eq!(bounds_first.bounds_local(), Ok(expected));
        assert_eq!(bounds_first.tight_bounds_local(), Ok(expected));
        assert_eq!(bounds_first.values.tight_bounds.get(), Some(&expected));
    }

    #[test]
    fn try_ray_geometry_populates_leaves_when_only_bounds_are_cached() {
        let face = Face::new(
            crate::geometry::Handle::new(
                crate::geometry::SurfaceKey::from_parts(1, 1).expect("a nonzero key"),
                Arc::new(crate::geometry::Surface::Torus(
                    crate::geometry::Torus::new(2., 1.).expect("the ring torus is regular"),
                )),
            ),
            golf_spaces::Rigid::IDENTITY,
            true,
            Vec::new(),
            crate::geometry::BASE_TOLERANCE,
        );
        let fresh = face.uncached();
        let query = face.uncached();
        prepared_cell(&query)
            .set(Box::new(fresh.prepared().expect("fresh prepared").clone()))
            .expect("empty cell");
        query
            .values
            .bounds
            .set(fresh.bounds_local().expect("fresh bounds"))
            .expect("empty cell");
        assert!(query.values.leaves.get().is_none());

        let geometry = query
            .try_ray_geometry_local()
            .expect("valid read")
            .expect("parametric geometry");
        let kept = query
            .values
            .leaves
            .get()
            .expect("fallback populated leaves");
        assert!(Arc::ptr_eq(
            kept,
            geometry.leaves.as_ref().expect("ray geometry has leaves")
        ));
        let fresh_parts = crate::geometry::FaceLeafParts::of_face(
            face.surface_local().geometry.as_ref(),
            &geometry.domain,
        )
        .expect("fresh torus leaf parts");
        let kept_parts = geometry.leaf_parts().expect("reused torus leaf parts");
        assert_eq!(kept_parts.parts().count(), fresh_parts.parts().count());
    }

    #[test]
    fn trimmed_face_parametric_geometry_reuses_held_leaves() {
        let torus = crate::geometry::Surface::Torus(
            crate::geometry::Torus::new(2., 1.).expect("regular torus"),
        );
        let surface_handle = crate::geometry::Handle::new(
            crate::geometry::SurfaceKey::from_parts(2, 1).expect("nonzero key"),
            Arc::new(torus),
        );
        let placed = crate::geometry::Placed::borrowing(
            surface_handle.pointer.as_ref(),
            golf_spaces::Rigid::IDENTITY,
        );
        let corners_uv = [
            golf_spaces::Point2::new(0.2, 0.2),
            golf_spaces::Point2::new(1.2, 0.2),
            golf_spaces::Point2::new(1.2, 1.2),
            golf_spaces::Point2::new(0.2, 1.2),
        ];
        let vertices = corners_uv
            .iter()
            .enumerate()
            .map(|(i, uv)| {
                crate::geometry::Handle::new(
                    crate::geometry::VertexKey::from_parts(i as u32 + 1, 1).expect("nonzero key"),
                    Arc::new(crate::geometry::Vertex {
                        point_local: placed.point(crate::geometry::UVmm(*uv)),
                        tolerance: crate::geometry::BASE_TOLERANCE,
                        maximum: false,
                    }),
                )
            })
            .collect::<Vec<_>>();
        let coedges = (0..4)
            .map(|i| {
                let a = corners_uv[i];
                let b = corners_uv[(i + 1) % 4];
                let delta = b - a;
                let len = delta.length();
                let dir = delta / len;
                let pcurve = Arc::new(crate::geometry::Pcurve::new(
                    crate::geometry::Curve::Line(
                        crate::geometry::Line::new(len).expect("positive length"),
                    ),
                    golf_spaces::Rigid::new(golf_spaces::Isometry2 {
                        rotation: golf_spaces::Rotation2::from_cos_sin_unchecked(dir.x, dir.y),
                        translation: a,
                    })
                    .expect("valid test placement"),
                ));
                let curve = crate::geometry::Handle::new(
                    crate::geometry::CurveKey::from_parts(i as u32 + 1, 1).expect("nonzero key"),
                    Arc::new(
                        crate::geometry::StoredCurve::on_surface_at_depth(
                            surface_handle.clone(),
                            pcurve,
                            1,
                        )
                        .expect("zero-origin pcurve"),
                    ),
                );
                let edge = crate::geometry::Handle::new(
                    crate::geometry::EdgeKey::from_parts(i as u32 + 1, 1).expect("nonzero key"),
                    Arc::new(crate::geometry::Edge::new(
                        curve,
                        golf_spaces::Rigid::IDENTITY,
                        (crate::geometry::Umm(0.), crate::geometry::Umm(len)),
                        [vertices[i].clone(), vertices[(i + 1) % 4].clone()],
                        crate::geometry::BASE_TOLERANCE,
                        false,
                    )),
                );
                crate::geometry::Coedge::new(edge, false)
            })
            .collect::<Vec<_>>();
        let face = Face::new(
            surface_handle,
            golf_spaces::Rigid::IDENTITY,
            true,
            vec![coedges],
            crate::geometry::BASE_TOLERANCE,
        );
        let query = face.uncached();
        let parametric = query
            .parametric_geometry_local()
            .expect("trimmed torus has parametric geometry");
        let kept_leaves = query
            .values
            .leaves
            .get()
            .expect("parametric_geometry warms leaves via bounds");
        assert!(Arc::ptr_eq(
            kept_leaves,
            parametric.leaves.as_ref().expect("reused held leaves")
        ));
        let reused_parts = parametric.leaf_parts().expect("reused leaf parts");
        let fresh_parts = crate::geometry::FaceLeafParts::of_face(
            face.surface_local().geometry.as_ref(),
            &parametric.domain,
        )
        .expect("fresh trimmed leaf parts");
        assert_eq!(reused_parts.parts().count(), fresh_parts.parts().count());
        assert!(!reused_parts.is_empty());
    }
}
