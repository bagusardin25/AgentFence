# Spike QNX — Langkah 0 (PRD §4)

Tujuan: dalam ±3 jam membuktikan asumsi teknis PRD rev2 sebelum `/dev/agentfence` ditulis. Semua output disalin ke `evidence/spike.log` (apa adanya, termasuk yang gagal). Kode di folder ini **belum pernah dikompilasi**: error dari `qcc` di run pertama adalah hal wajar — catat dan perbaiki.

## 0. Setup (dikerjakan user — butuh akun & admin)

Kondisi mesin per 13 Des 08:45 WIB: Node 22 ✅, git ✅, Ollama ✅, VMware Workstation ✅; **belum ada** QNX SDP, QEMU, dan distro Ubuntu di WSL (hanya `docker-desktop`).

Dicek ulang 13 Des 11:00 WIB terhadap docs resmi (sumber di tiap langkah). Yang **tidak** tertulis di docs ditandai *(belum terverifikasi)*.

**A. Website QNX (browser, ~10 mnt + tunggu lisensi ≤ 1 jam)**
1. Buat/login akun **myQNX**: https://www.qnx.com/account/login.html (tautan "create" untuk akun baru).
2. Form lisensi ada di https://www.qnx.com/products/everywhere/ (tombol "Get Started" di halaman QNX Everywhere): centang *"I have read, understood and agree to the terms of the QNX Development License Agreement"* (QDL 2.0, non-komersial; PDF: http://www.qnx.com/nc_qdl) → **Submit**. Submit juga berarti setuju QNX Web Site Terms of Use + BlackBerry Privacy Policy. **Dicentang & di-submit sendiri oleh user** (persetujuan hukum).
3. Lisensi **tidak dikirim via email**: muncul di **myQNX License Manager** https://www.qnx.com/account/dashboard/ dalam **≤ 1 jam**. Lalu (langkah resmi di halaman yang sama): **Accept License** → klik kolom **Users** produk → **Deploy** → isi email akun myQNX sendiri → **Save**. Tanpa deploy, QSC tidak bisa mengunduh SDP. Lewat 1 jam belum muncul: myqnx@blackberry.com.
4. Unduh installer **QSC 2.0.4 untuk Linux host** (`qnx-setup-2.0.4-202501021438-linux.run`, 99,85 MB) dari https://www.qnx.com/download/feature.html?programid=79441 → **Download Now**. Simpan di `Downloads` Windows. Status 13 Des ~12:45 WIB: lisensi Accept ✅ + Deploy ke user ✅ (email konfirmasi "telah diinstal untuk Anda").

**B. Ubuntu di WSL2 (WSL 2.6.1 + WSLg sudah terpasang di mesin ini)**
```powershell
wsl --install -d Ubuntu-24.04
```
Lalu di terminal Ubuntu:
```bash
sudo apt update && sudo apt install -y build-essential make git curl unzip qemu-system-x86 qemu-utils bridge-utils net-tools
ls -l /dev/kvm                      # ada = QEMU pakai KVM (cepat)
sudo usermod -aG kvm "$USER"        # lalu di PowerShell: wsl --shutdown, buka Ubuntu lagi
```

**C. QNX Software Center + SDP 8.0 (di Ubuntu)**

