require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { supabase, initDb } = require('./db');

const app = express();
const PORT = process.env.PORT || 5000;
const SETTINGS_FILE = path.join(__dirname, 'clinic-settings.json');

// --- SECURITY: Enforce JWT_SECRET presence ---
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  console.error('FATAL ERROR: JWT_SECRET environment variable is not set.');
  process.exit(1);
}

// --- DEFAULT CLINIC SETTINGS ---
const DEFAULT_SETTINGS = {
  clinic_name: 'Jireh Homeopathy',
  primary_doctor: 'Dr. Priya S.',
  clinic_email: 'contact@jirehhomeopathy.com',
  clinic_phone: '+91 98765 43210',
  clinic_address: '123, Wellness Road, Health City, Kerala - 682001',
  tax_rate: 0,
  email_notifications: true,
  auto_backup: true,
  doctors: [
    { name: 'Dr. Priya S.', charge: 350 },
    { name: 'Dr. Arjun K.', charge: 300 }
  ]
};

async function readClinicSettings() {
  // 1. Try Supabase clinic_settings table if present
  try {
    const { data, error } = await supabase
      .from('clinic_settings')
      .select('data')
      .eq('id', 'default')
      .single();
    if (!error && data && data.data) {
      return { ...DEFAULT_SETTINGS, ...data.data };
    }
  } catch (_) {}

  // 2. Fall back to local JSON settings file
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
      return { ...DEFAULT_SETTINGS, ...parsed };
    }
  } catch (err) {
    console.warn('Could not read clinic-settings.json:', err.message);
  }
  return { ...DEFAULT_SETTINGS };
}

async function writeClinicSettings(newSettings) {
  const merged = { ...DEFAULT_SETTINGS, ...newSettings };

  // Save to local file for immediate persistence
  try {
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(merged, null, 2), 'utf8');
  } catch (err) {
    console.warn('Could not write clinic-settings.json:', err.message);
  }

  // Also sync to Supabase clinic_settings if table exists
  try {
    const { error } = await supabase
      .from('clinic_settings')
      .upsert([{ id: 'default', data: merged, updated_at: new Date().toISOString() }]);
    if (error) {
      console.warn('Supabase clinic_settings upsert failed:', error.message);
    }
  } catch (err) {
    console.warn('Supabase clinic_settings upsert error:', err.message);
  }

  return merged;
}

// --- CORS ---
const allowedOrigins = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',').map(o => o.trim()).filter(Boolean)
  : null;

app.use(cors({
  origin: allowedOrigins && allowedOrigins.length > 0
    ? (origin, cb) => {
        if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
        return cb(new Error('Not allowed by CORS'));
      }
    : true,
  credentials: true
}));

app.use(express.json({ limit: '2mb' }));

// --- SECURITY HEADERS via Helmet ---
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      connectSrc: ["'self'", "http://localhost:*", "http://127.0.0.1:*", "https://homeo-clinic-patient-management.onrender.com"],
      scriptSrc: ["'self'", "'unsafe-inline'", "https://cdnjs.cloudflare.com"],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", "https://cdnjs.cloudflare.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com", "https://cdnjs.cloudflare.com"],
      imgSrc: ["'self'", "data:"]
    }
  }
}));

// --- RATE LIMITING ---
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 1000, // Generous limit for active multi-tab clinic usage
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' }
});
app.use('/api/', apiLimiter);

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts, please try again later.' }
});

// --- JWT AUTHENTICATION MIDDLEWARE ---
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Access denied. No token provided.' });
  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ error: 'Invalid or expired token.' });
    req.user = user;
    next();
  });
};

const requireAdmin = (req, res, next) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Administrator privileges required.' });
  }
  next();
};

// --- HELPERS ---
function isUUID(str) {
  return typeof str === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str);
}

async function resolvePatientUUID(idOrCode) {
  if (!idOrCode) return null;
  if (isUUID(idOrCode)) return idOrCode;

  const { data } = await supabase
    .from('patients')
    .select('id')
    .eq('patient_code', idOrCode)
    .single();

  return data ? data.id : null;
}

async function resolveDoctorUserId(doctorNameOrId) {
  if (!doctorNameOrId) return null;
  if (isUUID(doctorNameOrId)) return doctorNameOrId;
  const { data } = await supabase
    .from('users')
    .select('id')
    .ilike('full_name', doctorNameOrId.trim())
    .limit(1);
  return data && data[0] ? data[0].id : null;
}

// Health check endpoint (useful for hosting providers like Render/Railway)
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', ui_version: '20261202m', timestamp: new Date().toISOString() });
});

// ============================================================
// AUTH ROUTES
// ============================================================

