// Log masuk dengan passkey (cap jari di Android, Face ID/Touch ID di iPhone/Mac, Windows Hello).
// Peranti simpan kunci peribadi; pelayan hanya simpan kunci awam. Kata laluan kekal sebagai sandaran.
import crypto from 'node:crypto';
import {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import { db } from './db.js';

const RP_NAME = 'Pangkalan Masjid';
const TTL = 5 * 60 * 1000;
const cabaran = new Map(); // id -> { challenge, userId, exp }

// RP ID dan origin ikut hos permintaan (crm.alharomain.my di pelayan, localhost semasa ujian).
// Passkey terikat pada domain: tukar domain = daftar semula.
export function pihak(req) {
  const rpID = process.env.RP_ID || req.hostname;
  const origin = process.env.RP_ORIGIN || `${req.protocol}://${req.get('host')}`;
  return { rpID, origin };
}

function simpanCabaran(challenge, userId = null) {
  const now = Date.now();
  for (const [k, v] of cabaran) if (v.exp < now) cabaran.delete(k);
  const id = crypto.randomBytes(16).toString('hex');
  cabaran.set(id, { challenge, userId, exp: now + TTL });
  return id;
}
function ambilCabaran(id) {
  const c = id && cabaran.get(id);
  if (!c) return null;
  cabaran.delete(id); // sekali guna
  return c.exp > Date.now() ? c : null;
}
export const cabaranCookie = (id, maxAge) =>
  `pk=${id}; HttpOnly; SameSite=Strict; Path=/passkey; Max-Age=${maxAge}${process.env.COOKIE_SECURE === '1' ? '; Secure' : ''}`;

export const senarai = (userId) =>
  db.prepare('SELECT id, nama, dicipta, terakhir_guna FROM passkey WHERE pengguna_id = ? ORDER BY dicipta').all(userId);

// Nama ringkas peranti dari User-Agent, supaya senarai di Tetapan mudah dikenal
export function namaPeranti(ua = '') {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Peranti';
  const br = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
  return br ? `${os} · ${br}` : os;
}

export async function mulaDaftar(req, user) {
  const { rpID } = pihak(req);
  const sedia = db.prepare('SELECT id, transports FROM passkey WHERE pengguna_id = ?').all(user.id);
  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID,
    userName: user.nama_pengguna,
    userDisplayName: user.nama || user.nama_pengguna,
    userID: new TextEncoder().encode(`u${user.id}`),
    attestationType: 'none',
    excludeCredentials: sedia.map((c) => ({ id: c.id, transports: c.transports ? JSON.parse(c.transports) : undefined })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });
  return { options, id: simpanCabaran(options.challenge, user.id) };
}

export async function selesaiDaftar(req, user, cabaranId, response) {
  const c = ambilCabaran(cabaranId);
  if (!c || c.userId !== user.id) throw new Error('Sesi pendaftaran tamat. Cuba lagi.');
  const { rpID, origin } = pihak(req);
  const v = await verifyRegistrationResponse({ response, expectedChallenge: c.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true });
  if (!v.verified || !v.registrationInfo) throw new Error('Pendaftaran tidak dapat disahkan.');
  const cred = v.registrationInfo.credential;
  db.prepare('INSERT OR REPLACE INTO passkey (id, pengguna_id, kunci_awam, kiraan, transports, nama) VALUES (?,?,?,?,?,?)')
    .run(cred.id, user.id, Buffer.from(cred.publicKey), cred.counter || 0, JSON.stringify(cred.transports || response.response?.transports || []), namaPeranti(req.get('user-agent')));
}

export async function mulaMasuk(req) {
  const { rpID } = pihak(req);
  // Tanpa allowCredentials: telefon tunjuk passkey yang ada untuk domain ini (tak perlu taip nama pengguna)
  const options = await generateAuthenticationOptions({ rpID, userVerification: 'required' });
  return { options, id: simpanCabaran(options.challenge) };
}

// Pulangkan pengguna jika sah, atau buang ralat
export async function selesaiMasuk(req, cabaranId, response) {
  const c = ambilCabaran(cabaranId);
  if (!c) throw new Error('Sesi log masuk tamat. Cuba lagi.');
  const row = response?.id && db.prepare('SELECT * FROM passkey WHERE id = ?').get(String(response.id));
  if (!row) throw new Error('Passkey ini tidak dikenali. Log masuk dengan kata laluan, kemudian aktifkan semula di Tetapan.');
  const { rpID, origin } = pihak(req);
  const v = await verifyAuthenticationResponse({
    response, expectedChallenge: c.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
    credential: { id: row.id, publicKey: new Uint8Array(row.kunci_awam), counter: row.kiraan, transports: row.transports ? JSON.parse(row.transports) : undefined },
  });
  if (!v.verified) throw new Error('Pengesahan gagal.');
  db.prepare("UPDATE passkey SET kiraan = ?, terakhir_guna = datetime('now') WHERE id = ?").run(v.authenticationInfo.newCounter, row.id);
  const u = db.prepare('SELECT * FROM pengguna WHERE id = ? AND aktif = 1').get(row.pengguna_id);
  if (!u) throw new Error('Akaun tidak aktif.');
  return u;
}

export const padam = (userId, id) => db.prepare('DELETE FROM passkey WHERE id = ? AND pengguna_id = ?').run(String(id), userId).changes;
