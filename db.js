import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sahLokasi } from './lokasi.js';

export const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'masjid.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS tempat (
  id INTEGER PRIMARY KEY,
  jenis TEXT NOT NULL CHECK (jenis IN ('Masjid','Surau')),
  nama TEXT NOT NULL,
  daerah TEXT,
  alamat TEXT,
  telefon TEXT,
  status TEXT NOT NULL DEFAULT 'Belum dihubungi',
  tidak_mahu_dihubungi INTEGER NOT NULL DEFAULT 0, -- lapuk: diganti status setiap PIC
  produk TEXT,
  kitaran_cuci_bulan INTEGER,
  terakhir_cuci TEXT,
  follow_up TEXT,
  catatan TEXT,
  dicipta TEXT NOT NULL DEFAULT (datetime('now')),
  dikemas TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tempat_status ON tempat(status);
CREATE INDEX IF NOT EXISTS idx_tempat_followup ON tempat(follow_up);
CREATE INDEX IF NOT EXISTS idx_tempat_daerah ON tempat(daerah);

CREATE TABLE IF NOT EXISTS pic (
  id INTEGER PRIMARY KEY,
  tempat_id INTEGER NOT NULL REFERENCES tempat(id) ON DELETE CASCADE,
  nama TEXT,
  jawatan TEXT,
  telefon TEXT
);
CREATE INDEX IF NOT EXISTS idx_pic_tempat ON pic(tempat_id);

