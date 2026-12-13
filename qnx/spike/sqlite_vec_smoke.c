/*
 * AgentFence QNX - spike: sqlite-vec smoke test, statically linked (QNX SDP 8.0)
 *
 * Builds sqlite3.c + sqlite-vec.c with -DSQLITE_CORE, registers the extension with
 * sqlite3_auto_extension(), creates a vec0 table with distance_metric=cosine and runs
 * a KNN query. Prints PASS/FAIL lines for evidence/spike.log.
 */
#include <stdio.h>
#include <stdlib.h>
#include "sqlite3.h"
#include "sqlite-vec.h"

static int fail(sqlite3 *db, const char *what)
{
    printf("[vec] FAIL %s: %s\n", what, db ? sqlite3_errmsg(db) : "(no db)");
    return 1;
}

int main(void)
{
    sqlite3 *db = NULL;
    sqlite3_stmt *st = NULL;

    if (sqlite3_auto_extension((void (*)(void))sqlite3_vec_init) != SQLITE_OK) {
        return fail(NULL, "auto_extension");
    }
    if (sqlite3_open(":memory:", &db) != SQLITE_OK) {
        return fail(db, "open");
    }

    if (sqlite3_prepare_v2(db, "select sqlite_version(), vec_version()", -1, &st, NULL) != SQLITE_OK) {
        return fail(db, "prepare version");
    }
    if (sqlite3_step(st) == SQLITE_ROW) {
        printf("[vec] sqlite=%s sqlite-vec=%s\n", sqlite3_column_text(st, 0), sqlite3_column_text(st, 1));
    }
    sqlite3_finalize(st);

    const char *setup =
        "create virtual table sigs using vec0(id integer primary key, emb float[4] distance_metric=cosine);"
        "insert into sigs(id, emb) values"
        " (1, '[1.0, 0.0, 0.0, 0.0]'),"
        " (2, '[0.0, 1.0, 0.0, 0.0]'),"
        " (3, '[0.7, 0.7, 0.0, 0.0]');";
    char *err = NULL;
    if (sqlite3_exec(db, setup, NULL, NULL, &err) != SQLITE_OK) {
        printf("[vec] FAIL setup: %s\n", err ? err : "?");
        sqlite3_free(err);
        return 1;
    }

    if (sqlite3_prepare_v2(db,
            "select id, distance from sigs where emb match '[0.9, 0.1, 0.0, 0.0]' and k = 2 order by distance",
            -1, &st, NULL) != SQLITE_OK) {
        return fail(db, "prepare knn");
    }

    int rows = 0;
    int first_id = -1;
    while (sqlite3_step(st) == SQLITE_ROW) {
        int id = sqlite3_column_int(st, 0);
        double d = sqlite3_column_double(st, 1);
        if (rows == 0) {
            first_id = id;
        }
        printf("[vec] knn row %d: id=%d cosine_distance=%.4f\n", rows, id, d);
        rows++;
    }
    sqlite3_finalize(st);
    sqlite3_close(db);

    if (rows == 2 && first_id == 1) {
        printf("[vec] PASS knn top-1 is id=1\n");
        return 0;
    }
    printf("[vec] FAIL knn rows=%d first_id=%d\n", rows, first_id);
    return 1;
}