// POST /api/auth/login (supports username OR email)
app.post('/api/auth/login', loginLimiter, async (req, res) => {
  const { username, password } = req.body || {};
  const loginInput = (username || '').trim();
  if (!loginInput || !password) {
    return res.status(400).json({ error: 'Username/email and password are required.' });
  }

  try {
    let user = null;
    const { data: byUsername } = await supabase
      .from('users')
      .select('*')
      .eq('username', loginInput)
      .eq('is_active', true)
      .maybeSingle();

    user = byUsername;

    if (!user) {
      const { data: byEmail } = await supabase
        .from('users')
        .select('*')
        .ilike('email', loginInput)
        .eq('is_active', true)
        .maybeSingle();
      user = byEmail;
    }

    if (!user) return res.status(400).json({ error: 'User not found or inactive.' });

    const validPass = await bcrypt.compare(password, user.password);
    if (!validPass) return res.status(400).json({ error: 'Invalid password.' });

    const token = jwt.sign(
      { id: user.id, username: user.username, role: user.role },
      JWT_SECRET,
      { expiresIn: '12h' }
    );

    const settings = await readClinicSettings();
    res.json({
      token,
      clinic_name: settings.clinic_name || 'Jireh Homeopathy',
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        full_name: user.full_name,
        role: user.role
      }
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Server error during login.' });
  }
});

// GET /api/auth/me
app.get('/api/auth/me', authenticateToken, async (req, res) => {
  try {
    const { data: user, error } = await supabase
      .from('users')
      .select('id, username, email, full_name, role, is_active')
      .eq('id', req.user.id)
      .single();
    if (error || !user) return res.status(404).json({ error: 'User not found.' });
    res.json(user);
  } catch (err) {
    res.status(500).json({ error: 'Failed to load current user.' });
  }
});

// POST /api/auth/change-password
app.post('/api/auth/change-password', authenticateToken, async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword || String(newPassword).length < 6) {
    return res.status(400).json({ error: 'Current password and a new password (min 6 chars) are required.' });
  }

  try {
    const { data: user, error } = await supabase
      .from('users')
      .select('*')
      .eq('id', req.user.id)
      .single();

    if (error || !user) return res.status(404).json({ error: 'User not found.' });

    const validPass = await bcrypt.compare(currentPassword, user.password);
    if (!validPass) return res.status(400).json({ error: 'Incorrect current password.' });

    const hashedNew = await bcrypt.hash(newPassword, 10);
    const { error: updateError } = await supabase
      .from('users')
      .update({ password: hashedNew, updated_at: new Date().toISOString() })
      .eq('id', req.user.id);

    if (updateError) throw updateError;
    res.json({ message: 'Password updated successfully.' });
  } catch (err) {
    console.error('Change password error:', err);
    res.status(500).json({ error: 'Failed to update password.' });
  }
});

// ============================================================
// USER / STAFF MANAGEMENT ROUTES (ADMIN)
// ============================================================

app.get('/api/users', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('users')
      .select('id, username, email, full_name, role, is_active, created_at')
      .order('created_at', { ascending: true });
    if (error) throw error;
    res.json(data || []);
  } catch (err) {
    console.error('GET /api/users error:', err);
    res.status(500).json({ error: 'Failed to fetch staff accounts.' });
  }
});

app.post('/api/users', authenticateToken, requireAdmin, async (req, res) => {
  const { username, email, password, full_name, role } = req.body || {};
  if (!username || !password || String(password).length < 6) {
    return res.status(400).json({ error: 'Username and password (min 6 chars) are required.' });
  }

  const allowedRoles = ['admin', 'doctor', 'staff', 'receptionist'];
  const safeRole = allowedRoles.includes((role || '').toLowerCase()) ? role.toLowerCase() : 'staff';

  try {
    const hashedPassword = await bcrypt.hash(password, 10);
    const { data, error } = await supabase
      .from('users')
      .insert([{
        username: username.trim(),
        email: email ? email.trim() : null,
        password: hashedPassword,
        full_name: full_name ? full_name.trim() : username.trim(),
        role: safeRole,
        is_active: true
      }])
      .select('id, username, email, full_name, role, is_active, created_at')
      .single();

    if (error) throw error;
    res.status(201).json({ message: 'User created successfully.', user: data });
  } catch (err) {
    console.error('POST /api/users error:', err);
    res.status(400).json({ error: err.message || 'Failed to create user (username/email may already exist).' });
  }
});

app.patch('/api/users/:id', authenticateToken, requireAdmin, async (req, res) => {
  if (!isUUID(req.params.id)) return res.status(400).json({ error: 'Invalid user ID.' });
  const { full_name, email, role, is_active, password } = req.body || {};

  if (req.params.id === req.user.id && is_active === false) {
    return res.status(400).json({ error: 'You cannot deactivate your own account.' });
  }

  try {
    const updates = { updated_at: new Date().toISOString() };
    if (full_name !== undefined) updates.full_name = full_name;
    if (email !== undefined) updates.email = email;
    if (role !== undefined) updates.role = role;
    if (is_active !== undefined) updates.is_active = Boolean(is_active);
    if (password && String(password).length >= 6) {
      updates.password = await bcrypt.hash(password, 10);
    }

    const { data, error } = await supabase
      .from('users')
      .update(updates)
      .eq('id', req.params.id)
      .select('id, username, email, full_name, role, is_active')
      .single();

    if (error) throw error;
    res.json({ message: 'User updated.', user: data });
  } catch (err) {
    console.error('PATCH /api/users/:id error:', err);
    res.status(400).json({ error: 'Failed to update user.' });
  }
});

// ============================================================
// CLINIC SETTINGS ROUTES
// ============================================================

app.get('/api/settings', async (req, res) => {
  try {
    const settings = await readClinicSettings();
    res.json(settings);
  } catch (err) {
    res.status(500).json({ error: 'Failed to load clinic settings.' });
  }
});

