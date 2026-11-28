//! Every tunable number of the heart engine, in one place (spec section 14 rule).
//! Defaults are provisional. Each can be overridden by name.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// A parameter value as it arrives from `EngineConfig.params`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum ParamValue {
    Bool(bool),
    Num(f64),
    Str(String),
}

macro_rules! heart_params {
    ( $( $(#[$doc:meta])* $name:ident : $default:expr ),* $(,)? ) => {
        /// All tunable numbers, with provisional defaults.
        #[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
        pub struct HeartParams {
            $( $(#[$doc])* pub $name: f64, )*
            /// Which variability measure the high variability state uses:
            /// "rmssd" (default), "sdnn", "lf_power", "hf_power" or "resonance_strength".
            pub high_hrv_measure: String,
        }

        impl Default for HeartParams {
            fn default() -> Self {
                HeartParams { $( $name: $default, )* high_hrv_measure: "rmssd".to_string() }
            }
        }

        impl HeartParams {
            /// Override one parameter by name. Names are the field names, optionally prefixed
            /// with `heart.` so they can share a namespace with the EEG engine's parameters.
            pub fn set(&mut self, name: &str, value: &ParamValue) -> Result<(), String> {
                let key = name.strip_prefix("heart.").unwrap_or(name);
                if key == "high_hrv_measure" {
                    return match value {
                        ParamValue::Str(s) if HIGH_HRV_MEASURES.contains(&s.as_str()) => {
                            self.high_hrv_measure = s.clone();
                            Ok(())
                        }
                        _ => Err(format!("high_hrv_measure must be one of {:?}", HIGH_HRV_MEASURES)),
                    };
                }
                let num = match value {
                    ParamValue::Num(x) if x.is_finite() => *x,
                    ParamValue::Bool(b) => if *b { 1.0 } else { 0.0 },
                    _ => return Err(format!("parameter {key} needs a finite number")),
                };
                match key {
                    $( stringify!($name) => { self.$name = num; Ok(()) } )*
                    _ => Err(format!("unknown heart parameter {name}")),
                }
            }

            /// All parameters by name (recorded with every session).
            pub fn to_map(&self) -> BTreeMap<String, ParamValue> {
                let mut m = BTreeMap::new();
                $( m.insert(format!("heart.{}", stringify!($name)), ParamValue::Num(self.$name)); )*
                m.insert("heart.high_hrv_measure".to_string(), ParamValue::Str(self.high_hrv_measure.clone()));
                m
            }
        }
    };
}

pub const HIGH_HRV_MEASURES: [&str; 5] = ["rmssd", "sdnn", "lf_power", "hf_power", "resonance_strength"];

heart_params! {
    // ---- frames ----
    /// Longest time between heart frames, s.
    frame_max_interval_s: 1.0,

    // ---- source selection ----
    /// Chest strap counts as present while its latest beat is at most this old, s.
    strap_fresh_s: 3.0,
    /// Headset pulse counts as present while its latest beat is at most this old, s
    /// (PPG beats are reported with about ppg_margin_s of latency).
    ppg_fresh_s: 4.0,

    // ---- chest strap clock ----
    /// Largest normal delay between a beat and the notification carrying it, s.
    /// A larger delay (plus half an interval) means intervals were lost; the clock re-anchors.
    rr_latency_max_s: 1.3,
    /// How fast the strap-to-session clock offset may creep later, s per s (clock drift allowance).
    rr_clock_creep: 0.0005,

    // ---- beat cleaning ----
    /// Number of preceding intervals in the local median.
    clean_median_n: 11.0,
    /// An interval further than this fraction from the local median is flagged.
    clean_tolerance: 0.2,
    /// Physiological limits on an interval, ms.
    clean_min_rr_ms: 300.0,
    clean_max_rr_ms: 2000.0,
    /// Only intervals within this many seconds before a beat form its local median.
    clean_median_span_s: 30.0,
    /// Variability outputs are null when more than this fraction of intervals in the window is flagged.
    correction_limit: 0.05,

    // ---- heart rate ----
    /// Heart rate is the mean of clean intervals over this window, s (declared smoothing).
    hr_window_s: 5.0,

    // ---- time-domain variability ----
    /// RMSSD and SDNN window, s. 60 default; 30 is the fast, less reliable option.
    hrv_window_s: 60.0,
    /// Minimum clean beats per minute of window.
    hrv_min_beats_per_min: 30.0,
    /// The source's data must span at least this fraction of a window before a value is given.
    hrv_min_cover: 0.9,

    // ---- resampled series and spectra ----
    /// Even resampling rate of the interval series, Hz.
    resample_hz: 4.0,
    /// 1: natural cubic spline through clean beats; 0: linear interpolation.
    resample_cubic: 1.0,
    /// Spectral window (LF, HF, resonance, breathing), s.
    spec_window_s: 120.0,
    /// Spectral measures are null when two consecutive clean beats in the window are further apart than this, s.
    spec_max_bridge_s: 3.0,
    /// Number of sine tapers in the spectral estimate (2 x this degrees of freedom per frequency).
    spec_tapers: 3.0,
    /// Zero padding factor of the periodogram (frequency grid only, not resolution).
    spec_pad_factor: 4.0,
    lf_lo_hz: 0.04,
    lf_hi_hz: 0.15,
    hf_lo_hz: 0.15,
    hf_hi_hz: 0.4,
    resonance_lo_hz: 0.04,
    resonance_hi_hz: 0.26,
    /// Half width of the resonance peak for its strength, Hz.
    resonance_halfwidth_hz: 0.015,

    // ---- breathing estimate ----
    breath_lo_hz: 0.05,
    breath_hi_hz: 0.5,
    /// A breathing peak needs this share of breath-band power within +-resonance_halfwidth_hz.
    breath_min_share: 0.2,
    /// ... and a mean density within +-resonance_halfwidth_hz of the peak at least this many times
    /// the local background (median density within +-breath_local_hz, peak excluded).
    breath_min_peak_ratio: 6.0,
    breath_local_hz: 0.1,
    /// Cycles of the measured rhythm used to fit the current breathing phase.
    breath_fit_cycles: 1.5,
    /// Breathing phase is projected forward from the last clean beat by at most this, s.
    breath_phase_max_ahead_s: 2.0,

    // ---- pacer adherence ----
    /// Window for pacer adherence, s. Null until the pacer has run this long at its current rate.
    pacer_window_s: 60.0,

    // ---- high variability state (spec 8.4 rules) ----
    /// Entry threshold: this quantile of the baseline log ratio values.
    high_hrv_enter_q: 0.9,
    /// Exit threshold: this quantile (hysteresis: exit is below entry).
    high_hrv_exit_q: 0.6,
    /// Entry threshold is at least this far above the baseline median, natural log units.
    high_hrv_min_rise: 0.1,
    /// Dwell above the entry threshold before entering, s.
    high_hrv_dwell_s: 5.0,
    /// Baseline needs at least this many seconds with a valid statistic.
    high_hrv_min_baseline_s: 60.0,

    // ---- brain-heart coupling ----
    coupling_window_s: 300.0,
    /// Overlapping clean data needed before coupling is reported, s.
    coupling_min_overlap_s: 180.0,
    coupling_lo_hz: 0.04,
    coupling_hi_hz: 0.26,
    coupling_surrogates: 200.0,
    /// Smallest circular time shift for a surrogate, s.
    coupling_min_lag_s: 30.0,
    /// Coupling (and its chance level) is recomputed this often, s (declared update interval).
    coupling_update_s: 5.0,
    /// Phase-locking ignores this much at each end of the window (filter wrap-around), s.
    coupling_edge_s: 12.5,

    // ---- headset optical pulse ----
    ppg_rate_hz: 64.0,
    ppg_band_lo_hz: 0.5,
    ppg_band_hi_hz: 5.0,
    /// Analysis window, s.
    ppg_window_s: 8.0,
    /// Minimum window before detection starts, s.
    ppg_min_window_s: 4.0,
    /// Detection runs every this many samples.
    ppg_step_samples: 16.0,
    /// Peaks are only looked for this far before the newest sample, s (latency of PPG beats).
    ppg_margin_s: 0.75,
    /// Two pulse peaks closer than this are one beat, s.
    ppg_refractory_s: 0.33,
    /// A peak must reach this fraction of the recent pulse amplitude.
    ppg_threshold_frac: 0.4,
    /// Recent-amplitude memory is cleared after this long without a beat, s.
    ppg_amp_reset_s: 2.5,
    /// Length of the stretch the channel quality is computed over, s.
    ppg_quality_window_s: 7.5,
    /// Consecutive pulse intervals within this fraction of their median count as regular (quality).
    ppg_regularity_tol: 0.15,
    /// Channel quality (periodicity x regularity, see ppg::pulse_quality) needed to detect beats.
    ppg_min_quality: 0.45,
    /// A channel replaces the current one only when better by this much.
    ppg_switch_margin: 0.1,
    /// Longest pulse period considered in the quality measure, s.
    ppg_max_period_s: 1.5,

    // ---- optics: fNIRS prefrontal oxygenation, blood oxygen estimate (optics.rs) ----
    /// 1: run the optics analysis when the PPG stream names its wavelengths; 0: off.
    optics_enable: 1.0,
    /// 1: subtract the ambient (LEDs off) channel of the same site before anything else, when present.
    optics_ambient_subtract: 1.0,
    /// An ambient-subtracted intensity at or below this (raw device units) is unusable.
    optics_min_intensity: 1.0,
    /// A 4 Hz bin needs this fraction of its expected samples.
    optics_bin_min_frac: 0.5,
    /// 1: include the red channel in the haemoglobin fit (three wavelengths, least squares); 0: NIR and IR only.
    optics_use_red_for_hb: 0.0,
    /// Haemodynamic low-pass, Hz (second-order Butterworth, causal). Removes the pulse and most breathing.
    optics_lowpass_hz: 0.2,
    /// Assumed source-detector separation of the outer and inner sites, cm (unverified for the headset).
    optics_sep_outer_cm: 3.0,
    optics_sep_inner_cm: 1.5,
    /// Differential pathlength factors (Scholkmann and Wolf 2014 general equation, age 30) at 730, 850 and 660 nm.
    optics_dpf_nir: 6.31,
    optics_dpf_ir: 5.23,
    optics_dpf_red: 6.45,
    /// Molar extinction coefficients, cm^-1 / M, base 10 (Prahl's compilation of Gratzer and Kollias).
    /// NIR channel 730 nm, IR channel 850 nm, red channel 660 nm (wavelengths unverified for the headset).
    optics_eps_hbo_nir: 390.0,
    optics_eps_hbr_nir: 1102.2,
    optics_eps_hbo_ir: 1058.0,
    optics_eps_hbr_ir: 691.32,
    optics_eps_hbo_red: 319.6,
    optics_eps_hbr_red: 3226.56,
    /// A change of natural-log intensity larger than this between consecutive 4 Hz bins is a motion artifact.
    optics_motion_step: 0.03,
    /// Optics stay gated this long after the last motion (internal or external), s.
    optics_motion_hold_s: 2.0,
    /// 1: after a motion stretch, shift the series so it continues from the last good value (offset correction).
    optics_motion_offset_correct: 1.0,
    /// With no baseline marked, the first this many seconds of optics become the baseline, s. 0: never automatic.
    optics_auto_baseline_s: 60.0,
    /// A baseline needs this fraction of its window clean, per site and wavelength.
    optics_baseline_min_frac: 0.6,
    /// History of 4 Hz optics bins kept, s (baseline windows further back are cut to it).
    optics_history_s: 600.0,
    /// Focus ("mental strength"): z = prefrontal HbO change / baseline SD of the same series.
    /// Enter the focused state at z >= enter after dwell; leave at z < exit.
    optics_focus_z_enter: 1.0,
    optics_focus_z_exit: 0.5,
    optics_focus_dwell_s: 5.0,
    /// z at which the focus level reaches 100 (level = 50 + 50 z / z_full, clipped to 0..100).
    optics_focus_z_full: 3.0,
    /// Smallest baseline SD used for z, micromolar (keeps a very flat baseline from inflating z).
    optics_focus_sd_floor_um: 0.05,
    /// Re-entering focus within this long after leaving it counts as a recovery, s.
    optics_focus_recovery_window_s: 60.0,
    /// 1: focus uses the short-separation corrected (deep) HbO where available. Frontier; default off.
    optics_focus_use_deep: 0.0,
    /// Window of the short-separation regression (outer on inner HbO), s.
    optics_deep_window_s: 120.0,
    /// Blood oxygen estimate: ratio-of-ratios window, s, pulse band, Hz.
    optics_spo2_window_s: 8.0,
    optics_spo2_band_lo_hz: 0.5,
    optics_spo2_band_hi_hz: 5.0,
    /// SpO2 = a - b R. Textbook linear approximation, NOT calibrated for this sensor.
    optics_spo2_a: 110.0,
    optics_spo2_b: 25.0,
    /// Null when the infrared perfusion index is below this, percent.
    optics_spo2_min_pi_pct: 0.05,
    /// Null when the red and infrared pulse waveforms correlate less than this.
    optics_spo2_min_corr: 0.7,
    /// Estimates outside this range are null (unresolved), never clipped, percent.
    optics_spo2_min_pct: 60.0,
    optics_spo2_max_pct: 100.0,
    /// Slow optics measures (Mayer waves, neurovascular coupling, short-separation fit) update this often, s.
    optics_slow_update_s: 5.0,
    /// Mayer waves (Frontier): band share of HbO power over the window.
    optics_mayer_window_s: 120.0,
    optics_mayer_lo_hz: 0.07,
    optics_mayer_hi_hz: 0.13,
    optics_mayer_total_lo_hz: 0.02,
    optics_mayer_total_hi_hz: 0.4,
    optics_mayer_min_cover: 0.9,
    /// The Mayer peak frequency is given only when its density is this many times the background median.
    optics_mayer_min_peak_ratio: 3.0,
    /// Neurovascular coupling (Frontier): HbO is compared with the brain series this much earlier, s.
    optics_nvc_lag_s: 5.0,
}

impl HeartParams {
    pub fn with_overrides(overrides: &BTreeMap<String, ParamValue>) -> Result<Self, String> {
        let mut p = HeartParams::default();
        for (k, v) in overrides {
            p.set(k, v)?;
        }
        Ok(p)
    }
}
