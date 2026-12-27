import { Router, Response } from 'express';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import archiver from 'archiver';
import User from '../models/User';
import MemberAccount from '../models/MemberAccount';
import { adminOnly, AuthRequest, isMemberPortalToken, requireAdminOrPermission } from '../middleware/auth';
import { RateLimiter, sendTooManyRequests } from '../middleware/rateLimit';
import { isFeatureOn, sendFeatureDisabled, FLAGS, FEATURE_FLAG_DEFAULTS } from '../utils/featureFlags';

// "Download all data" (Admin -> Data & backup). One ZIP with every MongoDB collection as canonical
// Extended JSON, every photo stored inside the database as a real image file, any upload folder
// from disk, a manifest (counts, sha256 of every file) and a plain-English README.
//
// READ ONLY: this file never writes, updates or deletes anything in the database or on disk.
// Owner switch: Admin -> Settings -> Website sections -> "Download all data" (adminDataExport).

const router = Router();
const EJSON = mongoose.mongo.BSON.EJSON;

const TOKEN_TTL_MS = 5 * 60 * 1000;
// Wrong passwords: 10 per admin per hour. Exports: 5 per admin per hour.
const passwordFailures = new RateLimiter(10, 60 * 60 * 1000);
const exportsPerAdmin = new RateLimiter(5, 60 * 60 * 1000);
// Single-use export tokens (kept in server memory only, they expire after 5 minutes)
const exportTokens = new Map<string, { adminId: string; expires: number }>();

const adminKey = (req: AuthRequest) => String(req.user?.id || req.user?.email || 'unknown');
const mongoReady = () => mongoose.connection.readyState === 1 && !!mongoose.connection.db;

// Every route: the owner switch first, then the database must be connected
async function guard(res: Response): Promise<boolean> {
  if (!(await isFeatureOn(FLAGS.adminDataExport, FEATURE_FLAG_DEFAULTS.adminDataExport))) {
    sendFeatureDisabled(res, FLAGS.adminDataExport);
    return false;
  }
  if (!mongoReady()) {
    res.status(503).json({ code: 'DB_NOT_CONNECTED', message: 'The database is not connected. Please try again in a moment.' });
    return false;
  }
  return true;
}

async function listDataCollections(): Promise<string[]> {
  const infos = await mongoose.connection.db.listCollections({}, { nameOnly: false }).toArray();
  return infos
    .filter((c: any) => (c.type || 'collection') === 'collection' && !String(c.name).startsWith('system.'))
    .map((c: any) => String(c.name))
    .sort();
}

// Upload folders on disk. This version keeps every photo inside the database, so normally there
// are none; UPLOADS_DIR (comma separated) and ./uploads are included when they exist.
function uploadDirs(): string[] {
  const dirs = [
    ...String(process.env.UPLOADS_DIR || '').split(',').map(s => s.trim()).filter(Boolean),
    path.join(process.cwd(), 'uploads'),
  ];
  const seen = new Set<string>();
  return dirs
    .map(d => path.resolve(d))
    .filter(d => {
      if (seen.has(d)) return false;
      seen.add(d);
      try { return fs.statSync(d).isDirectory(); } catch { return false; }
    });
}

function walkFiles(dir: string, base = dir, out: string[] = []): string[] {
  let entries: fs.Dirent[] = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isSymbolicLink()) continue; // never follow links out of the folder
    if (e.isDirectory()) walkFiles(full, base, out);
    else if (e.isFile()) out.push(full);
  }
  return out;
}

async function verifyAdminPassword(req: AuthRequest, password: string): Promise<boolean> {
  const id = String(req.user?.id || '');
  if (id === 'admin_1') {
    const envPassword = process.env.ADMIN_PASSWORD || '';
    if (envPassword) {
      const a = Buffer.from(password);
      const b = Buffer.from(envPassword);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    }
    // Local development demo admin only (never in production)
    return process.env.NODE_ENV !== 'production' && (password === 'admin123' || password === 'admin');
  }
  if (!mongoose.Types.ObjectId.isValid(id)) return false;
  const account: any = isMemberPortalToken(req.user)
    ? await MemberAccount.findById(id).select('+password').lean()
    : await User.findById(id).select('+password').lean();
  if (!account?.password) return false;
  return bcrypt.compare(password, account.password);
}