app.put('/api/settings', authenticateToken, async (req, res) => {
  try {
    const current = await readClinicSettings();
    const updated = await writeClinicSettings({ ...current, ...(req.body || {}) });
    res.json({ message: 'Settings saved successfully.', settings: updated });
  } catch (err) {
    console.error('PUT /api/settings error:', err);
    res.status(500).json({ error: 'Failed to save clinic settings.' });
  }
});

// ============================================================
// PATIENT ROUTES
// ============================================================

app.get('/api/patients', authenticateToken, async (req, res) => {
  try {
    const { data: patients, error } = await supabase
      .from('patients')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) throw error;

    const mapped = (patients || []).map(p => ({
      ...p,
      complaints: p.chief_complaints,
      registration_date: p.created_at
    }));

    res.json(mapped);
  } catch (err) {
    console.error('GET /api/patients error:', err);
    res.status(500).json({ error: 'Failed to fetch patients.' });
  }
});

app.get('/api/patients/:id', authenticateToken, async (req, res) => {
  try {
    const lookupId = req.params.id;
    const query = isUUID(lookupId)
      ? supabase.from('patients').select('*').eq('id', lookupId).single()
      : supabase.from('patients').select('*').eq('patient_code', lookupId).single();

    const { data: patient, error } = await query;
    if (error || !patient) return res.status(404).json({ error: 'Patient not found.' });

    res.json({ ...patient, complaints: patient.chief_complaints });
  } catch (err) {
    console.error('GET /api/patients/:id error:', err);
    res.status(500).json({ error: 'Failed to fetch patient.' });
  }
});

app.post('/api/patients', authenticateToken, async (req, res) => {
  const {
    id,
    name,
    age,
    gender,
    phone,
    email,
    address,
    occupation,
    complaints,
    chief_complaints,
    patient_code
  } = req.body || {};

  if (!name || !String(name).trim()) {
    return res.status(400).json({ error: 'Patient name is required.' });
  }

  const chiefComplaintsValue = chief_complaints || complaints || null;

  try {
    let existingUUID = null;

    if (id) {
      if (isUUID(id)) {
        existingUUID = id;
      } else {
        const { data: existing } = await supabase
          .from('patients')
          .select('id')
          .eq('patient_code', id)
          .maybeSingle();

        if (existing) existingUUID = existing.id;
      }
    }

    let generatedCode = patient_code;
    if (!generatedCode && !existingUUID) {
      if (id && !isUUID(id)) {
        generatedCode = id;
      } else {
        const { count } = await supabase
          .from('patients')
          .select('*', { count: 'exact', head: true });
        const nextNum = (count || 0) + 1;
        generatedCode = `PAT-${String(nextNum).padStart(6, '0')}`;
      }
    }

    const parsedAge = age !== undefined && age !== null && String(age).trim() !== ''
      ? parseInt(age, 10)
      : null;

    const payload = {
      name: String(name).trim(),
      age: Number.isNaN(parsedAge) ? null : parsedAge,
      gender: gender || null,
      phone: phone || null,
      email: email || null,
      address: address || null,
      occupation: occupation || null,
      chief_complaints: chiefComplaintsValue,
      updated_at: new Date().toISOString()
    };

    if (generatedCode) payload.patient_code = generatedCode;

    let result;
    if (existingUUID) {
      result = await supabase
        .from('patients')
        .update(payload)
        .eq('id', existingUUID)
        .select()
        .single();
    } else {
      result = await supabase
        .from('patients')
        .insert([payload])
        .select()
        .single();
    }

    if (result.error) throw result.error;

    res.status(201).json({
      message: 'Patient saved successfully.',
      patient: { ...result.data, complaints: result.data.chief_complaints }
    });
  } catch (err) {
    console.error('POST /api/patients error:', err);
    res.status(400).json({ error: 'Failed to save patient. Please check the provided data.' });
  }
});

// ============================================================
// CASESHEETS ROUTES
// ============================================================

app.get('/api/casesheets/detail/:id', authenticateToken, async (req, res) => {
  if (!isUUID(req.params.id)) return res.status(400).json({ error: 'Invalid casesheet ID.' });
  try {
    const { data: casesheet, error } = await supabase
      .from('casesheets')
      .select('*')
      .eq('id', req.params.id)
      .single();

    if (error || !casesheet) return res.status(404).json({ error: 'Casesheet not found.' });
    res.json(casesheet);
  } catch (err) {
    console.error('GET /api/casesheets/detail/:id error:', err);
    res.status(500).json({ error: 'Failed to fetch casesheet.' });
  }
});

app.get('/api/casesheets/:patient_id', authenticateToken, async (req, res) => {
  try {
    const resolvedId = await resolvePatientUUID(req.params.patient_id);
    if (!resolvedId) {
      return res.status(404).json({ error: 'Patient not found.' });
    }

    const { data: casesheets, error } = await supabase
      .from('casesheets')
      .select('*')
      .eq('patient_id', resolvedId)
      .order('casesheet_date', { ascending: false });

    if (error) throw error;

    const mapped = (casesheets || []).map(cs => {
      const d = cs.data || {};
      return {
        ...cs,
        disease: d.finalDiag || d.provisionalDiag || d.fs_diag || d.complaints || 'N/A'
      };
    });

    res.json(mapped);
  } catch (err) {
    console.error('GET /api/casesheets/:patient_id error:', err);
    res.status(500).json({ error: 'Failed to fetch casesheets.' });
  }
});

