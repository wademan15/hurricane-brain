/**
 * Every tunable number the hurricane uses, in one place (CLAUDE.md rule 9).
 *
 * These are presentation constants, not measurements. Two kinds:
 *  - Declared smoothing (spec 2, rule 8): time constants between a measurement and what the user
 *    sees. They must be visible in settings and recorded with the session. `VIZ_SMOOTHING` is the
 *    object the settings screen and the session recorder should read.
 *  - Mapping and design constants: how a measured number becomes a size, angle or brightness.
 *
 * Handover: these belong in the provisional parameter table (spec section 14). The visualizer does
 * not own that file; see app/src/viz/NOTES.md.
 */

/**
 * Declared smoothing. One named time constant per path, nothing else smooths.
 *
 * RAMP_S: when a bound field changes, the drawn value moves in a straight line from where it was
 * to the new measured value over this many seconds, then stops exactly on the measured value.
 * It never overshoots and never runs ahead of the latest frame (interpolation, not extrapolation).
 * 0.5 s = two slow frames. It also limits how fast large areas of the picture can change, which
 * keeps the picture below 3 flashes per second even if a signal toggles between valid and null
 * at the 4 Hz slow-frame rate (see README, "Photosensitivity").
 */
export const VIZ_SMOOTHING = {
  RAMP_S: 0.5,
  /** Slow frames older than this are treated as no data: the storm dissolves (over RAMP_S) to calm. */
  SLOW_STALE_S: 1.0,
  /** Heart frames arrive on every beat and at least once a second, so allow two missed frames. */
  HEART_STALE_S: 2.5,
  /** Length of one heartbeat pulse through the eye wall, seconds (rise and fall). */
  PULSE_S: 0.6,
  /**
   * A new pulse never starts sooner than this after the previous one (photosensitivity: at most
   * 3 pulses per second). Only matters above 180 beats per minute.
   */
  PULSE_MIN_INTERVAL_S: 0.34,
  /**
   * The eye wall's heartbeat interval expires when no new beat has been seen for this long plus
   * the last interval (or when the heart frame goes stale, HEART_STALE_S). Then it reads
   * "heartbeat not measured" instead of holding the last value.
   */
  BEAT_EXPIRY_PAD_S: 2.0,
} as const;

export const VIZ_MAPPING = {
  /**
   * Rotation: revolutions per second per Hz of the dominant track's frequency.
   * 10 Hz alpha -> 0.08 rev/s (one turn in 12.5 s). Chosen so that with the maximum 8 arms at
   * 45 Hz an arm passes any one point at most 8 * 45 * 0.008 = 2.9 times per second (< 3 Hz).
   */
  ROT_REV_PER_S_PER_HZ: 0.008,
  /**
   * Hard cap on rotation, rev/s: MAX_FLICKER_HZ / MAX_ARMS * 0.96. It equals 45 Hz x 0.008, the
   * top of the peak search range, so it never binds on a measured EEG rhythm; it is a guarantee.
   */
  ROT_MAX_REV_PER_S: 0.36,
  /** Combined-state eye wall clarity = 1 - exp(-both.for_s / this). Display mapping. */
  BOTH_HELD_TAU_S: 20,
  /** Arm and band brightness reaches full at this height above background, dB. Linear below. */
  HEIGHT_DB_FULL: 12,
  /** Spiral pitch angle (degrees) at golden ratio excess alignment 0 (loose) and 1 (tight). */
  PITCH_LOOSE_DEG: 72,
  PITCH_TIGHT_DEG: 13,
  /** Eye clarity = 1 - exp(-held_s / EYE_HELD_TAU_S). A display mapping of measured hold time. */
  EYE_HELD_TAU_S: 20,
  /** Angular offset between the left and right halves at hemisphere match 0, radians. */
  SYMMETRY_MAX_OFFSET_RAD: 0.7,
  /** Scale change of the whole picture at the peak of the breath swell (fraction). */
  SWELL_AMPLITUDE: 0.03,
  /** Brightness boost of the eye wall at the peak of a heartbeat pulse (fraction). */
  PULSE_GAIN: 0.45,
} as const;

