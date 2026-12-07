// server.js
require('dotenv').config();

const path = require('path');
const express = require('express');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY || '';

app.use(express.json());

// ---------------------------------------------------------------------
// Static assets
// ---------------------------------------------------------------------
app.use(express.static(path.join(__dirname, 'public')));

// Admin panel is served from its own path, separate from the public site.
// (meta noindex,nofollow is already set inside admin.html)
app.use('/admin', express.static(path.join(__dirname, 'admin')));

// ---------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------
const TYPES = {
  contact: {
    required: ['name', 'email', 'message'],
    allowed: ['name', 'company', 'email', 'inquiry_type', 'message']
  },
  buyer: {
    required: ['name', 'email', 'variety', 'quantity_kg'],
    allowed: [
      'name', 'company', 'email', 'phone', 'variety',
      'quantity_kg', 'destination_port', 'packaging', 'notes'
    ]
  },
  exporter: {
    required: ['name', 'email', 'estate_name', 'variety'],
    allowed: [
      'name', 'email', 'phone', 'estate_name', 'variety',
      'stock_kg', 'license_no'
    ]
  }
};

function pickAllowed(type, body) {
  const out = {};
  TYPES[type].allowed.forEach((k) => {
    if (body[k] !== undefined) out[k] = String(body[k]).slice(0, 4000);
  });
  return out;
}

function missingFields(type, body) {
  return TYPES[type].required.filter((k) => !body[k] || !String(body[k]).trim());
}

// ---------------------------------------------------------------------
// Public submission endpoints (contact form, buyer portal, exporter portal)
// ---------------------------------------------------------------------
['contact', 'buyer', 'exporter'].forEach((type) => {
  app.post(`/api/${type}`, (req, res) => {
    const body = req.body || {};
    const missing = missingFields(type, body);
    if (missing.length) {
      return res.status(400).json({ ok: false, error: `Missing required field(s): ${missing.join(', ')}` });
    }
    const row = db.insertRow(type, pickAllowed(type, body));
    res.json({ ok: true, id: row.id });
  });
});

// ---------------------------------------------------------------------
// Admin auth middleware
// ---------------------------------------------------------------------
function requireAdmin(req, res, next) {
  if (!ADMIN_KEY) {
    return res.status(503).json({ ok: false, error: 'Admin access is not configured on this server.' });
  }
  const supplied = req.get('x-admin-key') || '';
  if (supplied !== ADMIN_KEY) {
    return res.status(401).json({ ok: false, error: 'Invalid admin key.' });
  }
  next();
}

// ---------------------------------------------------------------------
// Admin API: list + update records
// ---------------------------------------------------------------------
app.get('/api/admin/:type', requireAdmin, (req, res) => {
  const { type } = req.params;
  if (!TYPES[type]) return res.status(404).json({ ok: false, error: 'Unknown record type.' });
  res.json({ ok: true, rows: db.listRows(type) });
});

app.patch('/api/admin/:type/:id', requireAdmin, (req, res) => {
  const { type, id } = req.params;
  if (!TYPES[type]) return res.status(404).json({ ok: false, error: 'Unknown record type.' });
  const allowedStatuses = ['new', 'contacted', 'closed'];
  const { status } = req.body || {};
  if (!allowedStatuses.includes(status)) {
    return res.status(400).json({ ok: false, error: 'Invalid status value.' });
  }
  const updated = db.updateRow(type, id, { status });
  if (!updated) return res.status(404).json({ ok: false, error: 'Record not found.' });
  res.json({ ok: true, row: updated });
});

// ---------------------------------------------------------------------
app.listen(PORT, () => {
  console.log(`Amora Tea server running at http://localhost:${PORT}`);
  console.log(`Admin dashboard: http://localhost:${PORT}/admin/admin.html`);
  if (!ADMIN_KEY) {
    console.warn('WARNING: ADMIN_KEY is not set — admin dashboard will be locked out.');
  }
});
