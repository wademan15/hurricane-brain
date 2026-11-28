//! Body stillness from the movement sensor (headset features A.4).
//!
//! Per complete second: movement level = acc_mg + body_gyro_weight x gyro_dps (see motion.rs).
//!
//! Two kinds of stillness, kept apart on purpose:
//! - `still` is absolute (fixed thresholds in mg-equivalent units, hysteresis and dwell). It works
//!   from the first second, means the same thing in every session (sleep stillness %), and gates the
//!   breathing-from-movement estimate and head position.
//! - `stillness`, `zone`, recoveries and rewards are relative to the calibration window, like the
//!   Muse Body mode: stillness = 1 - ln(level / calibration median) / ln(body_active_ratio),
//!   clamped to 0..1. Zones relaxed / neutral / active with hysteresis on that score. A recovery is
//!   an entry into relaxed after the last non-neutral zone was active. A reward fires after every
//!   `body_reward_s` of continuous relaxed zone.

use crate::dsp::{ln, median};
use crate::motion::SecondStat;
use crate::params::HeartParams;
use crate::types::{Body, BodyZone, EventKind, Measured, Reason, ZoneEvent};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Default)]
pub struct BodyState {
    history: BTreeMap<i64, f64>,
    calibration: Option<(f64, f64)>,
    cal: Option<Result<f64, Reason>>,
    last: Option<SecondStat>,
    last_level: Option<f64>,
    stillness: Option<f64>,
    still: bool,
    still_since: Option<f64>,
    cand_since: Option<f64>,
    zone: Option<BodyZone>,
    zone_since: Option<f64>,
    last_extreme: Option<BodyZone>,
    next_reward_at: Option<f64>,
    measured_s: f64,
    still_s: f64,
    relaxed_s: f64,
    neutral_s: f64,
    active_s: f64,
    recoveries: u32,
    rewards: u32,
    events: Vec<ZoneEvent>,
}

pub fn level_of(p: &HeartParams, s: &SecondStat) -> f64 {
    s.acc_mg + p.body_gyro_weight * s.gyro_dps
}

impl BodyState {
    pub fn mark_calibration(&mut self, t0: f64, t1: f64) {
        self.calibration = Some((t0.min(t1), t0.max(t1)));
        self.cal = None;
    }

    pub fn clear_calibration(&mut self) {
        self.calibration = None;
        self.cal = None;
    }

    pub fn is_still(&self) -> bool {
        self.still
    }

    pub fn calibration_level(&self) -> Option<f64> {
        match self.cal {
            Some(Ok(v)) => Some(v),
            _ => None,
        }
    }