CREATE TABLE IF NOT EXISTS lawatan (
  id INTEGER PRIMARY KEY,
  tempat_id INTEGER NOT NULL REFERENCES tempat(id) ON DELETE CASCADE,
  tarikh TEXT NOT NULL,
  keadaan TEXT,
  jenis_karpet TEXT,
  tahun_pasang INTEGER,
  nota TEXT,
  dicipta TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_lawatan_tempat ON lawatan(tempat_id, tarikh);

-- panjang/lebar dalam KAKI (sejak versi 2)
CREATE TABLE IF NOT EXISTS ukuran (
  id INTEGER PRIMARY KEY,
  lawatan_id INTEGER NOT NULL REFERENCES lawatan(id) ON DELETE CASCADE,
  label TEXT,
  panjang REAL NOT NULL,
  lebar REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS foto (
  id INTEGER PRIMARY KEY,
  lawatan_id INTEGER NOT NULL REFERENCES lawatan(id) ON DELETE CASCADE,
  fail TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS log (
  id INTEGER PRIMARY KEY,
  tempat_id INTEGER NOT NULL REFERENCES tempat(id) ON DELETE CASCADE,
  pic_id INTEGER,
  waktu TEXT NOT NULL,
  saluran TEXT,
  tujuan TEXT,
  ringkasan TEXT
);
CREATE INDEX IF NOT EXISTS idx_log_tempat ON log(tempat_id, waktu);
`);

// ---- Migrasi berversi ----
const migrations = [
  // v1 -> v2: status PIC, dokumen dihantar, pengguna, tetapan, ukuran dalam kaki
  () => {
    db.exec(`
      ALTER TABLE pic ADD COLUMN status TEXT NOT NULL DEFAULT 'Aktif';
      CREATE TABLE IF NOT EXISTS dokumen (
        id INTEGER PRIMARY KEY,
        tempat_id INTEGER NOT NULL REFERENCES tempat(id) ON DELETE CASCADE,
        jenis TEXT NOT NULL CHECK (jenis IN ('Quotation','Invois','Laporan kerja')),
        nombor TEXT NOT NULL,
        tarikh TEXT NOT NULL,
        amaun_sen INTEGER,
        fail TEXT,
        fail_nama TEXT,
        catatan TEXT,
        dicipta TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_dokumen_tempat ON dokumen(tempat_id, tarikh);
      CREATE TABLE IF NOT EXISTS pengguna (
        id INTEGER PRIMARY KEY,
        nama_pengguna TEXT NOT NULL UNIQUE COLLATE NOCASE,
        nama TEXT,
        kata_laluan TEXT NOT NULL,
        versi_sesi INTEGER NOT NULL DEFAULT 1,
        aktif INTEGER NOT NULL DEFAULT 1,
        dicipta TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS tetapan (kunci TEXT PRIMARY KEY, nilai TEXT);
    `);
    // Bendera lama peringkat masjid -> semua PIC tempat itu "Minta jangan hubungi"
    db.exec(`UPDATE pic SET status = 'Minta jangan hubungi' WHERE tempat_id IN (SELECT id FROM tempat WHERE tidak_mahu_dihubungi = 1)`);
    // Ukuran lama dalam meter -> kaki (1 m = 3.28084 kaki)
    db.exec(`UPDATE ukuran SET panjang = round(panjang * 3.28084, 2), lebar = round(lebar * 3.28084, 2)`);
  },
  // v2 -> v3: perkhidmatan bagi setiap dokumen (Karpet baharu / Cuci karpet / Vacuum / Lain-lain)
  () => db.exec('ALTER TABLE dokumen ADD COLUMN perkhidmatan TEXT'),
  // v3 -> v4: barang dibekalkan (karpet & vacuum). Bukan sistem stok.
  () => db.exec(`
    CREATE TABLE barang (
      id INTEGER PRIMARY KEY,
      tempat_id INTEGER NOT NULL REFERENCES tempat(id) ON DELETE CASCADE,
      jenis TEXT NOT NULL CHECK (jenis IN ('Karpet','Vacuum')),
      butiran TEXT,            -- jenis/jenama karpet atau model vacuum
      unit INTEGER,            -- bilangan unit vacuum
      keluasan_kp REAL,        -- karpet: kaki persegi
      tarikh TEXT,             -- karpet: tarikh pasang; vacuum: tarikh beli
      waranti_hingga TEXT,
      penggunaan TEXT NOT NULL DEFAULT 'Digunakan' CHECK (penggunaan IN ('Digunakan','Tidak pasti','Tidak digunakan lagi')),
      filter_terakhir TEXT,    -- vacuum: tarikh filter beg terakhir dibeli
      selang_filter_bulan INTEGER,
      catatan TEXT,
      dicipta TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX idx_barang_tempat ON barang(tempat_id);
  `),
  // v5: negeri berasingan daripada daerah. Daerah hanya nilai rasmi; nama negeri dipindah,
  // nama tempat/bandar (bukan daerah rasmi) dipindah ke hujung alamat supaya tidak hilang.
  () => {
    db.exec('ALTER TABLE tempat ADD COLUMN negeri TEXT; CREATE INDEX idx_tempat_negeri ON tempat(negeri);');
    const upd = db.prepare('UPDATE tempat SET negeri = ?, daerah = ?, alamat = ? WHERE id = ?');
    for (const r of db.prepare('SELECT id, daerah, alamat FROM tempat WHERE daerah IS NOT NULL').all()) {
      const L = sahLokasi(null, r.daerah);
      if (!L.error) upd.run(L.negeri, L.daerah, r.alamat, r.id);
      else upd.run(null, null, r.alamat ? (r.alamat.toLowerCase().includes(r.daerah.toLowerCase()) ? r.alamat : `${r.alamat}, ${r.daerah}`) : r.daerah, r.id);
    }
  },
  // v6: keluasan karpet (kp) sebagai nombor, dan sejarah cucian (satu baris setiap cucian).
  // Keluasan diambil dari catatan import "Keluasan (...): 14,320 kp"; cucian terakhir sedia ada jadi baris pertama sejarah.
  () => {
    // Idempoten: selamat jika dijalankan semula (cth. user_version diturunkan)
    if (!db.prepare("SELECT 1 FROM pragma_table_info('tempat') WHERE name = 'keluasan_kp'").get()) db.exec('ALTER TABLE tempat ADD COLUMN keluasan_kp REAL');
    db.exec(`
      CREATE TABLE IF NOT EXISTS cucian (
        id INTEGER PRIMARY KEY,
        tempat_id INTEGER NOT NULL REFERENCES tempat(id) ON DELETE CASCADE,
        tarikh TEXT NOT NULL,
        catatan TEXT,
        dicipta TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_cucian_tempat ON cucian(tempat_id, tarikh);
      INSERT INTO cucian (tempat_id, tarikh) SELECT id, terakhir_cuci FROM tempat t
        WHERE terakhir_cuci IS NOT NULL AND NOT EXISTS (SELECT 1 FROM cucian c WHERE c.tempat_id = t.id AND c.tarikh = t.terakhir_cuci);
    `);
    const upd = db.prepare('UPDATE tempat SET keluasan_kp = ? WHERE id = ?');
    for (const r of db.prepare('SELECT id, catatan FROM tempat WHERE catatan IS NOT NULL AND keluasan_kp IS NULL').all()) {
      const kp = keluasanDariTeks(r.catatan);
      if (kp) upd.run(kp, r.id);
    }
  },
  // v7: tempahan cucian (kerja yang sudah dijadualkan). Bila siap, jadi baris dalam cucian dan tempahan dibuang.
  () => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS tempahan (
        id INTEGER PRIMARY KEY,
        tempat_id INTEGER NOT NULL REFERENCES tempat(id) ON DELETE CASCADE,
        tarikh TEXT NOT NULL,
        waktu TEXT,
        catatan TEXT,
        dicipta TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_tempahan_tarikh ON tempahan(tarikh);
    `);
  },
  // v8: passkey (cap jari / Face ID) untuk log masuk. Kata laluan kekal sebagai sandaran.
  () => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS passkey (
        id TEXT PRIMARY KEY,               -- credential ID (base64url)
        pengguna_id INTEGER NOT NULL REFERENCES pengguna(id) ON DELETE CASCADE,
        kunci_awam BLOB NOT NULL,
        kiraan INTEGER NOT NULL DEFAULT 0,
        transports TEXT,
        nama TEXT,
        dicipta TEXT NOT NULL DEFAULT (datetime('now')),
        terakhir_guna TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_passkey_pengguna ON passkey(pengguna_id);
    `);
  },
];

// "Keluasan (senarai 2024): 14,320 kp" -> 14320. Ambil yang pertama sahaja.
export function keluasanDariTeks(s) {
  const m = /keluasan[^:\n]*:\s*([\d,]+(?:\.\d+)?)\s*kp/i.exec(String(s || '')) || /keluasan\s+([\d,]+(?:\.\d+)?)\s*kp/i.exec(String(s || ''));
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

const ver = db.prepare('PRAGMA user_version').get().user_version;
for (let v = ver; v < migrations.length; v++) {
  db.exec('BEGIN');
  try {
    migrations[v]();
    db.exec(`PRAGMA user_version = ${v + 1}`);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// ---- Masa (zon Malaysia) ----
const TZ = 'Asia/Kuala_Lumpur';
export const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
export const nowKL = () => new Date().toLocaleString('sv-SE', { timeZone: TZ }).slice(0, 16);

export { addMonths, addDays } from './util.js';

export function tx(fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
