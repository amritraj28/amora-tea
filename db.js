
// PostgreSQL data layer for Amora Tea
const { Pool } = require('pg');
const crypto = require('crypto');

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL.includes('localhost')
    ? false
    : { rejectUnauthorized: false }
});

async function init() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS contact (
      id TEXT PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      status TEXT NOT NULL DEFAULT 'new',
      data JSONB NOT NULL DEFAULT '{}'::jsonb
    );
    CREATE TABLE IF NOT EXISTS buyer (
      id TEXT PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      status TEXT NOT NULL DEFAULT 'new',
      data JSONB NOT NULL DEFAULT '{}'::jsonb
    );
    CREATE TABLE IF NOT EXISTS exporter (
      id TEXT PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      status TEXT NOT NULL DEFAULT 'new',
      data JSONB NOT NULL DEFAULT '{}'::jsonb
    );
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      role TEXT NOT NULL CHECK (role IN ('buyer','exporter')),
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      company TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','deactivated')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_login_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS users_role_idx ON users(role);
    CREATE TABLE IF NOT EXISTS email_otps (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      role TEXT NOT NULL,
      intent TEXT NOT NULL,
      otp_hash TEXT NOT NULL,
      registration JSONB NOT NULL DEFAULT '{}'::jsonb,
      expires_at TIMESTAMPTZ NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      used_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS email_otps_lookup_idx ON email_otps(email, created_at DESC);
    CREATE TABLE IF NOT EXISTS user_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_by_role TEXT NOT NULL CHECK (created_by_role IN ('admin','exporter')),
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
      data JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS products_category_status_idx ON products(category, status);
    CREATE INDEX IF NOT EXISTS products_created_by_idx ON products(created_by);
  `);
}

function safeTable(type) {
  if (!['contact', 'buyer', 'exporter'].includes(type)) {
    throw new Error('Invalid table');
  }
  return type;
}

async function listRows(type) {
  const { rows } = await pool.query(
    `SELECT id, created_at, status, data FROM ${safeTable(type)} ORDER BY created_at DESC`
  );
  return rows.map(r => ({
    id: r.id,
    created_at: r.created_at,
    status: r.status,
    ...r.data
  }));
}

async function insertRow(type, fields) {
  const id = crypto.randomUUID();
  const { rows } = await pool.query(
    `INSERT INTO ${safeTable(type)} (id, data)
     VALUES ($1, $2) RETURNING id, created_at, status, data`,
    [id, fields]
  );
  return {
    id: rows[0].id,
    created_at: rows[0].created_at,
    status: rows[0].status,
    ...rows[0].data
  };
}

async function updateRow(type, id, patch) {
  const { rows } = await pool.query(
    `UPDATE ${safeTable(type)} SET status=$2
     WHERE id=$1 RETURNING id, created_at, status, data`,
    [id, patch.status]
  );
  return rows[0]
    ? { id: rows[0].id, created_at: rows[0].created_at, status: rows[0].status, ...rows[0].data }
    : null;
}

async function findUser(email) {
  const r = await pool.query(
    'SELECT * FROM users WHERE lower(email)=lower($1)',
    [email]
  );
  return r.rows[0] || null;
}

async function createUser(u) {
  const id = crypto.randomUUID();
  const r = await pool.query(
    `INSERT INTO users(id,role,name,email,company,country,phone)
     VALUES($1,$2,$3,lower($4),$5,$6,$7) RETURNING *`,
    [id, u.role, u.name, u.email, u.company || '', u.country || '', u.phone || '']
  );
  return r.rows[0];
}

async function saveOtp(o) {
  await pool.query(
    'UPDATE email_otps SET used_at=NOW() WHERE lower(email)=lower($1) AND used_at IS NULL',
    [o.email]
  );
  await pool.query(
    `INSERT INTO email_otps(id,email,role,intent,otp_hash,registration,expires_at)
     VALUES($1,lower($2),$3,$4,$5,$6,NOW()+INTERVAL '5 minutes')`,
    [crypto.randomUUID(), o.email, o.role, o.intent, o.otpHash, o.registration || {}]
  );
}

async function getLatestOtp(email) {
  const r = await pool.query(
    `SELECT * FROM email_otps
     WHERE lower(email)=lower($1) AND used_at IS NULL
     ORDER BY created_at DESC LIMIT 1`,
    [email]
  );
  return r.rows[0] || null;
}

async function failOtp(id) {
  await pool.query('UPDATE email_otps SET attempts=attempts+1 WHERE id=$1', [id]);
}

async function consumeOtp(id) {
  await pool.query('UPDATE email_otps SET used_at=NOW() WHERE id=$1', [id]);
}

async function createSession(userId, tokenHash) {
  await pool.query(
    `INSERT INTO user_sessions(token_hash,user_id,expires_at)
     VALUES($1,$2,NOW()+INTERVAL '30 days')`,
    [tokenHash, userId]
  );
}

async function getSession(tokenHash) {
  const r = await pool.query(
    `SELECT u.* FROM user_sessions s
     JOIN users u ON u.id=s.user_id
     WHERE s.token_hash=$1 AND s.expires_at>NOW()`,
    [tokenHash]
  );
  return r.rows[0] || null;
}

async function deactivateUser(id, status) {
  const r = await pool.query(
    `UPDATE users SET status=$2
     WHERE id=$1 RETURNING id,role,name,email,status,created_at`,
    [id, status]
  );
  return r.rows[0] || null;
}

async function listUsers(role) {
  const r = await pool.query(
    `SELECT id,role,name,email,company,country,status,created_at,last_login_at
     FROM users WHERE ($1::text IS NULL OR role=$1)
     ORDER BY created_at DESC`,
    [role || null]
  );
  return r.rows;
}

async function touchLogin(id) {
  await pool.query('UPDATE users SET last_login_at=NOW() WHERE id=$1', [id]);
}

// Product records contain public listing fields only. Private user details stay in users.
async function createProduct(product) {
  const id = crypto.randomUUID();
  const r = await pool.query(
    `INSERT INTO products(id,category,created_by,created_by_role,status,data)
     VALUES($1,$2,$3,$4,$5,$6)
     RETURNING id,category,created_by,created_by_role,status,data,created_at,updated_at`,
    [id, product.category, product.created_by || null, product.created_by_role,
     product.status || 'active', product.data || {}]
  );
  return mapProduct(r.rows[0]);
}

function mapProduct(r) {
  if (!r) return null;
  return {
    id: r.id,
    category: r.category,
    created_by: r.created_by,
    created_by_role: r.created_by_role,
    status: r.status,
    created_at: r.created_at,
    updated_at: r.updated_at,
    ...r.data
  };
}

async function listProducts({ category, status, createdBy } = {}) {
  const r = await pool.query(
    `SELECT * FROM products
     WHERE ($1::text IS NULL OR category=$1)
       AND ($2::text IS NULL OR status=$2)
       AND ($3::text IS NULL OR created_by=$3)
     ORDER BY created_at DESC`,
    [category || null, status || null, createdBy || null]
  );
  return r.rows.map(mapProduct);
}

async function getProduct(id) {
  const r = await pool.query('SELECT * FROM products WHERE id=$1', [id]);
  return mapProduct(r.rows[0]);
}

async function updateProduct(id, patch, ownerId = null) {
  const r = await pool.query(
    `UPDATE products
     SET category=COALESCE($2,category),
         status=COALESCE($3,status),
         data=COALESCE(data,'{}'::jsonb) || $4::jsonb,
         updated_at=NOW()
     WHERE id=$1 AND ($5::text IS NULL OR created_by=$5)
     RETURNING *`,
    [id, patch.category || null, patch.status || null, patch.data || {}, ownerId]
  );
  return mapProduct(r.rows[0]);
}

async function deleteProduct(id, ownerId = null) {
  const r = await pool.query(
    `DELETE FROM products
     WHERE id=$1 AND ($2::text IS NULL OR created_by=$2)
     RETURNING id`,
    [id, ownerId]
  );
  return r.rows[0] || null;
}

module.exports = {
  pool, init, listRows, insertRow, updateRow, findUser, createUser,
  saveOtp, getLatestOtp, failOtp, consumeOtp, createSession, getSession,
  deactivateUser, listUsers, touchLogin,
  createProduct, listProducts, getProduct, updateProduct, deleteProduct
};