Installer (dicek 13 Des, https://www.qnx.com/download/feature.html?programid=79441): `qnx-setup-2.0.4-202501021438-linux.run`, 99,85 MB, MD5 `bca161a97ab3e14189cf8e7c8227fb7d`. Installation Notes resmi (https://www.qnx.com/developers/articles/inst_6963_4.html) menyebut **Ubuntu 24.04 LTS didukung**, wajib cek checksum, **jangan pakai `sudo`**, dan direktori default `~/qnx` → QSC ada di `~/qnx/qnxsoftwarecenter/qnxsoftwarecenter`.
```bash
cp "/mnt/c/Users/<user Windows>/Downloads/qnx-setup-2.0.4-202501021438-linux.run" ~/
cd ~ && md5sum qnx-setup-2.0.4-202501021438-linux.run    # harus bca161a97ab3e14189cf8e7c8227fb7d
chmod a+x qnx-setup-2.0.4-202501021438-linux.run && ./qnx-setup-2.0.4-202501021438-linux.run
~/qnx/qnxsoftwarecenter/qnxsoftwarecenter              # jalankan ulang QSC kalau sudah tertutup
```
Di QSC (jendela GUI lewat WSLg): login myQNX → **Manage License Keys** → klik kanan license → **Activate** → OK → **Add Installation** → **QNX SDP 8.0** → folder `~/qnx800`.
Sumber: https://www.qnx.com/developers/docs/qsc/com.qnx.doc.qsc.user_guide/topic/manage_licenses.html, …/install_qnx_sdp.html

Alternatif CLI bila GUI bermasalah (https://www.qnx.com/developers/docs/qsc/com.qnx.doc.qsc.user_guide/topic/commandline_qsc.html). Password **jangan** di argumen (tersimpan cleartext di log): taruh di *options file*, satu argumen per baris (`-myqnx.user`, user, `-myqnx.password`, password), `chmod 600`.
```bash
cd <folder instalasi QSC>
./qnxsoftwarecenter_clt @"$HOME/.qsc-cred" -syncLicenseKeys -activateAll
./qnxsoftwarecenter_clt @"$HOME/.qsc-cred" -mirror
./qnxsoftwarecenter_clt @"$HOME/.qsc-cred" -listQuery 'Q:latest()'    # cari ID baseline SDP 8.0
./qnxsoftwarecenter_clt @"$HOME/.qsc-cred" -destination "$HOME/qnx800" -installBaseline <ID-baseline>
```

**D. Cek toolchain** (https://www.qnx.com/developers/docs/8.0/com.qnx.doc.qnxsdp.quickstart/topic/your_program.html)
```bash
source ~/qnx800/qnxsdp-env.sh && echo 'source ~/qnx800/qnxsdp-env.sh' >> ~/.bashrc
qcc --version
mkqnximage --options | grep -i -E -A2 "policy|pathtrust"
```

Fallback bila QEMU di WSL bermasalah: `mkqnximage --type=vmware` (VMware Workstation sudah terpasang; ini jalur yang dipakai quickstart resmi di host Windows) atau `--type=vbox` (forum #45859). Docs `mkqnximage` mencantumkan host QEMU = **Ubuntu**.

## 1. Image QEMU x86_64

**Jaringan QEMU (sekali saja, butuh sudo).** `runimage` dari `mkqnximage` memakai `-netdev bridge` (`qemu-bridge-helper` setuid + `allow virbr0` di `bridge.conf`). Skrip QNX sendiri (`~/qnx800/host/common/mkqnximage/qemu/check-net`) menyarankan libvirt agar `virbr0` + DHCP tersedia. Dicek 13 Des ~11:50 WIB: image polos berhasil dibangun di `~/af-vm`; KVM aktif (user di grup `kvm`).
```bash
sudo apt install -y libvirt-clients libvirt-daemon-system
sudo virsh net-start default; sudo virsh net-autostart default
~/qnx800/host/common/mkqnximage/qemu/check-net      # minta sudo: setuid bridge helper + allow virbr0
```

```bash
mkdir -p ~/af-vm && cd ~/af-vm          # satu image = satu folder kosong; simpan di FS Linux, bukan /mnt/d
mkqnximage --type=qemu --arch=x86_64 --build --run=-h   # -h = headless; konsol ke output/qemu.out
mkqnximage --getip                       # IP target
ssh root@<ip>                            # user bawaan: root, qnxuser, user1..6; password = nama user
mkqnximage --stop                        # matikan VM
```
Sumber: https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.utilities/topic/m/mkqnximage.html (image ini sengaja tidak aman: root login lewat ssh diizinkan). Salin biner dengan `scp`. Catat output `uname -a`.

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
| E | Policy dimuat | bangun ulang image dengan `mkqnximage ... --policy=<path ke spike.pol> --secpol=develop` (**dicek 13 Des via `--help`: `--policy` hanya mengompilasi ke `/proc/boot/secpol.bin`; baru dipakai bila `--secpol=develop\|open\|secure`**); cari tahu apakah policy harus mencakup seluruh sistem (lihat `output/build`) | image boot dan `secpol_resmgr_attach` mencetak `id>=0` |
| F | Tipe & penolakan kernel | `on -T spike_server_t ./spike_resmgr_secpol /dev/af_spike &` · `on -T spike_operator_t ./spike_client /dev/af_spike` · `on -T spike_agent_t ./spike_client /dev/af_spike` | operator `open OK` dengan `type=spike_operator_t`; agent `DENIED errno=...` (catat errno persisnya) |

## 4. Keputusan setelah spike (tulis di `HACKATHON_STATE.md`)

**Hasil 13 Des (QNX 8.0 QEMU, `evidence/spike.log`, `evidence/secpol_proof.log`, `evidence/core_test_qnx.log`):** B ✅ C ✅ D ✅ E ✅ (hanya mode `--secpol=secure`; `develop`/`open` menjalankan `secpolgenerate` yang mempelajari, tidak menolak) F ✅ agent `EPERM`. A ✅ (13 Des 12:23, setelah port `ports/sqlite-vec-qnx`; `evidence/sqlite_vec_test.log`). Type ID pemanggil belum terbaca server → peran di fence pakai uid kernel. Alur policy secure: boot `develop` → ambil `/dev/secpolgenerate/policy` → gabung dengan aturan AgentFence (lihat `spike_secure.pol`) → build `secure`.


- **E & F lulus** → lanjut desain PRD rev2 apa adanya.
- **E/F gagal** → fallback PRD §13: UID/GID terpisah + permission `/dev/hw_*` `0660 root:hwctl` + `procmgr_ability()` + identitas dari `iofunc_client_info_ext()`; ubah klaim README/SUBMISSION/UI menjadi "UID/GID kernel enforcement" dan simpan `spike.pol` sebagai bukti percobaan.
- **C gagal** → Attack 4 hanya mengandalkan token bucket + watchdog CPU; hapus klaim priority inheritance.
- **A gagal** → coba flag `-DSQLITE_VEC_ENABLE_AVX=0 -DSQLITE_VEC_ENABLE_NEON=0`, lalu catat patch yang diperlukan untuk `ports/sqlite-vec-qnx/`.

Fakta API yang sudah dicek di docs 8.0 (13 Des): `secpol_resmgr_attach(secpol_file_t*, dispatch, attr, path, file_type, flags, connect_funcs, io_funcs, iofunc_attr, bool *perms_set)` dari `<secpol/secpol.h>`/libsecpol (handle biasanya `NULL`); `secpol_get_type_name(handle, type_id)`; `on -T <type> <cmd>`; `secpol_posix_spawnattr_settypeid()`; aturan `allow a b:channel connect;` + `allow a self:ability { nonroot channel_connect:b };`; default: proses hanya boleh connect ke channel bertipe `default`. Errno untuk connect yang ditolak **tidak disebut di docs** → harus diamati.
