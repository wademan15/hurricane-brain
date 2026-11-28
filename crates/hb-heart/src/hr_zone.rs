//! Heart rate relative to the calibration window: zones, recoveries and rewards (the Muse Heart
//! mode's "birds for new or sustained low heart rate" and recoveries).
//!
//! Per frame, the smoothed heart rate (`hr_bpm`, declared window `hr_window_s`) is kept per whole
//! second (the first valid value in it). The calibration median is the median of those per-second values inside the calibration
//! window (at least `hr_min_calibration_s` of them). delta = hr - calibration median. Zones with
//! hysteresis: low when delta <= -hr_low_enter_bpm (left when delta > -hr_low_exit_bpm), high when
//! delta >= hr_high_enter_bpm (left when delta < hr_high_exit_bpm), else neutral.
//!
//! Events, all after the calibration window:
//! - reward: every `hr_reward_s` of continuous low zone.
//! - new_low: the rate falls more than `hr_new_low_margin_bpm` below the lowest per-second rate seen
//!   so far (the calibration window included), while below the calibration median, at most once per
//!   `hr_new_low_min_gap_s`.
//! - recovery: entry into low when the last non-neutral zone was high.
//!
//! Zone time is counted between consecutive frames, by the zone in force at the earlier frame.
//! A null heart rate leaves the zone null (time is not counted).

use crate::dsp::median;
use crate::params::HeartParams;
use crate::types::{EventKind, HrZone, HrZoneKind, Measured, Reason, ZoneEvent};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Default)]
pub struct HrZoneState {
    history: BTreeMap<i64, f64>,
    calibration: Option<(f64, f64)>,
    cal: Option<Result<f64, Reason>>,
    lowest: Option<f64>,
    last_new_low: Option<f64>,
    zone: Option<HrZoneKind>,
    zone_since: Option<f64>,
    last_extreme: Option<HrZoneKind>,
    next_reward_at: Option<f64>,
    last_t: Option<f64>,
    low_s: f64,
    neutral_s: f64,
    high_s: f64,
    recoveries: u32,
    rewards: u32,
    events: Vec<ZoneEvent>,
    s_low: Option<f64>,
    s_high: Option<f64>,
    s_sum: f64,
    s_n: u64,
}

impl HrZoneState {
    pub fn mark_calibration(&mut self, t0: f64, t1: f64) {
        self.calibration = Some((t0.min(t1), t0.max(t1)));
        self.cal = None;
        self.lowest = None;
    }

    pub fn clear_calibration(&mut self) {
        self.calibration = None;
        self.cal = None;
    }

