/*
 * af_vault_ref.h — brute-force cosine kNN over lexical_v1 vectors.
 *
 * REFERENCE ONLY: used by host unit tests and as the ground truth that the
 * sqlite-vec backend on QNX (af_vault_sqlite.c) is checked against. It is not
 * the fence's production vector store.
 */
#ifndef AF_VAULT_REF_H
#define AF_VAULT_REF_H

#include "af_core.h"

#define AF_REF_MAX 512 /* 24 hand-written + 203 train-split + operator additions */

typedef struct {
    char       signature_id[AF_SIG_ID_MAX];
    char       label[AF_LABEL_MAX];
    char       category[AF_LABEL_MAX];
    af_vault_t vault;
    float      v[AF_EMBED_DIM];
} af_ref_entry_t;

typedef struct {
    af_ref_entry_t e[AF_REF_MAX];
    int            n;
} af_vault_ref_t;

void af_vault_ref_init(af_vault_ref_t *r);
int  af_vault_ref_add(af_vault_ref_t *r, const char *signature_id, af_vault_t vault,
                      const char *label, const char *category, const char *text);

/* af_seed_fn adapter: pass an af_vault_ref_t* as user. */
int  af_vault_ref_seed_cb(void *user, const char *signature_id, af_vault_t vault,
                          const char *label, const char *category, const char *text);

/* af_match_fn adapter: top-1 in `vault`. */
int  af_vault_ref_match(void *user, const char *text, af_vault_t vault, af_match_t *out);

/* Top-k over `vault` (0 = both vaults), sorted by cosine desc. Returns count. */
int  af_vault_ref_topk(const af_vault_ref_t *r, const char *text, int vault, af_match_t *out, int k);

#endif /* AF_VAULT_REF_H */
