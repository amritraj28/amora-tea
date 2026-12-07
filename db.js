// db.js
// Tiny file-backed JSON "database". No native build dependencies,
// works out of the box anywhere Node runs.

const fs = require('fs');
const path = require('path');
const crypto = global.crypto || require('crypto');

const DB_PATH = path.join(__dirname, 'data', 'db.json');

const EMPTY = { contact: [], buyer: [], exporter: [] };

function ensureFile() {
  if (!fs.existsSync(DB_PATH)) {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    fs.writeFileSync(DB_PATH, JSON.stringify(EMPTY, null, 2));
  }
}

function readAll() {
  ensureFile();
  const raw = fs.readFileSync(DB_PATH, 'utf8');
  try {
    const parsed = JSON.parse(raw);
    return Object.assign({}, EMPTY, parsed);
  } catch (e) {
    return Object.assign({}, EMPTY);
  }
}

function writeAll(data) {
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2));
}

// --- public API -----------------------------------------------------

function listRows(type) {
  const data = readAll();
  const rows = data[type] || [];
  // newest first
  return rows.slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
}

function insertRow(type, fields) {
  const data = readAll();
  if (!data[type]) data[type] = [];
  const row = Object.assign(
    {
      id: crypto.randomUUID(),
      created_at: new Date().toISOString(),
      status: 'new'
    },
    fields
  );
  data[type].push(row);
  writeAll(data);
  return row;
}

function updateRow(type, id, patch) {
  const data = readAll();
  const rows = data[type] || [];
  const idx = rows.findIndex((r) => String(r.id) === String(id));
  if (idx === -1) return null;
  rows[idx] = Object.assign({}, rows[idx], patch);
  data[type] = rows;
  writeAll(data);
  return rows[idx];
}

module.exports = { listRows, insertRow, updateRow };
