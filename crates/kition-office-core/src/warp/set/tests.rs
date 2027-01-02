use kurbo::ParamCurveArclen as _;

use super::*;

/// Lines of square letters, `em` high and wide from the baseline up, 20 above the next, with the
/// font reaching 1 em above and a fifth of one below.
fn text(words: &[usize], em: f64, align: Align) -> (Vec<Line>, Vec<Letter>) {
    let pitch = em * 1.2;
    let widest = words.iter().copied().max().unwrap_or(0) as f64 * em;
    let (mut lines, mut letters) = (Vec::new(), Vec::new());
    for (i, n) in words.iter().enumerate() {
        let start = match align {
            Align::Start => 0.0,
            Align::Middle => (widest - *n as f64 * em) / 2.0,
            Align::End => widest - *n as f64 * em,
        };
        let baseline = em + pitch * i as f64;
        lines.push(Line { start, end: start + *n as f64 * em, baseline, above: em, below: em * 0.2, align });
        letters.extend((0..*n).map(|k| {
            let x = start + k as f64 * em;
            Letter { line: i, start: x, end: x + em, path: Rect::new(x, baseline - em, x + em, baseline).to_path(0.1) }
        }));
    }
    (lines, letters)
}

fn set(name: &str, size: (f64, f64), words: &[usize], em: f64, align: Align, how: Size) -> Vec<BezPath> {
    let (lines, letters) = text(words, em, align);
    Warp::new(name, &[], size.0, size.1).unwrap().set(&lines, &letters, Fill::default(), how)
}

fn side(path: &BezPath) -> f64 {
    path.area().abs().sqrt()
}

#[test]
fn letters_along_a_curve_keep_their_form_and_turn_with_it() {
    let set = set("textArchUp", (200.0, 200.0), &[5], 20.0, Align::Middle, Size::Own);
    assert_eq!(set.len(), 5);
    for letter in &set {
        // Still squares of the same size, their tops towards the edge.
        assert!((side(letter) - 20.0).abs() < 1e-6, "{}", side(letter));
        let from = letter.segments().map(|s| s.arclen(1e-6)).collect::<Vec<_>>();
        assert!(from.iter().all(|l| (l - 20.0).abs() < 1e-6), "{from:?}");
    }
    // The middle one stands upright at the top of the box; those beside it lean away from it alike.
    let middle = set[2].bounding_box();
    assert!((middle.x0 - 90.0).abs() < 1e-3 && middle.y0.abs() < 1e-3 && (middle.y1 - 20.0).abs() < 1e-3, "{middle:?}");
    let (left, right) = (set[1].bounding_box(), set[3].bounding_box());
    assert!(left.y0 > 0.2 && (left.y0 - right.y0).abs() < 1e-3 && (left.x0 - (200.0 - right.x1)).abs() < 1e-3, "{left:?} {right:?}");
    // At the start and at the end of the arch they stand on its feet.
    let first = super::tests::set("textArchUp", (200.0, 200.0), &[2], 20.0, Align::Start, Size::Own)[0].bounding_box();
    assert!(first.x0 > -1.0 && first.x1 < 23.0 && (first.y1 - 101.0).abs() < 3.0, "{first:?}");
    let last = super::tests::set("textArchUp", (200.0, 200.0), &[2], 20.0, Align::End, Size::Own)[1].bounding_box();
    assert!(last.x1 < 201.0 && last.x0 > 177.0 && (last.y1 - 101.0).abs() < 3.0, "{last:?}");
}

#[test]
fn text_along_the_bottom_stands_over_its_curve() {
    let set = set("textArchDown", (200.0, 200.0), &[3, 3], 20.0, Align::Middle, Size::Own);
    // The last line's letters reach as far over the edge as their font reaches below the baseline.
    let (over, under) = (set[1].bounding_box(), set[4].bounding_box());
    assert!((under.y1 - 196.0).abs() < 1e-3 && (under.y0 - 176.0).abs() < 1e-3, "{under:?}");
    assert!((over.y1 - 172.0).abs() < 1e-3, "{over:?}");
    // From left to right, their feet outwards.
    assert!(set[3].bounding_box().x0 < set[5].bounding_box().x0);
    assert!(set[3].bounding_box().y0 < under.y0);
}