    pub fn update(&mut self, p: &HeartParams, t: f64, hr: Measured) -> HrZone {
        // Time accounting for the interval since the previous frame.
        if let (Some(lt), Some(z)) = (self.last_t, self.zone) {
            let dt = (t - lt).max(0.0);
            match z {
                HrZoneKind::Low => self.low_s += dt,
                HrZoneKind::Neutral => self.neutral_s += dt,
                HrZoneKind::High => self.high_s += dt,
            }
        }
        self.last_t = Some(t);
        let sec = t.floor() as i64;
        if let Some(v) = hr.v {
            // First valid value of each second.
            if let std::collections::btree_map::Entry::Vacant(e) = self.history.entry(sec) {
                e.insert(v);
                self.s_sum += v;
                self.s_n += 1;
            }
            self.s_low = Some(self.s_low.map_or(v, |x| x.min(v)));
            self.s_high = Some(self.s_high.map_or(v, |x| x.max(v)));
            while self.history.len() > 12 * 3600 {
                let k = *self.history.keys().next().unwrap();
                self.history.remove(&k);
            }
        }
        if self.cal.is_none() {
            if let Some((t0, t1)) = self.calibration {
                if t >= t1 {
                    let vals: Vec<f64> = self.history.range((t0.ceil() as i64)..=(t1.floor() as i64)).map(|(_, &v)| v).collect();
                    self.cal = Some(if (vals.len() as f64) < p.hr_min_calibration_s {
                        Err(Reason::InsufficientClean)
                    } else {
                        self.lowest = vals.iter().copied().reduce(f64::min);
                        Ok(median(&vals))
                    });
                }
            }
        }
        let cal = match self.cal {
            Some(Ok(c)) => Measured::ok(c),
            Some(Err(r)) => Measured::null(r),
            None => Measured::null(if self.calibration.is_some() { Reason::WarmingUp } else { Reason::NotAvailable }),
        };
        let delta = match (cal.v, hr.v) {
            (Some(c), Some(h)) => Measured::ok(h - c),
            (Some(_), None) => Measured::null(hr.why),
            (None, _) => Measured::null(cal.why),
        };
        let after_cal = self.calibration.is_some_and(|(_, t1)| t > t1);
        match (delta.v, after_cal) {
            (Some(d), true) => {
                let h = hr.v.unwrap();
                let prev = self.zone;
                let next = match prev {
                    Some(HrZoneKind::Low) if d <= -p.hr_low_exit_bpm => HrZoneKind::Low,
                    Some(HrZoneKind::High) if d >= p.hr_high_exit_bpm => HrZoneKind::High,
                    _ => {
                        if d <= -p.hr_low_enter_bpm {
                            HrZoneKind::Low
                        } else if d >= p.hr_high_enter_bpm {
                            HrZoneKind::High
                        } else {
                            HrZoneKind::Neutral
                        }
                    }
                };
                if prev != Some(next) {
                    self.zone_since = Some(t);
                    if next == HrZoneKind::Low {
                        if self.last_extreme == Some(HrZoneKind::High) {
                            self.recoveries += 1;
                            self.events.push(ZoneEvent { t, kind: EventKind::Recovery });
                        }
                        self.next_reward_at = Some(t + p.hr_reward_s);
                    }
                    if next != HrZoneKind::Neutral {
                        self.last_extreme = Some(next);
                    }
                }
                self.zone = Some(next);
                if next == HrZoneKind::Low && p.hr_reward_s > 0.0 {
                    if let Some(at) = self.next_reward_at {
                        if t >= at {
                            self.rewards += 1;
                            self.events.push(ZoneEvent { t, kind: EventKind::Reward });
                            let mut nx = at + p.hr_reward_s;
                            while nx <= t {
                                nx += p.hr_reward_s;
                            }
                            self.next_reward_at = Some(nx);
                        }
                    }
                }
                if d < 0.0 {
                    let lowest = self.lowest.unwrap_or(f64::INFINITY);
                    let gap_ok = self.last_new_low.is_none_or(|lt| t - lt >= p.hr_new_low_min_gap_s);
                    if h < lowest - p.hr_new_low_margin_bpm && gap_ok {
                        self.events.push(ZoneEvent { t, kind: EventKind::NewLow });
                        self.rewards += 1;
                        self.last_new_low = Some(t);
                    }
                }
                self.lowest = Some(self.lowest.map_or(h, |x| x.min(h)));
            }
            _ => {
                if self.zone.is_some() {
                    self.zone = None;
                    self.zone_since = None;
                }
                if let (Some(h), Some(_)) = (hr.v, self.cal.as_ref().and_then(|c| c.as_ref().ok())) {
                    self.lowest = Some(self.lowest.map_or(h, |x| x.min(h)));
                }
            }
        }
        let opt = |v: Option<f64>| match v {
            Some(x) => Measured::ok(x),
            None => Measured::null(Reason::NoData),
        };
        HrZone {
            calibration_bpm: cal,
            delta_bpm: delta,
            zone: self.zone,
            zone_for_s: if self.zone.is_some() { (t - self.zone_since.unwrap_or(t)).max(0.0) } else { 0.0 },
            session_low_bpm: opt(self.s_low),
            session_high_bpm: opt(self.s_high),
            session_mean_bpm: opt(if self.s_n > 0 { Some(self.s_sum / self.s_n as f64) } else { None }),
            low_s: self.low_s,
            neutral_s: self.neutral_s,
            high_s: self.high_s,
            recoveries: self.recoveries,
            rewards: self.rewards,
            events: std::mem::take(&mut self.events),
        }
    }
}
