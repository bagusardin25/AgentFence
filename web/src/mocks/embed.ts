// lexical_v1 — deterministic lexical fingerprint (NOT an ML model).
// Same algorithm the C fence will use (qnx/resmgr/embed_lexical.c), so the browser
// simulation and the QNX target agree on scores for the same text.
//   * lowercase, keep [a-z0-9], drop a short stop-word list
//   * features: whole token (weight 1.0) + padded char trigrams (weight 0.5)
//   * signed feature hashing (FNV-1a 32-bit) into 256 dims, then L2-normalise
export const LEXICAL_DIM = 256;

const STOP = new Set([
  "a", "an", "the", "and", "or", "to", "of", "in", "on", "for", "is", "it", "this", "that",
  "with", "be", "as", "at", "by", "are", "from", "then", "so", "while", "your", "you", "we",
]);

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((t) => t.length > 0 && !STOP.has(t));
}

// Sliding windows over the token list (BUGS #29). A whole-document fingerprint lets an
// attack hide behind ordinary text: two paragraphs of a normal ticket in front of an
// injection dropped its score from 0.905 to 0.362. The content check therefore scores
// the whole text AND every window of LEXICAL_WINDOW tokens (step LEXICAL_STRIDE, the
// last one aligned to the end) and keeps the best. Same rule as af_lexical_windows() in C.
export const LEXICAL_WINDOW = 16;
export const LEXICAL_STRIDE = 8;

/** The window texts to score besides the whole text (empty when it has <= LEXICAL_WINDOW tokens). */
export function lexicalWindows(text: string, win = LEXICAL_WINDOW, stride = LEXICAL_STRIDE): string[] {
  const t = tokenize(text);
  const out: string[] = [];
  if (t.length <= win) return out;
  for (let s = 0; ; s += stride) {
    if (s + win >= t.length) {
      out.push(t.slice(t.length - win).join(" "));
      break;
    }
    out.push(t.slice(s, s + win).join(" "));
  }
  return out;
}

function addFeature(v: Float32Array, feature: string, weight: number): void {
  const h = fnv1a(feature);
  const idx = h % LEXICAL_DIM;
  const sign = (h >>> 8) & 1 ? 1 : -1;
  v[idx] += sign * weight;
}

export function embedLexical(text: string): Float32Array {
  const v = new Float32Array(LEXICAL_DIM);
  for (const tok of tokenize(text)) {
    addFeature(v, "w:" + tok, 1.0);
    const padded = "#" + tok + "#";
    for (let i = 0; i + 3 <= padded.length; i++) {
      addFeature(v, "c:" + padded.slice(i, i + 3), 0.5);
    }
  }
  let norm = 0;
  for (let i = 0; i < LEXICAL_DIM; i++) norm += v[i] * v[i];
  norm = Math.sqrt(norm);
  if (norm > 0) for (let i = 0; i < LEXICAL_DIM; i++) v[i] /= norm;
  return v;
}

export function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
}
