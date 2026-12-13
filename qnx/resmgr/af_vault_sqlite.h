/*
 * af_vault_sqlite.h — Attack Signature Vault + Operational Runbook Vault on
 * sqlite-vec (vec0 virtual tables, one per vault), in-memory.
 *
 * kNN candidates come from sqlite-vec; the top candidates are then re-scored with
 * the exact double-precision cosine from af_core (lexical_v1), so decisions match
 * the browser simulation and the host tests bit for bit.
 * Portable C11 + SQLite: builds on the host and with qcc.
 */
#ifndef AF_VAULT_SQLITE_H
#define AF_VAULT_SQLITE_H

#include "af_core.h"

typedef struct af_vault_sql af_vault_sql_t;

/* Returns NULL on failure and prints the SQLite error to stderr. */
af_vault_sql_t *af_vault_sql_open(void);
void            af_vault_sql_close(af_vault_sql_t *v);
int             af_vault_sql_clear(af_vault_sql_t *v);
int             af_vault_sql_add(af_vault_sql_t *v, const char *signature_id, af_vault_t vault,
                                 const char *label, const char *category, const char *text);
int             af_vault_sql_count(const af_vault_sql_t *v);
const char     *af_vault_sql_version(const af_vault_sql_t *v); /* "sqlite-vec v0.1.6 / SQLite 3.50.4" */

/* af_seed_fn adapter (user = af_vault_sql_t*). */
int af_vault_sql_seed_cb(void *user, const char *signature_id, af_vault_t vault,
                         const char *label, const char *category, const char *text);
/* af_match_fn adapter: top-1 in `vault`. */
int af_vault_sql_match(void *user, const char *text, af_vault_t vault, af_match_t *out);
/* Top-k over vault (0 = both), cosine desc. Returns count or negative af_status_t. */
int af_vault_sql_topk(af_vault_sql_t *v, const char *text, int vault, af_match_t *out, int k);

#endif /* AF_VAULT_SQLITE_H */
