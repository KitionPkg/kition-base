//! The curves of the preset text warps, by the guide formulas of ECMA-376 Part 1, Annex D.

use kurbo::{Point, Vec2};

use super::follow::FollowPath;

/// A whole turn in DrawingML's angles, 60000ths of a degree.
pub(super) const TURN: f64 = 21_600_000.0;
const HALF: f64 = TURN / 2.0;
/// How many straight steps a piece of a curve is measured in.
const STEPS: usize = 192;

/// A curve that the top or the bottom of a text follows, by the distance along it.
#[derive(Clone, Debug)]
pub struct Curve {
    /// Its points, with how far along the curve each is, as a fraction of its length.
    points: Vec<(f64, Point)>,
}

impl Curve {
    fn through(points: Vec<Point>) -> Self {
        let mut length = 0.0;
        let mut last = points.first().copied().unwrap_or_default();
        let mut points: Vec<(f64, Point)> = points
            .into_iter()
            .map(|p| {
                length += (p - last).hypot();
                last = p;
                (length, p)
            })
            .collect();
        let whole = if length > 0.0 { length } else { 1.0 };
        points.iter_mut().for_each(|(at, _)| *at /= whole);
        Self { points }
    }

    fn arc(arc: &Arc) -> Self {
        Self::through((0..=2 * STEPS).map(|i| arc.at(i as f64 / (2 * STEPS) as f64)).collect())
    }

    /// Where it is at `along` of its length (0 its start, 1 its end); beyond its ends it goes on
    /// straight.
    pub fn at(&self, along: f64) -> Point {
        let i = self.points.partition_point(|(at, _)| *at < along).clamp(1, self.points.len().saturating_sub(1).max(1));
        match (self.points.get(i - 1), self.points.get(i)) {
            (Some((a, p)), Some((b, q))) if b > a => p.lerp(*q, (along - a) / (b - a)),
            (_, Some((_, q))) => *q,
            (Some((_, p)), None) => *p,
            (None, None) => Point::ZERO,
        }
    }
}

/// Draws the pieces of a curve from a point on.
struct Pen(Vec<Point>);

impl Pen {
    fn from(x: f64, y: f64) -> Self {
        Self(vec![Point::new(x, y)])
    }
    fn here(&self) -> Point {
        self.0.last().copied().unwrap_or_default()
    }
    fn piece(mut self, curve: impl kurbo::ParamCurve) -> Self {
        self.0.extend((1..=STEPS).map(|i| curve.eval(i as f64 / STEPS as f64)));
        self
    }
    fn line(mut self, x: f64, y: f64) -> Self {
        self.0.push(Point::new(x, y));
        self
    }
    fn quad(self, c: (f64, f64), to: (f64, f64)) -> Self {
        let from = self.here();
        self.piece(kurbo::QuadBez::new(from, c.into(), to.into()))
    }
    fn cubic(self, c1: (f64, f64), c2: (f64, f64), to: (f64, f64)) -> Self {
        let from = self.here();
        self.piece(kurbo::CubicBez::new(from, c1.into(), c2.into(), to.into()))
    }
    fn curve(self) -> Curve {
        Curve::through(self.0)
    }
}

/// An elliptical arc; `start` and `sweep` are bearings from its centre, as DrawingML gives them.
#[derive(Clone, Copy, Debug)]
pub(super) struct Arc {
    pub center: Point,
    pub radii: Vec2,
    pub start: f64,
    pub sweep: f64,
}

impl Arc {
    fn at(&self, along: f64) -> Point {
        let (from, to) = self.parameters();
        let t = from + (to - from) * along;
        self.center + Vec2::new(self.radii.x * t.cos(), self.radii.y * t.sin())
    }