/**
 * Photosensitivity limits (README, "Photosensitivity"). Nothing on screen may change luminance
 * back and forth faster than MAX_FLICKER_HZ anywhere.
 */
export const VIZ_PHOTOSAFE = {
  MAX_FLICKER_HZ: 3,
  /**
   * Size of the fine cloud texture, storm radii. When the storm rotates fast enough that texture
   * features of this size would pass a point faster than MAX_FLICKER_HZ, their contrast is reduced
   * in proportion (a temporal low-pass done spatially). Depends only on the measured rotation.
   */
  DETAIL_FEATURE_R: 0.06,
  /** Same for the coarse patches that break up the cloud bands. */
  PATCH_FEATURE_R: 0.4,
  /** Angular size of the streaks across an arm, radians. */
  STREAK_FEATURE_RAD: 0.16,
} as const;

/**
 * Reduced motion (prefers-reduced-motion, or the user's setting). Still driven only by
 * measurements: rotation is a slow drift proportional to the measured frequency, with a low cap;
 * heartbeat pulses are longer and fainter; the breath swell is halved.
 */
export const VIZ_REDUCED_MOTION = {
  ROT_REV_PER_S_PER_HZ: 0.0015,
  /** One turn in 33 s at most (reached at 20 Hz). */
  ROT_MAX_REV_PER_S: 0.03,
  PULSE_S: 1.0,
  PULSE_GAIN_SCALE: 0.35,
  SWELL_SCALE: 0.5,
} as const;

export type Motion = 'full' | 'reduced';
/** Which chance level drives winding and rings (open decision D1). A: random peaks. B: own wandering. */
export type ChanceDriver = 'a' | 'b';

/** Geometry of the drawn storm, in units of the storm radius. Pure design choices. */
export const VIZ_GEOMETRY = {
  EYE_R: 0.11,
  EYE_WALL_R: 0.15,
  /** Width over which the left-right offset blends across the midline. Narrow widths read as a tear in the picture. */
  SIDE_BLEND: 0.3,
  /** Octave rings sit at radii that double (a visual pun on the octave, a design choice). */
  RING_RADII: [0.24, 0.48, 0.96] as readonly number[],
  RING_WIDTH: 0.035,
  /** Unorganized bands of cloud sit in these radius slots, in track order (design choice). */
  BAND_INNER_R: 0.25,
  BAND_OUTER_R: 0.9,
  STORM_OUTER_R: 1.0,
  /** Combined state: luminous beads where arms cross the rings, angular half-width (radians). */
  BEAD_WIDTH: 0.05,
  /** Maximum arms and bands the shader draws. Extra tracks are listed in the readout. */
  MAX_ARMS: 8,
  MAX_BANDS: 8,
} as const;

export type Quality = 'low' | 'medium' | 'high';

/** Render resolution per quality setting: cap on device pixel ratio and on total pixels. */
export const VIZ_QUALITY: Record<Quality, { maxDpr: number; maxPixels: number }> = {
  low: { maxDpr: 0.6, maxPixels: 1280 * 720 * 0.36 },
  medium: { maxDpr: 2, maxPixels: 1920 * 1080 },
  high: { maxDpr: 2, maxPixels: 2560 * 1440 },
};

/**
 * Storm colours, linear-ish RGB 0..1. Defaults; each can be overridden from CSS with the custom
 * property named in `VIZ_THEME_CSS` (hex or rgb()), read when the view mounts or resizes.
 * Changing these never changes what is bound to what.
 */
export interface VizTheme {
  water: [number, number, number];
  waterRipple: [number, number, number];
  cloudDark: [number, number, number];
  cloudLight: [number, number, number];
  octaveRing: [number, number, number];
  eyeWall: [number, number, number];
  pulse: [number, number, number];
  /** Combined state: shared eye wall and the beads where arms cross rings. */
  combined: [number, number, number];
}