#[test]
fn fitted_letters_are_smaller_the_tighter_their_curve() {
    let size = |w: f64, h: f64, words: &[usize], em: f64| side(&set("textArchUp", (w, h), words, em, Align::Middle, Size::Fitted)[0]) / em;
    // On a circle: the radius inside half the line's room, over that outside it.
    let half = 20.0 * 1.2 * 1.2 / 2.0;
    assert!((size(200.0, 200.0, &[3], 20.0) - (100.0 - half) / (100.0 + half)).abs() < 1e-3);
    // The lines over the last one are outside it too.
    assert!((size(200.0, 200.0, &[3, 3], 20.0) - (100.0 - half) / (100.0 + half + 24.0)).abs() < 1e-3);
    // However long the line is; a larger box bends less.
    assert!((size(200.0, 200.0, &[3], 20.0) - size(200.0, 200.0, &[6], 20.0)).abs() < 1e-9);
    assert!(size(400.0, 200.0, &[3], 20.0) > size(200.0, 200.0, &[3], 20.0));
    // Never gone, whatever the box.
    assert!(size(20.0, 20.0, &[1], 200.0 / 14.4) >= LEAST_SIZE - 1e-9);
    // A text that stands between two curves fills them in any case.
    let whole = set("textInflate", (200.0, 200.0), &[3], 20.0, Align::Middle, Size::Fitted)
        .iter()
        .map(|p| p.bounding_box())
        .reduce(|a, b| a.union(b))
        .unwrap();
    assert!(whole.x0.abs() < 1e-6 && (whole.x1 - 200.0).abs() < 1e-6, "{whole:?}");
}

#[test]
fn the_lines_of_a_button_go_over_through_and_under_it() {
    let set = set("textButton", (200.0, 200.0), &[3, 3, 3], 20.0, Align::Middle, Size::Own);
    let y = |k: usize| set[k].bounding_box().center().y;
    assert!((y(1) - 10.0).abs() < 1e-3 && (y(7) - 186.0).abs() < 1e-3, "{} {}", y(1), y(7));
    // The one through the middle is straight.
    assert!((y(3) - y(4)).abs() < 1e-9 && (y(4) - 100.0).abs() < 10.0, "{} {}", y(3), y(4));
    assert!(y(0) > y(1) && y(6) < y(7));
}

#[test]
fn each_band_is_filled_by_its_own_lines() {
    let set = set("textDeflateInflate", (200.0, 100.0), &[3, 3, 3], 20.0, Align::Middle, Size::Own);
    let of = |k: usize| set[k].bounding_box();
    // Two lines down to the first curve, one from the second to the foot of the box.
    assert!(of(0).y0.abs() < 1e-6 && (of(3).y1 - 45.0).abs() < 1.0, "{:?} {:?}", of(0), of(3));
    assert!(of(7).y0 > 35.0 && (of(7).y1 - 100.0).abs() < 1e-6, "{:?}", of(7));
    // The room beside and above the letters is left where it is asked for.
    let (lines, letters) = text(&[2], 20.0, Align::Start);
    let fill = Fill { across: Some((0.0, 80.0)), down: Some((-20.0, 20.0)) };
    let kept = Warp::new("textPlain", &[], 200.0, 100.0).unwrap().set(&lines, &letters, fill, Size::Own);
    let first = kept[0].bounding_box();
    assert!(
        first.x0.abs() < 1e-9 && (first.x1 - 50.0).abs() < 1e-9 && (first.y0 - 50.0).abs() < 1e-9 && (first.y1 - 100.0).abs() < 1e-9,
        "{first:?}"
    );
}

#[test]
fn nothing_odd_comes_of_an_empty_or_an_endless_text() {
    let warp = Warp::new("textArchUp", &[], 200.0, 100.0).unwrap();
    assert!(warp.set(&[], &[], Fill::default(), Size::Fitted).is_empty());
    // A letter without a line, or with nothing drawn for it, is nothing.
    assert!(warp.set(&[], &[Letter::default()], Fill::default(), Size::Fitted)[0].elements().is_empty());
    // Room for the text that is next to none of it is not what fills the box: its letters do.
    let (lines, mut letters) = text(&[2], 20.0, Align::Start);
    letters[0].path = kurbo::Circle::new((10.0, 10.0), 10.0).to_path(0.1);
    let fill = |size: f64| Fill { across: Some((0.0, size)), down: Some((0.0, size)) };
    for size in [0.0, 1e-150, 1e-15, 1e-3, f64::NAN, f64::INFINITY] {
        let filled = Warp::new("textInflate", &[], 200.0, 100.0).unwrap().set(&lines, &letters, fill(size), Size::Own);
        let whole = filled.iter().map(|p| p.bounding_box()).reduce(|a, b| a.union(b)).unwrap();
        assert!(whole.x0.abs() < 1e-6 && (whole.x1 - 200.0).abs() < 1e-6, "{size}: {whole:?}");
    }
    // A line longer than its curve is set closer, all of it on the curve.
    let set = set("textArchUp", (200.0, 200.0), &[60], 10.0, Align::Middle, Size::Own);
    let whole = set.iter().map(|p| p.bounding_box()).reduce(|a, b| a.union(b)).unwrap();
    assert!(whole.is_finite() && whole.x0 > -1.0 && whole.x1 < 201.0 && whole.y1 < 106.0, "{whole:?}");
}
