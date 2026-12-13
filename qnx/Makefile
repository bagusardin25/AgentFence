# AgentFence for QNX 8.0 — build every target binary with the QNX toolchain.
#
#   source ~/qnx800/qnxsdp-env.sh
#   ./qnx/spike/fetch_third_party.sh          # SQLite + sqlite-vec amalgamation (once)
#   make -C qnx                                # secpol build, sqlite-vec vault
#   make -C qnx SECPOL=0                       # uid fallback build (PRD §13)
#   make -C qnx VAULT=ref                      # no sqlite-vec: brute-force reference vault (labelled)
#   make -C qnx bundle                         # build/bundle/ to copy to the target
#
# Not yet compiled at the time of writing (no qcc on the dev machine): the first
# build is part of the spike; record its output in evidence/qcc_build.log.

ARCH    ?= x86_64
CC      := qcc -Vgcc_nto$(ARCH)
AR      := nto$(ARCH)-ar
SECPOL  ?= 1
VAULT   ?= sqlite
OUT     := build/$(ARCH)
TP      := ../third_party

WARN    := -Wall -Wextra
# -ffp-contract=off: never fuse multiply-add (gnu11 would allow it), so lexical_v1 stays
# bit-identical to the browser's JavaScript on any -march (BUGS.md #3).
CFLAGS  := -std=gnu11 -O2 -ffp-contract=off $(WARN) -D_QNX_SOURCE -Iinclude -Icore -Iclient -Iresmgr
CORE    := core/af_embed.c core/af_fence.c core/af_seed.c core/af_json.c core/af_cmd.c

ifeq ($(SECPOL),1)
SECPOL_CFLAGS := -DUSE_SECPOL
SECPOL_LIBS   := -lsecpol
endif

ifeq ($(VAULT),ref)
VAULT_SRC    := core/af_vault_ref.c
VAULT_CFLAGS := -DUSE_REF_VAULT
VAULT_OBJS   :=
else
VAULT_SRC    := resmgr/af_vault_sqlite.c
VAULT_CFLAGS := -I$(TP)/sqlite -I$(TP)/sqlite-vec
VAULT_OBJS   := $(OUT)/sqlite3.o $(OUT)/sqlite-vec.o
endif

BINS := $(OUT)/hw_devices $(OUT)/agentfence $(OUT)/agent_shim $(OUT)/af_consoled $(OUT)/test_core \
        $(OUT)/af_probe $(OUT)/af_prio_probe
ifneq ($(VAULT),ref)
BINS += $(OUT)/test_vault_sqlite
endif

.PHONY: all bundle clean host-vault-test
all: $(BINS)

$(OUT):
	mkdir -p $@

# third-party, portable C (no SIMD flags until sqlite_vec_smoke passes)
$(OUT)/sqlite3.o: $(TP)/sqlite/sqlite3.c | $(OUT)
	$(CC) -O2 -D_QNX_SOURCE -DSQLITE_THREADSAFE=0 -DSQLITE_OMIT_LOAD_EXTENSION -w -c $< -o $@
$(OUT)/sqlite-vec.o: $(TP)/sqlite-vec/sqlite-vec.c | $(OUT)
	$(CC) -O2 -D_QNX_SOURCE -DSQLITE_CORE -I$(TP)/sqlite -w -c $< -o $@

$(OUT)/hw_devices: resmgr/hw_devices.c include/agentfence_proto.h | $(OUT)
	$(CC) $(CFLAGS) $(SECPOL_CFLAGS) -o $@ $< $(SECPOL_LIBS) -lslog2 -lm

$(OUT)/agentfence: resmgr/agentfence.c $(VAULT_SRC) $(CORE) $(VAULT_OBJS) | $(OUT)
	$(CC) $(CFLAGS) $(SECPOL_CFLAGS) $(VAULT_CFLAGS) -DSQLITE_CORE -o $@ resmgr/agentfence.c $(VAULT_SRC) $(CORE) $(VAULT_OBJS) $(SECPOL_LIBS) -lslog2 -lm

