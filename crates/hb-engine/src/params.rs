//! The provisional parameters (spec section 14), in one place.
//!
//! Every number that the bake-off may move lives here and nowhere else (CLAUDE.md rule 9).
//! The first block is the spec's table. The second block holds implementation parameters
//! that the spec does not yet list; each is recorded in NOTES.md for the signal architect.
//! Overrides arrive by name in `EngineConfig.params` and the full set is echoed by
//! `Engine::params()` and recorded with the session.

use crate::types::ParamValue;
use std::collections::BTreeMap;

pub trait ParamType: Sized {
    fn from_value(v: &ParamValue) -> Option<Self>;
    fn to_value(&self) -> ParamValue;
    const TYPE_NAME: &'static str;
}

impl ParamType for f64 {
    fn from_value(v: &ParamValue) -> Option<Self> {
        match v {
            ParamValue::Num(x) if x.is_finite() => Some(*x),
            _ => None,
        }
    }
    fn to_value(&self) -> ParamValue {
        ParamValue::Num(*self)
    }
    const TYPE_NAME: &'static str = "number";
}

impl ParamType for usize {
    fn from_value(v: &ParamValue) -> Option<Self> {
        match v {
            ParamValue::Num(x) if *x >= 0.0 && x.fract() == 0.0 && *x < 1e12 => Some(*x as usize),
            _ => None,
        }
    }
    fn to_value(&self) -> ParamValue {
        ParamValue::Num(*self as f64)
    }
    const TYPE_NAME: &'static str = "non-negative integer";
}

impl ParamType for bool {
    fn from_value(v: &ParamValue) -> Option<Self> {
        match v {
            ParamValue::Bool(b) => Some(*b),
            _ => None,
        }
    }
    fn to_value(&self) -> ParamValue {
        ParamValue::Bool(*self)
    }
    const TYPE_NAME: &'static str = "boolean";
}

impl ParamType for String {
    fn from_value(v: &ParamValue) -> Option<Self> {
        match v {
            ParamValue::Str(s) => Some(s.clone()),
            _ => None,
        }
    }
    fn to_value(&self) -> ParamValue {
        ParamValue::Str(self.clone())
    }
    const TYPE_NAME: &'static str = "string";
}

