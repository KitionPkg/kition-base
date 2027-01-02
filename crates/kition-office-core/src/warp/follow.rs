//! Single-path art text geometry. Unlike a two-path envelope, this path locates shaped
//! clusters; it does not deform points within a glyph. Font layout remains in the kit.
//!
//! Arc start/sweep and radii follow ECMA-376 Part 1 Annex D's textArchUp/textArchDown
//! definitions. Two-path envelope mappings use a separate placement contract.

use kurbo::{Point, Vec2};

use super::curves::{Arc, TURN, arch_down, arch_up};

const STEPS: usize = 256;

/// A point on a single-path warp and its unit tangent in reading-path direction.
#[derive(Clone, Copy, Debug)]
pub struct PathSample {
    pub point: Point,
    pub tangent: Vec2,
}

/// A finite elliptical guide path with a bounded arc-length lookup table.
/// Coordinates are local to the supplied box; no font size or device transform is applied.
#[derive(Clone, Debug)]
pub struct FollowPath {
    arc: Arc,
    center: Point,
    radii: Vec2,
    start: f64,
    sweep: f64,
    lengths: Vec<f64>,
}

impl FollowPath {
    /// Build only the independently verified single-path ArchUp/ArchDown presets.
    /// Other presets return None so callers retain their existing rendering behavior;
    /// [`super::Warp`] has the paths of every preset.
    pub fn from_preset(preset: &str, adjust: &[(String, f64)], width: f64, height: f64) -> Option<Self> {
        if !matches!(preset, "textArchUp" | "textArchDown") || !width.is_finite() || !height.is_finite() || width <= 0.0 || height <= 0.0 {
            return None;
        }
        let default = if preset == "textArchUp" { TURN / 2.0 } else { 0.0 };
        // These single-path definitions use adj, not the Pour presets' adj1/adj2.
        let a = adjust.iter().find(|(name, v)| name == "adj" && v.is_finite()).map_or(default, |(_, v)| *v).clamp(0.0, TURN - 1.0);
        let (start, sweep) = if preset == "textArchUp" { arch_up(a) } else { arch_down(a) };
        let radii = Vec2::new(width / 2.0, height / 2.0);
        Self::along(Arc { center: Point::new(radii.x, radii.y), radii, start, sweep })
    }

    /// The path along `arc`. DrawingML angles are radial bearings: they are converted to ellipse
    /// parameters before the arc's length is measured, as equal angular steps are not equal
    /// distances on an ellipse.
    pub(super) fn along(arc: Arc) -> Option<Self> {
        let (t0, t1) = arc.parameters();
        let mut path = Self { arc, center: arc.center, radii: arc.radii, start: t0, sweep: t1 - t0, lengths: Vec::with_capacity(STEPS + 1) };
        if !path.sweep.is_finite() || path.sweep.abs() < 1e-12 {
            return None;
        }
        path.lengths.push(0.0);
        let mut length = 0.0;
        for i in 0..STEPS {
            length += path.integral(i as f64 / STEPS as f64, (i + 1) as f64 / STEPS as f64);
            path.lengths.push(length);
        }
        (length.is_finite() && length > 0.0).then_some(path)
    }

    /// The path of the same arc of an ellipse whose half axes are `by` shorter (longer below 0).
    /// Past the middle they grow again, on the other side; they are never nothing.
    pub fn inset(&self, by: f64) -> Option<Self> {
        let less = |r: f64| (r - by).abs().max(r * 1e-3);
        Self::along(Arc { radii: Vec2::new(less(self.radii.x), less(self.radii.y)), ..self.arc })
    }

    /// Total path length in the box's units.
    pub fn length(&self) -> f64 {
        self.lengths.last().copied().unwrap_or(0.0)
    }

    /// The point `along` of its length from its start.
    pub(super) fn at(&self, along: f64) -> Option<Point> {
        self.sample(along * self.length()).map(|at| at.point)
    }

    fn speed(&self, u: f64) -> f64 {
        let t = self.start + self.sweep * u;
        (self.radii.x * t.sin()).hypot(self.radii.y * t.cos()) * self.sweep.abs()
    }

    fn integral(&self, a: f64, b: f64) -> f64 {
        (b - a) / 6.0 * (self.speed(a) + 4.0 * self.speed((a + b) / 2.0) + self.speed(b))
    }

    /// Sample by distance along the path. Out-of-range finite positions extend along
    /// the endpoint tangent, preserving overflow advances without stacking clusters.
    pub fn sample(&self, distance: f64) -> Option<PathSample> {
        if !distance.is_finite() {
            return None;
        }
        let length = self.length();
        let d = distance.clamp(0.0, length);
        let upper = self.lengths.partition_point(|v| *v < d).clamp(1, STEPS);
        let lower = upper - 1;
        let a = lower as f64 / STEPS as f64;
        let mut lo = a;
        let mut hi = upper as f64 / STEPS as f64;
        let base = *self.lengths.get(lower)?;
        for _ in 0..24 {
            let mid = (lo + hi) / 2.0;
            if base + self.integral(a, mid) < d {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        let u = if d == 0.0 {
            0.0
        } else if d == length {
            1.0
        } else {
            (lo + hi) / 2.0
        };
        let t = self.start + self.sweep * u;
        let v = Vec2::new(-self.radii.x * t.sin(), self.radii.y * t.cos()) * self.sweep.signum();
        let norm = v.hypot();
        if !norm.is_finite() || norm <= 0.0 {
            return None;
        }
        let tangent = v / norm;
        let point = self.center + Vec2::new(self.radii.x * t.cos(), self.radii.y * t.sin()) + tangent * (distance - d);
        point.is_finite().then_some(PathSample { point, tangent })
    }
}

#[cfg(test)]
mod tests;
