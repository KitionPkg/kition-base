//! Text warp (`KitDrawing 1.3`, art text): a text body laid out flat in its box, then bent by a
//! DrawingML preset (`a:prstTxWarp@prst`).
//!
//! A preset has one band or more, and each line of the text goes in one of them ([`Warp`]). A band
//! is either two curves, the text's top and bottom, with the text stretched between them, or one
//! curve the letters are set along as they are. The curves are those of ECMA-376 Part 1, Annex D;
//! a text is spread evenly along their length. [`Warp::set`] places the letters of a whole text.

use kurbo::{BezPath, PathEl, Point};

mod curves;
pub mod follow;
mod set;

pub use curves::{Band, Curve, Guide, Side};
pub use set::{Align, Fill, Letter, Line, Size};

/// The presets this module bends text by, as `a:prstTxWarp@prst` names them.
pub const WARPS: [&str; 40] = [
    "textPlain",
    "textStop",
    "textTriangle",
    "textTriangleInverted",
    "textChevron",
    "textChevronInverted",
    "textRingInside",
    "textRingOutside",
    "textArchUp",
    "textArchDown",
    "textCircle",
    "textButton",
    "textArchUpPour",
    "textArchDownPour",
    "textCirclePour",
    "textButtonPour",
    "textCurveUp",
    "textCurveDown",
    "textCanUp",
    "textCanDown",
    "textWave1",
    "textWave2",
    "textDoubleWave1",
    "textWave4",
    "textInflate",
    "textDeflate",
    "textInflateBottom",
    "textDeflateBottom",
    "textInflateTop",
    "textDeflateTop",
    "textDeflateInflate",
    "textDeflateInflateDeflate",
    "textFadeRight",
    "textFadeLeft",
    "textFadeUp",
    "textFadeDown",
    "textSlantUp",
    "textSlantDown",
    "textCascadeUp",
    "textCascadeDown",
];

/// Is `name` a warp this module bends text by?
pub fn is_warp(name: &str) -> bool {
    WARPS.contains(&name)
}

/// A preset with the curves it has in a box.
#[derive(Clone, Debug)]
pub struct Warp {
    w: f64,
    h: f64,
    bands: Vec<Band>,
    /// It leaves a text as it is.
    plain: bool,
}

impl Warp {
    /// `preset` in a `w` × `h` box, with its adjust values by guide name (its defaults where
    /// `adjust` has none, and the nearest it allows for one out of its range). `None` for a preset
    /// that is not known and for an empty box.
    pub fn new(preset: &str, adjust: &[(String, f64)], w: f64, h: f64) -> Option<Self> {
        if !(w > 0.0 && h > 0.0 && w.is_finite() && h.is_finite()) {
            return None;
        }
        let bands = curves::bands(preset, adjust, w, h);
        let plain = preset == "textPlain"
            && matches!(bands.as_slice(), [Band::Between(top, _)] if top.at(0.0).distance(Point::ZERO) < 1e-9 && top.at(1.0).distance(Point::new(w, 0.0)) < 1e-9);
        (!bands.is_empty()).then_some(Self { w, h, bands, plain })
    }

    /// What its text goes in, from the top.
    pub fn bands(&self) -> &[Band] {
        &self.bands
    }

    /// Which band line `line` of a text of `lines` goes in: as many lines in each as can be, one
    /// more in the first ones where they don't come out even.
    pub fn band_of(&self, line: usize, lines: usize) -> usize {
        let bands = self.bands.len().max(1);
        let (each, more) = (lines / bands, lines % bands);
        let first = more * (each + 1);
        if line < first { line / (each + 1) } else { more + (line - first) / each.max(1) }.min(bands - 1)
    }

    /// Where point `p` of a text laid out flat in the box goes in `band` ([`Band::Between`]).
    fn point_in(&self, band: &Band, p: Point) -> Point {
        let (u, v) = (p.x / self.w, p.y / self.h);
        match band {
            Band::Between(top, bottom) => top.at(u).lerp(bottom.at(u), v),
            Band::Along(Guide::Arc(path), side) => {
                // Bent along the arc: the whole of it is as deep as its ring.
                let s = if *side == Side::Above { 0.55 + 0.45 * v.clamp(-1.0, 2.0) } else { 1.0 - 0.45 * v.clamp(-1.0, 2.0) };
                let middle = Point::new(self.w / 2.0, self.h / 2.0);
                path.at(u).map_or(p, |at| middle + (at - middle) * s)
            }
            Band::Along(Guide::Level(..), _) => p,
        }
    }

