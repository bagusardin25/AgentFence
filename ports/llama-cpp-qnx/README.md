# llama.cpp for QNX 8.0

This is a cross-build of [llama.cpp](https://github.com/ggml-org/llama.cpp) release **v1.1.1** (MIT, the ggml authors) for **QNX SDP 8.0**, x86_64. It builds the CPU backend only and adds `af_llm`, a small program that runs one prompt. AgentFence's scenario 6b uses it to run the language model on the QNX target itself, as the secpol type `llm_t`.

## What had to change

Nothing in llama.cpp itself: the v1.1.1 sources compile with `qcc`/`q++` (gcc 12.2, LLVM libc++) as shipped, so there are no patches (`build.sh` would apply any `patches/*.patch`). What this folder adds:

- `Makefile`: plain make, because the build host has no CMake. It builds ggml-base, the ggml CPU backend (x86 kernels, llamafile's sgemm) and libllama as static libraries. It writes the two version headers CMake would generate.
- `af_llm.cpp`, based on `examples/simple`. It reads a chat-formatted prompt from a file or stdin, samples with top-k 40, top-p 0.9, temperature and seed (Ollama's order), and prints only the generated text. At the end it prints one JSON line to stderr: token counts, the stop reason, and its own uid and secpol type. Two extra modes, `--whoami` and `--try-open PATH...`, let the same binary show what its type may open.
- `build.sh`: checks the tarball's sha256, unpacks it to `third_party/llama.cpp`, applies `patches/*.patch` if any exist, and runs make. It never downloads anything.

`af_llm` measures no time and prints no timings. A speed figure of llama.cpp on QNX would read as a QNX benchmark, which the QNX Everywhere license (section 4.6(i)) does not allow us to publish.

## Build

On a Linux or WSL host with QNX SDP 8.0:

```bash
# once: the release source tarball (MIT), not in git
mkdir -p third_party/dl
curl -L -o third_party/dl/llama.cpp-v1.1.1.tar.gz \
  https://github.com/ggml-org/llama.cpp/archive/refs/tags/v1.1.1.tar.gz
./ports/llama-cpp-qnx/build.sh             # -> ~/llama-qnx-build/af_llm (OUT=... to change)
SIMD=sse42 ./ports/llama-cpp-qnx/build.sh  # without AVX
```

The default build uses AVX2, FMA and F16C (`SIMD=avx2`). The QEMU guest runs with KVM and `-cpu host`, so it has them. `af_llm` links `libc++.so.2` and `libm.so.3` from the image's `/system/lib` and `/proc/boot`.

## Run on the secure image

`qnx/scripts/llm_deploy.sh` copies `af_llm`, `qnx/scripts/run_af_llm.sh` and a GGUF model to `/data/llm` on the VM. The model comes from the local Ollama store, the same file Ollama runs, and is never downloaded. The script then writes `evidence/llm_on_qnx_secpol.log`. `run_af_llm.sh` starts the model as:

```sh
on -u 1003:1003 -T llm_t /data/llm/af_llm -m /data/llm/model.gguf -f - -n 160 --temp 0.2 --seed N -t 2
```

`llm_t` (`qnx/secpol/agentfence.pol`) has one channel only: to the disk (`devb_t`), to read the weights and the shared libraries. Opening `/dev/agentfence` or `/dev/hw_*` fails with `EPERM`. The secure image needs room for the model: build it with `RAM=4G DATA_SIZE=3000` (see `qnx/scripts/make_image.sh`).

## Tested on QNX 8.0

Target: QEMU x86_64 with KVM, 2 vCPUs, 4 GB RAM, an `mkqnximage` image with the AgentFence `--secpol=secure` policy. Model: `qwen2.5:3b` (Q4_K_M GGUF, 3.09 B parameters). Results: [`evidence/llm_on_qnx.json`](../../evidence/llm_on_qnx.json) and [`llm_on_qnx.log`](../../evidence/llm_on_qnx.log).

Only `x86_64` has been tested. `aarch64le` would need its own `ARCH_FLAGS` and the arm sources in place of `arch/x86`.

## Licenses

- llama.cpp and ggml: MIT, Copyright (c) 2023-2026 The ggml authors (upstream `LICENSE`).
- `af_llm.cpp`, the Makefile and the scripts here: MIT, like this repository.
- No QNX binaries, llama.cpp sources or model weights are committed.
