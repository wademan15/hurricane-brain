/**
 * A small source scanner for the immersion check. It walks a TypeScript or TSX file and returns
 * the text a person could see: string literals, template text and JSX text. Comments are dropped,
 * and so is everything inside a Learn-named value (see rules.ts). It is a tokenizer, not a full
 * parser, which is enough for words on screen and keeps the check free of extra dependencies.
 */
import { LEARN_IDENT } from './rules';

export interface Snippet {
  line: number;
  text: string;
}

const IDENT = /[A-Za-z0-9_$]/;
const REGEX_BEFORE = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^', '']);
const REGEX_AFTER_WORD = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'yield', 'await']);

export function visibleText(src: string): Snippet[] {
  const out: Snippet[] = [];
  const lines = src.split('\n');
  const okLine = (ln: number) => /immersion-ok/.test(lines[ln - 1] ?? '');
  let i = 0;
  let line = 1;
  let depth = 0; // { } [ ] depth in code
  const tplStack: number[] = []; // depth at which each open template's ${ began
  let skipAbove: number | null = null; // inside a Learn-named value while depth > skipAbove
  let lastSig = ''; // last significant code char
  let lastWord = '';
  let pendingLearn = false; // saw `LEARN_NAME :` or `=` and waiting for { or [
  let jsxCandidate = false;
  let pendingAngle = 0;

  const emit = (text: string, at: number) => {
    if (skipAbove !== null) return;
    if (!/[A-Za-z]/.test(text)) return;
    if (okLine(at)) return;
    out.push({ line: at, text });
  };

  const readString = (q: string): void => {
    const start = line;
    let s = '';
    i++;
    while (i < src.length && src[i] !== q) {
      if (src[i] === '\\') {
        s += src[i + 1] ?? '';
        if (src[i + 1] === '\n') line++;
        i += 2;
        continue;
      }
      if (src[i] === '\n') line++;
      s += src[i];
      i++;
    }
    i++;
    emit(s, start);
  };

  // Template text up to the closing backtick or the next `${`.
  const readTemplate = (): void => {
    const start = line;
    let s = '';
    while (i < src.length) {
      const c = src[i];
      if (c === '\\') {
        s += src[i + 1] ?? '';
        i += 2;
        continue;
      }
      if (c === '`') {
        i++;
        emit(s, start);
        return;
      }
      if (c === '$' && src[i + 1] === '{') {
        i += 2;
        emit(s, start);
        tplStack.push(depth);
        depth++;
        lastSig = '{';
        return;
      }
      if (c === '\n') line++;
      s += c;
      i++;
    }
  };

  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === '\n') {
      line++;
      i++;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r') {
      i++;
      continue;
    }
    if (c === '/' && n === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && n === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') line++;
        i++;
      }
      i += 2;
      continue;
    }
    if (c === '"' || c === "'") {
      readString(c);
      lastSig = 'a';
      lastWord = '';
      continue;
    }
    if (c === '`') {
      i++;
      readTemplate();
      lastSig = 'a';
      continue;
    }
    if (c === '/' && (REGEX_BEFORE.has(lastSig) || REGEX_AFTER_WORD.has(lastWord))) {
      // regex literal
      const start = i;
      i++;
      let cls = false;
      while (i < src.length && src[i] !== '\n') {
        if (src[i] === '\\') { i += 2; continue; }
        if (src[i] === '[') cls = true;
        else if (src[i] === ']') cls = false;
        else if (src[i] === '/' && !cls) break;
        i++;
      }
      if (src[i] !== '/') {
        // Not a regex after all (a division): skip just the slash.
        i = start + 1;
        lastSig = '/';
        lastWord = '';
        continue;
      }
      i++;
      while (i < src.length && /[a-z]/.test(src[i])) i++;
      lastSig = 'a';
      lastWord = '';
      continue;
    }
    if (IDENT.test(c)) {
      let w = '';
      while (i < src.length && IDENT.test(src[i])) w += src[i++];
      lastWord = w;
      lastSig = 'a';
      // `NAME:` or `NAME =` (optionally typed) followed by { or [ starts a Learn value.
      if (LEARN_IDENT.test(w) && skipAbove === null) {
        let j = i;
        while (j < src.length && /\s/.test(src[j])) j++;
        if (src[j] === ':' || src[j] === '=') pendingLearn = true;
      }
      continue;
    }
    // JSX text: after a tag closes with `>`, read up to the next `<` or `{`.
    if (c === '>' && jsxCandidate) {
      i++;
      const start = line;
      const from = i;
      let s = '';
      let nl = 0;
      while (i < src.length && src[i] !== '<' && src[i] !== '{' && src[i] !== '}' && src[i] !== '`') {
        if (src[i] === '\n') nl++;
        s += src[i++];
      }
      jsxCandidate = false;
      lastSig = '>';
      if (/[=&|]/.test(s) || /\)\s*;?\s*$/.test(s) || /^\s*[([;)]/.test(s) || /;\s*\n/.test(s)) {
        // Not JSX text after all (code after a closing tag): tokenize it as code.
        i = from;
        continue;
      }
      line += nl;
      emit(s.trim(), start);
      continue;
    }
    // A tag start like `<Card` or `</p` makes the next `>` end a tag.
    if (c === '<' && (n === '/' || /[A-Za-z]/.test(n ?? '')) && (lastSig !== 'a' || REGEX_AFTER_WORD.has(lastWord))) {
      jsxCandidate = true;
    }
    if (c === '<' && n === '>') jsxCandidate = true; // fragment
    if (pendingLearn && c === '<') pendingAngle++;
    if (pendingLearn && c === '>' && pendingAngle > 0) pendingAngle--;
    if (c === '[' && /^\[\s*\]/.test(src.slice(i))) {
      // `Type[]` in an annotation, not a value.
      i = src.indexOf(']', i) + 1;
      lastSig = 'a';
      continue;
    }
    if (c === '{' || c === '[') {
      if (pendingLearn && skipAbove === null) skipAbove = depth;
      pendingAngle = 0;
      pendingLearn = false;
      depth++;
    } else if (c === '}' || c === ']') {
      depth--;
      if (skipAbove !== null && depth <= skipAbove) skipAbove = null;
      if (c === '}' && tplStack.length && tplStack[tplStack.length - 1] === depth) {
        tplStack.pop();
        i++;
        readTemplate();
        lastSig = 'a';
        continue;
      }
    } else if ((c === ',' && pendingAngle === 0) || c === ';' || c === ')') {
      pendingLearn = false;
      pendingAngle = 0;
    }
    lastSig = c;
    lastWord = '';
    i++;
  }
  return out;
}