    /// Path `path` of a text laid out flat in the box, as it is in `band`: flattened to short lines
    /// first, so straight strokes curve with it.
    pub fn bend(&self, band: usize, path: &BezPath) -> BezPath {
        let Some(band) = self.bands.get(band).filter(|_| !self.plain) else { return path.clone() };
        let tolerance = (self.w.min(self.h) / 400.0).clamp(0.05, 1.0);
        let mut out = BezPath::new();
        let mut last = Point::ZERO;
        let step = (self.w.max(self.h) / 200.0).max(0.5);
        kurbo::flatten(path.iter(), tolerance, |el| match el {
            PathEl::MoveTo(p) => {
                out.move_to(self.point_in(band, p));
                last = p;
            }
            PathEl::LineTo(p) => {
                // Long straight runs are split so they bend too.
                let n = ((p - last).hypot() / step).ceil().clamp(1.0, 64.0) as usize;
                for k in 1..=n {
                    let q = last.lerp(p, k as f64 / n as f64);
                    out.line_to(self.point_in(band, q));
                }
                last = p;
            }
            PathEl::ClosePath => out.close_path(),
            _ => {}
        });
        out
    }
}

/// Where point `p` of text laid out flat in a `w` × `h` box goes once bent by `preset` at its
/// default adjust values; `p` unchanged for an unknown preset or an empty box.
pub fn warp_point(preset: &str, w: f64, h: f64, p: Point) -> Point {
    warp_point_adj(preset, &[], w, h, p)
}

/// [`warp_point`] with the preset's adjust values by guide name (`adj`, `adj1`), as the file or
/// `drawing.text` gives them. All of the text goes in the preset's first band.
pub fn warp_point_adj(preset: &str, adjust: &[(String, f64)], w: f64, h: f64, p: Point) -> Point {
    if !p.is_finite() {
        return p;
    }
    let warp = Warp::new(preset, adjust, w, h).filter(|warp| !warp.plain);
    warp.as_ref().and_then(|warp| Some(warp.point_in(warp.bands.first()?, p))).unwrap_or(p)
}

/// Path `path` (text outlines laid out flat in a `w` × `h` box) bent by `preset`: flattened to
/// short lines first, so straight strokes curve with the warp.
pub fn warp_path(preset: &str, w: f64, h: f64, path: &BezPath) -> BezPath {
    warp_path_adj(preset, &[], w, h, path)
}

