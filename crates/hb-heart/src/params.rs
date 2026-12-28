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
    ppg_regularity_tol: 0.25,
    /// Channel quality (periodicity x regularity, see ppg::pulse_quality) needed to detect beats.
    ppg_min_quality: 0.35,
    /// A channel replaces the current one only when better by this much.
    ppg_switch_margin: 0.1,
    /// Longest pulse period considered in the quality measure, s.
    ppg_max_period_s: 1.5,
    /// Seconds of the band-passed display trace kept for wave frames.
    ppg_trace_keep_s: 4.0,
    /// Pulse polarity: a channel is read upside down (raw counts dip with each pulse, as reflected
    /// light does) when the skewness of its filtered slope is below minus this, upright above it;
    /// in between the previous reading stands (see ppg.rs).
    ppg_polarity_min_skew: 0.2,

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
    // ---- movement sensor (motion.rs). Everything below is provisional and untested on a real headset. ----
    /// Nominal movement sensor rate, Hz (Muse Classic about 52; Athena similar, unverified).
    /// Used only to design the tremor band filter; everything else works from sample times.
    motion_rate_hz: 52.0,
    /// Time constant of the gravity estimate that movement is measured against, s (as in the EEG gate).
    motion_gravity_tau_s: 1.0,
    /// Motion gate for the pulse sensor. Same rule and defaults as the EEG engine's motion gate
    /// (hb-engine motion_gyro_min_dps, motion_gyro_k, motion_acc_g, motion_ref_quantile,
    /// gate_reference_s), so pulse and EEG are gated at the same moments.
    motion_gyro_min_dps: 10.0,
    motion_gyro_k: 3.0,
    motion_acc_g: 0.05,
    motion_ref_quantile: 0.25,
    motion_ref_s: 60.0,
    /// A gated moment is widened by this much on each side for the pulse, s.
    ppg_motion_pad_s: 0.5,
    /// 1: pulse peaks inside gated stretches are dropped and break beat contiguity; 0: off.
    ppg_motion_gate: 1.0,

    // ---- body stillness (body.rs) ----
    /// Movement level = acc_mg + body_gyro_weight x gyro_dps, per second (mg-equivalent units).
    /// acc_mg is the RMS of the accelerometer minus its gravity estimate, gyro_dps the RMS rotation rate.
    body_gyro_weight: 1.0,
    /// Levels below this are treated as this (sensor noise floor; keeps the log ratio finite).
    body_level_floor: 0.5,
    /// Stillness score 0..1 = 1 - ln(level / calibration median) / ln(body_active_ratio), clamped.
    /// At or below the calibration median: 1. At body_active_ratio times it or more: 0.
    body_active_ratio: 4.0,
    /// Zones with hysteresis on the stillness score.
    body_relaxed_enter: 0.75,
    body_relaxed_exit: 0.65,
    body_active_enter: 0.25,
    body_active_exit: 0.35,
    /// A reward event fires after this many seconds of continuous relaxed zone, and again every
    /// this many seconds while it lasts (Muse gives birds for sustained stillness).
    body_reward_s: 10.0,
    /// The calibration window needs at least this many seconds with a movement level.
    body_min_calibration_s: 20.0,
    /// `still` (absolute, used to gate breath and head position): entered when the level stays at or
    /// below body_still_enter_level for body_still_dwell_s, left when it stays above
    /// body_still_exit_level for body_still_exit_dwell_s.
    body_still_enter_level: 6.0,
    body_still_exit_level: 10.0,
    body_still_dwell_s: 3.0,
    body_still_exit_dwell_s: 1.0,
    /// Frontier: micro-movement (tremor) band of the accelerometer magnitude, Hz.
    tremor_lo_hz: 4.0,
    tremor_hi_hz: 12.0,

    // ---- breath from the accelerometer (accel_breath.rs) ----
    /// Accelerometer averaged into bins of this rate, Hz.
    accel_breath_grid_hz: 10.0,
    /// Analysis window, s. Every bin in it must be free of gated motion.
    accel_breath_window_s: 60.0,
    accel_breath_lo_hz: 0.04,
    accel_breath_hi_hz: 0.5,
    /// Half width of the breathing peak for its share, Hz.
    accel_breath_halfwidth_hz: 0.03,
    accel_breath_tapers: 1.0,
    /// Quality (peak share relative to a pure sinusoid's) needed to report a rate.
    accel_breath_min_quality: 0.35,
    /// Breathing sway amplitude needed to report a rate, mg (sensor noise guard; unverified on hardware).
    accel_breath_min_amp_mg: 0.2,
    /// Cycles used to fit the current breathing phase.
    accel_breath_fit_cycles: 1.5,

    // ---- breath fusion and harmony (accel_breath.rs) ----
    /// Two breathing estimates within this many breaths/min are combined (inverse-variance mean).
    breath_fuse_tol_bpm: 1.5,
    /// Breath harmony = rate match x phase locking to the pacer over this window, s.
    harmony_window_s: 30.0,
    /// Fraction of seconds in the window that need both a measured and a pacer phase.
    harmony_min_cover: 0.8,
    /// Rate match = exp(-0.5 (delta / harmony_rate_tol_bpm)^2).
    harmony_rate_tol_bpm: 1.0,
    /// Bands (Muse): low under harmony_medium_at, medium to harmony_high_at, high from there.
    harmony_medium_at: 0.5,
    harmony_high_at: 0.9,

    // ---- head position (position.rs) ----
    /// Device axis pointing up, forward and to the left when worn upright: +-1 = x, +-2 = y,
    /// +-3 = z, sign = direction. UNVERIFIED for every Muse model; check on a real headset.
    position_up_axis: 3.0,
    position_forward_axis: 1.0,
    position_left_axis: 2.0,
    /// Time constant of the gravity estimate for position, s.
    position_tau_s: 2.0,
    /// Tilt from upright up to this many degrees is "upright".
    position_upright_max_deg: 45.0,
    /// A new position label needs this many still seconds in a row.
    position_dwell_s: 5.0,

    // ---- heart rate relative to the calibration window (hr_zone.rs) ----
    /// Zones on (heart rate - calibration median), bpm, with hysteresis.
    hr_low_enter_bpm: 1.0,
    hr_low_exit_bpm: 0.5,
    hr_high_enter_bpm: 3.0,
    hr_high_exit_bpm: 2.0,
    /// A reward fires after this many seconds of continuous low zone, and again every this many seconds.
    hr_reward_s: 10.0,
    /// A "new low" reward needs the rate this far below the lowest rate seen so far (calibration included).
    hr_new_low_margin_bpm: 0.5,
    /// ... and at least this long since the previous new-low reward, s.
    hr_new_low_min_gap_s: 10.0,
    hr_min_calibration_s: 20.0,

    // ---- pulse leaking into the EEG (pulse_artifact.rs) ----
    /// Beat-locked EEG average over this window, s.
    pulse_leak_window_s: 120.0,
    /// Epoch around each beat, s (start may be negative).
    pulse_leak_epoch_start_s: -0.2,
    pulse_leak_epoch_end_s: 0.6,
    /// Epochs with a peak-to-peak above this are skipped (blinks, movement), microvolts.
    pulse_leak_max_uv: 150.0,
    pulse_leak_min_epochs: 60.0,
    pulse_leak_surrogates: 40.0,
    /// A channel is suspect when its beat-locked RMS exceeds every surrogate's... (p <= pulse_leak_p)
    pulse_leak_p: 0.05,
    /// ... and is at least this many times the surrogate mean.
    pulse_leak_min_ratio: 1.5,
    /// 1: automatic pulse-artifact flag on coupling; 0: only set_suspect_artifact.
    pulse_leak_auto: 1.0,

    // ---- Frontier: respiratory sinus arrhythmia amplitude ----
    /// Window of the heart rate series the RSA amplitude is fitted over, s.
    rsa_window_s: 60.0,
    // ---- vagal tone (vagal.rs) ----
    /// Window for the respiratory-band (RSA) readings, s.
    vagal_window_s: 60.0,
    /// RSA band, Hz. Adults 0.12-0.40 (Porges / Mindware convention); the child preset widens it
    /// (children breathe faster), e.g. 0.24-1.04.
    vagal_lo_hz: 0.12,
    vagal_hi_hz: 0.40,
    /// Seconds trimmed from each end of the band-passed series before the RSA envelope is averaged.
    vagal_edge_s: 6.0,
    /// ln RMSSD that maps to 100 on the vagal index (ln 6.5 x 100 / 6.5 = 100; RMSSD about 665 ms).
    vagal_index_ln_max: 6.5,

    // ---- coherence (coherence.rs) ----
    /// Window for the coherence ratio, s (64 s as published).
    coherence_window_s: 64.0,
    /// Half-width of the peak window, Hz (0.030 Hz wide as published).
    coherence_halfwidth_hz: 0.015,
    /// Sine tapers for the coherence spectrum (1 = a single windowed periodogram, closest to the
    /// published method). The peak window widens to the spectral half resolution if needed.
    coherence_tapers: 1.0,
    /// Lower edge of the total power band, Hz.
    coherence_total_lo_hz: 0.0033,
    /// Score ln(1 + ratio) at which coherence counts as medium / high.
    coherence_medium: 0.69,
    coherence_high: 1.39,

    // ---- brain-heart link (link.rs), FlameInMind brain infra waves against the heart ----
    /// 1 runs the link while raw EEG arrives (four frames a second, on the resample grid).
    link_enabled: 1.0,
    /// Low-pass of the direct infra-slow EEG stream and of the envelope, Hz (two sections).
    link_direct_lp_hz: 1.0,
    /// Band of the theta-alpha amplitude envelope, Hz.
    link_env_lo_hz: 4.0,
    link_env_hi_hz: 12.0,
    /// After an EEG gap, samples are invalid for this long while the filters settle, s.
    link_settle_s: 2.0,
    /// Window of the heart and brain series, s.
    link_window_s: 64.0,
    /// Movement measure = |gyro| (deg/s) + this x |acc| (g); gate = 1 / (1 + exp(kappa (sd - theta)))
    /// over link_imu_window_s. PROVISIONAL until real sessions.
    link_imu_acc_weight: 50.0,
    link_imu_window_s: 4.0,
    link_imu_kappa: 2.0,
    link_imu_theta: 2.0,
    /// The EEG carrier (alpha peak) counts while at most this old, s.
    link_carrier_fresh_s: 4.0,
    /// Zero padding of the heart spectrum (times the window).
    link_pad: 4.0,
    /// Whole infra-slow band, LF (Mayer) band and the HF band's lower edge, Hz.
    link_lo_hz: 0.04,
    link_hi_hz: 0.40,
    link_lf_lo_hz: 0.07,
    link_lf_hi_hz: 0.13,
    link_hf_lo_hz: 0.15,
    /// Half-width of the Mayer peak for its concentration, Hz.
    link_mayer_half_hz: 0.015,
    /// Golden LF/HF closeness width, golden steps; phi^9 bridge width, golden steps.
    link_sigma_phi: 0.1,
    link_sigma_bridge: 0.25,
    /// Random placements for the golden LF/HF and bridge chance levels.
    link_surrogates: 200.0,
    /// Half-width of the band around the Mayer carrier for phase and coherence, Hz.
    link_band_half_hz: 0.02,
    /// Share of the window the brain series must cover.
    link_min_brain_cover: 0.8,
    /// Edge trimmed from each end of the band-passed series, s.
    link_edge_s: 8.0,
    /// Phase-randomised brain series for the coupling chance level.
    link_phase_surrogates: 50.0,
    /// Share of the chance draws that may do as well before heart and brain count as in step.
    link_p_max: 0.05,
    /// Heart-minus-brain phase counted as in step for the power factor, rad.
    link_phase_opt_rad: 0.0,
    /// Smoothing of the outputs, s: sea surface heat (index), power factor, bridge, movement gate.
    link_tau_sst_s: 15.0,
    link_tau_pf_s: 4.0,
    link_tau_bridge_s: 6.0,
    link_tau_imu_s: 0.5,
    /// Smoothing restarts after a null lasting longer than this, s.
    link_ema_reset_s: 2.0,
    /// 1 takes the brain infra-wave from the back channels only (TP9, TP10) when the layout has
    /// them, as FlameInMind's two-channel recording mode does; 0 uses the mean of all channels.
    link_back_only: 1.0,
    /// FlameInMind display (V2 0:11:43-0:13:35): band of the HRV and brain infra traces after
    /// FFT -> band -> inverse FFT, Hz (0.167 Hz = 10 cycles a minute), and how often the arrays
    /// are sent, in link frames (4 = once a second).
    link_display_lo_hz: 0.02,
    link_display_hi_hz: 0.167,
    link_display_every: 4.0,

    // ---- heart second-order spectrum (ceps.rs), our reading of itHRVe's "cepstrum" ----
    /// Window of beats, s; beat train rate, Hz; first spectrum band, Hz.
    ceps_window_s: 16.0,
    ceps_fs_hz: 64.0,
    ceps_spec_lo_hz: 0.4,
    ceps_spec_hi_hz: 10.0,
    /// Zero padding of the second FFT (times its input length).
    ceps_pad: 8.0,
    /// Primary peak range on the 0-2 axis (Dan Winter: 0.4 to 1.2).
    ceps_peak_lo: 0.4,
    ceps_peak_hi: 1.2,
    /// At least this many clean beats, and this share of the window's beats clean.
    ceps_min_beats: 10.0,
    ceps_min_clean: 0.8,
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
