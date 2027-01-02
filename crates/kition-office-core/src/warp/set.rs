//! Setting a text in the bands of its warp: stretched between two curves, or letter by letter
//! along one.

use kurbo::{Affine, BezPath, Point, Rect, Shape as _, Vec2};

use super::Warp;
use super::curves::{Band, Guide, Side};

/// Where a line stands on the curve it is set along.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Align {
    #[default]
    Start,
    Middle,
    End,
}

/// A line of a text laid out flat.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Line {
    /// Where it starts and ends, with the room its letters have at their sides.
    pub start: f64,
    pub end: f64,
    pub baseline: f64,
    /// How far its font reaches above and below the baseline.
    pub above: f64,
    pub below: f64,
    pub align: Align,
}

/// A letter of a text laid out flat: what is drawn for it, and the room it has on its line.
#[derive(Clone, Debug, Default)]
pub struct Letter {
    /// Which line it is on.
    pub line: usize,
    pub start: f64,
    pub end: f64,
    pub path: BezPath,
}

/// What of the flat text fills the box between two curves, where it isn't the ink of its letters.
/// One that is much smaller than that ink is not used.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Fill {
    /// Its left and right.
    pub across: Option<(f64, f64)>,
    /// Its top and bottom, of a text in one band.
    pub down: Option<(f64, f64)>,
}

/// How large the letters along a curve are.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Size {
    /// As large as they are in the flat text.
    #[default]
    Own,
    /// By how much longer the curve is on the outer side of their lines than on the inner side:
    /// the more of its radius the lines take, the smaller. (Lines that take more than all of it have
    /// their inner side beyond its middle, where it grows again.)
    Fitted,
}

/// A line of text has a fifth more room along a curve than its font's own height.
const LINE_ROOM: f64 = 1.2;
/// The height above the baseline at which letters along a curve are as far apart as in the flat
/// text, as a part of their font's height.
const SPACED_AT: f64 = 0.2;
/// The smallest letters along a curve, as a part of their own size.
const LEAST_SIZE: f64 = 0.1;
/// The least of the ink of its letters that fills the box: what is stretched stays within reach of it.
const LEAST_FILL: f64 = 0.1;

fn ink<'a>(letters: impl Iterator<Item = &'a Letter>) -> Option<Rect> {
    let boxes = letters.filter(|l| !l.path.elements().is_empty()).map(|l| l.path.bounding_box());
    boxes.reduce(|a, b| a.union(b)).filter(|b| b.is_finite())
}

/// Whether a span is long enough to fill the box with letters that have the ink `of`.
fn fills(of: (f64, f64)) -> impl Fn(&(f64, f64)) -> bool {
    move |(from, to)| (to - from).is_finite() && to > from && to - from >= (of.1 - of.0) * LEAST_FILL
}