    /// One complete second.
    pub fn push_second(&mut self, p: &HeartParams, s: SecondStat) {
        if s.n == 0 {
            return;
        }
        let t_end = (s.sec + 1) as f64;
        let level = level_of(p, &s);
        self.history.insert(s.sec, level);
        while self.history.len() > 12 * 3600 {
            let k = *self.history.keys().next().unwrap();
            self.history.remove(&k);
        }
        self.last = Some(s);
        self.last_level = Some(level);
        self.measured_s += 1.0;

        // Absolute still with hysteresis and dwell.
        if self.still {
            if level > p.body_still_exit_level {
                let c = *self.cand_since.get_or_insert(s.sec as f64);
                if t_end - c >= p.body_still_exit_dwell_s {
                    self.still = false;
                    self.still_since = Some(t_end);
                    self.cand_since = None;
                }
            } else {
                self.cand_since = None;
            }
        } else if level <= p.body_still_enter_level {
            let c = *self.cand_since.get_or_insert(s.sec as f64);
            if t_end - c >= p.body_still_dwell_s {
                self.still = true;
                self.still_since = Some(t_end);
                self.cand_since = None;
            }
        } else {
            self.cand_since = None;
        }
        if self.still_since.is_none() {
            self.still_since = Some(t_end);
        }
        if self.still {
            self.still_s += 1.0;
        }

        // Calibration.
        if self.cal.is_none() {
            if let Some((t0, t1)) = self.calibration {
                if t_end >= t1 {
                    let vals: Vec<f64> = self
                        .history
                        .range((t0.floor() as i64)..(t1.ceil() as i64))
                        .filter(|(&k, _)| (k as f64) >= t0 - 1e-9 && (k as f64) + 1.0 <= t1 + 1e-9)
                        .map(|(_, &v)| v)
                        .collect();
                    self.cal = Some(if (vals.len() as f64) < p.body_min_calibration_s {
                        Err(Reason::InsufficientClean)
                    } else {
                        Ok(median(&vals).max(p.body_level_floor))
                    });
                }
            }
        }

        // Relative stillness and zones (after the calibration window).
        let cal = match self.cal {
            Some(Ok(c)) => c,
            _ => {
                self.stillness = None;
                self.zone = None;
                return;
            }
        };
        let (_, t1) = self.calibration.unwrap();
        let lv = level.max(p.body_level_floor);
        let score = (1.0 - ln(lv / cal) / ln(p.body_active_ratio.max(1.0001))).clamp(0.0, 1.0);
        self.stillness = Some(score);
        if t_end <= t1 {
            return;
        }
        let prev = self.zone;
        let next = match prev {
            Some(BodyZone::Relaxed) if score >= p.body_relaxed_exit => BodyZone::Relaxed,
            Some(BodyZone::Active) if score <= p.body_active_exit => BodyZone::Active,
            _ => {
                if score >= p.body_relaxed_enter {
                    BodyZone::Relaxed
                } else if score <= p.body_active_enter {
                    BodyZone::Active
                } else {
                    BodyZone::Neutral
                }
            }
        };
        if prev != Some(next) {
            self.zone_since = Some(t_end);
            if next == BodyZone::Relaxed {
                if self.last_extreme == Some(BodyZone::Active) {
                    self.recoveries += 1;
                    self.events.push(ZoneEvent { t: t_end, kind: EventKind::Recovery });
                }
                self.next_reward_at = Some(t_end + p.body_reward_s);
            }
            if next != BodyZone::Neutral {
                self.last_extreme = Some(next);
            }
        }
        self.zone = Some(next);
        match next {
            BodyZone::Relaxed => {
                self.relaxed_s += 1.0;
                // A second counts toward the reward from its start; a zone entered at t_end means the
                // first relaxed second is the one that just ended.
                if let Some(at) = self.next_reward_at {
                    if t_end >= at - 1.0 + 1e-9 && p.body_reward_s > 0.0 {
                        self.rewards += 1;
                        self.events.push(ZoneEvent { t: t_end, kind: EventKind::Reward });
                        self.next_reward_at = Some(at + p.body_reward_s);
                    }
                }
            }
            BodyZone::Neutral => self.neutral_s += 1.0,
            BodyZone::Active => self.active_s += 1.0,
        }
    }

    /// The frame block at time t; takes the pending events.
    pub fn frame(&mut self, t: f64, present: bool) -> Body {
        let none = if present { Reason::WarmingUp } else { Reason::NoData };
        let m = |v: Option<f64>| match v {
            Some(x) => Measured::ok(x),
            None => Measured::null(none),
        };
        let cal_level = match self.cal {
            Some(Ok(v)) => Measured::ok(v),
            Some(Err(r)) => Measured::null(r),
            None => Measured::null(if self.calibration.is_some() { Reason::WarmingUp } else { Reason::NotAvailable }),
        };
        let stillness = match (self.stillness, self.cal) {
            (Some(s), _) => Measured::ok(s),
            (None, Some(Err(r))) => Measured::null(r),
            (None, _) => cal_level_reason(&cal_level, present),
        };
        let tremor = match self.last {
            Some(s) if self.still => Measured::ok(s.tremor_mg),
            Some(_) => Measured::null(Reason::Artifact),
            None => Measured::null(none),
        };
        Body {
            second_t: self.last.map(|s| (s.sec + 1) as f64),
            level: m(self.last_level),
            acc_mg: m(self.last.map(|s| s.acc_mg)),
            gyro_dps: m(self.last.map(|s| s.gyro_dps)),
            calibration_level: cal_level,
            stillness,
            zone: self.zone,
            zone_for_s: if self.zone.is_some() { (t - self.zone_since.unwrap_or(t)).max(0.0) } else { 0.0 },
            still: self.still,
            still_for_s: if self.last.is_some() { (t - self.still_since.unwrap_or(t)).max(0.0) } else { 0.0 },
            measured_s: self.measured_s,
            still_s: self.still_s,
            relaxed_s: self.relaxed_s,
            neutral_s: self.neutral_s,
            active_s: self.active_s,
            recoveries: self.recoveries,
            rewards: self.rewards,
            events: std::mem::take(&mut self.events),
            tremor_mg: tremor,
        }
    }
}

fn cal_level_reason(cal: &Measured, present: bool) -> Measured {
    if !present {
        Measured::null(Reason::NoData)
    } else if cal.is_ok() {
        Measured::null(Reason::WarmingUp)
    } else {
        Measured::null(cal.why)
    }
}