// GET /api/admin/export/summary - what the ZIP will contain (counts per collection)
router.get('/summary', requireAdminOrPermission('reports.view', 'reports.export'), async (req: AuthRequest, res: Response) => {
  try {
    if (!(await guard(res))) return;
    const db = mongoose.connection.db;
    const names = await listDataCollections();
    const collections = [];
    let totalDocuments = 0;
    for (const name of names) {
      const count = await db.collection(name).countDocuments({});
      totalDocuments += count;
      collections.push({ name, count });
    }
    let dataSize = 0;
    try { dataSize = Number((await db.stats()).dataSize) || 0; } catch {}
    const files = uploadDirs().reduce((n, d) => n + walkFiles(d).length, 0);
    res.set('Cache-Control', 'no-store');
    return res.json({ collections, totalDocuments, dataSize, uploadFiles: files, generatedAt: new Date().toISOString() });
  } catch (err: any) {
    return res.status(500).json({ message: 'Could not read the data summary.' });
  }
});

// POST /api/admin/export/token {password} - the admin confirms the password; answers a
// single-use token valid for 5 minutes, needed by /full (a stolen session alone is not enough)
router.post('/token', requireAdminOrPermission('reports.export'), async (req: AuthRequest, res: Response) => {
  try {
    if (!(await guard(res))) return;
    const key = adminKey(req);
    const wait = passwordFailures.retryAfterMs(key);
    if (wait > 0) return sendTooManyRequests(res, wait, 'password');
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password) return res.status(400).json({ code: 'PASSWORD_REQUIRED', message: 'Please enter your password.' });
    if (!(await verifyAdminPassword(req, password))) {
      passwordFailures.hit(key);
      // 400, not 401: a wrong password here must not sign the admin out
      return res.status(400).json({ code: 'WRONG_PASSWORD', message: 'The password is not correct.' });
    }
    passwordFailures.clear(key);
    const token = crypto.randomBytes(32).toString('hex');
    const now = Date.now();
    for (const [t, v] of exportTokens) if (v.expires < now) exportTokens.delete(t);
    exportTokens.set(token, { adminId: key, expires: now + TOKEN_TTL_MS });
    return res.json({ exportToken: token, expiresInSeconds: TOKEN_TTL_MS / 1000 });
  } catch (err: any) {
    return res.status(500).json({ message: 'Could not check the password.' });
  }
});

interface ManifestFile { path: string; size: number; sha256: string }

// Streams a source into the archive as one entry, measuring size and sha256 on the way. Resolves
// when archiver has read the whole entry (entries are written one after another).
function addEntry(archive: archiver.Archiver, name: string, source: AsyncIterable<string | Buffer> | Iterable<string | Buffer>, files: ManifestFile[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    let size = 0;
    async function* measured() {
      try {
        for await (const chunk of source) {
          const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
          hash.update(buf);
          size += buf.length;
          yield buf;
        }
        files.push({ path: name, size, sha256: hash.digest('hex') });
        resolve();
      } catch (e) {
        reject(e);
        throw e;
      }
    }
    archive.append(Readable.from(measured()), { name });
  });
}

const EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'image/svg+xml': 'svg', 'image/bmp': 'bmp', 'image/avif': 'avif', 'image/heic': 'heic', 'application/pdf': 'pdf',
};
const DATA_URL = /^data:([\w.+-]+\/[\w.+-]+)(;[^,]*)?;base64,/i;
const IMAGE_FIELD = /(image|photo|picture|logo|avatar|proof|thumbnail|icon|attachment|file)/i;

const safeName = (s: string) => String(s).replace(/[^\w.-]+/g, '_').slice(0, 80) || 'item';

