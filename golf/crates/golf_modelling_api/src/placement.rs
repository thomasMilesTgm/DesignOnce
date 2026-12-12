/* Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 */

use core::ops::Mul;

use golf_core::geometry::Axis;
use golf_spaces::Coords;
use golf_spaces::Isometry3;
use golf_spaces::Matrix3;
use golf_spaces::PlacementError;
use golf_spaces::Point3;
use golf_spaces::Rigid;
use golf_spaces::Rotation3;
use golf_spaces::Vector3;

use crate::ModelError;
use crate::Result;

/// The minimum length of the supplied plane normal.
const SHORTEST_DIRECTION: f64 = 1e-12;
/// How far from parallel or perpendicular two unit directions may be and still count as such.
pub(crate) const ANGULAR_TOLERANCE: f64 = 1e-9;

/// A rotation followed by a translation, in millimetres.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Location(Rigid<Isometry3>);

impl Location {
    /// The location that moves nothing.
    pub const IDENTITY: Location = Location(Rigid::IDENTITY);

    /// The location that `pose` moves by.
    ///
    /// # Errors
    ///
    /// [`InvalidArgument`](crate::ErrorKind::InvalidArgument) where the translation is not finite
    /// or the rotation is not a unit rotation.
    pub fn from_pose(pose: Isometry3) -> Result<Self> {
        Ok(Self(Rigid::new(pose).map_err(placement_error)?))
    }

    /// The rigid motion this location moves by.
    pub fn pose(self) -> Rigid<Isometry3> {
        self.0
    }

    /// The location that moves by `x`, `y` and `z` millimetres, without turning.
    ///
    /// # Errors
    ///
    /// [`InvalidArgument`](crate::ErrorKind::InvalidArgument) where a value is not finite.
    pub fn translation(x: f64, y: f64, z: f64) -> Result<Self> {
        Self::from_pose(Isometry3::translation(x, y, z))
    }

    /// The location that turns by `x` degrees about the x axis, then `y` about the turned y axis,
    /// then `z` about the turned z axis.
    ///
    /// # Errors
    ///
    /// [`InvalidArgument`](crate::ErrorKind::InvalidArgument) where an angle is not finite.
    pub fn rotation(x: f64, y: f64, z: f64) -> Result<Self> {
        let turn = Rotation3::from_rotation_x(x.to_radians())
            * Rotation3::from_rotation_y(y.to_radians())
            * Rotation3::from_rotation_z(z.to_radians());
        Self::from_pose(Isometry3::from_rotation(turn))
    }

    /// The location that turns by `angle` degrees about `axis`, anticlockwise looking against its
    /// direction.
    ///
    /// # Errors
    ///
    /// [`InvalidArgument`](crate::ErrorKind::InvalidArgument) where `angle` is not finite.
    pub fn about(axis: &Axis, angle: f64) -> Result<Self> {
        let turn = Rotation3::from_axis_angle(axis.direction(), angle.to_radians());
        Self::from_pose(Isometry3::from_parts(
            axis.origin() - turn * axis.origin(),
            turn,
        ))
    }

    /// `x_count` by `y_count` locations `x_spacing` and `y_spacing` apart on the XY plane, centred
    /// on the origin, running along y for each x in turn.
    pub fn grid(
        x_spacing: f64,
        y_spacing: f64,
        x_count: usize,
        y_count: usize,
    ) -> Result<Vec<Self>> {
        let start = |spacing: f64, count: usize| -spacing * (count.saturating_sub(1)) as f64 / 2.;
        let (x0, y0) = (start(x_spacing, x_count), start(y_spacing, y_count));
        (0..x_count)
            .flat_map(|i| {
                (0..y_count).map(move |j| {
                    Self::translation(x0 + i as f64 * x_spacing, y0 + j as f64 * y_spacing, 0.)
                })
            })
            .collect()
    }

    /// `count` locations on the circle of `radius` about the z axis, from `start_angle` degrees
    /// round, spread evenly over `angular_range` degrees with no location at its end. Each is
    /// turned about z by its angle where `rotate`.
    pub fn polar(
        radius: f64,
        count: usize,
        start_angle: f64,
        angular_range: f64,
        rotate: bool,
    ) -> Result<Vec<Self>> {
        (0..count)
            .map(|i| {
                let angle = start_angle + angular_range * i as f64 / count as f64;
                let (sin, cos) = golf_spaces::real::sin_cos(angle.to_radians());
                let at = Self::translation(radius * cos, radius * sin, 0.)?;
                match rotate {
                    true => at * Self::rotation(0., 0., angle)?,
                    false => Ok(at),
                }
            })
            .collect()
    }

