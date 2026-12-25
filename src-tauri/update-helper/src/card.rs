// What the update window shows, drawn with GDI+: Girovo's green frame, the
// sheet with the icon on its turning shape, title and version, and the four
// steps as one bar (motion.rs says when what moves). Everything is laid out in
// 96-dpi units; the canvas scales them, so any display scaling stays sharp.

use std::f32::consts::PI;

use windows::Win32::Graphics::Gdi::HDC;
use windows::Win32::Graphics::GdiPlus::*;
use windows::core::{HSTRING, PCWSTR};

use crate::motion::{Timeline, bump, mix, out, part, smooth, spring};

pub const WIDTH: f32 = 440.0;
const MARGIN: f32 = 6.0;
const PAD: f32 = 22.0;
const LEFT: f32 = MARGIN + PAD;
const RIGHT: f32 = WIDTH - MARGIN - PAD;
const TEXT_LEFT: f32 = MARGIN + 106.0;
const SHEET: f32 = 154.0;
const SHEET_FAILED: f32 = 182.0;
const BAR_TOP: f32 = 100.0;
const STEP_TOP: f32 = 116.0;
const BUTTONS_TOP: f32 = 126.0;
const PILL: f32 = 36.0;
/// The icon at rest; its bitmap is made for exactly this size.
pub const ICON: f32 = 42.0;
/// Room round a button for its focus ring.
pub const RING: f32 = 4.0;

/// Girovo's roles (app/material.css), light and dark.
pub struct Colors {
  pub frame: u32,
  pub sheet: u32,
  pub ink: u32,
  ink2: u32,
  primary: u32,
  on_primary: u32,
  tonal: u32,
  on_tonal: u32,
  track: u32,
  shape: u32,
  red: u32,
  red_soft: u32,
}

pub const LIGHT: Colors = Colors {
  frame: 0xcfeae0, sheet: 0xffffff, ink: 0x181d1b, ink2: 0x404845, primary: 0x006b59, on_primary: 0xffffff,
  tonal: 0xd9e8e1, on_tonal: 0x123f35, track: 0xc4dcd6, shape: 0xc6eade, red: 0xc8102e, red_soft: 0xffdad8,
};
pub const DARK: Colors = Colors {
  frame: 0x0d211d, sheet: 0x141917, ink: 0xdfe3e0, ink2: 0xc0c8c4, primary: 0x8fd4c1, on_primary: 0x00382d,
  tonal: 0x22433b, on_tonal: 0xcbe9de, track: 0x2d4640, shape: 0x1d4a40, red: 0xfc6274, red_soft: 0x5c1a24,
};

pub fn colors(dark: bool) -> &'static Colors {
  if dark { &DARK } else { &LIGHT }
}

// ---- the fonts -------------------------------------------------------------------------

static TEXT_TTF: &[u8] = include_bytes!("../fonts/text.ttf");
static MEDIUM_TTF: &[u8] = include_bytes!("../fonts/medium.ttf");

/// Girovo's font in its two weights (fonts/make.py); Windows' own where it will not load.
pub struct Fonts {
  text: *mut GpFontFamily,
  medium: *mut GpFontFamily,
}

impl Fonts {
  pub fn load() -> Fonts {
    let mut all: *mut GpFontCollection = std::ptr::null_mut();
    unsafe {
      GdipNewPrivateFontCollection(&mut all);
      for ttf in [TEXT_TTF, MEDIUM_TTF] {
        GdipPrivateAddMemoryFont(all, ttf.as_ptr() as *const _, ttf.len() as i32);
      }
    }
    let family = |own: &str, windows: &str| {
      let mut found: *mut GpFontFamily = std::ptr::null_mut();
      let (own, windows) = (HSTRING::from(own), HSTRING::from(windows));
      unsafe {
        if GdipCreateFontFamilyFromName(PCWSTR(own.as_ptr()), all, &mut found) != Ok
          && GdipCreateFontFamilyFromName(PCWSTR(windows.as_ptr()), std::ptr::null_mut(), &mut found) != Ok
        {
          GdipGetGenericFontFamilySansSerif(&mut found);
        }
      }
      found
    };
    Fonts { text: family("Girovo Update", "Segoe UI"), medium: family("Girovo Update Medium", "Segoe UI Semibold") }
  }
}

#[derive(Clone, Copy)]
enum Style {
  /// 20/26, medium
  Title,
  /// 14/20
  Body,
  /// 14/20, medium
  Button,
}

