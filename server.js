'use strict';
/*
 * デジタル抽選会 (本番公開用)
 * - Node.js 標準モジュールのみ (外部依存なし)
 * - データは DATA_DIR/store.json に永続化 (原子的に書き込み)
 * - 環境変数: PORT (既定 3000), ADMIN_PASSWORD (管理者合言葉の初期値, 未設定時は 1234), DATA_DIR
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');
const PUBLIC_DIR = __dirname;

/* ---------------- 景品設定 (ここを編集すれば賞名・本数・説明文を変えられます) ---------------- */
const PRIZES = [
  { key: 'first',   grade: '1等',   count: 65,   description: '1等の景品をご用意しています。この画面を店舗スタッフにご提示ください。' },
  { key: 'second',  grade: '2等',   count: 161,  description: '2等の景品をご用意しています。この画面を店舗スタッフにご提示ください。' },
  { key: 'third',   grade: '3等',   count: 1613, description: '3等の景品をご用意しています。この画面を店舗スタッフにご提示ください。' },
  { key: 'special', grade: '特別賞', count: 161,  description: '特別賞の景品をご用意しています。この画面を店舗スタッフにご提示ください。' },
];
const TOTAL = PRIZES.reduce((s, p) => s + p.count, 0); // 2000

const SURVEY = [
  { id: 'q1', question: 'お使いの携帯会社は？', options: ['SoftBank', 'au', 'docomo', 'Y!mobile', '楽天モバイル', 'UQ mobile', 'ahamo', 'povo', 'LINEMO', 'その他'] },
  { id: 'q2', question: 'ご自身の携帯電話料金は？', options: ['3,000円未満', '3,000円～5,000円未満', '5,000円～7,000円未満', '7,000円～10,000円未満', '10,000円以上'] },
  { id: 'q3', question: 'ご家族まとめての携帯電話料金は？', options: ['5,000円未満', '5,000円～10,000円未満', '10,000円～15,000円未満', '15,000円～20,000円未満', '20,000円以上'] },
];

/* ---------------- ストア (JSON永続化) ---------------- */
function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}
function buildPool() {
  const pool = [];
  for (const p of PRIZES) for (let i = 0; i < p.count; i++) pool.push(p.key);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool;
}
function newStore() {
  const salt = crypto.randomBytes(16).toString('hex');
  const initial = process.env.ADMIN_PASSWORD || '1234';
  return {
    version: 1,
    passwordSalt: salt,
    passwordHash: hashPassword(initial, salt),
    pool: buildPool(),
    draws: [], // {at, grade, key, couponCode, expiresAt, answers}
  };
}
let store;
function saveStore() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = STORE_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(store));
  fs.renameSync(tmp, STORE_PATH); // 原子的置き換え
}
function loadStore() {
  try {
    store = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
    if (!store || !Array.isArray(store.pool) || !Array.isArray(store.draws)) throw new Error('bad store');
  } catch {
    store = newStore();
    saveStore();
  }
}
function verifyPassword(password) {
  const h = Buffer.from(hashPassword(password, store.passwordSalt), 'hex');
  const cur = Buffer.from(store.passwordHash, 'hex');
  return h.length === cur.length && crypto.timingSafeEqual(h, cur);
}

/* ---------------- 管理者セッション (メモリ上, httpOnly Cookie) ---------------- */
const sessions = new Map(); // token -> expiresAt(ms)
function createSession(res) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, Date.now() + 12 * 60 * 60 * 1000);
  res.setHeader('Set-Cookie', `admin_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=43200`);
}
function isAdmin(req) {
  const m = /(?:^|;\s*)admin_session=([0-9a-f]{64})/.exec(req.headers.cookie || '');
  if (!m) return false;
  const exp = sessions.get(m[1]);
  if (!exp || exp < Date.now()) { sessions.delete(m[1]); return false; }
  return true;
}

/* ---------------- ヘルパー ---------------- */
function send(res, code, body, type = 'application/json; charset=utf-8') {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  res.writeHead(code, { 'Content-Type': type, 'Content-Length': buf.length, 'Cache-Control': 'no-store' });
  res.end(buf);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 64 * 1024) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new Error('bad json')); }
    });
    req.on('error', reject);
  });
}
function couponCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 8; i++) s += chars[crypto.randomInt(chars.length)];
  return s;
}
const prizeByKey = Object.fromEntries(PRIZES.map(p => [p.key, p]));