    /// Where this location takes the origin.
    pub fn position(&self) -> Point3 {
        self.0.translation()
    }

    /// The rotation's matrix, its columns the turned x, y and z axes.
    pub fn matrix(&self) -> Matrix3 {
        Matrix3::from_quat(self.0.rotation())
    }

    /// The location that moves back to where this one moves from.
    ///
    /// # Errors
    ///
    /// [`InvalidArgument`](crate::ErrorKind::InvalidArgument) where the result is outside the
    /// finite coordinate range.
    pub fn inverse(&self) -> Result<Self> {
        Ok(Self(self.0.inverse().map_err(placement_error)?))
    }

    /// The point `p` moved by this location.
    pub fn point(&self, p: Point3) -> Point3 {
        self.0.transform_point(p)
    }

    /// The direction `v` turned by this location's rotation.
    pub fn vector(&self, v: Vector3) -> Vector3 {
        self.0.transform_vector(v)
    }
}

impl From<Rigid<Isometry3>> for Location {
    fn from(pose: Rigid<Isometry3>) -> Self {
        Self(pose)
    }
}

/// `a * b` moves by `b`, then by `a`.
impl Mul for Location {
    type Output = Result<Location>;

    fn mul(self, other: Location) -> Result<Location> {
        Ok(Location(self.0.compose(other.0).map_err(placement_error)?))
    }
}

fn placement_error(error: PlacementError) -> ModelError {
    ModelError::invalid("placement", error.to_string())
}

/// A plane: an origin and unit, perpendicular x and z directions; y is z across x.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Plane {
    pub(crate) origin: Point3,
    pub(crate) x_dir: Vector3,
    pub(crate) z_dir: Vector3,
}

impl Plane {
    /// The plane through the origin with x along +x and normal +z.
    pub const XY: Plane = Plane::at_origin(Vector3::X, Vector3::Z);
    /// The plane through the origin with x along +y and normal +x.
    pub const YZ: Plane = Plane::at_origin(Vector3::Y, Vector3::X);
    /// The plane through the origin with x along +z and normal +y.
    pub const ZX: Plane = Plane::at_origin(Vector3::Z, Vector3::Y);
    /// The plane through the origin with x along +x and normal -y.
    pub const XZ: Plane = Plane::at_origin(Vector3::X, Vector3::NEG_Y);
    /// The plane through the origin with x along +y and normal -z.
    pub const YX: Plane = Plane::at_origin(Vector3::Y, Vector3::NEG_Z);
    /// The plane through the origin with x along +z and normal -x.
    pub const ZY: Plane = Plane::at_origin(Vector3::Z, Vector3::NEG_X);
    /// The front plane, [`XZ`](Self::XZ): normal -y.
    pub const FRONT: Plane = Plane::XZ;
    /// The back plane: x along -x and normal +y.
    pub const BACK: Plane = Plane::at_origin(Vector3::NEG_X, Vector3::Y);
    /// The left plane: x along -y and normal -x.
    pub const LEFT: Plane = Plane::at_origin(Vector3::NEG_Y, Vector3::NEG_X);
    /// The right plane, [`YZ`](Self::YZ): normal +x.
    pub const RIGHT: Plane = Plane::YZ;
    /// The top plane, [`XY`](Self::XY): normal +z.
    pub const TOP: Plane = Plane::XY;
    /// The bottom plane: x along +x and normal -z.
    pub const BOTTOM: Plane = Plane::at_origin(Vector3::X, Vector3::NEG_Z);

    const fn at_origin(x_dir: Vector3, z_dir: Vector3) -> Self {
        Plane {
            origin: Point3::ZERO,
            x_dir,
            z_dir,
        }
    }

    /// A plane through `origin` with normal `z_dir`. `x_dir` is taken into the plane, and both
    /// directions are scaled to unit length.
    ///
    /// # Errors
    ///
    /// [`InvalidArgument`](crate::ErrorKind::InvalidArgument) where `origin` is not finite, a
    /// direction is zero, or `x_dir` is along `z_dir`.
    pub fn new(origin: Point3, x_dir: Vector3, z_dir: Vector3) -> Result<Self> {
        if !origin.is_finite() {
            return Err(placement_error(PlacementError::Invalid));
        }
        let z_dir = unit(z_dir, SHORTEST_DIRECTION, "plane's normal")?;
        let x_dir = unit(
            x_dir - z_dir * x_dir.dot(z_dir),
            golf_spaces::rounding::of(x_dir.length()),
            "plane's x direction",
        )?;
        Ok(Self {
            origin,
            x_dir,
            z_dir,
        })
    }

