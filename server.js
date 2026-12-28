
// Amora Tea Node.js API
require('dotenv').config();
const path = require('path');
const https = require('https');
const express = require('express');
const crypto = require('crypto');
const db = require('./db');
const multer = require('multer');
const cloudinary = require('cloudinary').v2;

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
});
const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY || '';

app.use(express.json({ limit: '1mb' }));
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 10
  },
  fileFilter: (req, file, cb) => {
    const isImage = file.mimetype.startsWith('image/');
    const isPdf = file.mimetype === 'application/pdf';

    if (isImage || isPdf) {
      cb(null, true);
    } else {
      cb(new Error('Only image files and PDF catalogues are allowed.'));
    }
  }
});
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

const PRODUCT_CATEGORIES = [
  'Assam CTC Black Tea – BP',
  'Assam CTC Black Tea – PF',
  'Assam CTC Tea – Dust',
  'Assam Orthodox Black Tea',
  'Darjeeling Orthodox Black Tea',
  'Nilgiri Orthodox Black Tea',
  'Indian Green Tea',
  'Organic Green Tea',
  'Indian Masala Chai Blend'
];

const PRODUCT_FIELDS = [
  'product_name',
  'description',
  'specifications',
  'packaging',
  'moq',
  'image_url',
  'image_urls',
  'catalogue_url',
  'origin'
];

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

function cleanProduct(body, partial = false) {
  const out = {};

  for (const field of PRODUCT_FIELDS) {
    if (body[field] !== undefined) {
      if (field === 'image_urls') {
        out[field] = Array.isArray(body[field])
          ? body[field].filter(url => typeof url === 'string' && /^https:\/\/\S+$/i.test(url)).slice(0, 8)
          : [];
      } else {
        out[field] = String(body[field]).trim().slice(
          0,
          field === 'description' ? 5000 : 2000
        );
      }
    }
  }

  if (!partial && !out.product_name) {
    throw new Error('Product name is required.');
  }

  for (const field of ['image_url', 'catalogue_url']) {
    if (out[field] && !/^https:\/\/\S+$/i.test(out[field])) {
      throw new Error(`${field} must start with https://`);
    }
  }

  return out;
}

function validateCategory(category) {
  return PRODUCT_CATEGORIES.includes(String(category || ''));
}

// Send an email through Brevo API. Used for OTPs and admin notifications.
async function sendBrevoEmail({ to, subject, textContent, htmlContent }) {
  const apiKey = process.env.BREVO_API_KEY;
  const senderEmail = process.env.BREVO_SENDER_EMAIL;
  const senderName = process.env.BREVO_SENDER_NAME || 'Amora Tea';

  if (!apiKey) throw new Error('BREVO_API_KEY is missing in Render Environment.');
  if (!senderEmail || !validEmail(senderEmail)) {
    throw new Error('BREVO_SENDER_EMAIL is missing or invalid.');
  }

  const emailData = {
    sender: { name: senderName, email: senderEmail },
    to: [{ email: to }],
    subject,
    textContent,
    htmlContent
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
      response.on('data', chunk => { responseBody += chunk; });
      response.on('end', () => {
        if (response.statusCode >= 200 && response.statusCode < 300) {
          resolve();
        } else {
          console.error('Brevo API error:', response.statusCode, responseBody);
          reject(new Error(`Brevo email failed (HTTP ${response.statusCode}).`));
        }
      });
    });
    request.on('error', reject);
    request.on('timeout', () => request.destroy(new Error('Brevo API request timed out.')));
    request.write(payload);
    request.end();
  });
}

async function sendOtpEmail(email, otp) {
  await sendBrevoEmail({
    to: email,
    subject: 'Your Amora Tea verification code',
    textContent: `Your Amora Tea verification code is ${otp}. It expires in 5 minutes. Do not share this code with anyone.`,
    htmlContent: `
      <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:28px;color:#183b2b">
        <h2>AMORA TEA</h2>
        <p>Your email verification code is:</p>
        <div style="font-size:32px;font-weight:bold;letter-spacing:8px;padding:16px;background:#f4f1e8;text-align:center">${otp}</div>
        <p>This code expires in 5 minutes. Do not share it with anyone.</p>
        <p>If you did not request this code, you can ignore this email.</p>
      </div>`
  });
}