/* ---------------- サーバー ---------------- */
loadStore();
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  try {
    /* 静的ページ */
    if (req.method === 'GET' && p === '/') return send(res, 200, fs.readFileSync(path.join(PUBLIC_DIR, 'index.html')), 'text/html; charset=utf-8');
    if (req.method === 'GET' && p === '/admin') return send(res, 200, fs.readFileSync(path.join(PUBLIC_DIR, 'admin.html')), 'text/html; charset=utf-8');
    if (req.method === 'GET' && p === '/api/survey') return send(res, 200, { questions: SURVEY });

    /* 参加者API: 残り本数は一切含めない */
    if (req.method === 'GET' && p === '/api/status') return send(res, 200, { ended: store.pool.length === 0 });
    if (req.method === 'POST' && p === '/api/draw') {
      const body = await readBody(req);
      const answers = body && body.answers;
      if (!answers || typeof answers !== 'object') return send(res, 400, { ok: false, error: 'アンケート回答が必要です' });
      for (const q of SURVEY) {
        if (!q.options.includes(answers[q.id])) return send(res, 400, { ok: false, error: 'アンケートの回答が正しくありません' });
      }
      if (store.pool.length === 0) return send(res, 200, { ok: true, ended: true });
      const key = store.pool.pop();
      const prize = prizeByKey[key];
      const now = new Date();
      const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
      const expires = new Date(Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth(), jst.getUTCDate(), 14, 59, 59)); // 有効期限は抽選した当日の23:59(JST)まで
      const record = {
        at: now.toISOString(),
        key, grade: prize.grade,
        couponCode: couponCode(),
        expiresAt: expires.toISOString(),
        answers: { q1: answers.q1, q2: answers.q2, q3: answers.q3 },
      };
      store.draws.push(record);
      saveStore();
      return send(res, 200, {
        ok: true, ended: false,
        grade: prize.grade,
        description: prize.description,
        couponCode: record.couponCode,
        expiresAt: record.expiresAt,
      });
    }

    /* 管理者API */
    if (req.method === 'POST' && p === '/api/admin/login') {
      const body = await readBody(req);
      if (!verifyPassword(body.password || '')) return send(res, 401, { ok: false, error: '合言葉が違います' });
      createSession(res);
      return send(res, 200, { ok: true });
    }
    if (req.method === 'POST' && p === '/api/admin/logout') {
      res.setHeader('Set-Cookie', 'admin_session=; HttpOnly; Path=/; Max-Age=0');
      return send(res, 200, { ok: true });
    }
    if (p.startsWith('/api/admin/')) {
      if (!isAdmin(req)) return send(res, 401, { ok: false, error: 'ログインが必要です' });
      if (req.method === 'GET' && p === '/api/admin/state') {
        const remaining = Object.fromEntries(PRIZES.map(x => [x.key, 0]));
        for (const k of store.pool) remaining[k]++;
        return send(res, 200, {
          ok: true,
          prizes: PRIZES.map(x => ({ key: x.key, grade: x.grade, total: x.count, remaining: remaining[x.key], drawn: x.count - remaining[x.key] })),
          totalRemaining: store.pool.length,
          totalDraws: store.draws.length,
          draws: [...store.draws].reverse(),
          questions: SURVEY.map(q => ({ id: q.id, question: q.question })),
        });
      }
      if (req.method === 'POST' && p === '/api/admin/reset') {
        store.pool = buildPool();
        store.draws = [];
        saveStore();
        return send(res, 200, { ok: true });
      }
      if (req.method === 'POST' && p === '/api/admin/password') {
        const body = await readBody(req);
        if (!verifyPassword(body.currentPassword || '')) return send(res, 401, { ok: false, error: '現在の合言葉が違います' });
        if (!body.newPassword || String(body.newPassword).length < 4) return send(res, 400, { ok: false, error: '新しい合言葉は4文字以上にしてください' });
        store.passwordSalt = crypto.randomBytes(16).toString('hex');
        store.passwordHash = hashPassword(body.newPassword, store.passwordSalt);
        saveStore();
        return send(res, 200, { ok: true });
      }
    }
    return send(res, 404, { ok: false, error: 'not found' });
  } catch (e) {
    return send(res, 500, { ok: false, error: 'server error' });
  }
});
server.listen(PORT, () => console.log(`digital-lottery listening on :${PORT} (pool=${store.pool.length}, draws=${store.draws.length})`));
