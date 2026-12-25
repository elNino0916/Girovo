// The update window's motion (window C, owner's pick 2026-12-25): when each of
// the four steps comes into view, when the update is done or has failed, and
// the curves between. Only numbers, no drawing (card.rs), so it is tested
// without a window.

/// How long a step stays in view at least: most take a blink, and four texts
/// rushing past would say nothing.
const MIN_STEP: f32 = 0.9;
/// How long the finished window is seen before it closes.
const DONE_SHOWN: f32 = 2.0;
/// The window's fade at the very end.
pub const FADE: f32 = 0.22;
const NEVER: f32 = f32::INFINITY;

/// When things come into view, in seconds since the window opened.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Timeline {
  pub at: [f32; 4],
  pub done: f32,
  pub failed: f32,
}

impl Timeline {
  pub fn new() -> Self {
    Timeline { at: [0.0, NEVER, NEVER, NEVER], done: NEVER, failed: NEVER }
  }

  /// Step `i` began at `now`; it comes into view once the one before has been seen.
  pub fn stage(&mut self, i: usize, now: f32) {
    for k in 1..=i.min(3) {
      if self.at[k] == NEVER {
        self.at[k] = now.max(self.at[k - 1] + MIN_STEP);
      }
    }
  }

  /// The update is installed. The window stays `min_shown` in all, the finished moment included.
  pub fn finish(&mut self, now: f32, min_shown: f32) {
    self.stage(3, now);
    self.done = now.max(self.at[3] + MIN_STEP).max(min_shown - DONE_SHOWN);
  }

  /// The step last begun failed.
  pub fn fail(&mut self, now: f32) {
    let last = self.at.iter().rev().find(|t| **t != NEVER).copied().unwrap_or(0.0);
    self.failed = now.max(last + MIN_STEP);
  }

  /// The step in view at `t`.
  pub fn step(&self, t: f32) -> usize {
    let t = t.min(self.failed);
    (1..4).take_while(|&i| t >= self.at[i]).last().unwrap_or(0)
  }

  /// When the window goes, once the update is done.
  pub fn closes(&self) -> f32 {
    self.done + DONE_SHOWN
  }

  /// Whether something still moves at `t` (a failure settles, the rest runs on).
  pub fn moving(&self, t: f32) -> bool {
    t < self.failed + 1.4
  }
}

// ---- the curves ----------------------------------------------------------------------

/// How far `t` is into `d` seconds from `a`, 0 to 1.
pub fn part(t: f32, a: f32, d: f32) -> f32 {
  if a == NEVER { 0.0 } else { ((t - a) / d).clamp(0.0, 1.0) }
}

pub fn mix(a: f32, b: f32, t: f32) -> f32 {
  a + (b - a) * t
}

/// Fast in, gently to rest.
pub fn out(x: f32) -> f32 {
  1.0 - (1.0 - x).powi(4)
}

pub fn smooth(x: f32) -> f32 {
  x * x * (3.0 - 2.0 * x)
}

/// Material's spatial spring: over the mark once, slightly, then at rest at 1.
pub fn spring(t: f32, a: f32, d: f32) -> f32 {
  let x = if a == NEVER { 0.0 } else { (t - a) / d };
  if x <= 0.0 {
    0.0
  } else if x >= 1.6 {
    1.0
  } else {
    1.0 - (-5.2 * x).exp() * (6.2 * x).cos()
  }
}

/// Out and back again, 0 at both ends.
pub fn bump(t: f32, a: f32, d: f32) -> f32 {
  let x = part(t, a, d);
  if x <= 0.0 || x >= 1.0 { 0.0 } else { (std::f32::consts::PI * x).sin() * (1.0 - x) * 1.6 }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn quick_steps_are_each_seen_in_order() {
    let mut line = Timeline::new();
    for i in 0..4 {
      line.stage(i, 0.05);
    }
    assert_eq!([line.step(0.1), line.step(1.0), line.step(2.0), line.step(3.0)], [0, 1, 2, 3]);
  }

  #[test]
  fn a_slow_step_comes_into_view_when_it_begins() {
    let mut line = Timeline::new();
    line.stage(1, 5.0);
    line.stage(2, 6.5);
    assert_eq!(line.at[1..3], [5.0, 6.5]);
    assert_eq!(line.step(60.0), 2, "the installer's step stays as long as it takes");
  }

  #[test]
  fn a_quick_update_still_takes_ten_seconds_in_all() {
    let mut line = Timeline::new();
    line.finish(3.0, 10.0);
    assert_eq!(line.closes(), 10.0);
    // A longer one ends with the finished moment, after its last step was seen.
    let mut line = Timeline::new();
    line.stage(2, 1.0);
    line.finish(30.0, 10.0);
    assert_eq!(line.at[3], 30.0);
    assert!((line.closes() - (30.0 + MIN_STEP + DONE_SHOWN)).abs() < 0.001);
  }

  #[test]
  fn a_failure_stops_at_the_step_that_failed() {
    let mut line = Timeline::new();
    line.stage(1, 0.1);
    line.fail(0.2);
    assert!(line.failed >= line.at[1] + MIN_STEP, "the step is seen before it turns red");
    assert_eq!(line.step(100.0), 1);
    assert!(line.moving(line.failed) && !line.moving(line.failed + 2.0));
    assert_eq!(part(100.0, line.done, 1.0), 0.0, "never done");
  }

  #[test]
  fn the_curves_start_at_nothing_and_come_to_rest() {
    for f in [out, smooth] {
      assert_eq!((f(0.0), f(1.0)), (0.0, 1.0));
    }
    assert_eq!((spring(1.0, 1.0, 0.5), spring(3.0, 1.0, 0.5)), (0.0, 1.0));
    assert!((0..100).any(|i| spring(i as f32 / 100.0, 0.0, 0.5) > 1.0), "it overshoots");
    assert_eq!((bump(0.0, 0.0, 1.0), bump(1.0, 0.0, 1.0), bump(5.0, NEVER, 1.0)), (0.0, 0.0, 0.0));
    assert_eq!(spring(5.0, NEVER, 0.5), 0.0);
  }
}