export const VIZ_THEME: VizTheme = {
  water: [0.010, 0.018, 0.034],
  waterRipple: [0.010, 0.017, 0.026],
  cloudDark: [0.26, 0.34, 0.48],
  cloudLight: [0.84, 0.89, 0.96],
  octaveRing: [0.95, 0.72, 0.45],
  eyeWall: [0.70, 0.82, 1.0],
  pulse: [1.0, 0.70, 0.66],
  combined: [1.0, 0.93, 0.78],
};

/** CSS custom property for each theme colour. */
export const VIZ_THEME_CSS: Record<keyof VizTheme, string> = {
  water: '--hb-storm-water',
  waterRipple: '--hb-storm-water-ripple',
  cloudDark: '--hb-storm-cloud-dark',
  cloudLight: '--hb-storm-cloud-light',
  octaveRing: '--hb-storm-octave-ring',
  eyeWall: '--hb-storm-eye-wall',
  pulse: '--hb-storm-pulse',
  combined: '--hb-storm-combined',
};

/**
 * Spectrum view: an unaligned pair touching the end of a measured cascade is drawn dashed, as the
 * step still forming, when its closeness to the target is at least this. Display only; it changes
 * no state or score. Provisional (spec section 14).
 */
export const VIZ_FORMING_CLOSENESS = 0.3;

/**
 * The vortex fluid view (app/src/viz/vortex). Host-side numbers only: every constant of the fluid
 * itself lives in the solver's own table (`Vortex.PRM`, docs/spec/vortex-physics.md section 15)
 * and is read from there, never copied. Provisional (spec section 14).
 */
export const VIZ_VORTEX = {
  /**
   * Time constant of the running mean of each paddle's unorganised amplitude, seconds
   * (vortex-physics.md section 6, `vortex.stir_mean_tau`). Not in the solver: the host builds xi.
   */
  STIR_MEAN_TAU_S: 30,
  /** Declared smoothing: every drive input moves in a straight line to its new measured value over this, session seconds. */
  RAMP_S: VIZ_SMOOTHING.RAMP_S,
  /** A heart frame, depth frame or coupling reading older than this (session seconds) against the slow frame is not used. */
  HEART_STALE_S: VIZ_SMOOTHING.HEART_STALE_S,
  DEPTH_STALE_S: 2.5,
  COUPLING_STALE_S: 10,
  /** With no slow frame for this long (wall seconds) the still picture is veiled and the reason shown. */
  SLOW_STALE_S: VIZ_SMOOTHING.SLOW_STALE_S,
  /** Opacity of the picture while veiled. */
  STALE_OPACITY: 0.35,
  /**
   * A jump in slow-frame time larger than this (session seconds), or time running backwards, starts
   * the fluid again from rest: the time between was not measured, so it is not simulated.
   */
  GAP_RESET_S: 2,
  /**
   * Simulation steps run per drawn frame at most. At 1x, 64 steps a second of session time are
   * needed, about one per drawn frame; the steps owed are spread evenly over one slow-frame interval.
   * 5 a frame keeps up with a 4x replay at 60 drawn frames a second.
   */
  MAX_STEPS_PER_DRAW: 5,
  /** No further step is started in a drawn frame once this much wall time has gone on stepping, ms. */
  STEP_BUDGET_MS: 10,
  /**
   * Too slow for this device: when drawn frames that stepped the fluid stay further apart than
   * SLOW_FRAME_MS for SLOW_FALLBACK_S (wall seconds) on end, the fallback visualizer takes over.
   */
  SLOW_FRAME_MS: 100,
  SLOW_FALLBACK_S: 5,
  /** The picture may run this far behind the newest frame (session seconds) before steps are dropped. */
  BACKLOG_MAX_S: 2,
  /** Reduced motion: each step advances the fluid by this share of its session time. */
  REDUCED_MOTION_RATE: 0.35,
  /** Device pixel ratio caps, as the lab gallery: narrow screens, wide screens, and the width that divides them (CSS px). */
  DPR_CAP_NARROW: 1.5,
  DPR_CAP_WIDE: 1.25,
  NARROW_BELOW_PX: 700,
  /** The vortex circle's radius as a share of half the smaller side of the picture. */
  RADIUS_FRACTION: 1,
  /** Zoom: rho at the edge of the circle. Limits, start, and the steps of wheel, pinch and keys. */
  VIEW_MIN: 5.5,
  VIEW_MAX: 14,
  VIEW_START: 12.52,
  /**
   * Automatic framing (until the person zooms): the outermost confirmed ring sits this far inside
   * the edge of the circle, in rho, and the view moves toward that at most this fast, rho per
   * session second of steps taken.
   */
  FIT_MARGIN_RHO: 0.12,
  FIT_RHO_PER_S: 4,
  /** The scale control names the level whose ring is the first at or outside the view edge less this, rho. */
  LEVEL_EDGE_RHO: 0.6,
  WHEEL_RHO_PER_PX: 0.003,
  KEY_RHO_STEP: 0.25,
  /** A tap selects the ring within this distance in rho. */
  TAP_RHO: 0.4,
  /** Rings smaller than this on screen (CSS px) are not labelled. */
  LABEL_MIN_R_PX: 14,
  /** Look shown first (id in `Vortex.TAKES`). */
  TAKE_DEFAULT: 1,
  /** The look a light theme starts in: Porcelain, white relief with gold. */
  TAKE_LIGHT: 10,
  /** A changed state is announced to screen readers after holding this long, seconds. */
  ANNOUNCE_DELAY_S: 2,
} as const;

