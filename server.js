
// Amora Tea Node.js API
require('dotenv').config();
const path = require('path');
const https = require('https');
const express = require('express');
const crypto = require('crypto');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY || '';

app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/admin', express.static(path.join(__dirname, 'admin')));

const TYPES = {
  contact: {
    required: ['name', 'email', 'message'],
    allowed: ['name', 'company', 'email', 'inquiry_type', 'message']
  },
  buyer: {
    required: ['name', 'email', 'variety', 'quantity_kg'],
    allowed: ['name', 'company', 'email', 'phone', 'variety', 'quantity_kg', 'destination_port', 'packaging', 'notes']
  },
  exporter: {
    required: ['name', 'email', 'estate_name', 'variety'],
    allowed: ['name', 'email', 'phone', 'estate_name', 'variety', 'stock_kg', 'license_no']
  }
};

function pickAllowed(type, body) {
  const out = {};
  TYPES[type].allowed.forEach(k => {
    if (body[k] !== undefined) out[k] = String(body[k]).slice(0, 4000);
  });
  return out;
}

function missingFields(type, body) {
  return TYPES[type].required.filter(k => !body[k] || !String(body[k]).trim());
}

function requireAdmin(req, res, next) {
  if (!ADMIN_KEY) {
    return res.status(503).json({ ok: false, error: 'Admin access is not configured.' });
  }

  const supplied = req.get('x-admin-key') || '';
  if (supplied.length !== ADMIN_KEY.length ||
      !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(ADMIN_KEY))) {
    return res.status(401).json({ ok: false, error: 'Invalid admin key.' });
  }

  next();
}

function hash(v) {
  return crypto.createHash('sha256').update(v).digest('hex');
}

function makeToken() {
  return crypto.randomBytes(32).toString('hex');
}

function validEmail(v) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || ''));
}

// Send OTP email using Brevo API
async function sendOtpEmail(email, otp) {
  const apiKey = process.env.BREVO_API_KEY;
  const senderEmail = process.env.BREVO_SENDER_EMAIL;
  const senderName = process.env.BREVO_SENDER_NAME || 'Amora Tea';

  if (!apiKey) {
    throw new Error('BREVO_API_KEY is missing in Render Environment.');
  }

  if (!senderEmail || !validEmail(senderEmail)) {
    throw new Error('BREVO_SENDER_EMAIL is missing or invalid. Add a verified sender email in Render.');
  }

  const emailData = {
    sender: {
      name: senderName,
      email: senderEmail
    },
    to: [{ email }],
    subject: 'Your Amora Tea verification code',
    textContent: `Your Amora Tea verification code is ${otp}. It expires in 5 minutes. Do not share this code with anyone.`,
    htmlContent: `
      <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:28px;color:#183b2b">
        <h2>AMORA TEA</h2>
        <p>Your email verification code is:</p>
        <div style="font-size:32px;font-weight:bold;letter-spacing:8px;padding:16px;background:#f4f1e8;text-align:center">
          ${otp}
        </div>
        <p>This code expires in 5 minutes. Do not share it with anyone.</p>
        <p>If you did not request this code, you can ignore this email.</p>
      </div>
    `
  };

  const payload = JSON.stringify(emailData);

  await new Promise((resolve, reject) => {
    const request = https.request({
      hostname: 'api.brevo.com',
      path: '/v3/smtp/email',
      method: 'POST',
      headers: {
        'api-key': apiKey,
        'accept': 'application/json',
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(payload)
      },
      timeout: 15000
    }, response => {
      let responseBody = '';

      response.on('data', chunk => {
        responseBody += chunk;
      });

      response.on('end', () => {
        if (response.statusCode >= 200 && response.statusCode < 300) {
          console.log('Brevo email accepted successfully.');
          resolve();
        } else {
          console.error('Brevo API error:', response.statusCode, responseBody);
          reject(new Error(`Brevo email sending failed (HTTP ${response.statusCode}). Check Brevo sender and API permissions.`));
        }
      });
    });

    request.on('error', error => {
      reject(new Error(`Brevo connection error: ${error.message}`));
    });

    request.on('timeout', () => {
      request.destroy(new Error('Brevo API request timed out.'));
    });

    request.write(payload);
    request.end();
  });
}