app.post('/api/casesheets', authenticateToken, async (req, res) => {
  const { patient_id, casesheet_type, data } = req.body || {};
  if (!patient_id || !data) {
    return res.status(400).json({ error: 'patient_id and data are required.' });
  }

  try {
    const resolvedPatientId = await resolvePatientUUID(patient_id);
    if (!resolvedPatientId) {
      return res.status(404).json({ error: 'Patient not found.' });
    }

    const { data: casesheet, error } = await supabase
      .from('casesheets')
      .insert([{
        patient_id: resolvedPatientId,
        casesheet_type: casesheet_type || 'Initial',
        data
      }])
      .select()
      .single();

    if (error) throw error;
    res.status(201).json({ message: 'Casesheet saved successfully.', casesheet });
  } catch (err) {
    console.error('POST /api/casesheets error:', err);
    res.status(500).json({ error: 'Failed to save casesheet.' });
  }
});

// ============================================================
// APPOINTMENT ROUTES
// ============================================================

function splitDatetime(datetimeStr) {
  if (!datetimeStr) return { date: null, time: null };
  const d = new Date(datetimeStr);
  if (isNaN(d.getTime())) return { date: null, time: null };
  const date = d.toLocaleDateString('sv-SE');
  const time = d.toTimeString().slice(0, 5);
  return { date, time };
}

function mergeDateTime(dateStr, timeStr) {
  if (!dateStr) return null;
  const cleanTime = timeStr && timeStr.trim() ? timeStr.trim() : '10:00';
  const [year, month, day] = dateStr.split('-').map(Number);
  const [hours, minutes] = cleanTime.split(':').map(Number);
  const d = new Date(year, month - 1, day, hours || 0, minutes || 0, 0, 0);
  return d.toISOString();
}

const VALID_TYPES = ['Consultation', 'Follow-up', 'Emergency'];
const VALID_STATUSES = ['Scheduled', 'Confirmed', 'Completed', 'Cancelled', 'No Show'];

function normalizeType(type) {
  if (!type) return 'Consultation';
  const lower = String(type).toLowerCase();
  if (lower.includes('follow')) return 'Follow-up';
  if (lower.includes('emerg')) return 'Emergency';
  const found = VALID_TYPES.find(t => t.toLowerCase() === lower);
  return found || 'Consultation';
}

function normalizeStatus(status) {
  if (!status) return 'Scheduled';
  const lower = String(status).toLowerCase();
  if (lower === 'pending') return 'Scheduled';
  if (lower === 'attended') return 'Completed';
  const found = VALID_STATUSES.find(s => s.toLowerCase() === lower);
  return found || 'Scheduled';
}

function packNotesWithDoctor(notes, doctor) {
  const cleanNotes = (notes || '').replace(/\[Doctor:[^\]]+\]\s*/g, '').trim();
  if (doctor && String(doctor).trim()) {
    return cleanNotes ? `[Doctor: ${doctor.trim()}] ${cleanNotes}` : `[Doctor: ${doctor.trim()}]`;
  }
  return cleanNotes || null;
}

function extractDoctorFromAppointment(a, defaultDoctor) {
  if (a.users && a.users.full_name) return a.users.full_name;
  if (a.notes) {
    const match = a.notes.match(/\[Doctor:\s*([^\]]+)\]/);
    if (match) return match[1].trim();
  }
  return defaultDoctor || 'Dr. Priya S.';
}

function cleanAppointmentNotes(notes) {
  if (!notes) return null;
  const stripped = notes.replace(/\[Doctor:[^\]]+\]\s*/g, '').trim();
  return stripped || null;
}

app.get('/api/appointments', authenticateToken, async (req, res) => {
  try {
    const settings = await readClinicSettings();
    const { data: appointments, error } = await supabase
      .from('appointments')
      .select('*, patients(name, patient_code), users(full_name)')
      .order('appointment_datetime', { ascending: true });

    if (error) throw error;

    const mapped = (appointments || []).map(a => {
      const { date, time } = splitDatetime(a.appointment_datetime);
      return {
        ...a,
        date,
        time,
        patient_name: a.patients ? a.patients.name : 'Unknown',
        patient_code: a.patients ? a.patients.patient_code : null,
        doctor: extractDoctorFromAppointment(a, settings.primary_doctor),
        notes: cleanAppointmentNotes(a.notes)
      };
    });

    res.json(mapped);
  } catch (err) {
    console.error('GET /api/appointments error:', err);
    res.status(500).json({ error: 'Failed to fetch appointments.' });
  }
});