#[derive(Clone, Copy)]
enum Align {
  Left,
  Centre,
  Right,
}

// ---- the canvas ------------------------------------------------------------------------

/// A drawing surface in 96-dpi units.
pub struct Canvas<'a> {
  g: *mut GpGraphics,
  fonts: &'a Fonts,
  scale: f32,
}

impl Drop for Canvas<'_> {
  fn drop(&mut self) {
    unsafe {
      GdipDeleteGraphics(self.g);
    }
  }
}

fn argb(rgb: u32, alpha: f32) -> u32 {
  ((alpha.clamp(0.0, 1.0) * 255.0).round() as u32) << 24 | rgb
}

impl<'a> Canvas<'a> {
  pub fn new(dc: HDC, fonts: &'a Fonts, scale: f32) -> Canvas<'a> {
    let mut g: *mut GpGraphics = std::ptr::null_mut();
    unsafe {
      GdipCreateFromHDC(dc, &mut g);
      GdipSetSmoothingMode(g, SmoothingModeAntiAlias);
      GdipSetPixelOffsetMode(g, PixelOffsetModeHalf);
      GdipSetInterpolationMode(g, InterpolationModeHighQualityBicubic);
      GdipSetTextRenderingHint(g, TextRenderingHintAntiAlias);
      GdipScaleWorldTransform(g, scale, scale, MatrixOrderPrepend);
    }
    Canvas { g, fonts, scale }
  }

  fn fill(&self, rgb: u32, alpha: f32, shape: impl FnOnce(*mut GpPath)) {
    if alpha <= 0.0 {
      return;
    }
    let mut path: *mut GpPath = std::ptr::null_mut();
    let mut brush: *mut GpSolidFill = std::ptr::null_mut();
    unsafe {
      GdipCreatePath(FillModeWinding, &mut path);
      shape(path);
      GdipCreateSolidFill(argb(rgb, alpha), &mut brush);
      GdipFillPath(self.g, brush as *mut GpBrush, path);
      GdipDeleteBrush(brush as *mut GpBrush);
      GdipDeletePath(path);
    }
  }

  /// A rectangle whose left and right ends are rounded by `left` and `right`.
  #[allow(clippy::too_many_arguments)]
  fn block(&self, x: f32, y: f32, w: f32, h: f32, left: f32, right: f32, rgb: u32, alpha: f32) {
    if w <= 0.0 || h <= 0.0 {
      return;
    }
    let most = (w / 2.0).min(h / 2.0);
    let corners = [(left, x, y, 180.0), (right, x + w, y, 270.0), (right, x + w, y + h, 0.0), (left, x, y + h, 90.0)];
    self.fill(rgb, alpha, |path| unsafe {
      for (r, cx, cy, from) in corners {
        let r = r.min(most);
        if r < 0.05 {
          GdipAddPathLine(path, cx, cy, cx, cy);
        } else {
          let (ax, ay) = (if cx > x { cx - 2.0 * r } else { cx }, if cy > y { cy - 2.0 * r } else { cy });
          GdipAddPathArc(path, ax, ay, 2.0 * r, 2.0 * r, from, 90.0);
        }
      }
      GdipClosePathFigure(path);
    });
  }

  pub fn rect(&self, x: f32, y: f32, w: f32, h: f32, rgb: u32) {
    self.block(x, y, w, h, 0.0, 0.0, rgb, 1.0);
  }

  /// The eight-lobed shape behind the icon.
  fn cookie(&self, cx: f32, cy: f32, radius: f32, turn: f32, rgb: u32, alpha: f32) {
    if radius <= 0.5 {
      return;
    }
    let points: Vec<PointF> = (0..160)
      .map(|i| {
        let a = i as f32 / 160.0 * 2.0 * PI;
        let r = radius * (1.0 + 0.055 * (8.0 * a).cos());
        PointF { X: cx + r * (a + turn).cos(), Y: cy + r * (a + turn).sin() }
      })
      .collect();
    self.fill(rgb, alpha, |path| unsafe {
      GdipAddPathPolygon(path, points.as_ptr(), points.len() as i32);
    });
  }

  /// The tick, drawn as far as `drawn` (0 to 1), round its middle.
  fn tick(&self, cx: f32, cy: f32, drawn: f32, rgb: u32) {
    if drawn <= 0.0 {
      return;
    }
    let p = [(-13.0f32, 1.5f32), (-4.0, 10.5), (14.0, -8.5)];
    let (a, b) = ((p[1].0 - p[0].0).hypot(p[1].1 - p[0].1), (p[2].0 - p[1].0).hypot(p[2].1 - p[1].1));
    let len = drawn * (a + b);
    let to = |from: (f32, f32), to: (f32, f32), t: f32| PointF { X: cx + mix(from.0, to.0, t), Y: cy + mix(from.1, to.1, t) };
    let mut line = vec![to(p[0], p[0], 0.0), to(p[0], p[1], (len / a).min(1.0))];
    if len > a {
      line.push(to(p[1], p[2], (len - a) / b));
    }
    let mut path: *mut GpPath = std::ptr::null_mut();
    let mut pen: *mut GpPen = std::ptr::null_mut();
    unsafe {
      GdipCreatePath(FillModeWinding, &mut path);
      GdipAddPathLine2(path, line.as_ptr(), line.len() as i32);
      GdipCreatePen1(argb(rgb, 1.0), 5.5, UnitWorld, &mut pen);
      GdipSetPenStartCap(pen, LineCapRound);
      GdipSetPenEndCap(pen, LineCapRound);
      GdipSetPenLineJoin(pen, LineJoinRound);
      GdipDrawPath(self.g, pen, path);
      GdipDeletePen(pen);
      GdipDeletePath(path);
    }
  }

  fn face(&self, style: Style) -> (*mut GpFontFamily, f32, f32) {
    match style {
      Style::Title => (self.fonts.medium, 20.0, 26.0),
      Style::Body => (self.fonts.text, 14.0, 20.0),
      Style::Button => (self.fonts.medium, 14.0, 20.0),
    }
  }

  fn with_font<T>(&self, style: Style, f: impl FnOnce(*mut GpFont, *mut GpStringFormat) -> T) -> T {
    let (family, size, _) = self.face(style);
    let mut font: *mut GpFont = std::ptr::null_mut();
    let mut typographic: *mut GpStringFormat = std::ptr::null_mut();
    let mut format: *mut GpStringFormat = std::ptr::null_mut();
    unsafe {
      GdipCreateFont(family, size, 0, UnitWorld, &mut font);
      // The shared typographic format is GDI+'s own: only the copy is ours to change.
      GdipStringFormatGetGenericTypographic(&mut typographic);
      GdipCloneStringFormat(typographic, &mut format);
      GdipSetStringFormatFlags(format, StringFormatFlagsNoWrap.0 | StringFormatFlagsMeasureTrailingSpaces.0 | StringFormatFlagsNoClip.0);
      let made = f(font, format);
      GdipDeleteStringFormat(format);
      GdipDeleteFont(font);
      made
    }
  }

  fn width(&self, style: Style, text: &str) -> f32 {
    let text = HSTRING::from(text);
    let room = RectF { X: 0.0, Y: 0.0, Width: 4000.0, Height: 200.0 };
    let mut bounds = RectF::default();
    self.with_font(style, |font, format| unsafe {
      GdipMeasureString(self.g, PCWSTR(text.as_ptr()), text.len() as i32, font, &room, format, &mut bounds, std::ptr::null_mut(), std::ptr::null_mut());
    });
    bounds.Width
  }

  /// One line of text from `x` (or centred on it, or up to it), its line box starting at `y`.
  #[allow(clippy::too_many_arguments)]
  fn text(&self, style: Style, text: &str, x: f32, y: f32, align: Align, rgb: u32, alpha: f32) {
    if alpha <= 0.0 || text.is_empty() {
      return;
    }
    let x = match align {
      Align::Left => x,
      Align::Centre => x - self.width(style, text) / 2.0,
      Align::Right => x - self.width(style, text),
    };
    let (family, size, line) = self.face(style);
    let (mut up, mut down, mut em) = (0u16, 0u16, 1u16);
    let wide = HSTRING::from(text);
    let mut brush: *mut GpSolidFill = std::ptr::null_mut();
    unsafe {
      GdipGetCellAscent(family, 0, &mut up);
      GdipGetCellDescent(family, 0, &mut down);
      GdipGetEmHeight(family, 0, &mut em);
      let top = y + (line - (up + down) as f32 * size / em.max(1) as f32) / 2.0;
      let at = RectF { X: x, Y: top, Width: 4000.0, Height: 200.0 };
      GdipCreateSolidFill(argb(rgb, alpha), &mut brush);
      self.with_font(style, |font, format| {
        GdipDrawString(self.g, PCWSTR(wide.as_ptr()), wide.len() as i32, font, &at, format, brush as *const GpBrush);
      });
      GdipDeleteBrush(brush as *mut GpBrush);
    }
  }

  /// `text` in lines no wider than `room`.
  fn wrap(&self, style: Style, text: &str, room: f32) -> Vec<String> {
    let mut lines: Vec<String> = vec![];
    for word in text.split(' ') {
      match lines.last_mut() {
        Some(line) if self.width(style, &format!("{line} {word}")) <= room => {
          line.push(' ');
          line.push_str(word);
        }
        _ => lines.push(word.to_string()),
      }
    }
    lines
  }

  /// Draws only inside a rectangle while `f` runs.
  fn within(&self, x: f32, y: f32, w: f32, h: f32, f: impl FnOnce()) {
    unsafe {
      GdipSetClipRect(self.g, x, y, w, h, CombineModeReplace);
      f();
      GdipResetClip(self.g);
    }
  }

  fn image(&self, icon: &Icon, cx: f32, cy: f32, size: f32, alpha: f32) {
    if size <= 0.5 || alpha <= 0.0 {
      return;
    }
    let (mut x, mut y) = (cx - size / 2.0, cy - size / 2.0);
    if size == ICON {
      // At rest on whole pixels, so its edges stay sharp.
      x = (x * self.scale).round() / self.scale;
      y = (y * self.scale).round() / self.scale;
    }
    let mut m = ColorMatrix { m: [0.0; 25] };
    for i in 0..5 {
      m.m[i * 6] = if i == 3 { alpha } else { 1.0 };
    }
    let mut how: *mut GpImageAttributes = std::ptr::null_mut();
    let side = icon.side as f32;
    unsafe {
      GdipCreateImageAttributes(&mut how);
      GdipSetImageAttributesColorMatrix(how, ColorAdjustTypeDefault, true, &m, std::ptr::null(), ColorMatrixFlagsDefault);
      GdipSetImageAttributesWrapMode(how, WrapModeTileFlipXY, 0, false);
      GdipDrawImageRectRect(self.g, icon.bitmap as *mut GpImage, x, y, size, size, 0.0, 0.0, side, side, UnitPixel, how, 0, std::ptr::null_mut());
      GdipDisposeImageAttributes(how);
    }
  }
}

/// The app's icon as a GDI+ picture. `pixels` are what the bitmap reads from, so they stay.
pub struct Icon {
  bitmap: *mut GpBitmap,
  side: i32,
  _pixels: Vec<u32>,
}

impl Icon {
  /// From `side` × `side` pixels, 0xAARRGGBB.
  pub fn new(pixels: Vec<u32>, side: i32) -> Option<Icon> {
    const ARGB32: i32 = 0x26200A;
    let mut bitmap: *mut GpBitmap = std::ptr::null_mut();
    let made = unsafe { GdipCreateBitmapFromScan0(side, side, side * 4, ARGB32, Some(pixels.as_ptr() as *const u8), &mut bitmap) };
    (made == Ok && !bitmap.is_null()).then_some(Icon { bitmap, side, _pixels: pixels })
  }
}

impl Drop for Icon {
  fn drop(&mut self) {
    unsafe {
      GdipDisposeImage(self.bitmap as *mut GpImage);
    }
  }
}

// ---- the window's contents ----------------------------------------------------------------

/// What the window says.
pub struct Say {
  pub title: String,
  pub version: String,
  /// The four steps, then what follows them.
  pub steps: [String; 5],
  /// "Schritt" and "von 4", round the number.
  pub count: (&'static str, &'static str),
  pub done: String,
  pub failed: &'static str,
  /// Why it failed; empty while nothing has.
  pub why: String,
  pub close: &'static str,
  /// The way on after a failure, if there is one.
  pub primary: Option<&'static str>,
}

pub struct Card<'a> {
  pub line: &'a Timeline,
  pub say: &'a Say,
  pub icon: Option<&'a Icon>,
  /// The icon's stand-in: a plate of the edition's colour.
  pub plate: u32,
  pub dark: bool,
  /// Windows' "Animation effects" are off: only fades, nothing moves.
  pub calm: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Place {
  pub x: f32,
  pub y: f32,
  pub w: f32,
}

/// How a button is just now.
#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub struct Touch {
  pub over: bool,
  pub down: bool,
  pub focus: bool,
}