// Every data URL (base64 file) inside a document, and http(s) image links in photo-like fields
function findEmbedded(value: any, at: string, out: { dataUrls: Array<{ field: string; mime: string; b64: string }>; links: Array<{ field: string; url: string }> }) {
  if (typeof value === 'string') {
    const m = value.match(DATA_URL);
    if (m) out.dataUrls.push({ field: at, mime: m[1].toLowerCase(), b64: value.slice(m[0].length) });
    else if (/^https?:\/\//i.test(value) && IMAGE_FIELD.test(at)) out.links.push({ field: at, url: value });
    return;
  }
  if (!value || typeof value !== 'object') return;
  if (value instanceof Date || value instanceof mongoose.mongo.ObjectId || Buffer.isBuffer(value)) return;
  if ((value as any)._bsontype) return;
  if (Array.isArray(value)) value.forEach((v, i) => findEmbedded(v, `${at}[${i}]`, out));
  else for (const [k, v] of Object.entries(value)) findEmbedded(v, at ? `${at}.${k}` : k, out);
}

const docKey = (doc: any) => safeName(doc.orderId || doc.customerId || doc.contentKey || doc.key || String(doc._id ?? 'doc'));

const csvCell = (s: string) => `"${String(s).replace(/"/g, '""')}"`;

function readme(exportedAt: string, collections: Array<{ name: string; count: number }>, imageCount: number, fileCount: number) {
  return [
    'ORDER CENTER - FULL DATA EXPORT',
    '==============================',
    '',
    `Exported: ${exportedAt}`,
    '',
    'THIS FILE IS SENSITIVE. It holds every customer\'s name, phone number and address, every order,',
    'and the password hashes of all accounts. Keep it somewhere safe (an encrypted disk or a password',
    'manager vault), never email it or upload it to a public place, and delete old copies you no',
    'longer need.',
    '',
    'WHAT IS INSIDE',
    '--------------',
    'data/<collection>.json          Every document of every database collection, as a JSON array in',
    '                                MongoDB Extended JSON (canonical). Dates, ids and numbers keep',
    '                                their exact type, so the data can be restored exactly.',
    'data/<collection>.indexes.json  The indexes of that collection.',
    'images/<collection>/<id>/...    Every photo/file that is stored inside the database (for example',
    '                                order photos) saved again as a normal image file you can open.',
    '                                The JSON files above still contain the originals.',
    'images/external-links.csv       Photo links that point to other websites (not stored by us).',
    'files/...                       Files from upload folders on the server, with their paths kept.',
    '                                (This version of Order Center keeps all photos in the database,',
    '                                so this folder is usually empty.)',
    'manifest.json                   Export time, app version, number of documents per collection,',
    '                                and the size and SHA-256 checksum of every file in this ZIP.',
    '',
    `Collections: ${collections.length}`,
    ...collections.map(c => `  ${c.name.padEnd(32)} ${c.count} documents`),
    `Images extracted from the database: ${imageCount}`,
    `Files from upload folders: ${fileCount}`,
    '',
    'CHECK THE FILE',
    '--------------',
    'Compare the SHA-256 of any file with manifest.json, for example on a Mac:',
    '  shasum -a 256 data/orders.json',
    '',
    'HOW TO RESTORE',
    '--------------',
    'Restore into an EMPTY database (never over live data without a fresh backup of it first).',
    'With the MongoDB Database Tools installed, for each data/<collection>.json:',
    '  mongoimport --uri "mongodb://HOST:27017/global-order" --collection <collection> \\',
    '              --file data/<collection>.json --jsonArray',
    'Then create the indexes listed in data/<collection>.indexes.json (the app also creates its',
    'own indexes when it starts). Photos need no separate restore: they are inside the JSON data.',
    'Files under files/ go back into the same upload folder they came from.',
    '',
    'Note: the export reads the live database while the site keeps running. Changes made during',
    'the few seconds of the export may or may not be included.',
    '',
  ].join('\n');
}

// GET /api/admin/export/full - the ZIP. Needs the admin session AND the token from /token
// (header X-Export-Token), single use.
router.get('/full', requireAdminOrPermission('reports.export'), async (req: AuthRequest, res: Response) => {
  if (!(await guard(res))) return;
  const key = adminKey(req);
  const token = String(req.header('X-Export-Token') || '');
  const entry = token ? exportTokens.get(token) : undefined;
  if (!entry || entry.expires < Date.now() || entry.adminId !== key) {
    if (entry && entry.expires < Date.now()) exportTokens.delete(token);
    return res.status(403).json({ code: 'EXPORT_TOKEN_INVALID', message: 'Please confirm your password again to download.' });
  }
  exportTokens.delete(token); // single use
  const wait = exportsPerAdmin.retryAfterMs(key);
  if (wait > 0) return sendTooManyRequests(res, wait, 'download');
  exportsPerAdmin.hit(key);

  const started = new Date();
  const stamp = started.toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
  const filename = `order-center-full-export-${stamp}.zip`;
  console.log(`[data-export] full export started by ${req.user?.email || key} (id ${key}) at ${started.toISOString()}`);

  const db = mongoose.connection.db;
  const archive = archiver('zip', { zlib: { level: 6 } });
  let failed = false;
  // Rejects when the download is cut off, so no step waits forever on an aborted archive
  let abortExport: (e: Error) => void = () => {};
  const aborted = new Promise<never>((_, reject) => { abortExport = reject; });
  aborted.catch(() => {});
  archive.on('warning', (err) => console.warn('[data-export] warning:', err?.message || err));
  archive.on('error', (err) => {
    failed = true;
    console.error('[data-export] archive error:', err?.message || err);
    abortExport(err);
    res.destroy(err);
  });
  res.on('close', () => {
    if (!res.writableFinished) {
      failed = true;
      abortExport(new Error('download cancelled'));
      archive.abort();
    }
  });

  res.status(200);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Export-Filename', filename);
  archive.pipe(res);

  try {
    const files: ManifestFile[] = [];
    const put = (name: string, source: AsyncIterable<string | Buffer> | Iterable<string | Buffer>) =>
      Promise.race([addEntry(archive, name, source, files), aborted]);
    const names = await listDataCollections();
    const collections: Array<{ name: string; count: number; indexes: number }> = [];
    const images: Array<{ path: string; collection: string; documentId: string; field: string; mime: string }> = [];
    const links: Array<{ collection: string; documentId: string; field: string; url: string }> = [];

    // 1. Every collection, streamed from a cursor (read only)
    for (const name of names) {
      if (failed) return;
      const coll = db.collection(name);
      let count = 0;
      const cursor = coll.find({}, { sort: { _id: 1 } });
      async function* json() {
        yield '[\n';
        for await (const doc of cursor) {
          yield (count === 0 ? '' : ',\n') + EJSON.stringify(doc, { relaxed: false });
          count++;
        }
        yield '\n]\n';
      }
      await put(`data/${name}.json`, json());
      const idx = await coll.listIndexes().toArray().catch(() => []);
      await put(`data/${name}.indexes.json`, [EJSON.stringify(idx, undefined, 2, { relaxed: false }) + '\n']);
      collections.push({ name, count, indexes: idx.length });
    }

    // 2. Photos/files stored inside documents as data URLs, written as real files (second read pass)
    for (const name of names) {
      if (failed) return;
      const cursor = db.collection(name).find({}, { sort: { _id: 1 } });
      for await (const doc of cursor) {
        const found = { dataUrls: [] as Array<{ field: string; mime: string; b64: string }>, links: [] as Array<{ field: string; url: string }> };
        findEmbedded(doc, '', found);
        const id = docKey(doc);
        for (const l of found.links) links.push({ collection: name, documentId: id, field: l.field, url: l.url });
        let n = 0;
        for (const d of found.dataUrls) {
          n++;
          const ext = EXT[d.mime] || safeName(d.mime.split('/')[1] || 'bin');
          const p = `images/${safeName(name)}/${id}/${n}.${ext}`;
          await put(p, [Buffer.from(d.b64, 'base64')]);
          images.push({ path: p, collection: name, documentId: id, field: d.field, mime: d.mime });
        }
      }
    }
    if (links.length) {
      const csv = ['collection,documentId,field,url', ...links.map(l => [l.collection, l.documentId, l.field, l.url].map(csvCell).join(','))].join('\n') + '\n';
      await put('images/external-links.csv', [csv]);
    }

    // 3. Upload folders on disk, paths kept (files/<folder name>/<relative path>)
    const uploadFiles: string[] = [];
    for (const dir of uploadDirs()) {
      for (const full of walkFiles(dir)) {
        if (failed) return;
        const rel = path.relative(dir, full).split(path.sep).join('/');
        const p = `files/${safeName(path.basename(dir))}/${rel}`;
        await put(p, fs.createReadStream(full));
        uploadFiles.push(p);
      }
    }

    // 4. README and manifest (the manifest lists every other file with its sha256)
    const exportedAt = started.toISOString();
    await put('README.txt', [readme(exportedAt, collections, images.length, uploadFiles.length)]);
    let appVersion = '';
    try { appVersion = require('../../package.json').version || ''; } catch {}
    const manifest = {
      system: 'Order Center',
      format: 'order-center-full-export',
      formatVersion: 1,
      exportedAt,
      finishedAt: new Date().toISOString(),
      exportedBy: req.user?.email || key,
      app: { version: appVersion, commit: process.env.APP_COMMIT || process.env.GIT_COMMIT || 'unknown' },
      database: db.databaseName,
      encoding: 'MongoDB Extended JSON v2 (canonical)',
      collections,
      images,
      externalImageLinks: links.length,
      uploadFiles: uploadFiles.length,
      files,
      totals: {
        collections: collections.length,
        documents: collections.reduce((s, c) => s + c.count, 0),
        images: images.length,
        uploadFiles: uploadFiles.length,
        files: files.length,
        bytes: files.reduce((s, f) => s + f.size, 0),
      },
    };
    archive.append(JSON.stringify(manifest, null, 2) + '\n', { name: 'manifest.json' });
    await Promise.race([archive.finalize(), aborted]);
    console.log(`[data-export] full export finished for ${req.user?.email || key}: ${manifest.totals.collections} collections, ${manifest.totals.documents} documents, ${manifest.totals.images} images, ${manifest.totals.uploadFiles} files, ${archive.pointer()} bytes`);
  } catch (err: any) {
    failed = true;
    if (err?.message !== 'download cancelled') console.error('[data-export] export failed:', err?.message || err);
    else console.log(`[data-export] download cancelled by ${req.user?.email || key}`);
    archive.abort();
    res.destroy();
  }
});

export default router;