/**
 * Spectrogram (live screen, gram layout): how many slow frames it shows, and the dB above background drawn at full
 * brightness. Display only.
 */
export const VIZ_GRAM = {
  COLUMNS: 480,
  FULL_DB: 14,
} as const;

/**
 * Cascade dial (live screen, dial layout): the dB above background that reaches the rim, and the
 * sweep of the dial in degrees (the gap sits at the bottom). Display only.
 */
export const VIZ_DIAL = {
  FULL_DB: 14,
  SWEEP_DEG: 300,
} as const;

/**
 * The storm (viz/storm): how measured values become the physical inputs of the hurricane model.
 * Every number that turns a measurement into weather is here. The model's own constants live with
 * the model (docs/design/vortex-lab/storm). Provisional, to be tuned on real sessions.
 */
export const VIZ_STORM = {
  /** Grid cells along one side. The model's cell is 6 km, so 128 is 768 km of sea. */
  N: 128,
  /** Storm seconds simulated per second of measured session time (3600: one second is one storm hour). */
  STORM_S_PER_S: 3600,
  /** Storm steps run per drawn frame at most. */
  MAX_STEPS_PER_DRAW: 40,
  /** Frames slower than this shrink the step budget (30 frames a second is 33 ms, so it must stay above that). */
  SLOW_GAP_MS: 55,
  /** Frames faster than this grow the step budget again. */
  FAST_GAP_MS: 42,
  /** Measured session time the picture may fall behind before it is skipped, seconds. */
  BACKLOG_MAX_S: 2,
  /** Keeping up: wall seconds per check of how much session time the storm had to skip. */
  LAG_WINDOW_S: 6,
  /** Share of a window's session time skipped at which the storm counts as falling behind. */
  LAG_SHARE: 0.3,
  /** Canvas resolution factor tried first when the storm falls behind; if it still falls behind, the fallback shows. */
  LAG_SCALE: 0.6,
  /** Playing measured time out evenly (storm/pace.ts): the depth of measured, not yet shown time to hold, session seconds (one report is 0.25). */
  PACE_BUFFER_S: 0.25,
  /** Wall seconds over which the depth is averaged, so that one report arriving does not change the speed. */
  PACE_TAU_S: 0.6,
  /** Speed added per second of depth beyond that, and further beyond twice that (fast replays, after a stall). */
  PACE_GAIN: 0.5,
  PACE_CATCH_UP: 2.5,
  PACE_MIN: 0.75,
  PACE_MAX: 6,
  /** A drawn frame counts for at most this many wall seconds. */
  PACE_GAP_MAX_S: 0.1,
  /** Frame governor: seconds per check, how many times the screen's frame time is late, and the share of late frames (two checks running) that acts. */
  GOVERN_WINDOW_S: 1.5,
  GOVERN_LATE: 1.6,
  GOVERN_SHARE: 0.08,
  /** Screens with a shorter frame time than this (ms) are first drawn every second frame. */
  GOVERN_FAST_SCREEN_MS: 9,
  /** Resolution kept at each further action (never below LAG_SCALE). */
  GOVERN_SCALE_STEP: 0.85,
  /** Even windows in a row after which one step finer is tried again. */
  GOVERN_EVEN_WINDOWS: 5,
  /** Seconds between readings of the storm's own numbers (wind, pressure) for the readout. */
  READOUT_EVERY_S: 0.5,
  /** The eye (0..1 for the sound): how far out the ring is looked for, m; the ring's mean wind where an eye starts to count and counts fully, m/s. */
  EYE_REACH_M: 180000,
  EYE_WIND_MIN: 8,
  EYE_WIND_FULL: 28,
  /** Wind inside the eye as a share of the ring's: calm at or under the first, not an eye at the second. The same for rain against the wall's: an eye that fills with rain is closing. */
  EYE_CALM: 0.35,
  EYE_ROUGH: 0.8,
  EYE_DRY: 0.15,
  EYE_WET: 0.45,
  /** Smoothing of inputs that act on the wind (shear, travel, drag, seed, patchy air), session seconds. */
  TAU_FAST_S: 1.5,
  /** Smoothing of inputs that act on heat and moisture (sea, moist air, storm top, warm-water depth), session seconds. */
  TAU_SLOW_S: 3,
  /** A band counts as fully present at this many dB above the fitted background. */
  BAND_FULL_DB: 6,
  /** The same for alpha at the back of the head, where strong alpha with eyes closed runs 5 to 11 dB: the storm must still answer up there. */
  ALPHA_FULL_DB: 9,
  /** A confirmed rhythm this many dB above the background is a full-strength seed. */
  SEED_FULL_DB: 10,
  /** A cascade counts only with at least this many confirmed members. */
  CASCADE_MIN_MEMBERS: 3,
  /** Sea heat with nothing aligned (K): 12 K over the resting air (346 K), enough for a weak storm and no more. Fuel comes on top. */
  SEA_REST_K: 358,
  /** Sea heat added by full fuel (brain-heart link, heart coherence, slow rhythms), K. The cascades add none. */
  SEA_FUEL_K: 24,
  /** Share of full fuel that full heart coherence alone gives, and that full delta or theta alone gives. The brain-heart link alone gives all of it. */
  FUEL_HEART: 0.85,
  FUEL_SLOW: 0.85,
  /** A brain-heart coupling counts toward the link only when at most this share of its time-shifted surrogates reach it. */
  LINK_P_MAX: 0.05,
  /** The sea's inertia: smoothing of the fuel, session seconds. */
  TAU_SEA_S: 4.5,
  /** Sea-to-air exchange as a multiple of the model's own: with no octave cascade, and with a full one. */
  CE_NO_OCT: 0.5,
  CE_OCT: 1.3,
  /** Eddy viscosity as a multiple of the model's own: with no golden cascade the eye stays closed, with a full one it opens. */
  VISC_NO_PHI: 6,
  VISC_PHI: 2,
  /** The Earth's spin under the storm (Coriolis, 1/s): with no octave cascade, and with a full one. */
  F_MIN: 3e-5,
  F_MAX: 7e-5,
  /** Radius of the seed swirl, m: at an alpha frequency of IAF_LO_HZ and of IAF_HI_HZ. Unmeasured: the midpoint. */
  RSEED_WIDE_M: 110000,
  RSEED_TIGHT_M: 50000,
  IAF_LO_HZ: 8,
  IAF_HI_HZ: 12,
  /** Moisture of the middle air (K): dry, the range alpha adds, and what full high beta takes away. */
  THE1_DRY_K: 328,
  THE1_ALPHA_K: 17,
  THE1_BETA_K: 4,
  /** Storm top (K): warm, and the drop full artifact-free gamma gives. */
  THE2_WARM_K: 344,
  THE2_GAMMA_K: 4,
  /** Depth of the sea's warm layer, m: shallow, and the range delta, theta or prefrontal oxygenation adds. */
  MLD_MIN_M: 30,
  MLD_RANGE_M: 120,
  /** Shear at full high beta, m/s (20 to 30 Hz). */
  SHEAR_MAX: 12,
  /** The storm's travel at full low beta (12 to 15 Hz at the frontal pair), m/s, and how far a full left-right alpha imbalance turns it, radians. */
  STEER_MAX: 6,
  STEER_TURN_RAD: 1.05,
  /** The edges of the two beta ranges, Hz. */
  SMR_HZ: [12, 15] as [number, number],
  HIGH_BETA_HZ: [20, 30] as [number, number],
  /** Coupling between the layers: full left-right phase locking multiplies it by 1 + this. */
  MU_COHERENCE: 3,
  /** Radiative relaxation, s: with no front-back locking and with full. */
  TAURAD_SLOW_S: 259200,
  TAURAD_FAST_S: 86400,
  /** Eddy viscosity: a flat background (exponent at or under SLOPE_FLAT) multiplies it by this; a steep one (SLOPE_STEEP) by 1. */
  VISC_FLAT_FACTOR: 1.5,
  SLOPE_FLAT: 0.5,
  SLOPE_STEEP: 1.5,
  /** Sea-to-air exchange swings by this share with the breath, at RSA_FULL_BPM of breathing wave in the heart rate. */
  BREATH_SWING: 0.1,
  RSA_FULL_BPM: 10,
  /** Surface drag: full head movement multiplies it by 1 + DRAG_MOTION, an artifact by 1 + DRAG_ARTIFACT. */
  DRAG_MOTION: 1.5,
  DRAG_ARTIFACT: 1,
  /** Head movement that counts as full, milli-g. */
  MOTION_FULL_MG: 60,
  /** A site's gamma is not used while its muscle band is this many dB above the background, or a muscle artifact is flagged. */
  EMG_GATE_DB: 6,
  /** Patchy air: K/s of warming per unit of signed stirring, its limit, and the ring each band's patches sit on, m. */
  PATCH_K_PER_XI: 2e-5,
  PATCH_MAX: 3e-4,
  PATCH_RADII_M: [240000, 180000, 120000, 70000] as number[],
  /** Share of the model's width shown across the picture, and the zoom limits. */
  VIEW_START: 0.42,
  VIEW_MIN: 0.25,
  /** Not all of it: the outer sea is where the model lets waves out, and its cloud ends there. */
  VIEW_MAX: 0.8,
} as const;

