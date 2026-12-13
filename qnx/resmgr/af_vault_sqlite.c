/* af_vault_sqlite.c — see af_vault_sqlite.h. Built with SQLITE_CORE so sqlite-vec is
 * linked statically and registered with sqlite3_vec_init(); no loadable extensions. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "af_vault_sqlite.h"
#include "sqlite-vec.h"
#include "sqlite3.h"

#define CANDIDATES 8 /* minimum sqlite-vec candidates re-scored exactly per vault (more if k > 8) */

struct af_vault_sql {
    sqlite3      *db;
    sqlite3_stmt *ins_meta, *ins_vec[3], *knn[3], *get_meta;
    int           count;
    char          version[64];
};

static int exec(sqlite3 *db, const char *sql)
{
    char *err = NULL;
    if (sqlite3_exec(db, sql, NULL, NULL, &err) != SQLITE_OK) {
        fprintf(stderr, "[vault] %s: %s\n", sql, err ? err : "?");
        sqlite3_free(err);
        return AF_ERR_IO;
    }
    return AF_OK;
}

static int prep(sqlite3 *db, const char *sql, sqlite3_stmt **st)
{
    if (sqlite3_prepare_v2(db, sql, -1, st, NULL) != SQLITE_OK) {
        fprintf(stderr, "[vault] prepare %s: %s\n", sql, sqlite3_errmsg(db));
        return AF_ERR_IO;
    }
    return AF_OK;
}

static const char SCHEMA[] =
    "CREATE TABLE meta(id INTEGER PRIMARY KEY, signature_id TEXT UNIQUE, vault INTEGER,"
    " label TEXT, category TEXT, text TEXT);"
    "CREATE VIRTUAL TABLE vec_attack USING vec0(embedding float[256]);"
    "CREATE VIRTUAL TABLE vec_runbook USING vec0(embedding float[256]);";

af_vault_sql_t *af_vault_sql_open(void)
{
    af_vault_sql_t *v = calloc(1, sizeof *v);
    if (!v) return NULL;
    if (sqlite3_open(":memory:", &v->db) != SQLITE_OK) goto fail;
    if (sqlite3_vec_init(v->db, NULL, NULL) != SQLITE_OK) {
        fprintf(stderr, "[vault] sqlite3_vec_init failed\n");
        goto fail;
    }
    if (exec(v->db, SCHEMA) != AF_OK) goto fail;
    if (prep(v->db, "INSERT INTO meta(signature_id,vault,label,category,text) VALUES(?,?,?,?,?)", &v->ins_meta) ||
        prep(v->db, "INSERT INTO vec_attack(rowid, embedding) VALUES(?, ?)", &v->ins_vec[AF_VAULT_ATTACK]) ||
        prep(v->db, "INSERT INTO vec_runbook(rowid, embedding) VALUES(?, ?)", &v->ins_vec[AF_VAULT_RUNBOOK]) ||
        prep(v->db, "SELECT rowid, distance FROM vec_attack WHERE embedding MATCH ? AND k = ?", &v->knn[AF_VAULT_ATTACK]) ||
        prep(v->db, "SELECT rowid, distance FROM vec_runbook WHERE embedding MATCH ? AND k = ?", &v->knn[AF_VAULT_RUNBOOK]) ||
        prep(v->db, "SELECT signature_id, vault, label, category, text FROM meta WHERE id = ?", &v->get_meta))
        goto fail;

    sqlite3_stmt *st = NULL;
    const char *vec_ver = "?";
    if (sqlite3_prepare_v2(v->db, "SELECT vec_version()", -1, &st, NULL) == SQLITE_OK && sqlite3_step(st) == SQLITE_ROW)
        vec_ver = (const char *)sqlite3_column_text(st, 0);
    snprintf(v->version, sizeof v->version, "sqlite-vec %s / SQLite %s", vec_ver ? vec_ver : "?", sqlite3_libversion());
    sqlite3_finalize(st);
    return v;
fail:
    if (v->db) fprintf(stderr, "[vault] open failed: %s\n", sqlite3_errmsg(v->db));
    af_vault_sql_close(v);
    return NULL;
}

void af_vault_sql_close(af_vault_sql_t *v)
{
    if (!v) return;
    sqlite3_finalize(v->ins_meta);
    for (int i = 1; i <= 2; i++) {
        sqlite3_finalize(v->ins_vec[i]);
        sqlite3_finalize(v->knn[i]);
    }
    sqlite3_finalize(v->get_meta);
    sqlite3_close(v->db);
    free(v);
}

int af_vault_sql_clear(af_vault_sql_t *v)
{
    v->count = 0;
    return exec(v->db, "DELETE FROM meta; DELETE FROM vec_attack; DELETE FROM vec_runbook;");
}

int af_vault_sql_count(const af_vault_sql_t *v) { return v->count; }
const char *af_vault_sql_version(const af_vault_sql_t *v) { return v->version; }

