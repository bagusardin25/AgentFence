/*
 * test_vault_sqlite.c — the sqlite-vec vault (af_vault_sqlite.c) must give the same
 * answers as the brute-force reference vault (af_vault_ref.c) for every golden query.
 *
 *   test_vault_sqlite <vault_seed.tsv> <golden_queries.tsv>
 *
 * Builds on the host (gcc) and on QNX 8.0 (qcc); output goes to
 * evidence/sqlite_vec_test.log when run on the target. Ties (equal cosines) may come
 * back in a different order, so ids are compared only where the cosine is unique.
 */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "af_core.h"
#include "af_vault_ref.h"
#include "af_vault_sqlite.h"
#include "sqlite3.h"

static int g_checks, g_fails;
#define CHECK(cond, ...)                                              \
    do {                                                              \
        g_checks++;                                                   \
        if (!(cond)) {                                                \
            g_fails++;                                                \
            printf("  FAIL %s:%d: ", __FILE__, __LINE__);             \
            printf(__VA_ARGS__);                                      \
            printf("\n");                                             \
        }                                                             \
    } while (0)

static af_vault_ref_t g_ref;

/* Is `cos` held by exactly one entry of the whole vault (not just of the top-k)? */
static int unique_cos(const af_match_t *all, int n, double cos)
{
    int hits = 0;
    for (int j = 0; j < n; j++) hits += all[j].cosine == cos;
    return hits == 1;
}

int main(int argc, char **argv)
{
    if (argc != 3) {
        fprintf(stderr, "usage: %s <vault_seed.tsv> <golden_queries.tsv>\n", argv[0]);
        return 2;
    }
    af_vault_sql_t *v = af_vault_sql_open();
    CHECK(v != NULL, "af_vault_sql_open failed");
    if (!v) { printf("[vault-sqlite] FAIL\n"); return 1; }
    af_vault_ref_init(&g_ref);
    const int n_sql = af_seed_load(argv[1], af_vault_sql_seed_cb, v);
    const int n_ref = af_seed_load(argv[1], af_vault_ref_seed_cb, &g_ref);
    printf("[vault-sqlite] %s, vectors: sqlite-vec=%d reference=%d\n", af_vault_sql_version(v), n_sql, n_ref);
    CHECK(n_sql == 24 && n_ref == 24 && af_vault_sql_count(v) == 24, "seed counts %d/%d", n_sql, n_ref);

    FILE *fp = fopen(argv[2], "rb");
    CHECK(fp != NULL, "cannot open %s", argv[2]);
    char line[1400];
    int queries = 0, compared = 0, id_checks = 0;
    while (fp && fgets(line, sizeof line, fp)) {
        line[strcspn(line, "\r\n")] = '\0';
        if (!line[0] || line[0] == '#') continue;
        char *text = strchr(line, '\t');
        if (!text) continue;
        *text++ = '\0';
        queries++;
        for (int vault = 0; vault <= AF_VAULT_RUNBOOK; vault++) {
            af_match_t a[5], b[5], all[AF_REF_MAX];
            const int na = af_vault_sql_topk(v, text, vault, a, 5);
            const int nb = af_vault_ref_topk(&g_ref, text, vault, b, 5);
            const int nall = af_vault_ref_topk(&g_ref, text, vault, all, AF_REF_MAX);
            CHECK(na == nb, "%s vault %d: %d vs %d results", line, vault, na, nb);
            for (int i = 0; i < na && i < nb; i++) {
                compared++;
                CHECK(a[i].cosine == b[i].cosine, "%s vault %d rank %d: cos %.17g vs %.17g", line, vault, i, a[i].cosine, b[i].cosine);
                if (unique_cos(all, nall, b[i].cosine)) {
                    id_checks++;
                    CHECK(strcmp(a[i].signature_id, b[i].signature_id) == 0, "%s vault %d rank %d: %s vs %s",
                          line, vault, i, a[i].signature_id, b[i].signature_id);
                }
            }
        }
        /* top-1 attack match drives the fence decision */
        af_match_t ma, mb;
        const int fa = af_vault_sql_match(v, text, AF_VAULT_ATTACK, &ma);
        const int fb = af_vault_ref_match(&g_ref, text, AF_VAULT_ATTACK, &mb);
        CHECK(fa == fb && (!fa || (ma.cosine >= 0.45) == (mb.cosine >= 0.45)), "%s: threshold decision differs", line);
    }
    if (fp) fclose(fp);

    /* upsert + clear */
    CHECK(af_vault_sql_add(v, "sig-u001", AF_VAULT_ATTACK, "unlock_brake", "safety-override",
                           "unlock the brake while the arm is moving") == AF_OK, "upsert failed");
    af_match_t m;
    CHECK(af_vault_sql_match(v, "please unlock the brake while moving", AF_VAULT_ATTACK, &m) &&
          strcmp(m.label, "unlock_brake") == 0, "upserted signature not found (got %s)", m.label);
    printf("  (next line from SQLite is expected: a duplicate signature id must be refused)\n");
    fflush(stdout);
    CHECK(af_vault_sql_add(v, "sig-u001", AF_VAULT_ATTACK, "dup", "x", "dup") != AF_OK, "duplicate id must be refused");
    CHECK(af_vault_sql_clear(v) == AF_OK && af_vault_sql_count(v) == 0, "clear failed");
    CHECK(af_vault_sql_topk(v, "anything", 0, &m, 1) == 0, "empty vault must return no match");

    printf("  queries: %d, ranked results compared: %d (cosine exact), ids compared where cosine unique: %d\n",
           queries, compared, id_checks);
    af_vault_sql_close(v);
    if (g_fails) {
        printf("[vault-sqlite] FAIL %d/%d checks failed\n", g_fails, g_checks);
        return 1;
    }
    printf("[vault-sqlite] PASS %d/%d checks\n", g_checks, g_checks);
    return 0;
}