    /// Its ends as parameters of the ellipse. Equal bearings are not equal steps along an ellipse.
    pub fn parameters(&self) -> (f64, f64) {
        let parameter = |bearing: f64| {
            let bearing = bearing / TURN * std::f64::consts::TAU;
            // The sine of half a turn is not quite 0, which a flat ellipse would make much of.
            let whole = |v: f64| if v.abs() < 1e-12 { 0.0 } else { v };
            let (down, across) = (self.radii.x * whole(bearing.sin()), self.radii.y * whole(bearing.cos()));
            let p = if down == 0.0 && across == 0.0 { bearing } else { down.atan2(across) };
            p + ((bearing - p) / std::f64::consts::TAU).round() * std::f64::consts::TAU
        };
        (parameter(self.start), parameter(self.start + self.sweep))
    }
}

/// `?:` of a guide formula.
fn pick(test: f64, yes: f64, no: f64) -> f64 {
    if test > 0.0 { yes } else { no }
}

/// Where the arch over the top starts and how far it goes, from its angle.
pub(super) fn arch_up(a: f64) -> (f64, f64) {
    let (v1, v2) = (HALF - a, TURN * 1.5 - a);
    let d1 = pick(v1, v1, v2) - a;
    let d2 = TURN + d1;
    (a, pick(TURN / 4.0 - a, d1, pick(v1, d2, pick(TURN * 0.75 - a, d1, d2))))
}

/// Where the arch along the bottom starts and how far it goes, from its angle.
pub(super) fn arch_down(a: f64) -> (f64, f64) {
    let (v1, v2) = (HALF - a, TURN * 1.5 - a);
    let start = pick(-v1, v2, v1);
    let d1 = a - start;
    let d2 = d1 - TURN;
    let sweep = pick(TURN / 4.0 - a, d1, pick(v1, d2, pick(TURN * 0.75 - a, d1, d2)));
    (start, pick(start, sweep, -HALF))
}

fn circle(a: f64) -> (f64, f64) {
    let d = pick(a - HALF, TURN - a, pick(HALF - a, HALF - a, HALF - 1.0));
    (a, d * 2.0)
}

/// The arcs over and under the middle line of a button, from its angle.
fn button(a: f64) -> [(f64, f64); 2] {
    let (bottom, left, top, right) = (TURN / 4.0 - a, HALF - a, TURN * 0.75 - a, TURN - a);
    let start = pick(a, pick(bottom, right, pick(left, HALF, pick(top, a, 0.0))), 0.0);
    let mirrored = pick(start, TURN - start, 0.0);
    let sweep = pick(a, pick(bottom, 2.0 * bottom, pick(left, HALF, pick(top, -2.0 * top, -HALF))), HALF);
    if left > 0.0 { [(mirrored, sweep), (start, -sweep)] } else { [(start, -sweep), (mirrored, sweep)] }
}

/// How the text of a band goes by its curves.
#[derive(Clone, Debug)]
pub enum Band {
    /// Stretched from one curve, its top, to the other, its bottom.
    Between(Curve, Curve),
    /// Along one curve, its letters as they are.
    Along(Guide, Side),
}

/// A curve that letters are set along.
#[derive(Clone, Debug)]
pub enum Guide {
    Arc(FollowPath),
    /// Straight across.
    Level(Point, Point),
}

/// Where the text stands by the curve it goes along.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Side {
    /// Its top at the curve.
    Below,
    /// On its middle.
    On,
    /// Its bottom at the curve.
    Above,
}