macro_rules! params {
    ($( $(#[$doc:meta])* $name:ident : $ty:ty = $default:expr ),* $(,)?) => {
        /// All provisional parameters. Field names are the override names.
        #[derive(Clone, Debug, PartialEq)]
        pub struct Params { $( $(#[$doc])* pub $name: $ty, )* }

        impl Default for Params {
            fn default() -> Self { Params { $( $name: $default, )* } }
        }

        impl Params {
            /// Set one parameter by name.
            pub fn set(&mut self, name: &str, v: &ParamValue) -> Result<(), String> {
                match name {
                    $( stringify!($name) => {
                        self.$name = <$ty as ParamType>::from_value(v).ok_or_else(|| {
                            format!("parameter {} expects a {}", name, <$ty as ParamType>::TYPE_NAME)
                        })?;
                        Ok(())
                    } )*
                    _ => Err(format!("unknown parameter {name}")),
                }
            }

            /// Every parameter by name, sorted.
            pub fn to_map(&self) -> BTreeMap<String, ParamValue> {
                let mut m = BTreeMap::new();
                $( m.insert(stringify!($name).to_string(), ParamType::to_value(&self.$name)); )*
                m
            }

            pub fn names() -> &'static [&'static str] {
                &[ $( stringify!($name), )* ]
            }
        }
    };
}

params! {
    // ---- Spec section 14 ----------------------------------------------------------
    /// Longest gap repaired by linear interpolation, samples (spec 3).
    gap_repair_max_samples: usize = 12,
    /// Repaired samples allowed in an analysed window, fraction (spec 3).
    repaired_max_fraction: f64 = 0.04,
    /// High-pass corner, Hz (spec 5.1).
    highpass_hz: f64 = 0.5,
    /// Conditioning low-pass, Hz (4th-order Butterworth): takes out 100-128 Hz noise and the
    /// 120 Hz mains harmonic before the complexity measures and the muscle reference. 0 is off.
    lowpass_hz: f64 = 100.0,
    /// Mains exclusion half-width around the line and its harmonics, Hz (spec 5.1).
    mains_exclusion_hz: f64 = 2.0,
    /// Seconds a failed channel must pass in a row before it is used again (spec 5.2).
    channel_recovery_s: f64 = 3.0,
    /// Padding on each side of a flagged stretch, s (spec 5.3).
    artifact_pad_s: f64 = 0.25,
    /// Minimum clean fraction of the slow window (spec 5.3).
    min_clean_fraction: f64 = 0.6,
    /// Minimum longest clean stretch, s (spec 5.3).
    min_clean_stretch_s: f64 = 2.0,
    /// Slow window length, s; 8 or 4 (spec 6.1).
    slow_window_s: f64 = 8.0,
    /// Slow update interval, s (spec 6).
    slow_update_s: f64 = 0.25,
    /// Peak search range, Hz (spec 6.1).
    peak_search_lo_hz: f64 = 1.0,
    peak_search_hi_hz: f64 = 45.0,
    /// Background fit range, Hz (spec 6.2).
    bg_fit_lo_hz: f64 = 2.0,
    bg_fit_hi_hz: f64 = 45.0,
    /// False peaks allowed per window, all sites together (spec 6.3).
    alpha_peak: f64 = 0.01,
    /// Widest accepted peak, full width at half height, Hz (spec 6.3).
    peak_width_max_hz: f64 = 6.0,
    /// Persistence: a peak must pass in this many of the last `persistence_of` non-overlapping windows (spec 6.3).
    persistence_need: usize = 2,
    persistence_of: usize = 3,
    /// Hold after a peak stops passing, s (spec 6.3).
    peak_hold_s: f64 = 2.0,
    /// Integration time for the integrated frequency, s (spec 6.4).
    integration_s: f64 = 30.0,
    /// Track joining distance: this many standard errors or `track_join_hz`, whichever is larger (spec 6.5).
    track_join_se: f64 = 3.0,
    track_join_hz: f64 = 1.0,
    /// Upper limit of the joining distance as a fraction of the frequency (never under `track_join_hz`).
    track_join_max_rel: f64 = 0.08,
    /// Fast frames per second (spec 7). Must divide the EEG rate.
    fast_per_s: f64 = 32.0,
    /// Fast path delay limit, s (spec 7).
    fast_delay_limit_s: f64 = 0.3,
    /// Lost lock time, s (spec 7).
    lost_lock_s: f64 = 1.0,
    /// Resolved limit on s_x, natural-log units (spec 8.2).
    resolved_max_sx: f64 = 0.03,
    /// Alignment tolerance epsilon, natural-log units (spec 8.2).
    tolerance: f64 = 0.03,
    /// Intrinsic tolerance tau of the evidence ratio (spec 8.4).
    tau: f64 = 0.01,
    /// Control ratios (spec 8.1). Reported as control_1_5 and control_1_8.
    control_ratio_a: f64 = 1.5,
    control_ratio_b: f64 = 1.8,
    /// Dwell before entering an aligned state, s (spec 8.4).
    dwell_s: f64 = 5.0,
    /// The state ends when its statistic has been under the exit level, or not measurable,
    /// for this long without a break (spec 8.4). At once when no rhythm is confirmed at all.
    exit_dwell_s: f64 = 5.0,
    /// One false entry allowed per this many seconds (spec 8.4: 1 per 10 minutes).
    false_entry_interval_s: f64 = 600.0,
    /// Surrogates per chance estimate (spec 8.5).
    surrogates: usize = 200,
    /// Minimum lag for chance B, s (spec 8.5).
    chance_b_min_lag_s: f64 = 10.0,
    /// Track history needed for chance B, s (spec 8.5). 0 (the default) means it follows the
    /// integration time: `chance_b_history_corr` correlation times of an integrated frequency.
    chance_b_history_s: f64 = 0.0,
    /// Track history needed for chance B, in correlation times (integration time plus one
    /// slow window): 3 is 114 s at the default 30 s integration.
    chance_b_history_corr: f64 = 3.0,
    /// Chance refresh interval, s (spec 8.5).
    chance_refresh_s: f64 = 5.0,
    /// Slow update time budget, ms (spec 11). Informational; the engine reads no clock.
    slow_budget_ms: f64 = 50.0,
    /// Exclude harmonic pairs from octave alignment and cascades (spec 6.6, D3).
    exclude_harmonics: bool = true,
    /// Highest integrated frequency a track may have to be paired and scored (spec 8.1).
    /// Tracks above it are still confirmed, tracked and output; they form no pair, cascade
    /// or chance surrogate. 30 Hz until the muscle band is checked on a real headset.
    ratio_search_hi_hz: f64 = 30.0,
    /// Tracks below this frequency carry `low_confidence` (spec 5.3, 9).
    low_confidence_below_hz: f64 = 2.0,
    /// Display trace (wave frames, spec 9): output rate, Hz; frames per second; the
    /// low-pass's half-amplitude frequency, Hz; half-length of the linear-phase low-pass, s;
    /// and how long samples are held back so that artifact flags set after the fact (step
    /// lag plus padding, the muscle window) are in the frame, s.
    wave_enabled: bool = true,
    wave_rate_hz: f64 = 128.0,
    wave_frames_per_s: f64 = 8.0,
    wave_lowpass_hz: f64 = 45.0,
    wave_fir_half_s: f64 = 0.125,
    wave_hold_s: f64 = 0.75,
    /// Lagged locking between sites (spec 9): epoch length, s (a power of two in samples);
    /// epochs overlap by half; fewest epochs; and the half-width of the band around the
    /// track's frequency is the larger of this and half the track's width, Hz.
    compare_wpli_seg_s: f64 = 1.0,
    compare_wpli_min_epochs: usize = 6,
    compare_wpli_half_band_hz: f64 = 1.0,
    /// Display parameters (spec 14). The engine does not use them; they live here so that
    /// every screen reads one recorded value. Hero spectrum site; frequency axis, Hz (log);
    /// fixed vertical ranges: flattened spectrum, dB above background, and spectral density,
    /// dB re 1 uV^2/Hz. A ratio label earns a second decimal only when its standard error
    /// is at or under `ratio_label_fine_se`.
    display_site: String = "temporal".to_string(),
    display_f_lo_hz: f64 = 1.0,
    display_f_hi_hz: f64 = 45.0,
    display_flat_lo_db: f64 = -3.0,
    display_flat_hi_db: f64 = 20.0,
    display_psd_lo_db: f64 = -20.0,
    display_psd_hi_db: f64 = 30.0,
    ratio_label_fine_se: f64 = 0.006,

    // ---- Implementation parameters not yet in the spec table (see NOTES.md) ------------
    /// Multitaper half-bandwidth W, Hz (spec 6.1 example: 0.5 Hz gives K=7 at 8 s).
    mt_half_bandwidth_hz: f64 = 0.5,
    /// Spectral grid spacing used internally, Hz (zero-padded FFT).
    spectrum_grid_hz: f64 = 0.0625,
    /// Output spectrum grid, Hz, and its range.
    spectrum_out_df_hz: f64 = 0.25,
    spectrum_out_lo_hz: f64 = 1.0,
    spectrum_out_hi_hz: f64 = 60.0,
    /// Effective independent tries per Rayleigh bin (1/T Hz, T the window length) searched,
    /// for the height test's multiple-comparison correction. Verified by simulation on
    /// background-only noise (see NOTES.md); 1 means one try per 1/T.
    peak_tries_per_rayleigh: f64 = 1.0,
    /// Narrowest accepted peak as a fraction of the estimator resolution 2W (a pure sine reads about 2W).
    peak_width_min_factor: f64 = 0.8,
    /// A confirmed peak's region and centre are read from the excess smoothed to a resolution
    /// of the larger of `peak_smooth_hz` and `peak_smooth_rel` times the frequency (spec 6.4).
    /// Both 0 turns the smoothing off.
    peak_smooth_hz: f64 = 0.4,
    peak_smooth_rel: f64 = 0.06,
    /// Two maxima inside one smoothed peak count as two rhythms when the valley between them
    /// is deeper than estimator ripple gives at this level (spec 6.4).
    peak_dip_alpha: f64 = 0.01,
    /// Background fit: drop bins above the line by more than this many expected log-SDs.
    bg_drop_sigma: f64 = 2.0,
    /// Background fit fails if inlier RMS residual exceeds this multiple of the expected log-SD.
    bg_fit_max_ratio: f64 = 3.0,
    /// Background curve: number of polynomial coefficients in log power against log frequency
    /// (2 = a plain power law, 3 = a quadratic, 4 = a cubic). Spec 6.2.
    bg_curve_terms: usize = 3,
    /// Background fit fails if the lack-of-fit statistic (block-averaged residual over its
    /// noise level) exceeds this. Spec 6.2.
    bg_lack_of_fit_max: f64 = 1.25,
    /// Width of the blocks the lack-of-fit statistic averages over, Hz.
    bg_lof_block_hz: f64 = 2.0,
    /// Floor on a window's centre-frequency standard error, Hz.
    freq_se_floor_hz: f64 = 0.005,
    /// Integrated frequency: weight, in degrees of freedom, of the windows' own jackknife errors
    /// when pooled with the scatter of the window estimates (spec 6.4).
    integration_prior_dof: f64 = 0.5,
    /// Integrated frequency: factor on the jackknife error while the estimates span less than
    /// two slow windows and there is no scatter to pool (spec 6.4).
    integration_young_se_factor: f64 = 2.0,
    /// A track that ended resumes under its id if its rhythm is confirmed again at the same
    /// place within this many seconds (spec 6.5). 0 turns this off.
    track_resume_s: f64 = 30.0,
    /// Seconds a track is reported as `new`.
    track_new_s: f64 = 1.0,
    /// Track history kept for chance B, s (memory cap, spec 11).
    track_history_s: f64 = 600.0,
    /// Notch quality factor.
    notch_q: f64 = 30.0,
    /// The headset's own electronic lines, Hz, comma separated (empty: off). Real Muse 2, Muse S and
    /// Athena recordings carry them at these exact frequencies whoever wears the headset (multiples
    /// of 8/3 Hz, and 33.33 Hz on the Muse S), narrower than 0.06 Hz, which no brain rhythm is.
    /// docs/research/real-recordings.md.
    device_lines_hz: String = "21.3333333,24,32,33.3333333,34.6666667,40,42.6666667,45.3333333".to_string(),
    /// Width of the notch on each of them, Hz. Far narrower than any rhythm, so a real one stays.
    device_line_width_hz: f64 = 0.2,
    /// Mains detection: seconds of data per check, and line-over-neighbourhood ratio needed, dB.
    mains_detect_s: f64 = 4.0,
    mains_detect_db: f64 = 10.0,
    /// Signal quality: plausible SD range, uV (spec 5.2 values), mains limit, rail level and railed fraction.
    quality_sd_min_uv: f64 = 1.0,
    quality_sd_max_uv: f64 = 100.0,
    quality_mains_max_uv: f64 = 50.0,
    quality_rail_uv: f64 = 980.0,
    quality_railed_max: f64 = 0.1,
    /// Samples in a run of identical raw values that count as railed/flat.
    quality_flat_run: usize = 8,
    /// Seconds of valid data used to set the gating reference levels; afterwards they only tighten.
    gate_reference_s: f64 = 60.0,
    /// Seconds of data needed before the gating detectors run (earlier samples are gated as warm-up).
    gate_warmup_s: f64 = 2.0,
    /// Step detector: low-pass corner, Hz, lag, s, and threshold in multiples of the reference median |step|.
    step_lowpass_hz: f64 = 4.0,
    step_lag_s: f64 = 0.2,
    step_k: f64 = 10.0,
    /// A step on one channel counts as unpartnered if no other channel exceeds this fraction of its threshold.
    step_partner_fraction: f64 = 0.5,
    /// Muscle: power in the muscle band over the reference median, dB, and the band, Hz
    /// (spec 5.3). The band lies above the rhythms the engine tracks, so a strong beta or
    /// gamma rhythm is not gated as muscle; the bake-off found that it was at 30 to 45 Hz.
    muscle_db: f64 = 6.0,
    muscle_lo_hz: f64 = 65.0,
    muscle_hi_hz: f64 = 95.0,
    /// Motion: gyroscope floor, deg/s, multiple of resting level, and accelerometer deviation, g.
    motion_gyro_min_dps: f64 = 10.0,
    motion_gyro_k: f64 = 3.0,
    motion_acc_g: f64 = 0.05,
    /// Motion: quantile of the gyroscope magnitude over the reference period taken as the resting level.
    motion_ref_quantile: f64 = 0.25,
    /// Settling time gated after a long gap or a filter change, s.
    gap_settle_s: f64 = 0.5,
    /// Fast path: amplitude floor as a multiple of the background's RMS amplitude in the tracker band.
    /// Background alone has a Rayleigh envelope and exceeds k RMS with probability exp(-k^2):
    /// 37 % at 1.0, 5 % at 1.73.
    fast_amp_floor: f64 = 1.73,
    /// Fast path: seconds of agreement before lock is regained.
    fast_relock_s: f64 = 0.25,
    /// Fast path: disagreement limit with the slow path, standard errors (spec 7: 3).
    fast_lock_se: f64 = 3.0,
    /// Harmonics: largest integer multiple tested (spec 6.6).
    harmonic_max_n: usize = 3,
    /// Harmonics, the co-movement test (spec 6.6). The statistic runs over the last integration
    /// time; a pair is pending until `harmonic_min_span_s` of clean data is behind it. It is
    /// marked when co-movement (locking minus the largest locking with the upper rhythm
    /// shifted by `harmonic_shift_min_s` or more, in steps of `harmonic_shift_step_s`) reaches
    /// `harmonic_comove_mark`; the mark comes off below `harmonic_comove_release`.
    harmonic_min_span_s: f64 = 12.0,
    harmonic_comove_mark: f64 = 0.3,
    harmonic_comove_release: f64 = 0.2,
    harmonic_shift_min_s: f64 = 2.0,
    harmonic_shift_step_s: f64 = 1.0,
    /// Harmonics, the periodic case: over the full integration time, a lower rhythm that keeps
    /// time like a clock (`harmonic_clock_min`, searched within `harmonic_clock_half_hz` of
    /// its frequency) and a locking of at least `harmonic_periodic_lock` mark the pair as one
    /// periodic waveform; held while above the release values.
    harmonic_clock_half_hz: f64 = 0.3,
    harmonic_clock_min: f64 = 0.95,
    harmonic_periodic_lock: f64 = 0.85,
    harmonic_clock_release: f64 = 0.92,
    harmonic_periodic_release: f64 = 0.75,
    /// Harmonics: the test's clock is set again (and its data dropped) only when the lower
    /// rhythm has moved further than this from it, Hz.
    harmonic_reclock_hz: f64 = 2.0,
    /// Harmony (spec 8.7): phase lock of three bands whose clocks sum, set from the confirmed
    /// alpha frequency. Off: no slots are taken and every triplet is null (`not_available`).
    harmony_enabled: bool = true,
    /// Harmony: clean slots are kept for this long, s; the numbers are over the clean seconds
    /// inside it. No level under `harmony_min_span_s` of clean slots: with 30 to 60 s behind
    /// it the level of unrelated rhythms reached 0.44, with 60 s or more 0.16.
    harmony_span_s: f64 = 120.0,
    harmony_min_span_s: f64 = 60.0,
    /// Harmony: spectral standard deviation of the parent bands, Hz (the top band is wider by
    /// the square root of two, or twice as wide when the two parents are one band), and where
    /// the Gaussian window is cut, in its standard deviations in time. A slot needs that much
    /// clean signal on both sides: 1.0 s at 0.4 Hz and 2.5.
    harmony_band_sd_hz: f64 = 0.4,
    harmony_window_sds: f64 = 2.5,
    /// Harmony: smallest shift of the top band against its parents, and the step, s.
    harmony_shift_min_s: f64 = 2.0,
    harmony_shift_step_s: f64 = 1.0,
    /// Harmony: the statistics are recomputed this often, s.
    harmony_refresh_s: f64 = 1.0,
    /// Harmony: the marked state is judged on the lock in multiples of the chance level (the
    /// mean shifted lock), and only while the lock is above every shifted copy and at least
    /// `harmony_lock_min_span_s` of clean slots are behind it. Entered when that has been at
    /// or over `harmony_enter` for `harmony_dwell_s`; left when it has been under
    /// `harmony_exit`, or not measurable, for `harmony_exit_dwell_s`.
    harmony_lock_min_span_s: f64 = 60.0,
    harmony_enter: f64 = 4.0,
    harmony_exit: f64 = 3.0,
    harmony_dwell_s: f64 = 5.0,
    harmony_exit_dwell_s: f64 = 5.0,
    /// Harmony: "steady", not locked, when the shifted copies' own lock (each side of the
    /// wrap apart, averaged over the shifts) is at least this.
    harmony_steady: f64 = 0.5,
    /// Harmony: the slots are dropped and the clocks set again when alpha has moved further
    /// than this from where they were set, Hz. Inside it the clocks follow alpha every update.
    harmony_reclock_hz: f64 = 0.5,
    /// Harmony: a triplet whose top clock is above `harmony_muscle_above_hz` takes a slot only
    /// when the muscle band (5.3), averaged over the slot's stretch, is within
    /// `harmony_muscle_db` of the channel's resting level, on the channel read and on every
    /// frontal channel.
    harmony_muscle_above_hz: f64 = 13.0,
    harmony_muscle_db: f64 = 2.0,
    /// Harmony: a golden triplet that would be locked reads "broadband" once a locked control's
    /// lock is at least `harmony_broadband_enter` of its own, until that falls under
    /// `harmony_broadband_exit` or no control is locked. A rhythm about 1 Hz wide that is
    /// coupled across its width shows in the neighbouring control at a third to a half of the
    /// golden lock; a transient or a combination tone shows in all of them alike.
    harmony_broadband_enter: f64 = 0.75,
    harmony_broadband_exit: f64 = 0.6,
    /// Harmony: where a golden lock sits along the family of spacings is read on a grid this
    /// wide each side of golden and this fine, both as a share of alpha.
    harmony_place_half: f64 = 0.15,
    harmony_place_step: f64 = 0.015,
    /// Harmony: a lock becomes golden when its measured spacing is within `harmony_place_enter` of
    /// 1.618, and stays golden until it is further than `harmony_place_exit`. The midpoint to a
    /// 1.5 spacing is 0.059 away.
    harmony_place_enter: f64 = 0.03,
    harmony_place_exit: f64 = 0.045,
    /// Harmony: the frontal channels gate the slots (blink, eye movement, muscle, movement).
    /// Off only in tests that measure what the gate is worth.
    harmony_watchdog: bool = true,
    /// Phase comparisons between sites: smallest shift of the chance level, s.
    compare_min_shift_s: f64 = 1.0,
    /// Reinforce (spec 16). The cycle the sound layer runs: the state must hold this long with
    /// no tagged frame before a beat may start; beat length including both fades; length of
    /// the silent check; length of each depth fade. All s.
    reinforce_dwell_s: f64 = 20.0,
    reinforce_on_s: f64 = 40.0,
    reinforce_rest_s: f64 = 20.0,
    reinforce_fade_s: f64 = 8.0,
    /// Reinforce: highest beat rate accepted, Hz. A record above it is refused.
    reinforce_max_rate_hz: f64 = 20.0,
    /// Reinforce: a measured rate this far from the playing one restarts the beat at the new
    /// rate after the next silent check, Hz.
    reinforce_rate_step_hz: f64 = 0.3,
    /// Reinforce: time the brain's response to a beat is allowed to die away after it stops, s.
    reinforce_echo_decay_s: f64 = 1.0,
    /// Reinforce: slow frames stay tagged this long after the beat stops, s. 0 means the slow
    /// window plus `reinforce_echo_decay_s`: the first slow frame whose spectrum holds no
    /// beat-on sample. States that use the integration time need a longer rest (spec 16.2).
    reinforce_tail_s: f64 = 0.0,
    /// Reinforce: no aligned state may start within this long of a beat, s. 0 means the
    /// integration time plus the slow tail: the first frame whose integrated statistics hold
    /// no beat-on data. A state already on may continue or end from the first untagged frame.
    reinforce_entry_block_s: f64 = 0.0,
    /// Reinforce: fast frames stay tagged this long after the beat stops, s.
    reinforce_fast_tail_s: f64 = 2.0,
    /// Reinforce: a track this close to the beat rate, or to twice it, is `at_stimulus`, Hz.
    reinforce_at_stimulus_hz: f64 = 0.5,
    /// Reinforce: largest loudness swing of the monaural and isochronic methods, dB (used
    /// by the sound layer; kept here so every number of section 14 is in one place).
    reinforce_am_max_db: f64 = 3.0,
    /// Confidence that a surrogate-derived aligned-state threshold is not below the true one
    /// (Monte Carlo error must never make alignment easier).
    threshold_confidence: f64 = 0.9,
    /// Aligned state: exit threshold = entry threshold minus this, in log-evidence units.
    state_hysteresis: f64 = 1.0,
    /// Which chance level sets the aligned-state threshold: "a", "b", or "both" (the stricter). Open decision D1.
    state_chance: String = "a".to_string(),
    /// Weight of the unrelated-peaks density mixed into a pair's baseline density q (keeps q from vanishing).
    baseline_mix: f64 = 0.1,
    /// Span of the chance-B time series used for the false-alarm threshold, s.
    chance_b_span_s: f64 = 120.0,
    /// Lowest entry threshold of an aligned state, nats of log evidence: the state needs
    /// evidence for the target whatever the chance threshold says (spec 8.4).
    state_min_evidence: f64 = 2.0,
    /// Fewest rhythms in series, all present now, that can hold an aligned state (spec 8.4). A
    /// golden or octave cascade is several peaks, never one pair (the owner's definition).
    state_min_members: usize = 3,
    /// Second look (spec 8.8): when the 8 s look holds no golden cascade, look for one in the mean
    /// of this many slow windows, end to end. 0 turns it off.
    second_look_windows: usize = 4,
    /// Lowest peak the second look accepts, dB over the background.
    second_look_min_db: f64 = 3.0,
    /// Time between second looks, s.
    second_look_every_s: f64 = 1.0,
    /// Excess alignment is zero unless the observed cascade beats all but this fraction of
    /// the surrogates (spec 8.5).
    excess_level: f64 = 0.05,

    // ---- Depth measures (crate::depth; docs/research/frontier-measures.md) -------------
    /// Compute depth frames at all.
    depth_enabled: bool = true,
    /// Lab switch for the per-channel complexity measures (Lempel-Ziv, multiscale entropy,
    /// Higuchi). They feed the Depths screen only, never the storm or the sound; off saves their
    /// cost on a phone (measured in tests/cascade.rs `cpu_budget`).
    depth_complexity: bool = true,
    /// Depth frame interval, s (a whole number of slow updates).
    depth_update_s: f64 = 1.0,
    /// Clean stretch the complexity measures use, s.
    depth_window_s: f64 = 4.0,
    /// Sample entropy embedding dimension and tolerance (times the SD).
    depth_sampen_m: usize = 2,
    depth_sampen_r: f64 = 0.15,
    /// Multiscale entropy scales.
    depth_mse_scales: usize = 5,
    /// Downsampling before sample entropy (256 Hz / 2 = 128 Hz keeps 0 to 45 Hz content).
    depth_mse_decimate: usize = 2,
    /// Higuchi largest k.
    depth_hfd_kmax: usize = 10,
    /// Long-range temporal correlations: envelope span, minimum clean seconds, box sizes in s.
    depth_dfa_span_s: f64 = 300.0,
    depth_dfa_min_s: f64 = 120.0,
    depth_dfa_box_min_s: f64 = 5.0,
    depth_dfa_box_max_s: f64 = 30.0,
    /// Phase-amplitude coupling: shortest joint clean stretch, s; phase bins; surrogates;
    /// edge trimmed from each end after filtering, s; smallest surrogate shift, s; z threshold.
    depth_pac_min_s: f64 = 6.0,
    depth_pac_bins: usize = 18,
    depth_pac_surrogates: usize = 50,
    depth_pac_edge_s: f64 = 0.5,
    depth_pac_min_shift_s: f64 = 1.0,
    depth_pac_z: f64 = 3.0,
    /// Lagged synchrony: segment length, s (power of two samples), minimum segments.
    depth_sync_seg_s: f64 = 1.0,
    depth_sync_min_segs: usize = 4,

    // ---- Five-stage cascade pipeline (crate::cascade; docs/research/flameinmind-sources.md) --
    /// Compute cascade frames at all.
    cascade_enabled: bool = true,
    /// Cascade frames (and the five uniforms) per second.
    cascade_rate_hz: f64 = 16.0,
    /// Stage 1: band-pass edges, Hz (4th-order Butterworth each side: two sections per edge).
    cascade_bp_lo_hz: f64 = 0.5,
    cascade_bp_hi_hz: f64 = 100.0,
    /// Stage 1: mains notch quality factor, and whether the second harmonic is notched too.
    cascade_notch_q: f64 = 35.0,
    cascade_notch_harmonic: bool = true,
    /// Stage 1: blink gate on the frontal channels. A sample over `cascade_blink_abs_uv`, or a
    /// peak-to-peak swing over `cascade_blink_p2p_uv` within `cascade_blink_p2p_s`, freezes the
    /// accumulators from `cascade_blink_pre_s` before to `cascade_blink_hold_s` after.
    cascade_blink_abs_uv: f64 = 100.0,
    cascade_blink_p2p_uv: f64 = 150.0,
    cascade_blink_p2p_s: f64 = 0.25,
    cascade_blink_hold_s: f64 = 0.3,
    cascade_blink_pre_s: f64 = 0.1,
    /// Stage 1: soft muscle gate. Window, s; the noise ratio is power in
    /// `cascade_emg_hf_lo_hz`..`cascade_emg_hi_hz` over power in 1 Hz..`cascade_emg_hi_hz`;
    /// gamma flatness is over `cascade_sfm_lo_hz`..`cascade_emg_hi_hz`.
    cascade_emg_window_s: f64 = 1.0,
    cascade_emg_hf_lo_hz: f64 = 30.0,
    cascade_emg_hi_hz: f64 = 100.0,
    cascade_sfm_lo_hz: f64 = 35.0,
    /// Stage 1: gate g = 1 - s(k_rho (rho - theta_rho)) s(k_sfm (sfm - theta_sfm)), s the logistic.
    cascade_theta_rho: f64 = 0.15,
    cascade_theta_sfm: f64 = 0.65,
    cascade_kappa_rho: f64 = 25.0,
    cascade_kappa_sfm: f64 = 10.0,
    /// Stage 1: below this gate the upper tier (peaks over `cascade_upper_tier_hz`, the top
    /// coupling pair, and the octave index) is frozen: null, not held.
    cascade_emg_freeze: f64 = 0.2,
    cascade_upper_tier_hz: f64 = 30.0,
    /// Stage 2: STFT window, s, and zero padding factor (2 s x 4 = 0.125 Hz grid at 256 Hz).
    cascade_stft_s: f64 = 2.0,
    cascade_stft_pad: usize = 4,
    /// Stage 2: 1/f fit range, Hz, and peak search range, Hz.
    cascade_fit_lo_hz: f64 = 1.0,
    /// Stage 2 background model: "linear" (straight line in log-log) or "knee" (Lorentzian knee,
    /// log10 P = a - log10(fk^chi + f^chi)). See docs/research/aperiodic-fit-comparison.md.
    cascade_aperiodic: String = "linear".to_string(),
    /// Also score the fixed 7.29 and 7.83 Hz ladders (landmarks; FlameInMind anchors on your alpha).
    cascade_landmark_ladders: bool = false,
    /// Left and right dominant alpha peaks count as in sync within this, Hz.
    cascade_sync_tol_hz: f64 = 0.25,
    /// A side's dominant alpha peak must stand this far over the background (power ratio).
    cascade_side_peak_ratio: f64 = 3.0,
    /// IN THE FLOW theta peak range, Hz, and the back/front size (dB) that gives a half bar.
    cascade_theta_lo_hz: f64 = 4.0,
    cascade_theta_hi_hz: f64 = 8.0,
    cascade_flow_size_scale_db: f64 = 3.0,
    /// Quiet forehead: the wearer's own reference is this long, from the session's start, and
    /// readings are averaged over this much, s.
    cascade_quiet_rest_s: f64 = 60.0,
    cascade_quiet_smooth_s: f64 = 8.0,
    /// Contact noise below this shows as good (FlameInMind's 10 %).
    cascade_noise_ok_pct: f64 = 10.0,
    /// Contact noise %: power from this frequency to `cascade_emg_hi_hz` over 1 Hz to it (mains out).
    cascade_noise_lo_hz: f64 = 55.0,
    /// Smoothing of the per-channel spectra behind the left/right and IN THE FLOW readouts, s.
    cascade_side_smooth_s: f64 = 4.0,
    /// Stage 2 spectrum: "all" usable channels averaged, or "ears" (TP9, TP10 only, as FlameInMind's
    /// help describes its analysis).
    cascade_spectrum: String = "all".to_string(),
    /// Knee background: full grid search every this many frames, otherwise refine from the last fit.
    cascade_knee_regrid: usize = 16,
    cascade_fit_hi_hz: f64 = 45.0,
    cascade_peak_lo_hz: f64 = 1.0,
    cascade_peak_hi_hz: f64 = 55.0,
    /// Stage 2: a peak is confirmed when power over the fitted background is at least this
    /// ratio, and the same peak (within `cascade_persist_hz`) was confirmed in the spectrum
    /// `cascade_persist_s` earlier. Peaks closer than `cascade_peak_merge_hz` are one peak.
    cascade_peak_ratio: f64 = 4.0,
    cascade_persist_s: f64 = 1.0,
    cascade_persist_hz: f64 = 0.5,
    cascade_peak_merge_hz: f64 = 1.0,
    cascade_max_peaks: usize = 12,
    /// Stage 3: ratio tolerance in golden steps (0.05 is about 2.4 % in ratio); a chain link
    /// needs an error under 2 of these. Chain depth weight lambda.
    cascade_sigma_phi: f64 = 0.05,
    cascade_lambda: f64 = 0.65,
    /// Stage 3: the two fixed golden ladders, Hz at step 0.
    cascade_ladder_a_hz: f64 = 7.29,
    cascade_ladder_b_hz: f64 = 7.83,
    /// Stage 3: live alpha peak search range, Hz.
    cascade_iaf_lo_hz: f64 = 7.0,
    cascade_iaf_hi_hz: f64 = 14.0,
    /// Stage 3: cepstrum grid, points per golden step.
    cascade_ceps_per_step: usize = 64,
    /// Stage 3 chance: surrogate peak sets per frame (peaks placed at random on the log axis).
    cascade_surrogates: usize = 200,
    /// Of those, how many also score the 2nd-order spectrum (its chance level; costliest score).
    cascade_ceps_lin_surrogates: usize = 64,
    /// Stage 3 chance: the surrogate distributions are redrawn every this many frames, or at
    /// once when the number of peaks or the upper-tier freeze changes (phone budget).
    cascade_chance_every: usize = 8,
    /// Stage 3: additive spacings searched by the 2nd-order spectrum, Hz.
    cascade_ceps_lin_lo_hz: f64 = 1.0,
    cascade_ceps_lin_hi_hz: f64 = 20.0,
    /// Stage 4: theta-alpha band for synchrony and flow, Hz; frontal high beta band, Hz;
    /// high beta share at which wind shear saturates.
    cascade_flow_lo_hz: f64 = 4.0,
    cascade_flow_hi_hz: f64 = 13.0,
    cascade_beta_lo_hz: f64 = 20.0,
    cascade_beta_hi_hz: f64 = 30.0,
    cascade_beta_ref: f64 = 0.15,
    /// Stage 4: phase locking surrogates, edge trimmed, smallest shift, s.
    cascade_plv_surrogates: usize = 50,
    cascade_plv_edge_s: f64 = 0.25,
    cascade_min_shift_s: f64 = 0.25,
    /// Stage 5: wavelet cycles per tier, coupling window, s, surrogates, and how far alpha moves
    /// before the tiers are retuned, Hz.
    cascade_pac_cycles: f64 = 6.0,
    /// Stage 5: cycles of the broad resonator that gives the upper tier's amplitude.
    cascade_pac_amp_cycles: f64 = 1.5,
    cascade_pac_window_s: f64 = 2.0,
    cascade_pac_surrogates: usize = 40,
    cascade_pac_retune_hz: f64 = 0.25,
    /// Thermal floor band, Hz.
    cascade_delta_lo_hz: f64 = 1.0,
    cascade_delta_hi_hz: f64 = 4.0,
    /// The five uniforms: one-pole smoothing time constants, s. After this long without a
    /// measured input the smoothing starts again from the next measured value.
    cascade_tau_eye_s: f64 = 1.2,
    cascade_tau_octave_s: f64 = 1.5,
    cascade_tau_shear_s: f64 = 0.8,
    cascade_tau_drag_s: f64 = 0.25,
    cascade_tau_thermal_s: f64 = 10.0,
    cascade_ema_reset_s: f64 = 2.0,
}

impl Params {
    /// One notch per headset line (`device_lines_hz`) that lies below the Nyquist frequency.
    pub fn device_line_notches(&self, rate: f64) -> Vec<crate::dsp::biquad::Biquad> {
        if !(self.device_line_width_hz > 0.0) {
            return vec![];
        }
        self.device_lines_hz
            .split(',')
            .filter_map(|x| x.trim().parse::<f64>().ok())
            .filter(|f| *f > 0.0 && *f < rate / 2.0 * 0.95)
            .map(|f| crate::dsp::biquad::Biquad::notch(rate, f, f / self.device_line_width_hz))
            .collect()
    }

    /// Build from defaults plus overrides. Unknown names and type errors are reported.
    pub fn from_overrides(over: Option<&BTreeMap<String, ParamValue>>) -> Result<Params, String> {
        let mut p = Params::default();
        if let Some(o) = over {
            for (k, v) in o {
                p.set(k, v)?;
            }
        }
        p.validate()?;
        Ok(p)
    }

    /// Track history chance B needs, s (spec 8.5).
    pub fn chance_b_need_s(&self) -> f64 {
        if self.chance_b_history_s > 0.0 {
            self.chance_b_history_s
        } else {
            self.chance_b_history_corr * (self.integration_s + self.slow_window_s)
        }
    }

    /// Identifier of this parameter set: FNV-1a (64 bit) over every `name=value` line in
    /// name order, as 16 hex digits. Recorded in every slow frame (`param_id`).
    pub fn id(&self) -> String {
        let mut h: u64 = 0xcbf2_9ce4_8422_2325;
        for (k, v) in self.to_map() {
            let line = format!("{k}={}\n", serde_json::to_string(&v).unwrap_or_default());
            for b in line.as_bytes() {
                h ^= *b as u64;
                h = h.wrapping_mul(0x0000_0100_0000_01B3);
            }
        }
        format!("{h:016x}")
    }

    /// Names of the presets `preset` knows (spec 15).
    pub const PRESETS: [&'static str; 4] = ["steady", "quicker", "slower", "child"];

    /// A named set of overrides (spec 15), to be merged into `EngineConfig.params`. The three
    /// response speeds set the integration time and what must follow it; everything derived
    /// from the integration time (the chance levels, the resolved rule through the larger
    /// uncertainty, the chance B history) follows by itself. "child" widens only the
    /// plausibility limit on amplitude; it combines with any speed.
    pub fn preset(name: &str) -> Option<BTreeMap<String, ParamValue>> {
        let pairs: &[(&str, f64)] = match name {
            "steady" => &[("integration_s", 30.0), ("track_resume_s", 30.0)],
            "quicker" => &[("integration_s", 15.0), ("track_resume_s", 15.0)],
            "slower" => &[("integration_s", 60.0), ("track_resume_s", 60.0)],
            "child" => &[("quality_sd_max_uv", 200.0)],
            _ => return None,
        };
        Some(pairs.iter().map(|(k, v)| (k.to_string(), ParamValue::Num(*v))).collect())
    }

    pub fn validate(&self) -> Result<(), String> {
        let pos = [
            ("slow_window_s", self.slow_window_s),
            ("slow_update_s", self.slow_update_s),
            ("mt_half_bandwidth_hz", self.mt_half_bandwidth_hz),
            ("spectrum_grid_hz", self.spectrum_grid_hz),
            ("spectrum_out_df_hz", self.spectrum_out_df_hz),
            ("integration_s", self.integration_s),
            ("tolerance", self.tolerance),
            ("fast_per_s", self.fast_per_s),
            ("alpha_peak", self.alpha_peak),
            ("false_entry_interval_s", self.false_entry_interval_s),
            ("ratio_search_hi_hz", self.ratio_search_hi_hz),
            ("wave_rate_hz", self.wave_rate_hz),
            ("wave_frames_per_s", self.wave_frames_per_s),
            ("wave_lowpass_hz", self.wave_lowpass_hz),
            ("wave_fir_half_s", self.wave_fir_half_s),
            ("compare_wpli_seg_s", self.compare_wpli_seg_s),
            ("harmony_span_s", self.harmony_span_s),
            ("harmony_band_sd_hz", self.harmony_band_sd_hz),
            ("harmony_window_sds", self.harmony_window_sds),
            ("harmony_place_half", self.harmony_place_half),
            ("harmony_place_step", self.harmony_place_step),
            ("harmony_place_enter", self.harmony_place_enter),
            ("harmony_place_exit", self.harmony_place_exit),
            ("harmony_shift_min_s", self.harmony_shift_min_s),
            ("harmony_shift_step_s", self.harmony_shift_step_s),
            ("harmony_refresh_s", self.harmony_refresh_s),
            ("cascade_rate_hz", self.cascade_rate_hz),
            ("cascade_stft_s", self.cascade_stft_s),
            ("cascade_emg_window_s", self.cascade_emg_window_s),
            ("cascade_sigma_phi", self.cascade_sigma_phi),
            ("cascade_pac_window_s", self.cascade_pac_window_s),
            ("cascade_pac_cycles", self.cascade_pac_cycles),
            ("cascade_peak_ratio", self.cascade_peak_ratio),
        ];
        for (n, v) in pos {
            if !(v > 0.0) {
                return Err(format!("parameter {n} must be positive"));
            }
        }
        if self.alpha_peak >= 1.0 {
            return Err("alpha_peak must be below 1".into());
        }
        if self.persistence_need == 0 || self.persistence_need > self.persistence_of {
            return Err("persistence_need must be between 1 and persistence_of".into());
        }
        if !matches!(self.cascade_spectrum.as_str(), "all" | "ears") {
            return Err("cascade_spectrum must be \"all\" or \"ears\"".into());
        }
        if !matches!(self.cascade_aperiodic.as_str(), "linear" | "knee") {
            return Err("cascade_aperiodic must be \"linear\" or \"knee\"".into());
        }
        if !matches!(self.state_chance.as_str(), "a" | "b" | "both") {
            return Err("state_chance must be \"a\", \"b\" or \"both\"".into());
        }
        if self.wave_lowpass_hz >= self.wave_rate_hz / 2.0 {
            return Err("wave_lowpass_hz must be below half of wave_rate_hz".into());
        }
        if !(self.wave_hold_s >= 0.0) {
            return Err("wave_hold_s must not be negative".into());
        }
        if self.surrogates < 20 {
            return Err("surrogates must be at least 20".into());
        }
        Ok(())
    }
}