$(OUT)/agent_shim: agent/agent_shim.c client/af_client.c $(CORE) | $(OUT)
	$(CC) $(CFLAGS) -o $@ agent/agent_shim.c client/af_client.c $(CORE) -lm

$(OUT)/af_consoled: console/af_consoled.c client/af_client.c $(CORE) | $(OUT)
	$(CC) $(CFLAGS) -o $@ console/af_consoled.c client/af_client.c $(CORE) -lm

# the portable core's unit tests, run on the target (evidence/core_test_qnx.log)
$(OUT)/test_core: core/tests/test_core.c core/af_vault_ref.c $(CORE) | $(OUT)
	$(CC) $(CFLAGS) -o $@ core/tests/test_core.c core/af_vault_ref.c $(CORE) -lm

# attack probes, run on the target by qnx/scripts/attack_probes.sh (evidence/attack_probes.log)
$(OUT)/af_probe: tests/af_probe.c include/agentfence_proto.h | $(OUT)
	$(CC) $(CFLAGS) -o $@ tests/af_probe.c -lm
$(OUT)/af_prio_probe: tests/af_prio_probe.c | $(OUT)
	$(CC) $(CFLAGS) -o $@ tests/af_prio_probe.c

# sqlite-vec vault vs reference vault, on the target (evidence/sqlite_vec_test.log)
$(OUT)/test_vault_sqlite: resmgr/tests/test_vault_sqlite.c resmgr/af_vault_sqlite.c core/af_vault_ref.c $(CORE) $(VAULT_OBJS) | $(OUT)
	$(CC) $(CFLAGS) $(VAULT_CFLAGS) -DSQLITE_CORE -o $@ resmgr/tests/test_vault_sqlite.c resmgr/af_vault_sqlite.c core/af_vault_ref.c $(CORE) $(VAULT_OBJS) -lm

# Same test on the build host (Linux gcc): make -C qnx host-vault-test
HOST_CC ?= gcc
HOST_OUT := build/host
host-vault-test:
	mkdir -p $(HOST_OUT)
	$(HOST_CC) -O2 -DSQLITE_THREADSAFE=0 -DSQLITE_OMIT_LOAD_EXTENSION -w -c $(TP)/sqlite/sqlite3.c -o $(HOST_OUT)/sqlite3.o
	$(HOST_CC) -O2 -DSQLITE_CORE -I$(TP)/sqlite -w -c $(TP)/sqlite-vec/sqlite-vec.c -o $(HOST_OUT)/sqlite-vec.o
	$(HOST_CC) -std=gnu11 -O2 -ffp-contract=off -Wall -Wextra -Iinclude -Icore -Iresmgr -I$(TP)/sqlite -I$(TP)/sqlite-vec -DSQLITE_CORE \
	  -o $(HOST_OUT)/test_vault_sqlite resmgr/tests/test_vault_sqlite.c resmgr/af_vault_sqlite.c core/af_vault_ref.c $(CORE) \
	  $(HOST_OUT)/sqlite3.o $(HOST_OUT)/sqlite-vec.o -lm -lpthread -ldl
	./$(HOST_OUT)/test_vault_sqlite data/vault_seed.tsv core/tests/golden_queries.tsv

bundle: all
	rm -rf build/bundle && mkdir -p build/bundle
	cp $(BINS) build/bundle/
	cp data/vault_seed.tsv data/vault_train.tsv core/tests/golden_queries.tsv core/tests/golden_cosine.tsv core/tests/golden_tokens.tsv core/tests/golden_windows.tsv build/bundle/
	cp scripts/start_agentfence.sh build/bundle/
	@echo "bundle ready: qnx/build/bundle (copy with qnx/scripts/deploy.sh <vm-ip>)"

clean:
	rm -rf build