app.post('/api/appointments', authenticateToken, async (req, res) => {
  const { patient_id, patient_name, doctor, date, time, type, status, notes, follow_up_required, follow_up_date } = req.body || {};

  if ((!patient_id && !patient_name) || !date) {
    return res.status(400).json({ error: 'patient_id (or patient_name) and date are required.' });
  }

  try {
    let resolvedPatientId = await resolvePatientUUID(patient_id);

    // Also allow matching by patient_name if ID wasn't passed
    if (!resolvedPatientId && patient_name) {
      const { data: patMatch } = await supabase
        .from('patients')
        .select('id')
        .ilike('name', String(patient_name).trim())
        .limit(1);
      if (patMatch && patMatch[0]) resolvedPatientId = patMatch[0].id;
    }

    if (!resolvedPatientId) {
      return res.status(404).json({ error: 'Patient not found. Please select a registered patient.' });
    }

    const doctorUserId = await resolveDoctorUserId(doctor);
    const appointment_datetime = mergeDateTime(date, time);
    const follow_up_dt = follow_up_date ? new Date(follow_up_date).toISOString() : null;

    const { data: created, error } = await supabase
      .from('appointments')
      .insert([{
        patient_id: resolvedPatientId,
        doctor_id: doctorUserId,
        appointment_datetime,
        type: normalizeType(type),
        status: normalizeStatus(status),
        notes: packNotesWithDoctor(notes, doctorUserId ? null : doctor),
        follow_up_required: Boolean(follow_up_required),
        follow_up_date: follow_up_dt
      }])
      .select()
      .single();

    if (error) throw error;
    const { date: outDate, time: outTime } = splitDatetime(created.appointment_datetime);
    res.status(201).json({
      message: 'Appointment scheduled successfully.',
      appointment: { ...created, date: outDate, time: outTime, doctor: doctor || 'Dr. Priya S.' }
    });
  } catch (err) {
    console.error('POST /api/appointments error:', err);
    res.status(500).json({ error: 'Failed to schedule appointment.' });
  }
});

app.patch('/api/appointments/:id/status', authenticateToken, async (req, res) => {
  if (!isUUID(req.params.id)) return res.status(400).json({ error: 'Invalid appointment ID.' });
  const { status } = req.body || {};
  const normalizedStatus = normalizeStatus(status);

  try {
    const { error } = await supabase
      .from('appointments')
      .update({ status: normalizedStatus, updated_at: new Date().toISOString() })
      .eq('id', req.params.id);

    if (error) throw error;
    res.json({ message: 'Appointment status updated.', status: normalizedStatus });
  } catch (err) {
    console.error('PATCH /api/appointments/:id/status error:', err);
    res.status(500).json({ error: 'Failed to update appointment status.' });
  }
});

app.put('/api/appointments/:id', authenticateToken, async (req, res) => {
  if (!isUUID(req.params.id)) return res.status(400).json({ error: 'Invalid appointment ID.' });
  const { doctor, date, time, type, status, notes, follow_up_required, follow_up_date } = req.body || {};

  try {
    const updates = { updated_at: new Date().toISOString() };
    if (date) updates.appointment_datetime = mergeDateTime(date, time);
    if (type !== undefined) updates.type = normalizeType(type);
    if (status !== undefined) updates.status = normalizeStatus(status);
    if (follow_up_required !== undefined) updates.follow_up_required = Boolean(follow_up_required);
    if (follow_up_date !== undefined) updates.follow_up_date = follow_up_date ? new Date(follow_up_date).toISOString() : null;

    if (doctor !== undefined) {
      const doctorUserId = await resolveDoctorUserId(doctor);
      updates.doctor_id = doctorUserId;
      updates.notes = packNotesWithDoctor(notes, doctorUserId ? null : doctor);
    } else if (notes !== undefined) {
      updates.notes = notes;
    }

    const { data, error } = await supabase
      .from('appointments')
      .update(updates)
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) throw error;
    res.json({ message: 'Appointment updated.', appointment: data });
  } catch (err) {
    console.error('PUT /api/appointments/:id error:', err);
    res.status(500).json({ error: 'Failed to update appointment.' });
  }
});

app.delete('/api/appointments/:id', authenticateToken, async (req, res) => {
  if (!isUUID(req.params.id)) return res.status(400).json({ error: 'Invalid appointment ID.' });
  try {
    const { error } = await supabase
      .from('appointments')
      .delete()
      .eq('id', req.params.id);

    if (error) throw error;
    res.json({ message: 'Appointment deleted.' });
  } catch (err) {
    console.error('DELETE /api/appointments/:id error:', err);
    res.status(500).json({ error: 'Failed to delete appointment.' });
  }
});

// ============================================================
// MEDICINES INVENTORY ROUTES
// ============================================================

app.get('/api/medicines', authenticateToken, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('medicines')
      .select('*')
      .order('name', { ascending: true });
    if (error) throw error;
    res.json(data || []);
  } catch (err) {
    console.error('GET /api/medicines error:', err);
    res.status(500).json({ error: 'Failed to fetch medicines.' });
  }
});

