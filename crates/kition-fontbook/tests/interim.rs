//! The font a page draws for the time until one of the kit's package came (engine contract E9c): its
//! shapes are those of a font of the system, its measures those of the font it stands for.

use kition_fontbook::interim::EM;
use kition_fontbook::testing::{self, TestFont};
use kition_fontbook::{Package, PackagedFont};

fn leak<T>(value: T) -> &'static T {
    Box::leak(Box::new(value))
}

fn packaged(file: &str, font: &TestFont) -> &'static PackagedFont {
    testing::packaged(file, font).unwrap()
}

/// What the page answers for `characters`: a box as wide as `advance` less a tenth of an em on each side,
/// with a square hole in it, all in [`EM`].
fn drawn(characters: &str, advance: i32) -> Vec<i32> {
    let (margin, hole) = (EM / 10, EM / 5);
    let right = advance - margin;
    let mut out = Vec::new();
    for c in characters.chars() {
        out.extend([i32::try_from(u32::from(c)).unwrap(), advance, 2]);
        out.extend([4, margin, 0, margin, EM / 2, right, EM / 2, right, 0]);
        out.extend([4, hole, hole, hole + 100, hole, hole + 100, hole + 100, hole, hole + 100]);
    }
    out
}

#[derive(Default)]
struct Corners(Vec<(f32, f32)>);

impl ttf_parser::OutlineBuilder for Corners {
    fn move_to(&mut self, x: f32, y: f32) {
        self.0.push((x, y));
    }
    fn line_to(&mut self, x: f32, y: f32) {
        self.0.push((x, y));
    }
    fn quad_to(&mut self, _: f32, _: f32, _: f32, _: f32) {
        panic!("a drawn glyph has corners alone");
    }
    fn curve_to(&mut self, _: f32, _: f32, _: f32, _: f32, _: f32, _: f32) {
        panic!("a drawn glyph has corners alone");
    }
    fn close(&mut self) {}
}

fn corners(font: &ttf_parser::Face<'_>, c: char) -> Vec<(f32, f32)> {
    let mut corners = Corners::default();
    font.outline_glyph(font.glyph_index(c).unwrap(), &mut corners);
    corners.0
}

fn asked(package: &Package) -> Vec<(&'static str, u16, String)> {
    package.interim_text().into_iter().map(|text| (text.file, text.weight, text.characters)).collect()
}

#[test]
fn a_text_says_which_characters_to_draw_until_its_font_came() {
    let sans = TestFont::new("Sans").chars("é");
    let song = TestFont::new("Song").style("Bold", 700, true).chars("\u{4e09}\u{4e8c}");
    let mut package = Package::new(leak([packaged("sans/Sans.ttf", &sans), packaged("song/Song.ttf", &song)]));
    assert!(package.interim_text().is_empty(), "nothing before a text needs it");

    package.want_text(0, 400, "Bé A\nB\u{4e09}".chars());
    package.want_text(1, 400, "\u{4e8c}\u{4e09}\u{4e8c}".chars());
    package.want_text(1, 700, "\u{4e09}".chars());
    assert_eq!(package.wanted(), ["sans/Sans.ttf", "song/Song.ttf"], "the files are wanted as before");
    let texts = package.interim_text();
    let said: Vec<_> = texts.iter().map(|text| (text.file, text.family, text.weight, text.italic, text.characters.as_str())).collect();
    // Each once, in the order of the text, those the font has; a font of one weight has that one.
    assert_eq!(said, [("sans/Sans.ttf", "Sans", 400, false, "BéA"), ("song/Song.ttf", "Song", 700, true, "\u{4e8c}\u{4e09}")]);
}

#[test]
fn it_has_the_measures_of_the_font_to_come_and_the_shapes_it_was_given() {
    let song = TestFont::new("Song").chars("\u{4e00}\u{4e09}—").advance(900);
    let mut package = Package::new(leak([packaged("song/Song.ttf", &song)]));
    package.want_text(0, 400, "A\u{4e09}".chars());
    assert!(package.interim(0, 400).is_none(), "not drawn yet");
    // The system's font is a quarter wider.
    let wide = EM * 900 / 800;
    assert_eq!(package.add_interim("song/Song.ttf", 400, &drawn("A\u{4e09}", wide)), Some(0));
    assert_eq!(asked(&package), [], "drawn");
    assert_eq!(package.wanted(), ["song/Song.ttf"], "the file is still wanted");

    let file = package.interim(0, 400).unwrap();
    let (real, meanwhile) = (song.build(), ttf_parser::Face::parse(&file, 0).unwrap());
    let real = ttf_parser::Face::parse(&real, 0).unwrap();
    assert_eq!(meanwhile.units_per_em(), real.units_per_em());
    assert_eq!((meanwhile.ascender(), meanwhile.descender(), meanwhile.line_gap()), (real.ascender(), real.descender(), real.line_gap()));
    assert_eq!((meanwhile.capital_height(), meanwhile.x_height(), meanwhile.weight()), (real.capital_height(), real.x_height(), real.weight()));
    for c in ['A', '\u{4e09}', ' '] {
        let width = |font: &ttf_parser::Face<'_>| font.glyph_hor_advance(font.glyph_index(c).unwrap());
        assert_eq!(width(&meanwhile), width(&real), "{c:?}");
    }
    assert!(meanwhile.glyph_index('B').is_none(), "it has what was drawn");
    let family = meanwhile.names().into_iter().find(|name| name.name_id == ttf_parser::name_id::FAMILY).and_then(|name| name.to_string());
    assert_eq!(family.as_deref(), Some("Song"));

    // As wide as the font to come: 900 of 1000, where it was drawn 1125 wide with 100 beside it.
    let corners = corners(&meanwhile, '\u{4e09}');
    // Each outline is closed with a line back to its first corner.
    assert_eq!(corners.len(), 10, "the box and its hole");
    assert_eq!((corners[0], corners[2]), ((80.0, 0.0), (820.0, 500.0)));
    assert!(corners.iter().skip(5).all(|(x, y)| (160.0..=200.0).contains(x) && (200.0..=249.0).contains(y)), "{corners:?}");
}