async function notifyAdmin(title, fields) {
  const adminEmail = process.env.ADMIN_NOTIFICATION_EMAIL;
  if (!adminEmail || !validEmail(adminEmail)) {
    console.warn('Admin notification skipped: set ADMIN_NOTIFICATION_EMAIL in Render Environment.');
    return false;
  }

  const lines = Object.entries(fields || {})
    .filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== '')
    .map(([key, value]) => `${key.replace(/_/g, ' ')}: ${String(value)}`);
  const textContent = `A new ${title} has been received on Amora Tea.\n\n${lines.join('\n')}`;
  const htmlContent = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:auto;color:#183b2b">
      <h2 style="background:#102417;color:#e7c477;padding:18px">AMORA TEA</h2>
      <h3>${title}</h3>
      <div style="padding:18px;background:#f6f3ea;line-height:1.7">
        ${lines.map(line => `<p>${escapeHtml(line)}</p>`).join('')}
      </div>
    </div>`;
  try {
    await sendBrevoEmail({
      to: adminEmail,
      subject: `Amora Tea: New ${title}`,
      textContent,
      htmlContent
    });
    return true;
  } catch (e) {
    console.error('Admin notification email failed:', e.message);
    return false;
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}
function uploadToCloudinary(file, resourceType = 'image') {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: 'amora-tea/products',
        resource_type: resourceType
      },
      (error, result) => {
        if (error) return reject(error);
        resolve({
          url: result.secure_url,
          public_id: result.public_id,
          resource_type: result.resource_type
        });
      }
    );

    stream.end(file.buffer);
  });
}
// Admin-only product file upload to Cloudinary.
app.post('/api/admin/products/upload', requireAdmin, (req, res) => {
  upload.fields([
    { name: 'mainImage', maxCount: 1 },
    { name: 'additionalImages', maxCount: 8 },
    { name: 'catalogue', maxCount: 1 }
  ])(req, res, async (err) => {
    if (err) {
      return res.status(400).json({ ok: false, error: err.message });
    }

    try {
      const files = req.files || {};
      const mainImage = files.mainImage?.[0];
      const additionalImages = files.additionalImages || [];
      const catalogue = files.catalogue?.[0];

      if (!mainImage && !additionalImages.length && !catalogue) {
        return res.status(400).json({
          ok: false,
          error: 'Please select at least one file.'
        });
      }

      const imageFiles = [mainImage, ...additionalImages].filter(Boolean);

      if (imageFiles.some(file => !file.mimetype.startsWith('image/'))) {
        return res.status(400).json({
          ok: false,
          error: 'Product images must be image files.'
        });
      }

      if (catalogue && catalogue.mimetype !== 'application/pdf') {
        return res.status(400).json({
          ok: false,
          error: 'Catalogue must be a PDF file.'
        });
      }

      const uploadedMain = mainImage
        ? await uploadToCloudinary(mainImage, 'image')
        : null;

      const uploadedImages = await Promise.all(
        additionalImages.map(file => uploadToCloudinary(file, 'image'))
      );

      const uploadedCatalogue = catalogue
        ? await uploadToCloudinary(catalogue, 'raw')
        : null;

      res.json({
        ok: true,
        main_image: uploadedMain,
        additional_images: uploadedImages,
        catalogue: uploadedCatalogue
      });
    } catch (e) {
      console.error('Cloudinary upload failed:', e);
      res.status(500).json({
        ok: false,
        error: 'File upload failed. Please try again.'
      });
    }
  });
});
// Public enquiry forms: save first, then send a notification to the admin email.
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
      const fields = pickAllowed(type, body);
      const row = await db.insertRow(type, fields);
      const notified = await notifyAdmin(`${type} enquiry`, fields);
      res.json({ ok: true, id: row.id, notification_sent: notified });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'Unable to save enquiry.' });
    }
  });
}

// Email OTP: expires after five minutes.
app.post('/api/auth/request-otp', async (req, res) => {
  try {
    const { email, role, intent = 'login', name, company, country, phone } = req.body || {};
    const cleanEmail = String(email || '').trim().toLowerCase();

    if (!validEmail(cleanEmail) || !['buyer', 'exporter'].includes(role) ||
        !['register', 'login'].includes(intent)) {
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
    const registration = {
      name: String(name || '').trim(),
      company: String(company || '').trim(),
      country: String(country || '').trim(),
      phone: String(phone || '').trim()
    };

    await db.saveOtp({
      email: cleanEmail, role, intent, otpHash: hash(otp), registration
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

// Verify OTP.
app.post('/api/auth/verify-otp', async (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const otp = String(req.body.otp || '').trim();

    if (!validEmail(email) || !/^\d{6}$/.test(otp)) {
      return res.status(400).json({ ok: false, error: 'Enter your email and 6-digit code.' });
    }

    const record = await db.getLatestOtp(email);
    if (!record) {
      return res.status(400).json({ ok: false, error: 'Code expired or not found. Request a new code.' });
    }
    if (new Date(record.expires_at) < new Date() || record.attempts >= 5) {
      await db.consumeOtp(record.id);
      return res.status(400).json({ ok: false, error: 'Code expired or too many attempts. Request a new code.' });
    }
    if (hash(otp) !== record.otp_hash) {
      await db.failOtp(record.id);
      return res.status(400).json({ ok: false, error: 'Incorrect code.' });
    }

    await db.consumeOtp(record.id);
    let user = await db.findUser(email);
    let newlyRegistered = false;

    if (record.intent === 'register') {
      if (user) {
        return res.status(409).json({ ok: false, error: 'Account already exists. Please log in.' });
      }
      user = await db.createUser({
        email, role: record.role, ...record.registration
      });
      newlyRegistered = true;
    }

    if (!user || user.role !== record.role) {
      return res.status(401).json({ ok: false, error: 'Account not found for this portal.' });
    }
    if (user.status !== 'active') {
      return res.status(403).json({ ok: false, error: 'This account is deactivated. Please contact Amora Tea support.' });
    }

    if (newlyRegistered) {
      await notifyAdmin(`new ${user.role} account registration`, {
        name: user.name,
        email: user.email,
        company: user.company,
        country: user.country,
        phone: user.phone,
        role: user.role
      });
    }

    const token = makeToken();
    await db.createSession(user.id, hash(token));
    await db.touchLogin(user.id);

    res.json({
      ok: true,
      token,
      user: {
        id: user.id, role: user.role, name: user.name, email: user.email,
        company: user.company, country: user.country
      }
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ ok: false, error: 'Could not verify code.' });
  }
});

// User authentication.
async function requireUser(req, res, next) {
  try {
    const header = req.get('authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) return res.status(401).json({ ok: false, error: 'Please log in.' });

    const user = await db.getSession(hash(token));
    if (!user) {
      return res.status(401).json({ ok: false, error: 'Session expired. Please log in again.' });
    }
    if (user.status !== 'active') {
      return res.status(403).json({ ok: false, error: 'Your account is deactivated.' });
    }
    req.user = user;
    next();
  } catch (e) {
    res.status(500).json({ ok: false, error: 'Authentication failed.' });
  }
}

function requireExporter(req, res, next) {
  if (req.user?.role !== 'exporter') {
    return res.status(403).json({ ok: false, error: 'Exporter account required.' });
  }
  next();
}

app.get('/api/me', requireUser, (req, res) => {
  res.json({
    ok: true,
    user: {
      id: req.user.id, role: req.user.role, name: req.user.name,
      email: req.user.email, company: req.user.company,
      country: req.user.country, phone: req.user.phone
    }
  });
});

// Public product categories. Show only categories having active products.
app.get('/api/products/categories', async (req, res) => {
  try {
    const products = await db.listProducts({ status: 'active' });

    const categories = [
      ...new Set(products.map(product => product.category).filter(Boolean))
    ];

    res.json({ ok: true, categories });
  } catch (e) {
    console.error('Product categories error:', e);
    res.status(500).json({
      ok: false,
      error: 'Unable to load product categories.'
    });
  }
});
app.get('/api/products', async (req, res) => {
  try {
    const category = req.query.category ? String(req.query.category) : null;

    if (category && !validateCategory(category)) {
      return res.status(400).json({
        ok: false,
        error: 'Invalid product category.'
      });
    }

    const products = await db.listProducts({
      category,
      status: 'active'
    });

    res.json({
      ok: true,
      products: products.map(({
        id, category, status, created_at, updated_at,
        product_name, description, specifications,
        packaging, moq, image_url, image_urls,
        catalogue_url, origin
      }) => ({
        id, category, status, created_at, updated_at,
        product_name, description, specifications,
        packaging, moq, image_url, image_urls,
        catalogue_url, origin
      }))
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({
      ok: false,
      error: 'Unable to load products.'
    });
  }
});

app.get('/api/products/:id', async (req, res) => {
  try {
    const p = await db.getProduct(req.params.id);

    if (!p || p.status !== 'active') {
      return res.status(404).json({
        ok: false,
        error: 'Product not found.'
      });
    }

    const {
      id, category, status, created_at, updated_at,
      product_name, description, specifications,
      packaging, moq, image_url, image_urls,
      catalogue_url, origin
    } = p;

    res.json({
      ok: true,
      product: {
        id, category, status, created_at, updated_at,
        product_name, description, specifications,
        packaging, moq, image_url, image_urls,
        catalogue_url, origin
      }
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({
      ok: false,
      error: 'Unable to load product.'
    });
  }
});

// Exporter can manage only their own product listings.
app.get('/api/exporter/products', requireUser, requireExporter, async (req, res) => {
  try {
    res.json({ ok: true, products: await db.listProducts({ createdBy: req.user.id }) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ ok: false, error: 'Unable to load your products.' });
  }
});

app.post('/api/exporter/products', requireUser, requireExporter, async (req, res) => {
  try {
    const category = String(req.body.category || '');
    if (!validateCategory(category)) {
      return res.status(400).json({ ok: false, error: 'Choose one of the available tea categories.' });
    }
    const data = cleanProduct(req.body);
    const product = await db.createProduct({
      category, created_by: req.user.id, created_by_role: 'exporter',
      status: 'active', data
    });
    res.status(201).json({ ok: true, product });
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message || 'Unable to add product.' });
  }
});

app.patch('/api/exporter/products/:id', requireUser, requireExporter, async (req, res) => {
  try {
    const category = req.body.category;
    if (category !== undefined && !validateCategory(category)) {
      return res.status(400).json({ ok: false, error: 'Invalid product category.' });
    }
    const data = cleanProduct(req.body, true);
    const product = await db.updateProduct(req.params.id, {
      category, status: req.body.status, data
    }, req.user.id);
    if (!product) return res.status(404).json({ ok: false, error: 'Product not found.' });
    res.json({ ok: true, product });
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message || 'Unable to update product.' });
  }
});

app.delete('/api/exporter/products/:id', requireUser, requireExporter, async (req, res) => {
  try {
    const result = await db.deleteProduct(req.params.id, req.user.id);
    if (!result) return res.status(404).json({ ok: false, error: 'Product not found.' });
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ ok: false, error: 'Unable to delete product.' });
  }
});

// Admin: user management.
app.get('/api/admin/users', requireAdmin, async (req, res) => {
  try {
    res.json({ ok: true, users: await db.listUsers(req.query.role) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ ok: false, error: 'Unable to load users.' });
  }
});

app.patch('/api/admin/users/:id/status', requireAdmin, async (req, res) => {
  try {
    const status = req.body?.status;
    if (!['active', 'deactivated'].includes(status)) {
      return res.status(400).json({ ok: false, error: 'Status must be active or deactivated.' });
    }
    const user = await db.deactivateUser(req.params.id, status);
    if (!user) return res.status(404).json({ ok: false, error: 'User not found.' });
    res.json({ ok: true, user });
  } catch (e) {
    console.error(e);
    res.status(500).json({ ok: false, error: 'Unable to update account.' });
  }
});

// Admin product management.
app.get('/api/admin/products', requireAdmin, async (req, res) => {
  try {
    res.json({ ok: true, products: await db.listProducts() });
  } catch (e) {
    console.error(e);
    res.status(500).json({ ok: false, error: 'Unable to load products.' });
  }
});

app.post('/api/admin/products', requireAdmin, async (req, res) => {
  try {
    const category = String(req.body.category || '');
    if (!validateCategory(category)) {
      return res.status(400).json({ ok: false, error: 'Choose one of the available tea categories.' });
    }
    const data = cleanProduct(req.body);
    const product = await db.createProduct({
      category, created_by: null, created_by_role: 'admin',
      status: req.body.status === 'inactive' ? 'inactive' : 'active', data
    });
    res.status(201).json({ ok: true, product });
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message || 'Unable to add product.' });
  }
});

app.patch('/api/admin/products/:id', requireAdmin, async (req, res) => {
  try {
    const category = req.body.category;
    if (category !== undefined && !validateCategory(category)) {
      return res.status(400).json({ ok: false, error: 'Invalid product category.' });
    }
    const data = cleanProduct(req.body, true);
    const product = await db.updateProduct(req.params.id, {
      category, status: req.body.status, data
    });
    if (!product) return res.status(404).json({ ok: false, error: 'Product not found.' });
    res.json({ ok: true, product });
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message || 'Unable to update product.' });
  }
});

app.delete('/api/admin/products/:id', requireAdmin, async (req, res) => {
  try {
    const result = await db.deleteProduct(req.params.id);
    if (!result) return res.status(404).json({ ok: false, error: 'Product not found.' });
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ ok: false, error: 'Unable to delete product.' });
  }
});

// General enquiry record routes. Keep these AFTER specific /users and /products routes.
app.get('/api/admin/:type', requireAdmin, async (req, res) => {
  try {
    if (!TYPES[req.params.type]) {
      return res.status(404).json({ ok: false, error: 'Unknown record type.' });
    }
    res.json({ ok: true, rows: await db.listRows(req.params.type) });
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
    if (!row) return res.status(404).json({ ok: false, error: 'Record not found.' });
    res.json({ ok: true, row });
  } catch (e) {
    console.error(e);
    res.status(500).json({ ok: false, error: 'Unable to update record.' });
  }
});

// Start server.
(async () => {
  try {
    await db.init();
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`Amora Tea server running on port ${PORT}`);
    });
  } catch (e) {
    console.error('Database startup failed:', e);
    process.exit(1);
  }
})();