    /// The plane's origin, in millimetres.
    pub fn origin(&self) -> Point3 {
        self.origin
    }

    /// The plane's unit x direction.
    pub fn x_dir(&self) -> Vector3 {
        self.x_dir
    }

    /// The plane's unit normal.
    pub fn z_dir(&self) -> Vector3 {
        self.z_dir
    }

    /// The plane's unit y direction: the normal across the x direction.
    pub fn y_dir(&self) -> Vector3 {
        self.z_dir.cross(self.x_dir)
    }

    /// The location that takes the XY plane to this one.
    pub fn location(&self) -> Result<Location> {
        let turn = Rotation3::from_mat3(&Matrix3::from_cols(self.x_dir, self.y_dir(), self.z_dir));
        Location::from_pose(Isometry3::from_parts(self.origin, turn))
    }

    /// The plane that `location` takes the XY plane to.
    pub fn from_location(location: &Location) -> Self {
        Self {
            origin: location.position(),
            x_dir: location.vector(Vector3::X),
            z_dir: location.vector(Vector3::Z),
        }
    }

    /// The plane moved by `location`, given in world coordinates.
    ///
    /// # Errors
    ///
    /// [`InvalidArgument`](crate::ErrorKind::InvalidArgument) where the result is outside the
    /// finite coordinate range.
    pub fn moved(&self, location: &Location) -> Result<Self> {
        Ok(Self::from_location(&(*location * self.location()?)?))
    }

    /// The plane moved by `location`, given in this plane's own coordinates.
    ///
    /// # Errors
    ///
    /// [`InvalidArgument`](crate::ErrorKind::InvalidArgument) where the result is outside the
    /// finite coordinate range.
    pub fn moved_local(&self, location: &Location) -> Result<Self> {
        Ok(Self::from_location(&(self.location()? * *location)?))
    }

    /// The plane moved `distance` millimetres along its normal.
    ///
    /// # Errors
    ///
    /// [`InvalidArgument`](crate::ErrorKind::InvalidArgument) where the result is outside the
    /// finite coordinate range.
    pub fn offset(&self, distance: f64) -> Result<Self> {
        let origin = self.origin + self.z_dir * distance;
        if !origin.is_finite() {
            return Err(placement_error(PlacementError::Overflow));
        }
        Ok(Self { origin, ..*self })
    }

    /// The point at `p` in this plane's coordinates.
    pub fn to_world(&self, p: Point3) -> Point3 {
        self.origin + self.x_dir * p.x + self.y_dir() * p.y + self.z_dir * p.z
    }

    /// The coordinates of `p` in this plane.
    pub fn to_local(&self, p: Point3) -> Point3 {
        let d = p - self.origin;
        Point3::new(d.dot(self.x_dir), d.dot(self.y_dir()), d.dot(self.z_dir))
    }

    pub(crate) fn isometry(&self) -> Result<Rigid<Isometry3>> {
        Ok(self.location()?.0)
    }
}

/// Where a shape is put along one axis, by its bounding box.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Align {
    /// The box's lowest side at zero.
    Min,
    /// The box's middle at zero.
    Centre,
    /// The box's highest side at zero.
    Max,
}

/// The move that aligns a box from `min` to `max` as `align` says, axis by axis; `None` leaves an
/// axis where it is.
pub(crate) fn align_offset<const N: usize>(
    min: [f64; N],
    max: [f64; N],
    align: [Option<Align>; N],
) -> [f64; N] {
    core::array::from_fn(|i| match align[i] {
        None => 0.,
        Some(Align::Min) => -min[i],
        Some(Align::Centre) => -(min[i] + max[i]) / 2.,
        Some(Align::Max) => -max[i],
    })
}

fn unit(v: Vector3, minimum: f64, what: &str) -> Result<Vector3> {
    v.try_normalize_over(minimum)
        .ok_or_else(|| ModelError::invalid("placement", format!("the {what} has no direction")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_planes_x_direction_must_be_resolvable_at_its_input_length() {
        let plane = |x| Plane::new(Point3::ZERO, Vector3::new(x, 0., 1e9), Vector3::Z);
        assert!(plane(0.0005).is_err());
        assert_eq!(
            plane(0.002).expect("distinct directions").x_dir(),
            Vector3::X
        );
        assert_eq!(
            Plane::new(Point3::ZERO, Vector3::X * 1e-15, Vector3::Z)
                .expect("perpendicular directions")
                .x_dir(),
            Vector3::X
        );
    }
}