impl Card<'_> {
  /// What a longer reason adds below the title.
  fn extra(&self, cv: &Canvas) -> f32 {
    (cv.wrap(Style::Body, &self.say.why, RIGHT - TEXT_LEFT).len().max(1) - 1) as f32 * 20.0
  }

  /// How far the failure has made its room.
  fn room(&self, t: f32) -> f32 {
    let x = part(t, self.line.failed + 0.12, 0.38);
    if self.calm { x.ceil() } else { out(x) }
  }

  /// The client area's height at `t`: a failure needs room for its buttons.
  pub fn height(&self, cv: &Canvas, t: f32) -> f32 {
    let room = self.room(t);
    let more = if room > 0.0 { SHEET_FAILED - SHEET + self.extra(cv) } else { 0.0 };
    SHEET + more * room + MARGIN
  }

  /// Where the two buttons stand: close, and the way on right of it.
  pub fn buttons(&self, cv: &Canvas) -> (Place, Option<Place>) {
    let y = BUTTONS_TOP + self.extra(cv);
    let wide = |s: &str| (cv.width(Style::Button, s) + 40.0).ceil();
    let primary = self.say.primary.map(|label| {
      let w = wide(label);
      Place { x: RIGHT - w, y, w }
    });
    let w = wide(self.say.close);
    let right = primary.map_or(RIGHT, |p| p.x - 8.0);
    (Place { x: right - w, y, w }, primary)
  }

  /// A button as a pill, its left top at `x`, `y`.
  #[allow(clippy::too_many_arguments)]
  pub fn pill(&self, cv: &Canvas, primary: bool, x: f32, y: f32, w: f32, touch: Touch, alpha: f32) {
    let c = colors(self.dark);
    let (fill, ink, label) = if primary { (c.primary, c.on_primary, self.say.primary.unwrap_or("")) } else { (c.tonal, c.on_tonal, self.say.close) };
    if touch.focus {
      cv.block(x - RING, y - RING, w + 2.0 * RING, PILL + 2.0 * RING, 99.0, 99.0, c.primary, 1.0);
      cv.block(x - 2.0, y - 2.0, w + 4.0, PILL + 4.0, 99.0, 99.0, c.sheet, 1.0);
    }
    // Material's button squeezes square while it is held.
    let r = if touch.down { 10.0 } else { PILL / 2.0 };
    cv.block(x, y, w, PILL, r, r, fill, alpha);
    let veil = if touch.down { 0.12 } else if touch.over { 0.08 } else { 0.0 };
    cv.block(x, y, w, PILL, r, r, ink, veil);
    cv.text(Style::Button, label, x + w / 2.0, y + (PILL - 20.0) / 2.0, Align::Centre, ink, alpha);
  }

  /// The client area at `t` seconds.
  pub fn draw(&self, cv: &Canvas, t: f32) {
    let c = colors(self.dark);
    let (line, calm) = (self.line, self.calm);
    let height = self.height(cv, t);
    cv.rect(0.0, 0.0, WIDTH, height + 1.0, c.frame);
    cv.block(MARGIN, 0.0, WIDTH - 2.0 * MARGIN, height - MARGIN, 12.0, 12.0, c.sheet, 1.0);

    let failed = t >= line.failed;
    let done = t >= line.done;
    let live = t.min(line.failed);
    let step = line.step(t);
    let slide = |v: f32| if calm { 0.0 } else { v };

    // The icon on its shape, which turns while the update runs and jerks on with every step.
    let (cx, cy) = (MARGIN + 54.0, 52.0);
    let mut turn = 0.0;
    let mut size = 1.0;
    if !calm {
      turn = live * 0.42 + line.at[1..].iter().chain([&line.done]).map(|&a| spring(live, a, 0.6) * PI / 4.0).sum::<f32>();
      size = spring(t, 0.08, 0.55) * (1.0 + line.at[1..].iter().map(|&a| bump(live, a, 0.45) * 0.07).sum::<f32>() + bump(t, line.done, 0.6) * 0.16);
    }
    let since = t - line.failed;
    let cx = cx + if failed { slide((since * 42.0).sin() * 4.0 * (-since * 7.0).exp()) } else { 0.0 };
    cv.cookie(cx, cy, 33.0 * size, turn, c.shape, 1.0);
    cv.cookie(cx, cy, 33.0 * size, turn, c.red_soft, part(t, line.failed, 0.18));
    cv.cookie(cx, cy, 33.0 * size, turn, c.primary, part(t, line.done, 0.2));
    let seen = 1.0 - part(t, line.done, 0.16);
    let icon = if calm { ICON } else { ICON * spring(t, 0.16, 0.55).max(0.0) * (1.0 - smooth(part(t, line.done, 0.18)) * 0.4) };
    match self.icon {
      Some(picture) => cv.image(picture, cx, cy, icon, seen),
      None => cv.block(cx - icon / 2.0, cy - icon / 2.0, icon, icon, icon / 4.0, icon / 4.0, self.plate, seen),
    }
    cv.tick(cx, cy, if calm { part(t, line.done + 0.16, 0.01) } else { out(part(t, line.done + 0.16, 0.38)) }, c.on_primary);

    // Title and version give way to what came of it.
    let ends = part(t, line.done + 0.05, 0.3).max(part(t, line.failed, 0.3));
    let opened = if calm { 1.0 } else { out(part(t, 0.18, 0.35)) };
    let (leave, arrive) = (1.0 - (ends * 2.2).min(1.0), (ends * 1.6 - 0.4).clamp(0.0, 1.0));
    let y = 28.0 + slide((1.0 - opened) * 8.0 - out(ends) * 8.0);
    cv.text(Style::Title, &self.say.title, TEXT_LEFT, y, Align::Left, c.ink, opened * leave);
    cv.text(Style::Body, &self.say.version, TEXT_LEFT, y + 26.0, Align::Left, c.ink2, opened * leave);
    let y = 28.0 + slide((1.0 - out(ends)) * 10.0);
    if done {
      cv.text(Style::Title, &self.say.done, TEXT_LEFT, y, Align::Left, c.ink, arrive);
      cv.text(Style::Body, &self.say.version, TEXT_LEFT, y + 26.0, Align::Left, c.ink2, arrive);
    }
    let mut down = 0.0;
    if failed {
      cv.text(Style::Title, self.say.failed, TEXT_LEFT, y, Align::Left, c.ink, arrive);
      for (i, part) in cv.wrap(Style::Body, &self.say.why, RIGHT - TEXT_LEFT).iter().enumerate() {
        cv.text(Style::Body, part, TEXT_LEFT, y + 26.0 + i as f32 * 20.0, Align::Left, c.ink2, arrive);
      }
      down = self.extra(cv) * self.room(t);
    }

    self.bar(cv, t, step, down);
    self.steps(cv, t, step);

    // The buttons rise into the new room; then real ones take their place (main.rs).
    if failed {
      let (close, primary) = self.buttons(cv);
      for (i, place, main) in [(0, Some(close), false), (1, primary, true)] {
        let Some(place) = place else { continue };
        let from = line.failed + 0.26 + i as f32 * 0.06;
        let y = place.y + slide((1.0 - spring(t, from, 0.45)) * 12.0);
        self.pill(cv, main, place.x, y, place.w, Touch::default(), part(t, from, 0.19));
      }
    }
  }

  /// The four steps: done, at work (a light runs through), failed, or to come. Done, they become one bar.
  fn bar(&self, cv: &Canvas, t: f32, step: usize, down: f32) {
    let c = colors(self.dark);
    let (line, calm) = (self.line, self.calm);
    let failed = t >= line.failed;
    let live = t.min(line.failed);
    let join = if calm { part(t, line.done, 0.01) } else { out(part(t, line.done + 0.12, 0.4)) };
    let gap = mix(4.0, 0.0, join);
    let wide = (RIGHT - LEFT - gap * 3.0) / 4.0;
    for i in 0..4 {
      let x = LEFT + i as f32 * (wide + gap);
      let w = wide * if calm { 1.0 } else { spring(t, 0.22 + i as f32 * 0.07, 0.4).clamp(0.0, 1.0) };
      let end = if i < 3 { line.at[i + 1] } else { line.done };
      let over = live >= end && (!failed || i < step);
      let filled = match over {
        true if calm => part(live, end, 0.2),
        true => out(part(live, end, 0.36)),
        false => 0.0,
      };
      let swell = if calm {
        0.0
      } else if t >= line.done {
        bump(t, line.done + 0.3, 0.45)
      } else if over {
        bump(live, end + 0.12, 0.4)
      } else if failed && i == step {
        bump(t, line.failed, 0.45)
      } else {
        0.0
      };
      let h = 6.0 + swell * 4.0;
      let (y, r) = (BAR_TOP + down + 3.0 - h / 2.0, h / 2.0);
      // Where two steps have grown together their ends are square.
      let (left, right) = (if i > 0 { mix(r, 0.0, join) } else { r }, if i < 3 { mix(r, 0.0, join) } else { r });
      if filled < 1.0 {
        cv.block(x, y, w, h, left, right, c.track, 1.0);
      }
      if i == step && !failed && filled < 1.0 {
        let since = live - line.at[i];
        let base = part(since, if i == 0 { 0.5 } else { 0.12 }, 0.3) * 0.38;
        cv.block(x, y, w, h, left, right, c.primary, base + if calm { 0.2 + 0.16 * (since * 2.4).sin() } else { 0.0 });
        if !calm && since > 0.35 {
          let run = w * 0.42;
          let from = -run + (w + run) * smooth((since - 0.35) % 1.5 / 1.5);
          // Coming and going it is a dot that fades: a sliver would stick out of the round end.
          let (a, b) = (from.clamp(0.0, (w - h).max(0.0)), (from + run).clamp(h.min(w), w));
          let seen = ((from + run).min(w) - from.max(0.0)).max(0.0) / h;
          cv.block(x + a, y, b - a, h, r, r, c.primary, seen.min(1.0));
        }
      }
      if over {
        let (to, alpha) = if calm { (w, filled) } else { (w * filled, 1.0) };
        // No hairline between two that have grown together.
        let lap = if gap < 0.5 && i < 3 { 0.5 } else { 0.0 };
        cv.block(x, y, to + lap, h, left, if filled < 1.0 { r } else { right }, c.primary, alpha);
      }
      if failed && i == step {
        let to = if calm { 1.0 } else { mix(0.38, 1.0, out(part(t, line.failed, 0.3))) };
        cv.block(x, y, w * to, h, r, r, c.red, part(t, line.failed, 0.15));
      }
    }
  }

  /// The step's name and number, rolling on to the next.
  fn steps(&self, cv: &Canvas, t: f32, step: usize) {
    let c = colors(self.dark);
    let (line, calm) = (self.line, self.calm);
    let done = t >= line.done;
    let now = if done { 4 } else { step };
    let began = if done { line.done } else { line.at[step] };
    let gone = 1.0 - part(t, line.failed, 0.15);
    let opened = if calm { 1.0 } else { out(part(t, 0.35, 0.3)) } * gone;
    if opened <= 0.0 {
      return;
    }
    let way = if now > 0 { part(t, began + 0.06, 0.32) } else { 1.0 };
    let (leave, arrive) = (1.0 - (way * 1.8).min(1.0), (way * 1.8 - 0.5).clamp(0.0, 1.0));
    let roll = if calm { 0.0 } else { 18.0 * out(way) };
    let below = if calm { 0.0 } else { 18.0 * (1.0 - out(way)) };
    let rise = if calm || now > 0 { 0.0 } else { (1.0 - opened) * 8.0 };
    let y = STEP_TOP;
    cv.within(MARGIN, y, WIDTH - 2.0 * MARGIN, 21.0, || {
      if now > 0 {
        cv.text(Style::Body, &self.say.steps[now - 1], LEFT, y - roll, Align::Left, c.ink, leave * opened);
      }
      cv.text(Style::Body, &self.say.steps[now], LEFT, y + below + rise, Align::Left, c.ink, arrive * opened);
      // "Schritt 3 von 4": only the number rolls, in a slot of its own.
      let shown = opened * if done { 1.0 - part(t, line.done, 0.2) } else { 1.0 };
      let after = cv.width(Style::Body, self.say.count.1);
      let slot = RIGHT - after - 4.0 - 9.0;
      cv.text(Style::Body, self.say.count.1, RIGHT, y, Align::Right, c.ink2, shown);
      cv.text(Style::Body, self.say.count.0, slot - 4.0, y, Align::Right, c.ink2, shown);
      let number = |n: usize, dy: f32, alpha: f32| cv.text(Style::Body, &n.to_string(), slot + 4.5, y + dy, Align::Centre, c.ink2, alpha);
      if done {
        number(4, 0.0, shown);
      } else {
        if now > 0 {
          number(now, -roll, leave * shown);
        }
        number(now + 1, below, arrive * shown);
      }
    });
  }
}