app.post('/api/medicines', authenticateToken, async (req, res) => {
  const { name, potency, type, stock_quantity, price_per_unit } = req.body || {};
  if (!name || !String(name).trim()) {
    return res.status(400).json({ error: 'Medicine name is required.' });
  }

  try {
    const cleanName = String(name).trim();
    const { data: existing } = await supabase
      .from('medicines')
      .select('*')
      .ilike('name', cleanName)
      .maybeSingle();

    if (existing) {
      const { data, error } = await supabase
        .from('medicines')
        .update({
          potency: potency ?? existing.potency,
          type: type ?? existing.type,
          stock_quantity: stock_quantity !== undefined ? parseInt(stock_quantity, 10) || 0 : existing.stock_quantity,
          price_per_unit: price_per_unit !== undefined ? parseFloat(price_per_unit) || 0 : existing.price_per_unit,
          updated_at: new Date().toISOString()
        })
        .eq('id', existing.id)
        .select()
        .single();
      if (error) throw error;
      return res.json({ message: 'Medicine updated.', medicine: data });
    }

    const { data, error } = await supabase
      .from('medicines')
      .insert([{
        name: cleanName,
        potency: potency || null,
        type: type || 'Dilution',
        stock_quantity: parseInt(stock_quantity, 10) || 0,
        price_per_unit: parseFloat(price_per_unit) || 150
      }])
      .select()
      .single();

    if (error) throw error;
    res.status(201).json({ message: 'Medicine added.', medicine: data });
  } catch (err) {
    console.error('POST /api/medicines error:', err);
    res.status(500).json({ error: 'Failed to save medicine.' });
  }
});

app.put('/api/medicines/:id', authenticateToken, async (req, res) => {
  if (!isUUID(req.params.id)) return res.status(400).json({ error: 'Invalid medicine ID.' });
  const { name, potency, type, stock_quantity, price_per_unit } = req.body || {};
  try {
    const updates = { updated_at: new Date().toISOString() };
    if (name !== undefined) updates.name = String(name).trim();
    if (potency !== undefined) updates.potency = potency;
    if (type !== undefined) updates.type = type;
    if (stock_quantity !== undefined) updates.stock_quantity = parseInt(stock_quantity, 10) || 0;
    if (price_per_unit !== undefined) updates.price_per_unit = parseFloat(price_per_unit) || 0;

    const { data, error } = await supabase
      .from('medicines')
      .update(updates)
      .eq('id', req.params.id)
      .select()
      .single();
    if (error) throw error;
    res.json({ message: 'Medicine updated.', medicine: data });
  } catch (err) {
    console.error('PUT /api/medicines/:id error:', err);
    res.status(500).json({ error: 'Failed to update medicine.' });
  }
});

app.delete('/api/medicines/:id', authenticateToken, async (req, res) => {
  if (!isUUID(req.params.id)) return res.status(400).json({ error: 'Invalid medicine ID.' });
  try {
    const { error } = await supabase.from('medicines').delete().eq('id', req.params.id);
    if (error) throw error;
    res.json({ message: 'Medicine deleted.' });
  } catch (err) {
    console.error('DELETE /api/medicines/:id error:', err);
    res.status(500).json({ error: 'Failed to delete medicine.' });
  }
});

// ============================================================
// BILLING ROUTES
// ============================================================

async function generateBillNumber() {
  const { data } = await supabase
    .from('bills')
    .select('bill_number')
    .order('created_at', { ascending: false })
    .limit(50);

  let maxNum = 0;
  (data || []).forEach(b => {
    const m = String(b.bill_number || '').match(/INV-(\d+)/);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  });
  return `INV-${String(maxNum + 1).padStart(6, '0')}`;
}

function normalizePaymentMode(mode) {
  if (!mode) return 'Cash';
  const m = String(mode).toLowerCase();
  if (m.includes('upi') || m.includes('gpay') || m.includes('phonepe')) return 'UPI';
  if (m.includes('card') || m.includes('debit') || m.includes('credit')) return 'Card';
  if (m.includes('bank') || m.includes('neft') || m.includes('rtgs')) return 'Bank Transfer';
  if (m.includes('cash')) return 'Cash';
  return 'Cash';
}

app.post('/api/billing', authenticateToken, async (req, res) => {
  const {
    patient_id,
    total_amount,
    items_json,
    subtotal_amount,
    discount_amount,
    tax_amount,
    payment_mode,
    status
  } = req.body || {};

  if (!patient_id || total_amount === undefined) {
    return res.status(400).json({ error: 'patient_id and total_amount are required.' });
  }

  let items = items_json;
  if (typeof items_json === 'string') {
    try { items = JSON.parse(items_json); } catch { items = []; }
  }
  if (!Array.isArray(items)) items = [];

  const VALID_BILL_STATUSES = ['Pending', 'Paid', 'Cancelled'];
  const safePaymentMode = normalizePaymentMode(payment_mode);
  const safeBillStatus = VALID_BILL_STATUSES.includes(status) ? status : 'Paid';

  try {
    const resolvedPatientId = await resolvePatientUUID(patient_id);
    if (!resolvedPatientId) {
      return res.status(404).json({ error: 'Patient not found.' });
    }

    const bill_number = await generateBillNumber();

    const { data: bill, error: billError } = await supabase
      .from('bills')
      .insert([{
        bill_number,
        patient_id: resolvedPatientId,
        total_amount: parseFloat(total_amount) || 0,
        subtotal_amount: parseFloat(subtotal_amount ?? total_amount) || 0,
        discount_amount: parseFloat(discount_amount || 0) || 0,
        tax_amount: parseFloat(tax_amount || 0) || 0,
        payment_mode: safePaymentMode,
        status: safeBillStatus
      }])
      .select()
      .single();

    if (billError) throw billError;

    if (items.length > 0) {
      const billItems = items.map(item => {
        const qty = parseInt(item.quantity, 10) || 1;
        const unitPrice = parseFloat(item.price ?? item.unit_price ?? item.amount ?? 0) || 0;
        return {
          bill_id: bill.id,
          description: item.name || item.medicine || item.description || 'Item',
          quantity: qty,
          unit_price: unitPrice,
          total_price: parseFloat((qty * unitPrice).toFixed(2))
        };
      });

      const { error: itemsError } = await supabase
        .from('bill_items')
        .insert(billItems);

      if (itemsError) throw itemsError;
    }

    res.status(201).json({
      message: 'Invoice saved successfully.',
      bill_id: bill.id,
      bill_number: bill.bill_number,
      bill
    });
  } catch (err) {
    console.error('POST /api/billing error:', err);
    res.status(500).json({ error: 'Failed to save invoice.' });
  }
});

