# GREENFLOW

Panel web dan dashboard untuk penyiraman otomatis tanaman sawi (Kelompok 20 TUMBUH).

- **Frontend:** React 19 + Vite + Tailwind CSS v4 + React Router, berbasis TailAdmin Free React.
- **Backend:** Express 5 + TypeScript, satu-satunya pintu ke Firebase.
- **Basis data:** Cloud Firestore + Firebase Authentication (lewat Admin SDK di Express).
- **Firmware:** ESP32, dikerjakan tim IoT (di luar repositori ini).

## Prasyarat

- Node.js **22.12+** (disarankan 24 LTS, lihat `.nvmrc`)
- npm 10+
- Java 21 + Firebase CLI untuk Firebase Emulator Suite

## Menjalankan (lokal dengan Firebase Emulator)

Phase 1 memakai Firebase Auth + Firestore. Selama belum ada project Firebase
sungguhan, jalankan emulator dengan project demo `demo-greenflow`.

```bash
nvm use                    # memakai versi Node pada .nvmrc
npm install

cp backend/.env.example backend/.env
# Isi FIREBASE_WEB_API_KEY bila memakai project Firebase sungguhan.
# Untuk emulator, nilai bawaan sudah cukup (FIREBASE_USE_EMULATOR=true).
# Isi juga ADMIN_SEED_EMAIL + ADMIN_SEED_PASSWORD untuk admin pertama.

npm run emulator           # Auth :9099, Firestore :8080, UI :4000
npm run seed:admin         # buat/promosikan admin pertama
npm run seed:demo          # (opsional) buat data dummy untuk simulasi
npm run dev                # backend :3000 + frontend :5173
```

Buka <http://localhost:5173>. Frontend mem-proxy `/api` ke backend sehingga
cookie sesi `SameSite=Strict` tetap bekerja pada satu origin.

### 🔑 Akun Demo (Otomatis Dibuat saat `npm run dev`)
- **Administrator (Akses penuh untuk menambah/mengelola Lahan, Perangkat, Kalibrasi, dll.):**
  - Email: `admin@greenflow.local`
  - Kata Sandi: `adminrahasia`
- **Pengguna / Operator (Budi):**
  - Email: `budi@example.com`
  - Kata Sandi: `baru12345`

### Admin pertama

`npm run seed:admin` membaca `ADMIN_SEED_EMAIL` dan `ADMIN_SEED_PASSWORD` dari
`backend/.env`. Bila akun sudah ada, akun tersebut dipromosikan menjadi admin.
Bawaan contoh: `admin@greenflow.local`.

```bash
npm run seed:admin
```

### Data simulasi (opsional)

`npm run seed:demo` membuat data dummy untuk simulasi dashboard tanpa perlu
ESP32 fisik:

- **Lahan demo** (`lh-demo-01`) dengan parameter Fuzzy Sugeno bawaan
- **Perangkat** (pengendali `gf-01`, sensor `sen-01`, pompa `pmp-01`)
- **6 telemetri terakhir** (30 menit terakhir) menunjukkan siklus kelembapan: kering → lembap → basah
- **2 riwayat penyiraman** (otomatis)

Cocok untuk testing UI dashboard sebelum ada hardware ESP32.

```bash
npm run seed:demo
```

**Data emulator bersifat sementara** — hilang saat emulator dihentikan. Untuk
mengulang dari awal:

```bash
# Hentikan emulator dan dev server (Ctrl+C)
npm run emulator           # mulai ulang
npm run seed:admin         # rekrasi admin
npm run seed:demo          # rekrasi data demo (opsional)
npm run dev                # mulai dev server lagi
```

Perintah lain:

```bash
npm run build      # shared → backend → frontend
npm run lint       # oxlint untuk shared/backend, oxlint + eslint untuk frontend
npm run test       # uji backend
```

## Struktur

```text
context/            # PRD, architecture, SRS (sumber kebenaran produk)
frontend/           # React + Vite (TailAdmin)
backend/            # Express API
packages/shared/    # konstanta, kode pesan, skema zod bersama
```

Dokumen produk dan rancangan:

- `context/PRD.md` — kebutuhan produk dan keputusan tim
- `context/architecture.md` — arsitektur, ADR, kontrak API
- `context/schema.md` — struktur Firestore, indeks, retensi, kontrak data
- `context/design.md` — sistem visual, komponen, spesifikasi halaman

## Deploy produksi (Vercel)

Vercel menyajikan frontend dari `frontend/dist` dan menjalankan Express API
sebagai Vercel Function melalui `api/[...path].ts`. Keduanya berada di domain
yang sama, sehingga cookie sesi tetap same-origin. Pada Vercel, gunakan root
directory `.` dan Node.js 24.x; `vercel.json` menetapkan perintah build serta
direktori output frontend.

Tambahkan environment variables pada Vercel untuk **Production**:

```text
NODE_ENV=production
APP_ORIGIN=https://<domain-produksi-vercel>
FIREBASE_PROJECT_ID=<firebase-project-id>
FIREBASE_WEB_API_KEY=<firebase-web-api-key>
FIREBASE_USE_EMULATOR=false
FIREBASE_SERVICE_ACCOUNT_JSON=<isi lengkap service-account JSON>
```

Jangan commit file service account atau mengaktifkan emulator di produksi.
Tambahkan domain Vercel ke Firebase Authentication > Authorized domains.
Serverless Functions tidak menjalankan proses startup server permanen; cache
pengguna menggunakan pembacaan Firestore langsung saat berjalan di Vercel.

Produksi tidak membuat akun demo atau admin otomatis. Buat admin pertama sekali
dari lingkungan lokal yang aman: isi `backend/.env` dengan kredensial Firebase
produksi serta `ADMIN_SEED_EMAIL` dan `ADMIN_SEED_PASSWORD` yang kuat, lalu
jalankan `npm run seed:admin`. File `.env` tidak boleh di-commit.