/**
 * The live pictures other than the storm (viz/live, viz/brain): presentation numbers they share.
 * The gate and its two time constants are the sound's own (LIBRARY_PARAMS), not repeated here.
 */
export const VIZ_LIVE = {
  /** dB above background that counts as full strength, the same range the state sounds use. */
  RANGE_DB: 6,
  /** A band with power above background that the sounds' gate does not let through: its share of the light. */
  UNCONFIRMED_SHARE: 0.3,
  /** Waves are drawn this many times slower than measured, so that a 40 Hz rhythm passes a point under 3 times a second. */
  SLOWED: 16,
  /** The moment-to-moment swelling of a rhythm (fast frames) is smoothed over this, s. */
  SWELL_TAU_S: 0.35,
  /** Size of the whole picture swings by this share at full breath. */
  BREATH_SWING: 0.03,
  RSA_FULL_BPM: 10,
  /** One heartbeat's light: rise and fall, s, and the shortest time between two (photosensitivity). */
  BEAT_RISE_S: 0.09,
  BEAT_FALL_S: 0.45,
  BEAT_MIN_GAP_S: 0.34,
  /** Heart and brain-heart frames older than this against the slow frame are not used, s. */
  HEART_STALE_S: 2.5,
  /** A jump in session time beyond this starts the picture again from dark, s. */
  GAP_RESET_S: 2,
  /** As a state holds the waves calm by this share. */
  STILL_SHARE: 0.55,
  /** Head tilt shown: smoothing, s, and the largest angle, degrees. */
  TILT_TAU_S: 0.5,
  TILT_MAX_DEG: 30,
} as const;