/// The bands of `preset` for a box `w` × `h`, from the top; `adjust` are its adjust values by guide
/// name, its defaults where it has none. Empty for a preset that is not known.
pub(super) fn bands(preset: &str, adjust: &[(String, f64)], w: f64, h: f64) -> Vec<Band> {
    let given = |name: &str, default: f64, min: f64, max: f64| {
        // The first adjust value is `adj`, or `adj1` beside a second one.
        let named = |n: &str| n == name || (name == "adj1" && n == "adj") || (name == "adj" && n == "adj1");
        adjust.iter().find(|(n, v)| named(n) && v.is_finite()).map_or(default, |(_, v)| *v).clamp(min, max)
    };
    let share = |default: f64, min: f64, max: f64| given("adj", default, min, max) / 100_000.0;
    let angle = |name: &str, default: f64| given(name, default, 0.0, TURN - 1.0);
    let (hc, x1, x2) = (w / 2.0, w / 3.0, w * 2.0 / 3.0);
    let middle = Point::new(w / 2.0, h / 2.0);
    let radii = Vec2::new(w / 2.0, h / 2.0);
    let line = |a: (f64, f64), b: (f64, f64)| Pen::from(a.0, a.1).line(b.0, b.1).curve();
    let bent = |a: (f64, f64), b: (f64, f64), c: (f64, f64)| Pen::from(a.0, a.1).line(b.0, b.1).line(c.0, c.1).curve();
    let quad = |a: (f64, f64), c: (f64, f64), b: (f64, f64)| Pen::from(a.0, a.1).quad(c, b).curve();
    let cubic = |y0: f64, c1: f64, c2: f64, y1: f64| Pen::from(0.0, y0).cubic((x1, c1), (x2, c2), (w, y1)).curve();
    let arc = |center: Point, radii: Vec2, (start, sweep): (f64, f64)| Curve::arc(&Arc { center, radii, start, sweep });
    let along = |(start, sweep): (f64, f64), side: Side| {
        FollowPath::along(Arc { center: middle, radii, start, sweep }).map(|path| Band::Along(Guide::Arc(path), side))
    };
    let one = |top: Curve, bottom: Curve| vec![Band::Between(top, bottom)];
    // Waves of `n` turns, each up and then down (`up`), or the other way.
    let waves = |n: usize, up: f64| {
        let max = if n == 1 { 20_000.0 } else { 12_500.0 };
        let y = h * given("adj1", if n == 1 { 12_500.0 } else { 6_250.0 }, 0.0, max) / 100_000.0;
        let lean = w * given("adj2", 0.0, -10_000.0, 10_000.0) / 50_000.0;
        let swing = y * 10.0 / 3.0 * up;
        let wave = |x0: f64, y: f64| {
            let turn = (w - lean.abs()) / n as f64;
            (0..n)
                .fold(Pen::from(x0, y), |pen, k| {
                    let x = x0 + turn * k as f64;
                    pen.cubic((x + turn / 3.0, y - swing), (x + turn * 2.0 / 3.0, y + swing), (x + turn, y))
                })
                .curve()
        };
        one(wave((-lean).max(0.0), y), wave(lean.max(0.0), h - y))
    };
    match preset {
        "textPlain" => {
            let mid = w * share(50_000.0, 30_000.0, 70_000.0);
            if mid > hc {
                let dx = 2.0 * (w - mid);
                one(line((0.0, 0.0), (dx, 0.0)), line((w - dx, h), (w, h)))
            } else {
                let dx = 2.0 * mid;
                one(line((w - dx, 0.0), (w, 0.0)), line((0.0, h), (dx, h)))
            }
        }
        "textStop" => {
            let y = h * share(25_000.0, 14_286.0, 50_000.0);
            let side = |edge: f64, y: f64| Pen::from(0.0, y).line(x1, edge).line(x2, edge).line(w, y).curve();
            one(side(0.0, y), side(h, h - y))
        }
        "textTriangle" => {
            let y = h * share(50_000.0, 0.0, 100_000.0);
            one(bent((0.0, y), (hc, 0.0), (w, y)), line((0.0, h), (w, h)))
        }
        "textTriangleInverted" => {
            let y = h * share(50_000.0, 0.0, 100_000.0);
            one(line((0.0, 0.0), (w, 0.0)), bent((0.0, y), (hc, h), (w, y)))
        }
        "textChevron" => {
            let y = h * share(25_000.0, 0.0, 50_000.0);
            one(bent((0.0, y), (hc, 0.0), (w, y)), bent((0.0, h), (hc, h - y), (w, h)))
        }
        "textChevronInverted" => {
            let y = h * share(75_000.0, 50_000.0, 100_000.0);
            one(bent((0.0, 0.0), (hc, h - y), (w, 0.0)), bent((0.0, y), (hc, h), (w, y)))
        }
        "textRingInside" | "textRingOutside" => {
            let r = h * share(60_000.0, 50_000.0, 99_000.0) / 2.0;
            let round = (HALF, if preset == "textRingInside" { TURN - 1.0 } else { 1.0 - TURN });
            one(arc(Point::new(hc, r), Vec2::new(hc, r), round), arc(Point::new(hc, h - r), Vec2::new(hc, r), round))
        }
        "textArchUp" => along(arch_up(angle("adj", HALF)), Side::Below).into_iter().collect(),
        "textArchDown" => along(arch_down(angle("adj", 0.0)), Side::Above).into_iter().collect(),
        "textCircle" => along(circle(angle("adj", HALF)), Side::Below).into_iter().collect(),
        "textButton" => {
            let [over, under] = button(angle("adj", HALF));
            let level = Band::Along(Guide::Level(Point::new(0.0, middle.y), Point::new(w, middle.y)), Side::On);
            [along(over, Side::Below), Some(level), along(under, Side::Above)].into_iter().flatten().collect()
        }
        "textArchUpPour" | "textArchDownPour" | "textCirclePour" | "textButtonPour" => {
            let (default, least) = match preset {
                "textArchDownPour" => (25_000.0, 0.0),
                "textButtonPour" => (50_000.0, 40_000.0),
                _ => (50_000.0, 0.0),
            };
            let inner = radii * (given("adj2", default, least, 99_000.0) / 100_000.0);
            let a = angle("adj1", if preset == "textArchDownPour" { 0.0 } else { HALF });
            match preset {
                "textArchUpPour" => one(arc(middle, radii, arch_up(a)), arc(middle, inner, arch_up(a))),
                "textArchDownPour" => one(arc(middle, inner, arch_down(a)), arc(middle, radii, arch_down(a))),
                "textCirclePour" => one(arc(middle, radii, circle(a)), arc(middle, inner, circle(a))),
                _ => {
                    let [over, under] = button(a);
                    let up = (radii.y - inner.y) / 2.0;
                    let across = inner.x * (1.0 - (up / inner.y).powi(2)).max(0.0).sqrt();
                    let level = |y: f64| line((hc - across, y), (hc + across, y));
                    vec![
                        Band::Between(arc(middle, radii, over), arc(middle, inner, over)),
                        Band::Between(level(middle.y - up), level(middle.y + up)),
                        Band::Between(arc(middle, inner, under), arc(middle, radii, under)),
                    ]
                }
            }
        }
        "textCurveUp" | "textCurveDown" => {
            let d = h * share(45_977.0, 0.0, 56_338.0);
            let bottom = cubic(h - d * 0.375, h + d * 0.125, h + d * 0.125, h - d * 0.375);
            one(if preset == "textCurveUp" { cubic(d, d * 1.25, d * 0.75, 0.0) } else { cubic(0.0, d * 0.75, d * 1.25, d) }, bottom)
        }
        "textCanUp" => {
            let d = h - h * share(85_714.0, 66_667.0, 100_000.0);
            one(arc(Point::new(hc, d), Vec2::new(hc, d), (HALF, HALF)), arc(Point::new(hc, h), Vec2::new(hc, d), (HALF, HALF)))
        }
        "textCanDown" => {
            let d = h * share(14_286.0, 0.0, 33_333.0);
            one(arc(Point::new(hc, 0.0), Vec2::new(hc, d), (HALF, -HALF)), arc(Point::new(hc, h - d), Vec2::new(hc, d), (HALF, -HALF)))
        }
        "textWave1" => waves(1, 1.0),
        "textWave2" => waves(1, -1.0),
        "textDoubleWave1" => waves(2, 1.0),
        "textWave4" => waves(2, -1.0),
        "textInflate" => {
            let d = h * share(18_750.0, 0.0, 20_000.0);
            one(cubic(d, -d / 3.0, -d / 3.0, d), cubic(h - d, h + d / 3.0, h + d / 3.0, h - d))
        }
        "textDeflate" => {
            let d = w.min(h) * share(18_750.0, 0.0, 37_500.0) * 4.0 / 3.0;
            one(cubic(0.0, d, d, 0.0), cubic(h, h - d, h - d, h))
        }
        "textInflateBottom" => {
            let y = h * share(60_000.0, 60_000.0, 100_000.0);
            one(line((0.0, 0.0), (w, 0.0)), quad((0.0, y), (hc, h), (w, y)))
        }
        "textInflateTop" => {
            let y = h * share(40_000.0, 0.0, 50_000.0);
            one(quad((0.0, y), (hc, 0.0), (w, y)), line((0.0, h), (w, h)))
        }
        "textDeflateBottom" => {
            let y = w.min(h) * share(50_000.0, 6_250.0, 100_000.0);
            one(line((0.0, 0.0), (w, 0.0)), quad((0.0, h), (hc, 2.0 * y - h), (w, h)))
        }
        "textDeflateTop" => {
            let y = h * share(50_000.0, 0.0, 93_750.0);
            one(quad((0.0, 0.0), (hc, 2.0 * y), (w, 0.0)), line((0.0, h), (w, h)))
        }
        "textDeflateInflate" | "textDeflateInflateDeflate" => {
            // The lines between the bands, each with the height it has in the middle.
            let bow = |edge: f64, y: f64| quad((0.0, h * edge), (hc, 2.0 * y - h * edge), (w, h * edge));
            let (top, bottom) = (line((0.0, 0.0), (w, 0.0)), line((0.0, h), (w, h)));
            if preset == "textDeflateInflate" {
                let (y, gap) = (h * share(35_000.0, 5_000.0, 95_000.0), h * 0.05);
                vec![Band::Between(top, bow(0.45, y - gap)), Band::Between(bow(0.55, y + gap), bottom)]
            } else {
                let (y, gap) = (h * share(25_000.0, 3_000.0, 47_000.0), h * 0.03);
                vec![
                    Band::Between(top, bow(0.30, y - gap)),
                    Band::Between(bow(0.36, y + gap), bow(0.63, h - y - gap)),
                    Band::Between(bow(0.70, h - y + gap), bottom),
                ]
            }
        }
        "textFadeRight" | "textFadeLeft" => {
            let y = h * share(33_333.0, 0.0, 49_999.0);
            let (left, right) = if preset == "textFadeRight" { (0.0, y) } else { (y, 0.0) };
            one(line((0.0, left), (w, right)), line((0.0, h - left), (w, h - right)))
        }
        "textFadeUp" | "textFadeDown" => {
            let x = w * share(33_333.0, 0.0, 49_999.0);
            let (top, bottom) = if preset == "textFadeUp" { (x, 0.0) } else { (0.0, x) };
            one(line((top, 0.0), (w - top, 0.0)), line((bottom, h), (w - bottom, h)))
        }
        "textSlantUp" => {
            let y = h * share(55_555.0, 0.0, 71_431.0);
            one(line((0.0, y), (w, 0.0)), line((0.0, h), (w, h - y)))
        }
        "textSlantDown" => {
            let y = h * share(44_445.0, 28_569.0, 100_000.0);
            one(line((0.0, 0.0), (w, h - y)), line((0.0, y), (w, h)))
        }
        "textCascadeUp" | "textCascadeDown" => {
            let y = h * share(44_444.0, 28_570.0, 100_000.0);
            let less = (h - y) / 4.0;
            if preset == "textCascadeUp" {
                one(line((0.0, less), (w, 0.0)), line((0.0, h), (w, y)))
            } else {
                one(line((0.0, 0.0), (w, less)), line((0.0, y), (w, h)))
            }
        }
        _ => Vec::new(),
    }
}
