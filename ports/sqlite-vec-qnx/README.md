# sqlite-vec for QNX 8.0

This is a port of [sqlite-vec](https://github.com/asg017/sqlite-vec) v0.1.6 by Alex Garcia (MIT / Apache-2.0) to **QNX SDP 8.0**. It is built with `qcc` as portable C, links statically with the SQLite 3.50.4 amalgamation (public domain), and is used by AgentFence's `/dev/agentfence/vecdb` resource manager.

At the time of writing, `github.com/qnx-ports` had no embedded vector search library.

## What had to change

sqlite-vec 0.1.6 does not compile on QNX 8.0 as shipped. On every non-Windows platform it does this:

```c
typedef u_int8_t uint8_t;   // BSD names, not declared by QNX 8.0 headers
```

With `qcc` this fails with `unknown type name 'u_int8_t'` and `conflicting types for 'uint8_t'`. QNX's `<stdint.h>` already provides `uint8_t`, `uint16_t` and `uint64_t`, so [patches/0001-qnx-skip-bsd-u_int-typedefs.patch](patches/0001-qnx-skip-bsd-u_int-typedefs.patch) skips those typedefs when `__QNXNTO__` is defined. That is the only source change.

## Build

On a Linux or WSL host with QNX SDP 8.0:

```bash
source ~/qnx800/qnxsdp-env.sh
./qnx/spike/fetch_third_party.sh        # downloads both amalgamations, prints their sha256
./ports/sqlite-vec-qnx/apply.sh         # idempotent
qcc -Vgcc_ntox86_64 -O2 -DSQLITE_CORE -Ithird_party/sqlite -c third_party/sqlite-vec/sqlite-vec.c
qcc -Vgcc_ntox86_64 -O2 -DSQLITE_THREADSAFE=0 -DSQLITE_OMIT_LOAD_EXTENSION -c third_party/sqlite/sqlite3.c
```

Link both objects into your program and register the extension with `sqlite3_vec_init(db, NULL, NULL)`. For a complete user, see `qnx/resmgr/af_vault_sqlite.c` and the `agentfence` target in `qnx/Makefile`.

## Tested on QNX 8.0

Target: QEMU x86_64 with KVM, an `mkqnximage` image running the AgentFence `--secpol=secure` policy. The output is in [`evidence/sqlite_vec_test.log`](../../evidence/sqlite_vec_test.log):

- `sqlite_vec_smoke` (spike A): creates a `vec0` table, inserts vectors, and runs a kNN query.
- `test_vault_sqlite`: for all 34 golden queries in every vault, sqlite-vec's kNN matches a brute-force reference.

Every candidate sqlite-vec returns is then re-scored with the same double-precision cosine as the reference, so the comparison is exact.

Only `x86_64` has been tested. `aarch64le` (`qcc -Vgcc_ntoaarch64le`) is untested, and no SIMD flags are enabled.

## Licenses

- sqlite-vec: MIT or Apache-2.0, at your option (upstream `LICENSE-MIT`, `LICENSE-APACHE`). The patch in this folder is released under the same terms.
- SQLite: public domain.
- This repository is MIT. No QNX binaries are redistributed here.
