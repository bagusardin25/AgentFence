# qnx/core — portable /dev/agentfence decision core.
#
# Host:      make -C qnx/core test
# Sanitized: make -C qnx/core sanitize        (gcc/clang with ASan + UBSan; Linux/macOS)
# QNX:       make -C qnx/core CC="qcc -Vgcc_ntox86_64" AR=ntox86_64-ar all
#            then run build/test_core on the target with the same three arguments.
#
# Pure C11 + libm; no QNX headers, so the same sources build on both.

CC       ?= cc
AR       ?= ar
CFLAGS   ?= -O2
LDLIBS   ?=
AF_FLAGS := -std=c11 -ffp-contract=off -Wall -Wextra -Wpedantic -Wshadow -Wformat=2 -Werror -I. -I../include
AF_LIBS  := -lm

BUILD    ?= build
SRCS     := af_embed.c af_fence.c af_seed.c af_json.c af_cmd.c
REF      := af_vault_ref.c
OBJS     := $(SRCS:%.c=$(BUILD)/%.o)
REF_OBJ  := $(REF:%.c=$(BUILD)/%.o)
EXE      :=
ifeq ($(OS),Windows_NT)
EXE      := .exe
endif
TEST_ARGS := ../data/vault_seed.tsv tests/golden_queries.tsv tests/golden_cosine.tsv tests/golden_tokens.tsv tests/golden_windows.tsv
SAN       := -g -O1 -fno-omit-frame-pointer -fsanitize=address,undefined -fno-sanitize-recover=all

.PHONY: all lib test sanitize clean golden hostsim

all: lib $(BUILD)/test_core$(EXE) $(BUILD)/af_hostsim$(EXE)

lib: $(BUILD)/libafcore.a

$(BUILD):
	mkdir -p $(BUILD)

HDRS     := af_core.h af_vault_ref.h af_json.h af_cmd.h ../include/agentfence_proto.h

$(BUILD)/%.o: %.c $(HDRS) | $(BUILD)
	$(CC) $(CFLAGS) $(AF_FLAGS) -c $< -o $@

$(BUILD)/libafcore.a: $(OBJS)
	$(AR) rcs $@ $^

$(BUILD)/test_core$(EXE): tests/test_core.c $(BUILD)/libafcore.a $(REF_OBJ)
	$(CC) $(CFLAGS) $(AF_FLAGS) $< $(REF_OBJ) $(BUILD)/libafcore.a $(AF_LIBS) $(LDLIBS) -o $@

# Host simulator for bridge development/CI (NOT QNX). See qnx/hostsim/af_hostsim.c.
hostsim: $(BUILD)/af_hostsim$(EXE)

$(BUILD)/af_hostsim$(EXE): ../hostsim/af_hostsim.c $(BUILD)/libafcore.a $(REF_OBJ) $(HDRS)
	$(CC) $(CFLAGS) $(AF_FLAGS) $< $(REF_OBJ) $(BUILD)/libafcore.a $(AF_LIBS) $(LDLIBS) -o $@

test: $(BUILD)/test_core$(EXE)
	./$(BUILD)/test_core$(EXE) $(TEST_ARGS)

sanitize:
	$(MAKE) BUILD=build-san CFLAGS="$(SAN)" LDLIBS="-fsanitize=address,undefined" test

# Regenerate the vault seed + parity goldens from the browser's TypeScript.
golden:
	cd ../.. && node --experimental-strip-types qnx/core/tests/gen_golden.mjs

clean:
	rm -rf build build-san