app.get('/api/billing', authenticateToken, async (req, res) => {
  try {
    const { data: bills, error } = await supabase
      .from('bills')
      .select('*, bill_items(*), patients(name, patient_code)')
      .order('bill_date', { ascending: false });

    if (error) throw error;

    const mapped = (bills || []).map(b => ({
      ...b,
      date: b.bill_date,
      patient_name: b.patients ? b.patients.name : 'Unknown',
      patient_code: b.patients ? b.patients.patient_code : null,
      items_json: b.bill_items || []
    }));

    res.json(mapped);
  } catch (err) {
    console.error('GET /api/billing error:', err);
    res.status(500).json({ error: 'Failed to fetch billing records.' });
  }
});

app.patch('/api/billing/:id/status', authenticateToken, async (req, res) => {
  if (!isUUID(req.params.id)) return res.status(400).json({ error: 'Invalid bill ID.' });
  const { status, payment_mode } = req.body || {};
  const VALID_BILL_STATUSES = ['Pending', 'Paid', 'Cancelled'];
  if (status && !VALID_BILL_STATUSES.includes(status)) {
    return res.status(400).json({ error: 'Invalid bill status.' });
  }

  try {
    const updates = { updated_at: new Date().toISOString() };
    if (status) updates.status = status;
    if (payment_mode) updates.payment_mode = normalizePaymentMode(payment_mode);

    const { data, error } = await supabase
      .from('bills')
      .update(updates)
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) throw error;
    res.json({ message: 'Invoice updated.', bill: data });
  } catch (err) {
    console.error('PATCH /api/billing/:id/status error:', err);
    res.status(500).json({ error: 'Failed to update invoice.' });
  }
});

// ============================================================
// PRESCRIPTIONS ROUTES
// ============================================================

app.get('/api/prescriptions', authenticateToken, async (req, res) => {
  try {
    const { data: prescriptions, error } = await supabase
      .from('prescriptions')
      .select('*, prescription_items(*), patients(name, patient_code)')
      .order('prescription_date', { ascending: false });

    if (error) throw error;

    const mapped = (prescriptions || []).map(p => ({
      ...p,
      patient_name: p.patients ? p.patients.name : 'Unknown',
      patient_code: p.patients ? p.patients.patient_code : null,
      items: p.prescription_items || []
    }));

    res.json(mapped);
  } catch (err) {
    console.error('GET /api/prescriptions error:', err);
    res.status(500).json({ error: 'Failed to fetch prescriptions.' });
  }
});

app.post('/api/prescriptions', authenticateToken, async (req, res) => {
  const {
    patient_id,
    patient_name,
    appointment_id,
    symptoms_observed,
    diagnosis,
    advice,
    next_visit_date,
    items,
    medicine,
    dosage,
    frequency
  } = req.body || {};

  if (!patient_id && !patient_name) {
    return res.status(400).json({ error: 'patient_id or patient_name is required.' });
  }

  try {
    let resolvedPatientId = await resolvePatientUUID(patient_id);
    if (!resolvedPatientId && patient_name) {
      const { data: patMatch } = await supabase
        .from('patients')
        .select('id')
        .ilike('name', String(patient_name).trim())
        .limit(1);
      if (patMatch && patMatch[0]) resolvedPatientId = patMatch[0].id;
    }

    if (!resolvedPatientId) {
      return res.status(404).json({ error: 'Patient not found. Please select a registered patient.' });
    }

    const formattedAdvice = advice || (medicine
      ? `${medicine}${dosage ? ' — ' + dosage : ''}${frequency ? ' (' + frequency + ')' : ''}`
      : null);

    const { data: prescription, error: prescError } = await supabase
      .from('prescriptions')
      .insert([{
        patient_id: resolvedPatientId,
        appointment_id: isUUID(appointment_id) ? appointment_id : null,
        symptoms_observed: symptoms_observed || null,
        diagnosis: diagnosis || null,
        advice: formattedAdvice,
        next_visit_date: next_visit_date ? new Date(next_visit_date).toISOString() : null
      }])
      .select()
      .single();

    if (prescError) throw prescError;

    const itemsToInsert = Array.isArray(items) && items.length > 0
      ? items
      : (medicine ? [{ medicine_name: medicine, dosage: dosage || '—', frequency: frequency || '—' }] : []);

    if (itemsToInsert.length > 0) {
      const prescItems = itemsToInsert.map(item => ({
        prescription_id: prescription.id,
        medicine_name: item.medicine_name || item.name || 'Unknown',
        medicine_id: isUUID(item.medicine_id) ? item.medicine_id : null,
        dosage: item.dosage || '—',
        frequency: item.frequency || '—',
        duration: item.duration || null,
        instructions: item.instructions || null
      }));

      const { error: itemsError } = await supabase
        .from('prescription_items')
        .insert(prescItems);

      if (itemsError) throw itemsError;
    }

    res.status(201).json({
      message: 'Prescription saved successfully.',
      prescription_id: prescription.id,
      prescription
    });
  } catch (err) {
    console.error('POST /api/prescriptions error:', err);
    res.status(500).json({ error: 'Failed to save prescription.' });
  }
});