impl Warp {
    /// The `letters` of a text of `lines`, laid out flat anywhere, where they are in the box: one
    /// path for each. Between two curves the text is stretched over the box ([`Fill`]); along one
    /// its letters keep their form and turn with it.
    pub fn set(&self, lines: &[Line], letters: &[Letter], fill: Fill, size: Size) -> Vec<BezPath> {
        let bands = self.bands();
        let whole = ink(letters.iter()).unwrap_or_default();
        let across = fill.across.filter(fills((whole.x0, whole.x1))).unwrap_or((whole.x0, whole.x1));
        let count = lines.len().max(1);
        // Each band with the lines in it.
        let rows: Vec<std::ops::Range<usize>> = (0..bands.len())
            .map(|band| {
                let inside = |line: &usize| self.band_of(*line, count) == band;
                let first = (0..count).find(inside).unwrap_or(count);
                first..first + (first..count).take_while(inside).count()
            })
            .collect();
        let scale = match size {
            Size::Own => 1.0,
            Size::Fitted => bands.iter().zip(&rows).filter_map(|(band, rows)| fitted(band, lines.get(rows.clone())?)).fold(1.0, f64::min),
        };
        let stretched: Vec<Option<Affine>> = bands
            .iter()
            .zip(&rows)
            .map(|(band, rows)| {
                let Band::Between(..) = band else { return None };
                let own = ink(letters.iter().filter(|l| rows.contains(&l.line)))?;
                let (top, bottom) = fill.down.filter(|_| bands.len() == 1).filter(fills((own.y0, own.y1))).unwrap_or((own.y0, own.y1));
                let (wide, high) = (across.1 - across.0, bottom - top);
                (wide > 0.0 && high > 0.0).then(|| Affine::scale_non_uniform(self.w / wide, self.h / high) * Affine::translate((-across.0, -top)))
            })
            .collect();
        let put = |letter: &Letter| {
            let band = self.band_of(letter.line, count);
            match bands.get(band)? {
                Band::Between(..) => Some(self.bend(band, &((*stretched.get(band)?)? * &letter.path))),
                Band::Along(guide, side) => {
                    let rows = rows.get(band)?.clone();
                    let at = along(guide, *side, lines.get(rows.clone())?, letter.line.checked_sub(rows.start)?, letter, scale)?;
                    Some(at * &letter.path)
                }
            }
        };
        letters.iter().map(|letter| put(letter).unwrap_or_default()).collect()
    }
}

/// How much smaller letters along a curve are for `lines` by it: the ratio of the length it has
/// on their inner side to that on their outer side. `None` for a straight one.
fn fitted(band: &Band, lines: &[Line]) -> Option<f64> {
    let Band::Along(Guide::Arc(path), _) = band else { return None };
    let half = lines.iter().map(|l| l.above + l.below).fold(0.0, f64::max) * LINE_ROOM / 2.0;
    let more = lines.last()?.baseline - lines.first()?.baseline;
    let length = |by: f64| path.inset(by).map(|path| path.length());
    Some((length(half)? / length(-half - more.max(0.0))?).clamp(LEAST_SIZE, 1.0)).filter(|r| r.is_finite())
}

/// Where `letter` of line `at` of a band's `lines` goes along `guide`, drawn at `scale`.
fn along(guide: &Guide, side: Side, lines: &[Line], at: usize, letter: &Letter, scale: f64) -> Option<Affine> {
    let (line, first, last) = (lines.get(at)?, lines.first()?, lines.last()?);
    // Where the height at which the letters are spaced is on the side the text stands on, from the curve.
    let raised = SPACED_AT * (line.above + line.below);
    let down = match side {
        Side::Below => first.above + line.baseline - first.baseline - raised,
        Side::Above => line.baseline - last.baseline - last.below - raised,
        Side::On => line.baseline - (first.baseline + last.baseline) / 2.0,
    } * scale;
    let middle = (letter.start + letter.end) / 2.0;
    // How far along a curve of this length the letter's middle is.
    let far = |length: f64| {
        let wide = (line.end - line.start) * scale;
        // A line longer than its curve is set closer.
        let close = if wide > length { length / wide } else { 1.0 };
        let share = match line.align {
            Align::Start => 0.0,
            Align::Middle => 0.5,
            Align::End => 1.0,
        };
        (length - wide * close) * share + (middle - line.start) * scale * close
    };
    let (point, tangent) = match guide {
        Guide::Arc(path) => {
            let path = path.inset(down.abs())?;
            let at = path.sample(far(path.length()))?;
            (at.point, at.tangent)
        }
        Guide::Level(from, to) => {
            let length = from.distance(*to);
            let tangent = (*to - *from) / length;
            (*from + tangent * far(length) + Vec2::new(-tangent.y, tangent.x) * down, tangent)
        }
    };
    let turned = Affine::new([tangent.x, tangent.y, -tangent.y, tangent.x, point.x, point.y]);
    Some(turned * Affine::scale(scale) * Affine::translate(-Point::new(middle, line.baseline - raised).to_vec2())).filter(|at| at.is_finite())
}

#[cfg(test)]
mod tests;