/// [`warp_path`] with the preset's adjust values ([`warp_point_adj`]).
pub fn warp_path_adj(preset: &str, adjust: &[(String, f64)], w: f64, h: f64, path: &BezPath) -> BezPath {
    Warp::new(preset, adjust, w, h).map_or_else(|| path.clone(), |warp| warp.bend(0, path))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn envelopes_bend_the_text_between_their_curves() {
        let (w, h) = (200.0, 100.0);
        // Plain leaves text as it is.
        assert_eq!(warp_point("textPlain", w, h, Point::new(30.0, 40.0)), Point::new(30.0, 40.0));
        assert_eq!(warp_point("bogus", w, h, Point::new(30.0, 40.0)), Point::new(30.0, 40.0));
        // Inflate: tall in the middle, short at the edges.
        let top_mid = warp_point("textInflate", w, h, Point::new(100.0, 0.0));
        let top_edge = warp_point("textInflate", w, h, Point::new(0.0, 0.0));
        assert!(top_mid.y < top_edge.y, "{top_mid:?} {top_edge:?}");
        // Slant up: the right side is higher.
        assert!(warp_point("textSlantUp", w, h, Point::new(200.0, 50.0)).y < warp_point("textSlantUp", w, h, Point::new(0.0, 50.0)).y);
        // Every envelope keeps the text inside the box, top above bottom.
        let round = |n: &str| ["textArch", "textCircle", "textButton"].iter().any(|own| n.starts_with(own));
        for name in WARPS.iter().filter(|n| !round(n)) {
            let warp = Warp::new(name, &[], 1.0, 1.0).unwrap();
            for band in warp.bands() {
                let Band::Between(top, bottom) = band else { panic!("{name} is set along a curve") };
                for k in 0..=20 {
                    let t = k as f64 / 20.0;
                    let (top, bottom) = (top.at(t).y, bottom.at(t).y);
                    let inside = 0.0..=1.0;
                    assert!(inside.contains(&top) && inside.contains(&bottom) && top < bottom, "{name} at {t}: {top} {bottom}");
                }
            }
        }
    }

    #[test]
    fn arches_follow_the_ellipse_and_paths_bend_with_them() {
        let (w, h) = (200.0, 100.0);
        // Arch up: the middle of the text's top is at the top of the box, its ends at the sides.
        let top = warp_point("textArchUp", w, h, Point::new(100.0, 0.0));
        assert!((top.x - 100.0).abs() < 1e-6 && top.y.abs() < 1e-6, "{top:?}");
        let left = warp_point("textArchUp", w, h, Point::new(0.0, 0.0));
        assert!(left.x.abs() < 1e-6 && (left.y - 50.0).abs() < 1e-6, "{left:?}");
        // Arch down: the middle at the bottom.
        let bottom = warp_point("textArchDown", w, h, Point::new(100.0, 100.0));
        assert!((bottom.y - 100.0).abs() < 1e-6, "{bottom:?}");
        // A straight baseline across the box bends into a curve.
        let mut line = BezPath::new();
        line.move_to((0.0, 80.0));
        line.line_to((200.0, 80.0));
        let bent = warp_path("textArchUp", w, h, &line);
        let ys: Vec<f64> = bent.elements().iter().filter_map(|e| if let PathEl::LineTo(p) = e { Some(p.y) } else { None }).collect();
        assert!(ys.len() > 10 && ys.iter().cloned().fold(f64::MAX, f64::min) < ys[0] - 10.0, "{ys:?}");
        assert_eq!(warp_path("textPlain", w, h, &line), line);
    }

    #[test]
    fn adjust_values_change_the_bend_and_defaults_keep_it() {
        let (w, h) = (200.0, 100.0);
        let at = |preset: &str, adj: &[(String, f64)], x: f64, y: f64| warp_point_adj(preset, adj, w, h, Point::new(x, y));
        let adj = |v: f64| vec![("adj".to_string(), v)];
        // The defaults, given or not, bend alike.
        for (name, d) in [("textInflate", 18_750.0), ("textArchUp", 10_800_000.0), ("textWave1", 12_500.0), ("textArchDown", 0.0)] {
            let key = if name == "textWave1" { "adj1" } else { "adj" };
            assert_eq!(at(name, &[(key.to_string(), d)], 30.0, 10.0), warp_point(name, w, h, Point::new(30.0, 10.0)), "{name}");
        }
        // A deeper inflate pinches the edges more; a flatter arch keeps its ends higher.
        assert!(at("textInflate", &adj(30_000.0), 0.0, 0.0).y > at("textInflate", &[], 0.0, 0.0).y);
        assert!(at("textArchUp", &adj(13_500_000.0), 0.0, 0.0).y < at("textArchUp", &[], 0.0, 0.0).y);
        // A bigger wave swings further.
        assert!(at("textWave1", &[("adj1".to_string(), 20_000.0)], 50.0, 0.0).y > at("textWave1", &[], 50.0, 0.0).y);
        // Arch down still runs left to right along the bottom.
        assert!(at("textArchDown", &[], 0.0, 100.0).x < at("textArchDown", &[], 200.0, 100.0).x);
        assert!((at("textArchDown", &[], 100.0, 100.0).y - 100.0).abs() < 1e-6);
        // Wild values stay inside the box.
        for v in [-1e12, 0.0, 1e12, f64::NAN] {
            for name in WARPS.iter().filter(|n| !n.starts_with("textArch") && **n != "textCircle") {
                let p = at(name, &adj(v), 120.0, 50.0);
                assert!(p.y.is_finite() && (-1.0..=101.0).contains(&p.y), "{name} {v}: {p:?}");
            }
        }
    }

    #[test]
    fn every_preset_has_the_curves_of_the_standard() {
        // In a 300 × 120 box, by the guide formulas of ECMA-376 Part 1, Annex D: where the first
        // band's top and bottom start, are in the middle and end.
        type Curves = [(f64, f64); 6];
        let (w, h) = (300.0, 120.0);
        let table: [(&str, Curves); 27] = [
            ("textPlain", [(0.0, 0.0), (150.0, 0.0), (300.0, 0.0), (0.0, 120.0), (150.0, 120.0), (300.0, 120.0)]),
            ("textStop", [(0.0, 30.0), (150.0, 0.0), (300.0, 30.0), (0.0, 90.0), (150.0, 120.0), (300.0, 90.0)]),
            ("textTriangle", [(0.0, 60.0), (150.0, 0.0), (300.0, 60.0), (0.0, 120.0), (150.0, 120.0), (300.0, 120.0)]),
            ("textTriangleInverted", [(0.0, 0.0), (150.0, 0.0), (300.0, 0.0), (0.0, 60.0), (150.0, 120.0), (300.0, 60.0)]),
            ("textChevron", [(0.0, 30.0), (150.0, 0.0), (300.0, 30.0), (0.0, 120.0), (150.0, 90.0), (300.0, 120.0)]),
            ("textChevronInverted", [(0.0, 0.0), (150.0, 30.0), (300.0, 0.0), (0.0, 90.0), (150.0, 120.0), (300.0, 90.0)]),
            ("textRingInside", [(0.0, 36.0), (300.0, 36.0), (0.0, 36.0), (0.0, 84.0), (300.0, 84.0), (0.0, 84.0)]),
            ("textRingOutside", [(0.0, 36.0), (300.0, 36.0), (0.0, 36.0), (0.0, 84.0), (300.0, 84.0), (0.0, 84.0)]),
            ("textArchUpPour", [(0.0, 60.0), (150.0, 0.0), (300.0, 60.0), (75.0, 60.0), (150.0, 30.0), (225.0, 60.0)]),
            ("textArchDownPour", [(112.5, 60.0), (150.0, 75.0), (187.5, 60.0), (0.0, 60.0), (150.0, 120.0), (300.0, 60.0)]),
            ("textCirclePour", [(0.0, 60.0), (300.0, 60.0), (0.0, 60.0), (75.0, 60.0), (225.0, 60.0), (75.0, 60.0)]),
            ("textButtonPour", [(0.0, 60.0), (150.0, 0.0), (300.0, 60.0), (75.0, 60.0), (150.0, 30.0), (225.0, 60.0)]),
            ("textCanUp", [(0.0, 17.143), (150.0, 0.0), (300.0, 17.143), (0.0, 120.0), (150.0, 102.857), (300.0, 120.0)]),
            ("textCanDown", [(0.0, 0.0), (150.0, 17.143), (300.0, 0.0), (0.0, 102.857), (150.0, 120.0), (300.0, 102.857)]),
            ("textWave1", [(0.0, 15.0), (150.0, 15.0), (300.0, 15.0), (0.0, 105.0), (150.0, 105.0), (300.0, 105.0)]),
            ("textDoubleWave1", [(0.0, 7.5), (150.0, 7.5), (300.0, 7.5), (0.0, 112.5), (150.0, 112.5), (300.0, 112.5)]),
            ("textInflate", [(0.0, 22.5), (150.0, 0.0), (300.0, 22.5), (0.0, 97.5), (150.0, 120.0), (300.0, 97.5)]),
            ("textDeflate", [(0.0, 0.0), (150.0, 22.5), (300.0, 0.0), (0.0, 120.0), (150.0, 97.5), (300.0, 120.0)]),
            ("textInflateBottom", [(0.0, 0.0), (150.0, 0.0), (300.0, 0.0), (0.0, 72.0), (150.0, 96.0), (300.0, 72.0)]),
            ("textDeflateBottom", [(0.0, 0.0), (150.0, 0.0), (300.0, 0.0), (0.0, 120.0), (150.0, 60.0), (300.0, 120.0)]),
            ("textInflateTop", [(0.0, 48.0), (150.0, 24.0), (300.0, 48.0), (0.0, 120.0), (150.0, 120.0), (300.0, 120.0)]),
            ("textDeflateTop", [(0.0, 0.0), (150.0, 60.0), (300.0, 0.0), (0.0, 120.0), (150.0, 120.0), (300.0, 120.0)]),
            ("textDeflateInflate", [(0.0, 0.0), (150.0, 0.0), (300.0, 0.0), (0.0, 54.0), (150.0, 36.0), (300.0, 54.0)]),
            ("textDeflateInflateDeflate", [(0.0, 0.0), (150.0, 0.0), (300.0, 0.0), (0.0, 36.0), (150.0, 26.4), (300.0, 36.0)]),
            ("textFadeUp", [(99.999, 0.0), (150.0, 0.0), (200.001, 0.0), (0.0, 120.0), (150.0, 120.0), (300.0, 120.0)]),
            ("textSlantUp", [(0.0, 66.666), (150.0, 33.333), (300.0, 0.0), (0.0, 120.0), (150.0, 86.667), (300.0, 53.334)]),
            ("textCascadeDown", [(0.0, 0.0), (150.0, 8.333), (300.0, 16.667), (0.0, 53.333), (150.0, 86.667), (300.0, 120.0)]),
        ];
        for (name, curves) in table {
            let warp = Warp::new(name, &[], w, h).unwrap();
            let Some(Band::Between(top, bottom)) = warp.bands().first() else { panic!("{name} is set along a curve") };
            let at = [top.at(0.0), top.at(0.5), top.at(1.0), bottom.at(0.0), bottom.at(0.5), bottom.at(1.0)];
            for (at, want) in at.into_iter().zip(curves) {
                assert!(at.distance(want.into()) < 0.01, "{name}: {at:?} for {want:?}");
            }
        }
        // The waves go up first, or down first.
        let crest = |name: &str| warp_point(name, w, h, Point::new(75.0, 0.0)).y;
        assert!(crest("textWave1") < 1.0 && crest("textWave2") > 29.0, "{} {}", crest("textWave1"), crest("textWave2"));
        // Every name has its bands, whatever its adjust values are.
        for name in WARPS {
            for v in [-1e12, 0.0, 30_000.0, 9_000_000.0, 1e12] {
                let bands = Warp::new(name, &[("adj1".into(), v), ("adj2".into(), v)], w, h).unwrap();
                assert!(!bands.bands().is_empty(), "{name} {v}");
            }
        }
        assert!(Warp::new("bogus", &[], w, h).is_none() && Warp::new("textStop", &[], 0.0, h).is_none());
    }

    #[test]
    fn a_can_as_flat_as_it_goes_has_level_curves_from_side_to_side() {
        for (name, adjust) in [("textCanDown", 0.0), ("textCanUp", 100_000.0)] {
            let warp = Warp::new(name, &[("adj".into(), adjust)], 200.0, 100.0).unwrap();
            let [Band::Between(top, bottom)] = warp.bands() else { panic!("{name}") };
            for (curve, y) in [(top, 0.0), (bottom, 100.0)] {
                for t in [0.0, 0.25, 0.5, 0.75, 1.0] {
                    let p = curve.at(t);
                    assert!((p.y - y).abs() < 1e-6 && (p.x - 200.0 * t).abs() < 2.0, "{name} at {t}: {p:?}");
                }
            }
        }
    }

    #[test]
    fn text_is_spread_evenly_along_its_curves() {
        // The sides of the octagon are longer than they are wide: less of the text is over the
        // level part than a third of it.
        let (w, h) = (300.0, 300.0);
        let side = 100.0 * (1.0f64 + 0.75 * 0.75).sqrt();
        let corner = side / (2.0 * side + 100.0);
        let at = warp_point("textStop", w, h, Point::new(w * corner, 0.0));
        assert!(at.distance(Point::new(100.0, 0.0)) < 1e-6, "{at:?}");
        // So a stroke between two curves of different lengths leans.
        let (top, foot) = (warp_point("textCurveUp", w, h, Point::new(75.0, 0.0)), warp_point("textCurveUp", w, h, Point::new(75.0, h)));
        assert!((top.x - foot.x).abs() > 5.0, "{top:?} {foot:?}");
    }

    #[test]
    fn lines_go_into_the_bands_from_the_top_as_evenly_as_they_can() {
        let placed = |name: &str, lines: usize| {
            let warp = Warp::new(name, &[], 200.0, 100.0).unwrap();
            (0..lines).map(|line| warp.band_of(line, lines)).collect::<Vec<_>>()
        };
        assert_eq!(placed("textInflate", 3), [0, 0, 0]);
        assert_eq!(placed("textDeflateInflate", 1), [0]);
        assert_eq!(placed("textDeflateInflate", 5), [0, 0, 0, 1, 1]);
        assert_eq!(placed("textButton", 2), [0, 1]);
        assert_eq!(placed("textButtonPour", 5), [0, 0, 1, 1, 2]);
        assert_eq!(placed("textDeflateInflateDeflate", 7), [0, 0, 0, 1, 1, 2, 2]);
    }
}