app.patch('/api/prescriptions/:id', authenticateToken, async (req, res) => {
  if (!isUUID(req.params.id)) return res.status(400).json({ error: 'Invalid prescription ID.' });
  const { symptoms_observed, diagnosis, advice, next_visit_date } = req.body || {};
  try {
    const updates = { updated_at: new Date().toISOString() };
    if (symptoms_observed !== undefined) updates.symptoms_observed = symptoms_observed;
    if (diagnosis !== undefined) updates.diagnosis = diagnosis;
    if (advice !== undefined) updates.advice = advice;
    if (next_visit_date !== undefined) updates.next_visit_date = next_visit_date ? new Date(next_visit_date).toISOString() : null;

    const { data, error } = await supabase
      .from('prescriptions')
      .update(updates)
      .eq('id', req.params.id)
      .select()
      .single();
    if (error) throw error;
    res.json({ message: 'Prescription updated.', prescription: data });
  } catch (err) {
    console.error('PATCH /api/prescriptions/:id error:', err);
    res.status(500).json({ error: 'Failed to update prescription.' });
  }
});

app.delete('/api/prescriptions/:id', authenticateToken, async (req, res) => {
  if (!isUUID(req.params.id)) return res.status(400).json({ error: 'Invalid prescription ID.' });
  try {
    await supabase.from('prescription_items').delete().eq('prescription_id', req.params.id);
    const { error } = await supabase.from('prescriptions').delete().eq('id', req.params.id);
    if (error) throw error;
    res.json({ message: 'Prescription deleted.' });
  } catch (err) {
    console.error('DELETE /api/prescriptions/:id error:', err);
    res.status(500).json({ error: 'Failed to delete prescription.' });
  }
});

// ============================================================
// COMMUNICATIONS ROUTES
// ============================================================

app.get('/api/communications', authenticateToken, async (req, res) => {
  try {
    const { data: logs, error } = await supabase
      .from('communications')
      .select('*, patients(name)')
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) throw error;

    const mapped = (logs || []).map(l => ({
      ...l,
      recipients: l.recipient_address,
      message: l.message_content,
      sent_at: l.sent_at || l.created_at,
      patient_name: l.patients ? l.patients.name : null
    }));

    res.json(mapped);
  } catch (err) {
    console.error('GET /api/communications error:', err);
    res.status(500).json({ error: 'Failed to fetch communication logs.' });
  }
});

app.post('/api/communications', authenticateToken, async (req, res) => {
  const {
    channel,
    recipients,
    recipient_address,
    message,
    message_content,
    subject,
    patient_id
  } = req.body || {};

  const finalChannel = channel;
  const finalRecipient = recipient_address || recipients;
  const finalMessage = message_content || message;

  if (!finalChannel || !finalRecipient || !finalMessage) {
    return res.status(400).json({ error: 'channel, recipients, and message are required.' });
  }

  const VALID_CHANNELS = ['WhatsApp', 'Email', 'SMS'];
  if (!VALID_CHANNELS.includes(finalChannel)) {
    return res.status(400).json({
      error: `Invalid channel. Must be one of: ${VALID_CHANNELS.join(', ')}`
    });
  }

  try {
    const resolvedPatientId = await resolvePatientUUID(patient_id);

    const { error } = await supabase
      .from('communications')
      .insert([{
        channel: finalChannel,
        recipient_address: finalRecipient,
        message_content: finalMessage,
        subject: subject || null,
        patient_id: resolvedPatientId || null,
        status: 'Logged',
        sent_at: new Date().toISOString()
      }]);

    if (error) {
      // Fallback if DB CHECK constraint only allows 'Sent'
      const { error: retryErr } = await supabase
        .from('communications')
        .insert([{
          channel: finalChannel,
          recipient_address: finalRecipient,
          message_content: finalMessage,
          subject: subject || null,
          patient_id: resolvedPatientId || null,
          status: 'Sent',
          sent_at: new Date().toISOString()
        }]);
      if (retryErr) throw retryErr;
    }

    res.status(201).json({
      message: 'Communication logged successfully.',
      delivery_mode: 'logged'
    });
  } catch (err) {
    console.error('POST /api/communications error:', err);
    res.status(500).json({ error: 'Failed to log communication.' });
  }
});

// ============================================================
// STATIC FILES
// ============================================================
app.use(express.static(path.join(__dirname, '..', 'frontend')));

// ============================================================
// START SERVER
// ============================================================
if (require.main === module) {
  initDb().then(() => {
    app.listen(PORT, () => {
      console.log(`Server running on http://localhost:${PORT}`);
    });
  }).catch(err => {
    console.error('Failed to connect to Supabase:', err.message);
    process.exit(1);
  });
}

module.exports = app;
