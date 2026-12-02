/**
 * Which setup lines the Prepare step shows, from the browser's own description of the device.
 * Chrome's reduced user agent freezes the Android version at 10, so when the precise version is
 * not known the Location line is shown (it is harmless on a newer phone).
 */
export interface PlatformLines {
  windows: boolean;
  /** Android 11 or older (or an Android whose version cannot be read): Location must be on. */
  androidLocation: boolean;
}

/** Android major version: from the high-entropy platform version when given, else the UA; null when not Android. */
export function androidMajor(ua: string, platformVersion?: string | null): number | null {
  if (!/Android/i.test(ua)) return null;
  const hi = platformVersion ? Number.parseInt(platformVersion, 10) : NaN;
  if (Number.isFinite(hi) && hi > 0) return hi;
  const m = /Android\s+(\d+)/i.exec(ua);
  return m ? Number.parseInt(m[1], 10) : 0;
}

/** True when the UA is Chrome's reduced one, where the Android version is frozen. */
export function reducedAndroidUa(ua: string): boolean {
  return /Android 10; K\b/.test(ua);
}

export function platformLines(ua: string, platformVersion?: string | null): PlatformLines {
  const windows = /Windows/i.test(ua);
  const major = androidMajor(ua, platformVersion);
  const known = !!platformVersion || !reducedAndroidUa(ua);
  const androidLocation = major !== null && (!known || major <= 11);
  return { windows, androidLocation };
}