// Public enquiry forms
for (const type of Object.keys(TYPES)) {
  app.post(`/api/${type}`, async (req, res) => {
    try {
      const body = req.body || {};
      const missing = missingFields(type, body);

      if (missing.length) {
        return res.status(400).json({
          ok: false,
          error: `Missing required field(s): ${missing.join(', ')}`
        });
      }

      const row = await db.insertRow(type, pickAllowed(type, body));
      res.json({ ok: true, id: row.id });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'Unable to save enquiry.' });
    }
  });
}

// Email OTP: expires after five minutes
app.post('/api/auth/request-otp', async (req, res) => {
  try {
    const {
      email,
      role,
      intent = 'login',
      name,
      company,
      country,
      phone
    } = req.body || {};

    const cleanEmail = String(email || '').trim().toLowerCase();

    if (
      !validEmail(cleanEmail) ||
      !['buyer', 'exporter'].includes(role) ||
      !['register', 'login'].includes(intent)
    ) {
      return res.status(400).json({
        ok: false,
        error: 'Enter a valid email and choose Buyer/Exporter and Register/Login.'
      });
    }

    const existing = await db.findUser(cleanEmail);

    if (intent === 'register' && existing) {
      return res.status(409).json({
        ok: false,
        error: 'An account with this email already exists. Please log in.'
      });
    }

    if (intent === 'login' && (!existing || existing.role !== role)) {
      return res.status(404).json({
        ok: false,
        error: 'No account found for this email and portal. Please register first.'
      });
    }

    if (existing && existing.status === 'deactivated') {
      return res.status(403).json({
        ok: false,
        error: 'This account is deactivated. Please contact Amora Tea support.'
      });
    }

    if (intent === 'register' && !String(name || '').trim()) {
      return res.status(400).json({
        ok: false,
        error: 'Full name is required for registration.'
      });
    }

    const otp = String(crypto.randomInt(100000, 1000000));

    await db.saveOtp({
      email: cleanEmail,
      role,
      intent,
      otpHash: hash(otp),
      registration: {
        name: String(name || '').trim(),
        company: String(company || '').trim(),
        country: String(country || '').trim(),
        phone: String(phone || '').trim()
      }
    });

    await sendOtpEmail(cleanEmail, otp);

    res.json({
      ok: true,
      message: 'Verification code sent. It expires in 5 minutes.'
    });
  } catch (e) {
    console.error(e);
    res.status(503).json({
      ok: false,
      error: e.message || 'Could not send verification email.'
    });
  }
});

