# AgentFence spike — build with the QNX SDP 8.0 toolchain:
#   source ~/qnx800/qnxsdp-env.sh && make
CC      := qcc
ARCH    ?= x86_64
VARIANT := -Vgcc_nto$(ARCH)
CFLAGS  := $(VARIANT) -std=gnu11 -O2 -Wall -Wextra -D_QNX_SOURCE
OUT     := build/$(ARCH)
TP      := ../../third_party

BINS := $(OUT)/spike_resmgr $(OUT)/spike_resmgr_secpol $(OUT)/spike_client $(OUT)/spike_sporadic

.PHONY: all vec clean
all: $(BINS)

$(OUT):
	mkdir -p $@

$(OUT)/spike_resmgr: spike_resmgr.c | $(OUT)
	$(CC) $(CFLAGS) -o $@ $<

$(OUT)/spike_resmgr_secpol: spike_resmgr.c | $(OUT)
	$(CC) $(CFLAGS) -DUSE_SECPOL -o $@ $< -lsecpol

$(OUT)/spike_client: spike_client.c | $(OUT)
	$(CC) $(CFLAGS) -o $@ $<

$(OUT)/spike_sporadic: spike_sporadic.c | $(OUT)
	$(CC) $(CFLAGS) -o $@ $<

# Needs ./fetch_third_party.sh first. Portable C first; SIMD flags only after it passes.
vec: $(OUT)/sqlite_vec_smoke
$(OUT)/sqlite_vec_smoke: sqlite_vec_smoke.c | $(OUT)
	$(CC) $(CFLAGS) -DSQLITE_CORE -DSQLITE_THREADSAFE=1 \
	  -I$(TP)/sqlite -I$(TP)/sqlite-vec \
	  -o $@ $< $(TP)/sqlite-vec/sqlite-vec.c $(TP)/sqlite/sqlite3.c -lm

clean:
	rm -rf build
