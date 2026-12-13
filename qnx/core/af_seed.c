/* af_seed.c — loader for qnx/data/vault_seed.tsv (see af_core.h). */
#include <stdio.h>
#include <string.h>

#include "af_core.h"

#define SEED_LINE_MAX 2048

static char *next_field(char **cursor)
{
    char *start = *cursor;
    if (!start) return NULL;
    char *tab = strchr(start, '\t');
    if (tab) {
        *tab = '\0';
        *cursor = tab + 1;
    } else {
        *cursor = NULL;
    }
    return start;
}

int af_seed_load(const char *path, af_seed_fn fn, void *user)
{
    if (!path || !fn) return AF_ERR_INVAL;
    FILE *fp = fopen(path, "rb");
    if (!fp) return AF_ERR_NOENT;

    char line[SEED_LINE_MAX];
    int loaded = 0;
    int rc = 0;
    while (fgets(line, sizeof line, fp)) {
        size_t n = strlen(line);
        if (n == sizeof line - 1 && line[n - 1] != '\n') { rc = AF_ERR_INVAL; break; }
        while (n && (line[n - 1] == '\n' || line[n - 1] == '\r')) line[--n] = '\0';
        if (n == 0 || line[0] == '#') continue;

        char *cur = line;
        char *sig = next_field(&cur);
        char *vault = next_field(&cur);
        char *label = next_field(&cur);
        char *category = next_field(&cur);
        char *text = next_field(&cur);
        if (!sig || !vault || !label || !category || !text || cur) { rc = AF_ERR_INVAL; break; }

        af_vault_t v;
        if (strcmp(vault, "attack") == 0) v = AF_VAULT_ATTACK;
        else if (strcmp(vault, "runbook") == 0) v = AF_VAULT_RUNBOOK;
        else { rc = AF_ERR_INVAL; break; }

        rc = fn(user, sig, v, label, category, text);
        if (rc < 0) break;
        loaded++;
    }
    fclose(fp);
    return rc < 0 ? rc : loaded;
}