// Verify OTP
app.post('/api/auth/verify-otp', async (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const otp = String(req.body.otp || '').trim();

    if (!validEmail(email) || !/^\d{6}$/.test(otp)) {
      return res.status(400).json({
        ok: false,
        error: 'Enter your email and 6-digit code.'
      });
    }

    const record = await db.getLatestOtp(email);

    if (!record) {
      return res.status(400).json({
        ok: false,
        error: 'Code expired or not found. Request a new code.'
      });
    }

    if (new Date(record.expires_at) < new Date() || record.attempts >= 5) {
      await db.consumeOtp(record.id);
      return res.status(400).json({
        ok: false,
        error: 'Code expired or too many attempts. Request a new code.'
      });
    }

    if (hash(otp) !== record.otp_hash) {
      await db.failOtp(record.id);
      return res.status(400).json({
        ok: false,
        error: 'Incorrect code.'
      });
    }

    await db.consumeOtp(record.id);

    let user = await db.findUser(email);

    if (record.intent === 'register') {
      if (user) {
        return res.status(409).json({
          ok: false,
          error: 'Account already exists. Please log in.'
        });
      }

      user = await db.createUser({
        email,
        role: record.role,
        ...record.registration
      });
    }

    if (!user || user.role !== record.role) {
      return res.status(401).json({
        ok: false,
        error: 'Account not found for this portal.'
      });
    }

    if (user.status !== 'active') {
      return res.status(403).json({
        ok: false,
        error: 'This account is deactivated. Please contact Amora Tea support.'
      });
    }

    const token = makeToken();

    await db.createSession(user.id, hash(token));
    await db.touchLogin(user.id);

    res.json({
      ok: true,
      token,
      user: {
        id: user.id,
        role: user.role,
        name: user.name,
        email: user.email,
        company: user.company,
        country: user.country
      }
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({
      ok: false,
      error: 'Could not verify code.'
    });
  }
});

// User authentication
async function requireUser(req, res, next) {
  try {
    const header = req.get('authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';

    if (!token) {
      return res.status(401).json({ ok: false, error: 'Please log in.' });
    }

    const user = await db.getSession(hash(token));

    if (!user) {
      return res.status(401).json({
        ok: false,
        error: 'Session expired. Please log in again.'
      });
    }

    if (user.status !== 'active') {
      return res.status(403).json({
        ok: false,
        error: 'Your account is deactivated.'
      });
    }

    req.user = user;
    next();
  } catch (e) {
    res.status(500).json({ ok: false, error: 'Authentication failed.' });
  }
}

app.get('/api/me', requireUser, (req, res) => {
  res.json({
    ok: true,
    user: {
      id: req.user.id,
      role: req.user.role,
      name: req.user.name,
      email: req.user.email,
      company: req.user.company,
      country: req.user.country,
      phone: req.user.phone
    }
  });
});

// Admin: legacy enquiries + account management
app.get('/api/admin/:type', requireAdmin, async (req, res) => {
  try {
    if (!TYPES[req.params.type]) {
      return res.status(404).json({ ok: false, error: 'Unknown record type.' });
    }

    res.json({
      ok: true,
      rows: await db.listRows(req.params.type)
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ ok: false, error: 'Unable to load records.' });
  }
});

app.patch('/api/admin/:type/:id', requireAdmin, async (req, res) => {
  try {
    if (!TYPES[req.params.type]) {
      return res.status(404).json({ ok: false, error: 'Unknown record type.' });
    }

    const status = req.body?.status;

    if (!['new', 'contacted', 'closed'].includes(status)) {
      return res.status(400).json({ ok: false, error: 'Invalid status value.' });
    }

    const row = await db.updateRow(req.params.type, req.params.id, { status });

    if (!row) {
      return res.status(404).json({ ok: false, error: 'Record not found.' });
    }

    res.json({ ok: true, row });
  } catch (e) {
    console.error(e);
    res.status(500).json({ ok: false, error: 'Unable to update record.' });
  }
});

app.get('/api/admin/users', requireAdmin, async (req, res) => {
  try {
    res.json({
      ok: true,
      users: await db.listUsers(req.query.role)
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ ok: false, error: 'Unable to load users.' });
  }
});

app.patch('/api/admin/users/:id/status', requireAdmin, async (req, res) => {
  try {
    const status = req.body?.status;

    if (!['active', 'deactivated'].includes(status)) {
      return res.status(400).json({
        ok: false,
        error: 'Status must be active or deactivated.'
      });
    }

    const user = await db.deactivateUser(req.params.id, status);

    if (!user) {
      return res.status(404).json({ ok: false, error: 'User not found.' });
    }

    res.json({ ok: true, user });
  } catch (e) {
    console.error(e);
    res.status(500).json({ ok: false, error: 'Unable to update account.' });
  }
});

// Start server
(async () => {
  try {
    await db.init();
    app.listen(PORT, () => {
      console.log(`Amora Tea server running on port ${PORT}`);
    });
  } catch (e) {
    console.error('Database startup failed:', e);
    process.exit(1);
  }
})();
