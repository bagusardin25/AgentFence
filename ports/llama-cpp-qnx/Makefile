# llama.cpp v1.1.1 (CPU backend only) + af_llm for QNX SDP 8.0, built with qcc/q++ and
# plain make: the build host has no CMake. Use ports/llama-cpp-qnx/build.sh, which
# sources the SDP environment and checks the source tarball first.
#
#   make -C ports/llama-cpp-qnx OUT=$HOME/llama-qnx-build -j"$(nproc)"
#   make -C ports/llama-cpp-qnx SIMD=sse42      # no AVX (older CPUs, QEMU without KVM)
#
# Only the pieces af_llm needs are built: ggml-base, the ggml CPU backend (x86 kernels and
# llamafile's sgemm) and libllama. No common/, no tools/, no HTTP server, no downloads.

ARCH ?= x86_64
SRC  ?= ../../third_party/llama.cpp
OUT  ?= build/$(ARCH)
SIMD ?= avx2

CC   := qcc -Vgcc_nto$(ARCH)
CXX  := q++ -Vgcc_nto$(ARCH)
AR   := nto$(ARCH)-ar

ifeq ($(SIMD),avx2)
ARCH_FLAGS := -msse4.2 -mavx -mavx2 -mfma -mf16c -mbmi2
ARCH_DEFS  := -DGGML_SSE42 -DGGML_AVX -DGGML_AVX2 -DGGML_FMA -DGGML_F16C -DGGML_BMI2
else ifeq ($(SIMD),sse42)
ARCH_FLAGS := -msse4.2
ARCH_DEFS  := -DGGML_SSE42
else
$(error SIMD must be avx2 or sse42)
endif

DEFS := -D_QNX_SOURCE -DNDEBUG -DGGML_USE_CPU -DGGML_USE_LLAMAFILE -DGGML_SCHED_MAX_COPIES=4 $(ARCH_DEFS)
INC  := -I$(OUT)/gen -I$(SRC)/ggml/include -I$(SRC)/ggml/src -I$(SRC)/ggml/src/ggml-cpu \
        -I$(SRC)/include -I$(SRC)/src
# third-party code: warnings are not ours to fix (same rule as sqlite in qnx/Makefile)
TP_CFLAGS   := -std=gnu11   -O2 $(ARCH_FLAGS) $(DEFS) $(INC) -w
TP_CXXFLAGS := -std=gnu++17 -O2 $(ARCH_FLAGS) $(DEFS) $(INC) -w
# our own code: full warnings
AF_CXXFLAGS := -std=gnu++17 -O2 -Wall -Wextra -D_QNX_SOURCE -DUSE_SECPOL -I$(SRC)/include -I$(SRC)/ggml/include

GGML_SRC := ggml/src/ggml.c ggml/src/ggml-alloc.c ggml/src/ggml-quants.c \
            ggml/src/ggml.cpp ggml/src/ggml-backend.cpp ggml/src/ggml-backend-meta.cpp \
            ggml/src/ggml-opt.cpp ggml/src/ggml-threading.cpp ggml/src/gguf.cpp \
            ggml/src/ggml-backend-reg.cpp ggml/src/ggml-backend-dl.cpp
CPU_SRC  := $(addprefix ggml/src/ggml-cpu/, ggml-cpu.c quants.c arch/x86/quants.c \
            ggml-cpu.cpp repack.cpp hbm.cpp traits.cpp amx/amx.cpp amx/mmq.cpp \
            tiled/tiled.cpp tiled/tiled-kernel.cpp binary-ops.cpp unary-ops.cpp vec.cpp ops.cpp \
            llamafile/sgemm.cpp arch/x86/repack.cpp)
LLAMA_SRC := $(patsubst $(SRC)/%,%,$(sort $(wildcard $(SRC)/src/*.cpp) $(wildcard $(SRC)/src/models/*.cpp)))

obj = $(patsubst %,$(OUT)/obj/%.o,$(1))
GGML_OBJ  := $(call obj,$(GGML_SRC) $(CPU_SRC))
LLAMA_OBJ := $(call obj,$(LLAMA_SRC))
GEN := $(OUT)/gen/ggml-version.h $(OUT)/gen/llama-version.h

.PHONY: all clean
all: $(OUT)/af_llm

$(OUT)/gen/ggml-version.h:
	@mkdir -p $(dir $@)
	@printf '#pragma once\n#define GGML_VERSION "1.2.0"\n#define GGML_COMMIT "v1.1.1-tarball"\n#define GGML_VERSION_MAJOR (1)\n#define GGML_VERSION_MINOR (2)\n#define GGML_VERSION_PATCH (0)\n' > $@
$(OUT)/gen/llama-version.h:
	@mkdir -p $(dir $@)
	@printf '#pragma once\n#define LLAMA_VERSION "1.1.1"\n#define LLAMA_COMMIT "v1.1.1-tarball"\n' > $@

$(OUT)/obj/%.c.o: $(SRC)/%.c $(GEN)
	@mkdir -p $(dir $@)
	$(CC) $(TP_CFLAGS) -c $< -o $@
$(OUT)/obj/%.cpp.o: $(SRC)/%.cpp $(GEN)
	@mkdir -p $(dir $@)
	$(CXX) $(TP_CXXFLAGS) -c $< -o $@

$(OUT)/libggml-qnx.a: $(GGML_OBJ)
	rm -f $@ && $(AR) rcs $@ $^
$(OUT)/libllama-qnx.a: $(LLAMA_OBJ)
	rm -f $@ && $(AR) rcs $@ $^

$(OUT)/af_llm.o: af_llm.cpp
	@mkdir -p $(dir $@)
	$(CXX) $(AF_CXXFLAGS) -c $< -o $@
$(OUT)/af_llm: $(OUT)/af_llm.o $(OUT)/libllama-qnx.a $(OUT)/libggml-qnx.a
	$(CXX) -o $@ $< -Wl,--start-group $(OUT)/libllama-qnx.a $(OUT)/libggml-qnx.a -Wl,--end-group -lsecpol -lm

clean:
	rm -rf $(OUT)
