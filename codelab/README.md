# Codelab: Guard a Device with a Resource Manager and a Security Policy on QNX 8.0

A standalone QNX 8.0 codelab (about 45 minutes, intermediate) in the
[claat](https://github.com/qnx/tools/tree/main/claat) format used by
https://qnx.github.io/codelabs/. The reader writes `/dev/guard`, a small resource manager
that checks every message and names each caller's security type, records a policy with
`secpolgenerate` on a `--secpol=develop` image, writes their own `channel connect` rules,
and boots a `--secpol=secure` image where the kernel refuses an untrusted client with
`EPERM`, even as root.

It is derived from AgentFence's own QNX code (`qnx/resmgr/agentfence.c`,
`qnx/resmgr/hw_devices.c`, `qnx/secpol/`), but the sample is small and self-contained.

| Path | What |
|---|---|
| `markdown/secure-resource-manager-secpol/secure-resource-manager-secpol.md` | The codelab source (claat markdown, QNX metadata header) |
| `docs/secure-resource-manager-secpol/` | The exported static page (`index.html`, `codelab.json`) |
| `docs/js/` | Page assets the export loads from `../js/`, copied from qnx/codelabs (third-party licenses, see `docs/js/README.md`) |
| `sample/` | Every file the reader creates: `guard.h`, `guard.c`, `guardctl.c`, `Makefile`, `guard.pol`, `make_secure_policy.py`, `vm.sh`, plus `run_codelab.sh`, which runs every step in one go |
| `verify/` | The last end-to-end run on the QNX 8.0 target: `run_codelab.log`, and the policy it recorded and built |
| `check_listings.py` | Checks that the file listings in the markdown match `sample/` byte for byte (`--fix` rewrites them) |

## Verified on the target

Every command and output in the codelab comes from `verify/run_codelab.log`: a run of
`sample/run_codelab.sh` from an empty `~/guard-lab` and `~/guard-vm` on 14 Dec 2026 (WIB),
QNX SDP 8.0 (`qcc` gcc 12.2.0, `-Vgcc_ntox86_64`) in WSL2 Ubuntu 24.04, target
`QNX noname 8.0.0 2026/10/30-09:10:05EDT x86pc x86_64` under QEMU with KVM. The page shows
the home folder as `/home/you`. The interactive login path (`./vm.sh ssh`, then typing the
commands) was checked separately with the viewer and intruder clients: same output. Pids, times and type ids
differ from run to run.

To run it again on the Linux host (a minute or two with KVM):

```bash
source ~/qnx800/qnxsdp-env.sh
cp -r codelab/sample ~/guard-lab && cd ~/guard-lab
./run_codelab.sh 2>&1 | tee run_codelab.log
```

It builds and boots its own image in `~/guard-vm` and forwards ssh to `127.0.0.1:2240`
(`GUARD_VM`, `GUARD_PORT` change them). It never touches another image folder.

## Re-export the page

The page is exported with the QNX fork of claat
([qnx/tools](https://github.com/qnx/tools), `claat/`, built with `go install`):

```bash
python3 codelab/check_listings.py
cd codelab && claat export -f html -o docs ./markdown/secure-resource-manager-secpol/secure-resource-manager-secpol.md
```

## Hosting

Nothing is published yet. Three ways to put it online, none exclusive:

1. **Vercel, next to the Studio** (fastest, no new service). Copy `codelab/docs/*` to
   `web/public/codelab/`, so that the page and its `../js/` assets keep their relative
   paths. After the next deploy the URL is
   **https://agentfence-qnx.vercel.app/codelab/secure-resource-manager-secpol/index.html**
   (check that the directory URL without `index.html` also resolves before linking it).
2. **GitHub Pages from this repository.** Pages serves only the repository root or
   `/docs`, and `/docs` is taken, so publish a `gh-pages` branch whose root is the
   content of `codelab/docs/` and enable Pages for that branch:
   **https://bagusardin25.github.io/AgentFence/secure-resource-manager-secpol/**.
3. **A pull request to [qnx/codelabs](https://github.com/qnx/codelabs)**, which the
   hackathon rules also accept (Devpost discussion #45882). Copy
   `markdown/secure-resource-manager-secpol/` and `docs/secure-resource-manager-secpol/`
   into the same paths there (its `docs/js/` already exists), set `feedback_link` to
   `https://github.com/qnx/codelabs/issues`, run `node generate-codelabs.js` and
   `node --test 'test/*.test.js'`, and open the PR. `categories: Security` is a new topic;
   their readme says a new label becomes a new filter. After a merge the URL would be
   https://qnx.github.io/codelabs/secure-resource-manager-secpol/#0, but the merge date
   is up to QNX.

The codelab links to `https://github.com/bagusardin25/AgentFence/tree/main/codelab/sample`,
so that folder must be on `main` before the page goes live.
