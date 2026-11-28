/**
 * The immersion rule (set by the product owner, 2026-11-28):
 *
 *   Nothing in the experience breaks the spell. Session screens, feedback, sound, kid mode,
 *   program pages, settings and every other everyday surface speak with quiet confidence.
 *   No "Frontier", "theory", "contested", evidence grades, "experimental" tags, hedges or
 *   caveats. All of that context lives in the Learn section, where anyone who wants the
 *   science, the sources and the safety notes can find it.
 *
 * How the check knows what is Learn content (everything else is treated as immersive):
 *   1. Files named `learn.ts(x)`, `*.learn.ts(x)`, `info.ts(x)`, `*.info.ts(x)`, `Learn.tsx`,
 *      `*Info.tsx` (a whole Info screen), or inside a `learn/` or `info/` folder.
 *   2. Inside any other file, the value of a constant or property whose name is `evidence`,
 *      ends in `_EVIDENCE` or `_INFO`, or starts with `LEARN_` (e.g. `LADDER_INFO`,
 *      `LEARN_SAFETY`). Those values are only ever rendered by the Learn section.
 *   3. A line carrying the marker `immersion-ok` (for developer-only text, such as a
 *      validation error, that never reaches a person).
 *
 * Measurement words that describe a reading itself ("uncertainty", "chance level", "not
 * measured") are part of the instrument and are allowed.
 */

export interface Banned {
  re: RegExp;
  why: string;
}

export const BANNED: Banned[] = [
  { re: /\bfrontier\b/i, why: 'evidence label' },
  { re: /\bcontested\b|\bcontroversial\b|\bdebated\b|\bdisputed\b/i, why: 'evidence label' },
  { re: /\btheor(y|ies|etical|etically)\b/i, why: 'evidence label' },
  { re: /\bhypothe(sis|ses|sise|size|sised|sized|tical)\b/i, why: 'evidence label' },
  { re: /\bspeculative\b|\bunproven\b|\bunverified\b|\bunvalidated\b/i, why: 'evidence label' },
  { re: /\bexperimental\b/i, why: 'evidence label' },
  { re: /\bevidence\b/i, why: 'evidence label' },
  { re: /\bgrades?\s+[A-D]\b/, why: 'evidence grade' },
  { re: /\bpseudo-?scien/i, why: 'evidence label' },
  { re: /\bplacebo\b|\bsham\b/i, why: 'evidence talk' },
  { re: /\bdisclaimer\b|\bcaveat\b/i, why: 'caveat' },
  { re: /\bresearch\s+(suggests?|shows?|links?|has|have|tested|indicates?)\b/i, why: 'research hedge' },
  { re: /\b(published|mainstream)\s+(research|reading|view|science)\b/i, why: 'research hedge' },
  { re: /\b(some|several|few|small|many)\s+studies\b|\bstud(y|ies)\s+(show|suggest|report|found|find)/i, why: 'research hedge' },
  { re: /\bnot\s+(been\s+)?(yet\s+)?(proven|tested|established|validated)\b/i, why: 'hedge' },
  { re: /\b(weak|mixed|limited|little)\s+(science|research|support)\b/i, why: 'hedge' },
  { re: /\bhonestly\b/i, why: 'hedge' },
  { re: /\bnot\s+a\s+measurement\b/i, why: 'caveat' },
  { re: /\(labs?\)|\brough\s+guide\b|\bnot\s+(as\s+)?proof\b|\btake\s+(this|it)\s+with\b/i, why: 'hedge' },
  { re: /\bmay\s+or\s+may\s+not\b|\bno\s+one\s+knows\b|\bwe\s+don'?t\s+know\b/i, why: 'hedge' },
  { re: /\bdoes\s+not\s+claim\b|\bno\s+claims?\b|\bwhat\s+it\s+does\s+not\s+claim\b/i, why: 'caveat' },
  { re: /\bnot\s+a\s+medical\s+device\b|\bmedical\s+advice\b/i, why: 'disclaimer (belongs in Learn and onboarding consent)' },
];

/** Identifiers whose value is Learn content. */
export const LEARN_IDENT = /^(evidence|[A-Z0-9_]*_EVIDENCE|[A-Z0-9_]*_INFO|LEARN_[A-Z0-9_]*)$/;

/** Paths (relative to app/src) that are Learn content as whole files. */
export function isLearnFile(rel: string): boolean {
  const p = rel.replace(/\\/g, '/');
  return (
    /(^|\/)(learn|info)\//.test(p) ||
    /(^|\/)(learn|info|[^/]+\.learn|[^/]+\.info)\.tsx?$/.test(p) ||
    /(^|\/)(Learn|[A-Za-z]*Info)\.tsx$/.test(p)
  );
}

/** Paths that are not shown to anyone, or are this check itself. */
export function isIgnoredFile(rel: string): boolean {
  const p = rel.replace(/\\/g, '/');
  return (
    /(^|\/)(test|tests|__tests__|fixtures)\//.test(p) ||
    /\.(test|spec)\.tsx?$/.test(p) ||
    /\.d\.ts$/.test(p) ||
    /^immersion\//.test(p) ||
    /^wasm\//.test(p)
  );
}

/**
 * The live experience: these files may not even reach for Learn content (no evidence grades,
 * no `*_INFO`, no Learn screen pieces), so nothing from Learn can leak into a session.
 */
export function isLiveFile(rel: string): boolean {
  const p = rel.replace(/\\/g, '/');
  return (
    /^(viz|audio)\//.test(p) ||
    /^ui\/screens\/(Session|Sentic|Kid[^/]*|Child[^/]*)\.tsx$/.test(p) ||
    /^ui\/session\//.test(p) ||
    /^ui\/components\/(Live[^/]*|Cascades|StateLadder|Kid[^/]*|Child[^/]*)\.tsx$/.test(p)
  );
}

export const LIVE_FORBIDDEN: Banned[] = [
  { re: /\.evidence\b/, why: 'reads evidence data on a live surface' },
  { re: /\.experimental\b/, why: 'reads the experimental flag on a live surface' },
  { re: /\b[A-Z0-9_]+_INFO\b|\bLEARN_[A-Z0-9_]+\b/, why: 'uses Learn content on a live surface' },
  { re: /from\s+['"][^'"]*(\/(learn|info)(\/[^'"]*)?|\.(learn|info)|\/[A-Za-z]*(Learn|Info))['"]/, why: 'imports Learn content on a live surface' },
];
