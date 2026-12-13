/* af_vault_ref.c — brute-force reference kNN (see af_vault_ref.h). */
#include <string.h>

#include "af_vault_ref.h"

void af_vault_ref_init(af_vault_ref_t *r)
{
    r->n = 0;
}

int af_vault_ref_add(af_vault_ref_t *r, const char *signature_id, af_vault_t vault,
                     const char *label, const char *category, const char *text)
{
    if (!r || !signature_id || !label || !category || !text) return AF_ERR_INVAL;
    if (r->n >= AF_REF_MAX) return AF_ERR_FULL;
    af_ref_entry_t *e = &r->e[r->n];
    af_strlcpy(e->signature_id, signature_id, sizeof e->signature_id);
    af_strlcpy(e->label, label, sizeof e->label);
    af_strlcpy(e->category, category, sizeof e->category);
    e->vault = vault;
    af_embed_lexical(text, e->v);
    return r->n++;
}

int af_vault_ref_seed_cb(void *user, const char *signature_id, af_vault_t vault,
                         const char *label, const char *category, const char *text)
{
    const int rc = af_vault_ref_add((af_vault_ref_t *)user, signature_id, vault, label, category, text);
    return rc < 0 ? rc : 0;
}

static void fill(const af_ref_entry_t *e, double cos, af_match_t *m)
{
    memset(m, 0, sizeof *m);
    af_strlcpy(m->signature_id, e->signature_id, sizeof m->signature_id);
    af_strlcpy(m->label, e->label, sizeof m->label);
    af_strlcpy(m->category, e->category, sizeof m->category);
    m->vault = (uint8_t)e->vault;
    m->cosine = cos;
}

int af_vault_ref_topk(const af_vault_ref_t *r, const char *text, int vault, af_match_t *out, int k)
{
    if (!r || !text || !out || k <= 0) return 0;
    float q[AF_EMBED_DIM];
    af_embed_lexical(text, q);
    int n = 0;
    for (int i = 0; i < r->n; i++) {
        const af_ref_entry_t *e = &r->e[i];
        if (vault && (int)e->vault != vault) continue;
        const double s = af_cosine(q, e->v);
        /* insertion into a sorted top-k; ties keep vault order (stable like JS sort) */
        int pos = n < k ? n : k;
        while (pos > 0 && out[pos - 1].cosine < s) pos--;
        if (pos >= k) continue;
        const int last = n < k ? n : k - 1;
        for (int j = last; j > pos; j--) out[j] = out[j - 1];
        fill(e, s, &out[pos]);
        if (n < k) n++;
    }
    return n;
}

int af_vault_ref_match(void *user, const char *text, af_vault_t vault, af_match_t *out)
{
    return af_vault_ref_topk((const af_vault_ref_t *)user, text, (int)vault, out, 1);
}
