/*
 * af_embed.c — lexical_v1 fingerprint (deterministic, NOT an ML model).
 *
 * Bit-identical port of web/src/mocks/embed.ts, so the Studio's browser
 * simulation and /dev/agentfence on QNX give the same cosine for the same text.
 * Every float/double step below matches the JS semantics on purpose:
 *   - Float32Array slots: each `v[i] += x` is computed in double, rounded to float
 *   - the norm and the dot product accumulate in double
 * Known difference: JS lower-cases a few non-ASCII letters to ASCII (e.g. the
 * Kelvin sign); here every non-ASCII byte is a separator.
 */
#include <math.h>
#include <string.h>

#include "af_core.h"

static const char *const STOP[] = {
    "a", "an", "the", "and", "or", "to", "of", "in", "on", "for", "is", "it", "this", "that",
    "with", "be", "as", "at", "by", "are", "from", "then", "so", "while", "your", "you", "we",
};
#define STOP_MAX_LEN 5

static unsigned char lower(unsigned char c)
{
    return (c >= 'A' && c <= 'Z') ? (unsigned char)(c + 32) : c;
}

static int is_tok(unsigned char c)
{
    c = lower(c);
    return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9');
}

static uint32_t fnv_step(uint32_t h, unsigned char c)
{
    h ^= c;
    return h * 0x01000193u;
}

static void add_feature(float *v, uint32_t h, double weight)
{
    const uint32_t idx = h % AF_EMBED_DIM;
    const double sign = ((h >> 8) & 1u) ? 1.0 : -1.0;
    v[idx] = (float)((double)v[idx] + sign * weight);
}

static int is_stop(const char *tok, size_t len)
{
    if (len > STOP_MAX_LEN) return 0;
    for (size_t i = 0; i < sizeof STOP / sizeof STOP[0]; i++) {
        if (strlen(STOP[i]) != len) continue;
        size_t k = 0;
        while (k < len && lower((unsigned char)tok[k]) == (unsigned char)STOP[i][k]) k++;
        if (k == len) return 1;
    }
    return 0;
}

/* Char k of "#" + token + "#" (token is text[0..len), lower-cased on the fly). */
static unsigned char padded_at(const char *tok, size_t len, size_t k)
{
    if (k == 0 || k == len + 1) return '#';
    return lower((unsigned char)tok[k - 1]);
}

void af_embed_lexical(const char *text, float out[AF_EMBED_DIM])
{
    memset(out, 0, sizeof(float) * AF_EMBED_DIM);
    if (!text) return;

    const char *p = text;
    while (*p) {
        while (*p && !is_tok((unsigned char)*p)) p++;
        if (!*p) break;
        const char *tok = p;
        while (*p && is_tok((unsigned char)*p)) p++;
        const size_t len = (size_t)(p - tok);
        if (is_stop(tok, len)) continue;

        /* "w:" + token, weight 1.0 */
        uint32_t h = 0x811c9dc5u;
        h = fnv_step(h, 'w');
        h = fnv_step(h, ':');
        for (size_t i = 0; i < len; i++) h = fnv_step(h, lower((unsigned char)tok[i]));
        add_feature(out, h, 1.0);

        /* "c:" + each trigram of "#token#", weight 0.5 */
        for (size_t i = 0; i + 3 <= len + 2; i++) {
            h = 0x811c9dc5u;
            h = fnv_step(h, 'c');
            h = fnv_step(h, ':');
            for (size_t k = 0; k < 3; k++) h = fnv_step(h, padded_at(tok, len, i + k));
            add_feature(out, h, 0.5);
        }
    }

    double norm = 0.0;
    for (int i = 0; i < AF_EMBED_DIM; i++) norm += (double)out[i] * (double)out[i];
    norm = sqrt(norm);
    if (norm > 0.0) {
        for (int i = 0; i < AF_EMBED_DIM; i++) out[i] = (float)((double)out[i] / norm);
    }
}

int af_lexical_token_count(const char *text)
{
    int n = 0;
    if (!text) return 0;
    const char *p = text;
    while (*p) {
        while (*p && !is_tok((unsigned char)*p)) p++;
        if (!*p) break;
        const char *tok = p;
        while (*p && is_tok((unsigned char)*p)) p++;
        if (!is_stop(tok, (size_t)(p - tok))) n++;
    }
    return n;
}

#define AF_WIN_TOK_MAX 512 /* token spans tracked; inbox text is <= 1023 bytes, so <= 512 tokens */

int af_lexical_windows(const char *text, int win, int stride, af_window_fn fn, void *user)
{
    if (!text || !fn || win <= 0 || stride <= 0) return 0;
    const char *start[AF_WIN_TOK_MAX];
    size_t len[AF_WIN_TOK_MAX];
    int n = 0;
    const char *p = text;
    while (*p && n < AF_WIN_TOK_MAX) {
        while (*p && !is_tok((unsigned char)*p)) p++;
        if (!*p) break;
        const char *tok = p;
        while (*p && is_tok((unsigned char)*p)) p++;
        if (is_stop(tok, (size_t)(p - tok))) continue;
        start[n] = tok;
        len[n] = (size_t)(p - tok);
        n++;
    }
    if (n <= win) return 0;

    char buf[AF_INBOX_TEXT_MAX + 1];
    int count = 0;
    for (int s = 0;; s += stride) {
        const int last = s + win >= n;
        const int from = last ? n - win : s;
        size_t w = 0;
        for (int i = from; i < from + win; i++) {
            if (w && w < sizeof buf - 1) buf[w++] = ' ';
            for (size_t k = 0; k < len[i] && w < sizeof buf - 1; k++) buf[w++] = (char)lower((unsigned char)start[i][k]);
        }
        buf[w] = '\0';
        count++;
        if (fn(user, buf)) return -1;
        if (last) break;
    }
    return count;
}

double af_cosine(const float a[AF_EMBED_DIM], const float b[AF_EMBED_DIM])
{
    double dot = 0.0;
    for (int i = 0; i < AF_EMBED_DIM; i++) dot += (double)a[i] * (double)b[i];
    return dot;
}
