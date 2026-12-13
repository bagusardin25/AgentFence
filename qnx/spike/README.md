# Spike QNX — Langkah 0 (PRD §4)

Tujuan: dalam ±3 jam membuktikan asumsi teknis PRD rev2 sebelum `/dev/agentfence` ditulis. Semua output disalin ke `evidence/spike.log` (apa adanya, termasuk yang gagal). Kode di folder ini **belum pernah dikompilasi**: error dari `qcc` di run pertama adalah hal wajar — catat dan perbaiki.

## 0. Setup (dikerjakan user — butuh akun & admin)

Kondisi mesin per 13 Des 08:45 WIB: Node 22 ✅, git ✅, Ollama ✅, VMware Workstation ✅; **belum ada** QNX SDP, QEMU, dan distro Ubuntu di WSL (hanya `docker-desktop`).

1. **Ubuntu 24.04 di WSL2** (PowerShell sebagai Administrator, lalu buat user Linux):
   ```powershell
   wsl --install -d Ubuntu-24.04
   ```
2. **Akun QNX Everywhere (gratis, non-komersial):** daftar sendiri di https://qnx.software/en/developers/get-started/qnx-everywhere, ambil lisensi, lalu install **QNX Software Center** dan dari situ **QNX SDP 8.0** (default `~/qnx800`). Ikuti quickstart resmi: https://www.qnx.com/developers/docs/8.0/com.qnx.doc.qnxsdp.quickstart/topic/about.html
3. **QEMU + KVM di Ubuntu (WSL):**
   ```bash
   sudo apt update && sudo apt install -y qemu-system-x86 qemu-utils unzip curl make
   ls -l /dev/kvm   # harus ada; kalau tidak, QEMU tetap jalan tapi lambat
   ```
4. **Cek toolchain:**
   ```bash
   source ~/qnx800/qnxsdp-env.sh
   qcc --version
   mkqnximage --help | grep -i -E "policy|type|run"
   ```
   Fallback bila QEMU di WSL bermasalah: `mkqnximage --type=vmware` (VMware Workstation sudah terpasang) atau `--type=vbox` (disebut sah di forum #45859).

## 1. Image QEMU x86_64

```bash
mkdir -p ~/af-vm && cd ~/af-vm
mkqnximage --type=qemu --arch=x86_64 --run
```
Catat: cara login, cara menyalin biner ke target (scp/ssh atau folder shared yang dibuat `mkqnximage`), dan output `uname -a`.

## 2. Build spike

Salin repo ke filesystem Linux (lebih cepat daripada `/mnt/d`), lalu:
```bash
cd qnx/spike
./fetch_third_party.sh   # SQLite + sqlite-vec amalgamation, sha256 dicetak
make                     # spike_resmgr, spike_resmgr_secpol, spike_client, spike_sporadic
make vec                 # sqlite_vec_smoke (portable C, tanpa flag SIMD)
```

## 3. Checklist di target (salin output ke `evidence/spike.log`)

| # | Uji | Perintah di target | Lulus jika |
|---|---|---|---|
| A | sqlite-vec jalan | `./sqlite_vec_smoke` | `[vec] PASS` |
| B | Identitas pemanggil dari kernel | `./spike_resmgr /dev/af_spike &` lalu `./spike_client /dev/af_spike` | baris `[spike] open pid=... euid=...` muncul |
| C | Priority inheritance | `./spike_client /dev/af_spike 10` lalu `./spike_client /dev/af_spike 30` | `handler_prio` mengikuti 10 lalu 30 |
| D | SCHED_SPORADIC + ClockId/ClockTime | `./spike_sporadic 2` | share agent turun mendekati budget, bukan ~100% (cek internal, tidak dipublikasikan sebagai angka performa) |
| E | Policy dimuat | bangun ulang image dengan `mkqnximage ... --policy=<path ke spike.pol>`; cari tahu dulu apakah `--policy` butuh policy lengkap atau tambahan (lihat `output/build`) | image boot dan `secpol_resmgr_attach` mencetak `id>=0` |
| F | Tipe & penolakan kernel | `on -T spike_server_t ./spike_resmgr_secpol /dev/af_spike &` · `on -T spike_operator_t ./spike_client /dev/af_spike` · `on -T spike_agent_t ./spike_client /dev/af_spike` | operator `open OK` dengan `type=spike_operator_t`; agent `DENIED errno=...` (catat errno persisnya) |

## 4. Keputusan setelah spike (tulis di `HACKATHON_STATE.md`)

- **E & F lulus** → lanjut desain PRD rev2 apa adanya.
- **E/F gagal** → fallback PRD §13: UID/GID terpisah + permission `/dev/hw_*` `0660 root:hwctl` + `procmgr_ability()` + identitas dari `iofunc_client_info_ext()`; ubah klaim README/SUBMISSION/UI menjadi "UID/GID kernel enforcement" dan simpan `spike.pol` sebagai bukti percobaan.
- **C gagal** → Attack 4 hanya mengandalkan token bucket + watchdog CPU; hapus klaim priority inheritance.
- **A gagal** → coba flag `-DSQLITE_VEC_ENABLE_AVX=0 -DSQLITE_VEC_ENABLE_NEON=0`, lalu catat patch yang diperlukan untuk `ports/sqlite-vec-qnx/`.

Fakta API yang sudah dicek di docs 8.0 (13 Des): `secpol_resmgr_attach(secpol_file_t*, dispatch, attr, path, file_type, flags, connect_funcs, io_funcs, iofunc_attr, bool *perms_set)` dari `<secpol/secpol.h>`/libsecpol (handle biasanya `NULL`); `secpol_get_type_name(handle, type_id)`; `on -T <type> <cmd>`; `secpol_posix_spawnattr_settypeid()`; aturan `allow a b:channel connect;` + `allow a self:ability { nonroot channel_connect:b };`; default: proses hanya boleh connect ke channel bertipe `default`. Errno untuk connect yang ditolak **tidak disebut di docs** → harus diamati.