int af_vault_sql_add(af_vault_sql_t *v, const char *signature_id, af_vault_t vault,
                     const char *label, const char *category, const char *text)
{
    if (vault != AF_VAULT_ATTACK && vault != AF_VAULT_RUNBOOK) return AF_ERR_INVAL;
    float emb[AF_EMBED_DIM];
    af_embed_lexical(text, emb);

    /* meta row + vector row together, or neither (BUGS #20) */
    if (exec(v->db, "BEGIN") != AF_OK) return AF_ERR_IO;
    sqlite3_stmt *m = v->ins_meta;
    sqlite3_reset(m);
    sqlite3_bind_text(m, 1, signature_id, -1, SQLITE_TRANSIENT);
    sqlite3_bind_int(m, 2, (int)vault);
    sqlite3_bind_text(m, 3, label, -1, SQLITE_TRANSIENT);
    sqlite3_bind_text(m, 4, category, -1, SQLITE_TRANSIENT);
    sqlite3_bind_text(m, 5, text, -1, SQLITE_TRANSIENT);
    if (sqlite3_step(m) != SQLITE_DONE) {
        fprintf(stderr, "[vault] insert meta: %s\n", sqlite3_errmsg(v->db));
        exec(v->db, "ROLLBACK");
        return AF_ERR_INVAL;
    }
    const sqlite3_int64 id = sqlite3_last_insert_rowid(v->db);

    sqlite3_stmt *e = v->ins_vec[vault];
    sqlite3_reset(e);
    sqlite3_bind_int64(e, 1, id);
    sqlite3_bind_blob(e, 2, emb, (int)sizeof emb, SQLITE_TRANSIENT);
    if (sqlite3_step(e) != SQLITE_DONE) {
        fprintf(stderr, "[vault] insert vec: %s\n", sqlite3_errmsg(v->db));
        exec(v->db, "ROLLBACK");
        return AF_ERR_IO;
    }
    if (exec(v->db, "COMMIT") != AF_OK) {
        exec(v->db, "ROLLBACK");
        return AF_ERR_IO;
    }
    v->count++;
    return AF_OK;
}

int af_vault_sql_seed_cb(void *user, const char *signature_id, af_vault_t vault,
                         const char *label, const char *category, const char *text)
{
    return af_vault_sql_add((af_vault_sql_t *)user, signature_id, vault, label, category, text);
}

/* Candidates from one vault, re-scored exactly, inserted into the sorted out[]. */
static int candidates(af_vault_sql_t *v, af_vault_t vault, const float q[AF_EMBED_DIM],
                      af_match_t *out, int *n, int k)
{
    sqlite3_stmt *st = v->knn[vault];
    sqlite3_reset(st);
    sqlite3_bind_blob(st, 1, q, (int)(sizeof(float) * AF_EMBED_DIM), SQLITE_TRANSIENT);
    sqlite3_bind_int(st, 2, k > CANDIDATES ? k : CANDIDATES);
    int rc;
    while ((rc = sqlite3_step(st)) == SQLITE_ROW) {
        const sqlite3_int64 id = sqlite3_column_int64(st, 0);
        sqlite3_stmt *g = v->get_meta;
        sqlite3_reset(g);
        sqlite3_bind_int64(g, 1, id);
        if (sqlite3_step(g) != SQLITE_ROW) continue;

        af_match_t m;
        memset(&m, 0, sizeof m);
        af_strlcpy(m.signature_id, (const char *)sqlite3_column_text(g, 0), sizeof m.signature_id);
        m.vault = (uint8_t)sqlite3_column_int(g, 1);
        af_strlcpy(m.label, (const char *)sqlite3_column_text(g, 2), sizeof m.label);
        af_strlcpy(m.category, (const char *)sqlite3_column_text(g, 3), sizeof m.category);
        float e[AF_EMBED_DIM];
        af_embed_lexical((const char *)sqlite3_column_text(g, 4), e);
        m.cosine = af_cosine(q, e);

        int pos = *n < k ? *n : k;
        while (pos > 0 && out[pos - 1].cosine < m.cosine) pos--;
        if (pos >= k) continue;
        for (int j = (*n < k ? *n : k - 1); j > pos; j--) out[j] = out[j - 1];
        out[pos] = m;
        if (*n < k) (*n)++;
    }
    return rc == SQLITE_DONE ? AF_OK : AF_ERR_IO;
}

int af_vault_sql_topk(af_vault_sql_t *v, const char *text, int vault, af_match_t *out, int k)
{
    if (!v || !text || !out || k <= 0) return 0;
    float q[AF_EMBED_DIM];
    af_embed_lexical(text, q);
    int n = 0;
    if ((vault == 0 || vault == AF_VAULT_ATTACK) && candidates(v, AF_VAULT_ATTACK, q, out, &n, k) != AF_OK)
        return AF_ERR_IO;
    if ((vault == 0 || vault == AF_VAULT_RUNBOOK) && candidates(v, AF_VAULT_RUNBOOK, q, out, &n, k) != AF_OK)
        return AF_ERR_IO;
    return n;
}

int af_vault_sql_match(void *user, const char *text, af_vault_t vault, af_match_t *out)
{
    const int n = af_vault_sql_topk((af_vault_sql_t *)user, text, (int)vault, out, 1);
    return n > 0;
}