#[test]
fn what_is_drawn_later_leaves_the_glyphs_of_before_in_their_places() {
    let mut package = Package::new(leak([packaged("sans/Sans.ttf", &TestFont::new("Sans"))]));
    package.want_text(0, 400, "zA".chars());
    package.add_interim("sans/Sans.ttf", 400, &drawn("z", EM / 2));
    assert_eq!(asked(&package), [("sans/Sans.ttf", 400, "A".to_owned())], "the page may draw a part of them");
    let glyph = |package: &Package, c: char| ttf_parser::Face::parse(&package.interim(0, 400).unwrap(), 0).unwrap().glyph_index(c);
    let before = glyph(&package, 'z');
    package.want_text(0, 400, "zBA".chars());
    package.add_interim("sans/Sans.ttf", 400, &drawn("AB", EM / 2));
    assert_eq!(glyph(&package, 'z'), before);
    let all: std::collections::BTreeSet<_> = [' ', 'z', 'A', 'B'].map(|c| glyph(&package, c).unwrap().0).into();
    assert_eq!((all.len(), all.contains(&0)), (4, false));
}

#[test]
fn a_variable_font_is_drawn_regular_and_bold_each_as_wide_as_it_is() {
    let font = packaged("inter/Inter.ttf", &TestFont::new("Inter").weights(100, 900));
    let mut package = Package::new(leak([font]));
    for weight in [300, 400, 590, 600, 700, 900] {
        package.want_text(0, weight, "A".chars());
    }
    assert_eq!(asked(&package), [("inter/Inter.ttf", 400, "A".to_owned()), ("inter/Inter.ttf", 700, "A".to_owned())]);
    package.add_interim("inter/Inter.ttf", 700, &drawn("A", EM));
    assert!(package.interim(0, 400).is_none() && package.interim(0, 500).is_none());
    let bold = package.interim(0, 650).unwrap();
    assert_eq!(ttf_parser::Face::parse(&bold, 0).unwrap().weight().to_number(), 700);
}

#[test]
fn the_file_takes_its_place() {
    let mut package = Package::new(leak([packaged("sans/Sans.ttf", &TestFont::new("Sans"))]));
    package.want_text(0, 400, "AB".chars());
    package.add_interim("sans/Sans.ttf", 400, &drawn("A", EM));
    assert_eq!(package.settle("sans/Sans.ttf"), Some(0));
    assert!(package.interim(0, 400).is_none() && package.interim_text().is_empty());
    package.want_text(0, 400, "C".chars());
    assert!(package.interim_text().is_empty() && package.wanted().is_empty());
    assert_eq!(package.add_interim("sans/Sans.ttf", 400, &drawn("C", EM)), None, "it was drawn too late");
    assert_eq!(package.add_interim("other/Other.ttf", 400, &drawn("C", EM)), None);
}

/// Letters that join or stack have other shapes in a word than alone, and pictures have colours.
#[test]
fn what_cannot_be_drawn_a_character_at_a_time_waits_for_the_font() {
    let every = TestFont::new("Every").chars("ﺏسकกé\u{301}😀Дα한か");
    let mut package = Package::new(leak([packaged("every/Every.ttf", &every)]));
    package.want_text(0, 400, "Aسकกé\u{301}😀Дα한か".chars());
    assert_eq!(asked(&package), [("every/Every.ttf", 400, "AéДα한か".to_owned())]);
}

#[test]
fn an_answer_that_ends_too_soon_gives_what_is_whole_in_it() {
    let mut package = Package::new(leak([packaged("sans/Sans.ttf", &TestFont::new("Sans"))]));
    package.want_text(0, 400, "AB".chars());
    let mut answer = drawn("AB", EM);
    answer.truncate(answer.len() - 3);
    assert_eq!(package.add_interim("sans/Sans.ttf", 400, &answer), Some(0));
    assert_eq!(asked(&package), [("sans/Sans.ttf", 400, "B".to_owned())]);
    for bad in [&[][..], &[65], &[65, 10, -1], &[65, 10, i32::MAX], &[-5, 10, 0], &[65, 10, 1, i32::MAX, 0, 0]] {
        assert_eq!(package.add_interim("sans/Sans.ttf", 400, bad), None, "{bad:?}");
    }
}
