/* ============================================================
   Jireh Homeopathy — Dashboard Script
   ============================================================ */

if (typeof DOMPurify === 'undefined') {
  console.warn("DOMPurify not loaded, providing a fallback.");
  window.DOMPurify = { sanitize: (str) => str };
}

// Centralized API configuration: works seamlessly on localhost, Render static site, Render web service, or any custom domain.
const API_URL = (() => {
  if (window.location.protocol === "file:") return "http://localhost:5000/api";
  if ((window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1") && window.location.port !== "5000") {
    return "http://localhost:5000/api";
  }
  if (window.location.hostname === "homeo-clinic-patient-management-1.onrender.com") {
    return "https://homeo-clinic-patient-management.onrender.com/api";
  }
  return `${window.location.origin}/api`;
})();

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function handleUnauthorized(res) {
  if (res && (res.status === 401 || res.status === 403)) {
    localStorage.removeItem("token");
    if (window.location.pathname.indexOf("login.html") === -1) {
      window.location.href = "login.html";
    }
    return true;
  }
  return false;
}

// ── DATA ──────────────────────────────────────────────────────
const APPOINTMENTS = [];
const PAST_APPOINTMENTS = [];
const PATIENT_DATA = { total: 0, new: 0, repeat: 0, old: 0 };
const PATIENTS = [];
const FOLLOWUPS = [];
const CHART_DATA = {
  weekly:  { labels: ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"], values: [0,0,0,0,0,0,0] },
  monthly: { labels: ["Jan","Feb","Mar","Apr","May","Jun","Jul"], values: [0,0,0,0,0,0,0] },
};
const MEDICINE_DATA = [];
let MEDICINES_LIST = [];
let CLINIC_SETTINGS = {
  clinic_name: localStorage.getItem("clinic-name") || "Jireh Homeopathy",
  primary_doctor: localStorage.getItem("doctor-name") || "Dr. Priya S.",
  clinic_email: "contact@jirehhomeopathy.com",
  clinic_phone: "+91 98765 43210",
  clinic_address: "123, Wellness Road, Health City, Kerala - 682001",
  tax_rate: 0,
  email_notifications: true,
  auto_backup: true,
  doctors: [
    { name: "Dr. Priya S.", charge: 350 },
    { name: "Dr. Arjun K.", charge: 300 }
  ]
};


// ── UTILITIES ─────────────────────────────────────────────────
function getInitials(name) {
  return name.split(" ").slice(0,2).map(w => w[0]).join("").toUpperCase();
}

function getLocalISODate(dateVal) {
  if (!dateVal) return '';
  const d = new Date(dateVal);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('sv-SE');
}

function showToast(msg, type = "success") {
  const t = document.getElementById("toast");
  if (!t) {
    console.log(`Toast (${type}): ${msg}`);
    return;
  }
  t.textContent = "";
  const icon = document.createElement("i");
  icon.className = type === "success" ? "fa-solid fa-circle-check" : "fa-solid fa-circle-xmark";
  t.appendChild(icon);
  t.appendChild(document.createTextNode(" " + msg));
  t.className = `toast show ${type}`;
  clearTimeout(t._timer);
  t._timer = setTimeout(() => { t.className = "toast"; }, 3200);
}

// ── COUNTER ANIMATION ─────────────────────────────────────────
function animateCounter(el) {
  const target = parseInt(el.dataset.target, 10);
  const prefix = el.dataset.prefix || "";
  const duration = 1200;
  const step = 16;
  const increment = target / (duration / step);
  let current = 0;
  const timer = setInterval(() => {
    current = Math.min(current + increment, target);
    el.textContent = prefix + (target > 999
      ? Math.floor(current).toLocaleString("en-IN")
      : Math.floor(current));
    if (current >= target) clearInterval(timer);
  }, step);
}

function initCounters() {
  // Only animate remaining stat-value elements (follow-ups + revenue)
  document.querySelectorAll(".stat-value[data-target]").forEach(el => animateCounter(el));
  // Update apt count badge
  const badge = document.getElementById("aptCount");
  if (badge) badge.textContent = APPOINTMENTS.length;
}

// ── DONUT CHART ───────────────────────────────────────────────
function renderDonutChart() {
  const { total, new: n, repeat: r, old: o } = PATIENT_DATA;
  const circumference = 2 * Math.PI * 62; // r=62
  const segs = [
    { id: "seg-new",    val: n },
    { id: "seg-repeat", val: r },
    { id: "seg-old",    val: o },
  ];

  let offset = 0;
  segs.forEach(({ id, val }) => {
    const el = document.getElementById(id);
    if (!el) return;
    const dash = (val / total) * circumference;
    el.style.strokeDasharray  = `0 ${circumference}`;
    el.style.strokeDashoffset = -offset;
    setTimeout(() => {
      el.style.strokeDasharray = `${dash} ${circumference - dash}`;
    }, 80);
    offset += dash;
  });

  const totalEl = document.getElementById("donutTotal");
  if (totalEl) {
    let c = 0;
    const inc = total / 75;
    const t = setInterval(() => {
      c = Math.min(c + inc, total);
      totalEl.textContent = Math.floor(c).toLocaleString("en-IN");
      if (c >= total) clearInterval(t);
    }, 16);
  }

  [["leg-new", n], ["leg-repeat", r], ["leg-old", o]].forEach(([id, val]) => {
    const el = document.getElementById(id);
    if (!el) return;
    let c = 0; const inc = val / 75;
    const t = setInterval(() => {
      c = Math.min(c + inc, val);
      el.textContent = Math.floor(c);
      if (c >= val) clearInterval(t);
    }, 16);
  });
}

// ── APT STATUS CHART ───────────────────────────────────────
function renderAptStatusChart() {
  const counts = { confirmed: 0, pending: 0, cancelled: 0 };
  const todayStr = getLocalISODate(new Date());
  const todayApts = APPOINTMENTS.filter(a => {
    if (!a.date) return false;
    return String(a.date).slice(0, 10) === todayStr;
  });

  todayApts.forEach(a => {
    const s = (a.status || 'scheduled').toLowerCase();
    if (s === 'confirmed' || s === 'completed' || s === 'attended') counts.confirmed++;
    else if (s === 'cancelled' || s === 'no show' || s === 'no-show') counts.cancelled++;
    else counts.pending++;
  });
  const total = todayApts.length;

  const totalEl = document.getElementById("aptStatusTotal");
  if (totalEl) totalEl.textContent = `${total} total`;

  const statuses = ["confirmed", "pending", "cancelled"];
  statuses.forEach(s => {
    const fill  = document.getElementById(`bar-${s}`);
    const count = document.getElementById(`cnt-${s}`);
    if (!fill || !count) return;
    count.textContent = counts[s];
    const pct = total ? Math.round((counts[s] / total) * 100) : 0;
    setTimeout(() => { fill.style.width = pct + "%"; }, 120);
  });
}

// ── APPOINTMENTS TABLE ────────────────────────────────────────
function renderAppointments(filter = "all") {
  const tbody = document.getElementById("appointmentsBody");
  if (!tbody) return;

  const isDashboard = !!document.getElementById("card-apt-status");
  const todayStr = getLocalISODate(new Date());

  let rows = APPOINTMENTS;
  if (isDashboard) {
    rows = APPOINTMENTS.filter(a => {
      if (!a.date) return false;
      const aptDate = typeof a.date === 'string' ? a.date.slice(0, 10) : getLocalISODate(new Date(a.date));
      return aptDate === todayStr;
    });
  }

  if (filter === "upcoming") {
    rows = rows.filter(a => {
      const s = (a.status || '').toLowerCase();
      return s !== "cancelled" && s !== "completed" && s !== "attended" && s !== "no show";
    });
  } else if (filter !== "all") {
    rows = rows.filter(a => {
      const s = (a.status || '').toLowerCase();
      if (filter.toLowerCase() === 'pending') return s === 'pending' || s === 'scheduled';
      return s === filter.toLowerCase();
    });
  }

  const statusColor = (status) => {
    const s = (status || '').toLowerCase();
    if (s === 'completed' || s === 'attended') return 'rgba(16,185,129,0.15)';
    if (s === 'cancelled' || s === 'no show' || s === 'no-show') return 'rgba(239,68,68,0.15)';
    if (s === 'confirmed' || s === 'upcoming' || s === 'scheduled') return 'rgba(59,130,246,0.15)';
    return 'transparent';
  };

  if (rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:2rem;color:var(--muted)">No appointments found.</td></tr>`;
    const badge = document.getElementById("aptCount");
    if (badge) badge.textContent = 0;
    return;
  }

  tbody.innerHTML = rows.map((a, i) => {
    const statusLower = (a.status || 'scheduled').toLowerCase();
    const badgeClass = statusLower === 'attended' || statusLower === 'completed' ? 'completed'
      : statusLower === 'cancelled' || statusLower === 'no show' ? 'cancelled'
      : statusLower === 'confirmed' ? 'confirmed'
      : 'pending';
    const aptId = escapeHtml(a.id);
    const pName = escapeHtml(a.name || a.patient_name || 'Patient');
    const docName = escapeHtml(a.doctor || 'Dr. Priya S.');
    const aptType = escapeHtml(a.type || 'Consultation');
    const aptTime = escapeHtml((a.date && !isDashboard ? `${a.date} ` : '') + (a.time || '10:00'));

    return `
    <tr style="background:${statusColor(a.status)}">
      <td>${String(i + 1).padStart(2,"0")}</td>
      <td><strong>${pName}</strong></td>
      <td><i class="fa-regular fa-clock" style="color:var(--muted);margin-right:5px"></i>${aptTime}</td>
      <td>${docName}</td>
      <td>${aptType}</td>
      <td>
        <select class="status-select badge badge-${badgeClass}" data-id="${aptId}">
          <option value="Scheduled" ${statusLower === 'scheduled' || statusLower === 'pending' ? 'selected' : ''}>Scheduled</option>
          <option value="Confirmed" ${statusLower === 'confirmed' ? 'selected' : ''}>Confirmed</option>
          <option value="Completed" ${statusLower === 'completed' || statusLower === 'attended' ? 'selected' : ''}>Completed</option>
          <option value="Cancelled" ${statusLower === 'cancelled' ? 'selected' : ''}>Cancelled</option>
          <option value="No Show" ${statusLower === 'no show' ? 'selected' : ''}>No Show</option>
        </select>
      </td>
      <td>
        <button class="tbl-action" title="Open Follow-up Case Sheet" aria-label="Follow-up Case Sheet for ${pName}" onclick="window.location.href='register.html?id=${escapeHtml(a.patient_id)}&followup=true'" style="color:#10b981"><i class="fa-solid fa-file-circle-plus"></i></button>
        <button class="tbl-action btn-view-apt" title="View" aria-label="View ${pName}" data-id="${aptId}"><i class="fa-solid fa-eye"></i></button>
        <button class="tbl-action btn-edit-apt" title="Edit" aria-label="Edit ${pName}" data-id="${aptId}"><i class="fa-solid fa-pen-to-square"></i></button>
        <button class="tbl-action btn-delete-apt" title="Delete" aria-label="Delete ${pName}" data-id="${aptId}" style="color:#ef4444"><i class="fa-solid fa-trash"></i></button>
      </td>
    </tr>`;
  }).join("");

  const badge = document.getElementById("aptCount");
  if (badge) badge.textContent = rows.length;
}


// ── PAST APPOINTMENTS TABLE ───────────────────────────────────
function renderPastAppointments() {
  const tbody = document.getElementById("pastAppointmentsBody");
  if (!tbody) return;
  if (PAST_APPOINTMENTS.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:2rem;color:var(--muted)">No past appointments yet.</td></tr>`;
    return;
  }
  tbody.innerHTML = PAST_APPOINTMENTS.map(a => {
    const sLower = (a.status || 'completed').toLowerCase();
    const badgeCls = sLower === 'completed' || sLower === 'attended' ? 'completed'
      : sLower === 'cancelled' || sLower === 'no show' ? 'cancelled' : 'confirmed';
    const aptId = escapeHtml(a.id);
    return `
    <tr>
      <td><span class="badge" style="background:var(--bg);border:1px solid var(--border);color:var(--muted)">${escapeHtml(a.date || '—')}</span></td>
      <td><strong>${escapeHtml(a.name || a.patient_name || 'Patient')}</strong></td>
      <td><i class="fa-regular fa-clock" style="color:var(--muted);margin-right:5px"></i>${escapeHtml(a.time || '—')}</td>
      <td>${escapeHtml(a.doctor || 'Dr. Priya S.')}</td>
      <td>${escapeHtml(a.type || 'Consultation')}</td>
      <td><span class="badge badge-${badgeCls}">${escapeHtml(a.status || 'Completed')}</span></td>
      <td>
        <button class="tbl-action" title="Open Follow-up Case Sheet" onclick="window.location.href='register.html?id=${escapeHtml(a.patient_id)}&followup=true'" style="color:#10b981"><i class="fa-solid fa-file-circle-plus"></i></button>
        <button class="tbl-action btn-view-apt" title="View" data-id="${aptId}" onclick="const apt = APPOINTMENTS.find(x => String(x.id) === '${aptId}'); if(apt) showAptDetailsModal((apt.name||'Patient') + '\\'s Appointment', [apt]);"><i class="fa-solid fa-eye"></i></button>
      </td>
    </tr>`;
  }).join("");
}

// ── PATIENTS TABLE ──────────────────────────────────────────────
function renderPatients() {
  const tbody = document.getElementById("patientList");
  if (!tbody) return;
  if (PATIENTS.length === 0) {
    tbody.innerHTML = `<li class="patient-item" style="justify-content:center;color:var(--muted)">No patients registered yet.</li>`;
    return;
  }
  tbody.innerHTML = PATIENTS.slice(0, 8).map(p => `
    <li class="patient-item" role="listitem">
      <div class="patient-avatar" style="background:${escapeHtml(p.color)}">${escapeHtml(getInitials(p.name))}</div>
      <div class="patient-info">
        <div class="patient-name">${escapeHtml(p.name)}</div>
        <div class="patient-meta">${escapeHtml(p.age)} yrs &nbsp;·&nbsp; ${escapeHtml(p.condition)}</div>
      </div>
      <span class="patient-tag tag-${p.tag === 'new' ? 'new' : 'repeat'}">${p.tag === "new" ? "New" : "Returning"}</span>
    </li>`).join("");
}

// ── ALL PATIENTS TABLE (patients.html) ─────────────────────────
function renderAllPatients(patientsData) {
  const tbody = document.getElementById("allPatientsBody");
  if (!tbody) return;

  const data = patientsData || PATIENTS;

  const badge = document.getElementById("patientCountBadge");
  if (badge) badge.textContent = data.length;

  if (data.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:3rem;color:var(--muted)"><i class="fa-solid fa-users" style="font-size:2rem;margin-bottom:0.8rem;display:block;"></i>No patients registered yet.<br><a href="register.html" style="color:var(--accent);font-weight:600;">Register your first patient →</a></td></tr>`;
    return;
  }

  tbody.innerHTML = data.map(p => {
    const color = escapeHtml(p.color || '#60a5fa');
    const name = escapeHtml(p.name || 'Unknown');
    const age = escapeHtml(p.age || '—');
    const condition = escapeHtml(p.complaints || p.condition || '—');
    const tag = p.tag || 'new';
    const id = escapeHtml(p.id || '');

    let lastVisit = '—';
    const pApts = APPOINTMENTS.filter(a => a.patient_id === p.id || a.name === p.name);
    if (pApts.length > 0) {
      pApts.sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
      lastVisit = pApts[0].date ? getLocalISODate(pApts[0].date) : '—';
    } else if (p.created_at || p.registration_date) {
      const dStr = p.created_at || p.registration_date;
      lastVisit = dStr ? getLocalISODate(dStr) : '—';
    }

    return `<tr>
      <td><div class="patient-avatar" style="background:${color};width:32px;height:32px;font-size:12px;margin:auto;">${escapeHtml(getInitials(p.name || 'U'))}</div></td>
      <td><strong style="color:var(--accent); cursor:pointer" onclick="openPatientProfile('${id}')">${name}</strong></td>
      <td>${age}</td>
      <td>${condition}</td>
      <td><span class="badge" style="background:var(--bg);border:1px solid var(--border);color:var(--text);font-weight:500;">${escapeHtml(lastVisit)}</span></td>
      <td><span class="badge badge-${tag === 'new' ? 'confirmed' : 'pending'}">${tag === 'new' ? 'New' : 'Returning'}</span></td>
      <td>
        <div class="tbl-actions-group">
          <button class="tbl-action" title="View Profile" onclick="openPatientProfile('${id}')"><i class="fa-solid fa-eye"></i></button>
          <button class="tbl-action" title="View Case Sheet" onclick="window.location.href='register.html?id=${id}'"><i class="fa-solid fa-file-medical" style="color:var(--accent)" title="View Case Sheet"></i></button>
          <button class="tbl-action" title="Add Next Visit / Follow-Up" onclick="window.location.href='register.html?id=${id}&newVisit=true'" style="color: #10b981;"><i class="fa-solid fa-file-circle-plus"></i></button>
        </div>
      </td>
    </tr>`;
  }).join("");
}

async function openPatientProfile(id) {
  const p = PATIENTS.find(pat => pat.id == id || pat.patient_code === id || String(pat.id) === String(id));
  if (!p) return;

  const overlay = document.getElementById("patientDetailsModalOverlay");
  if (!overlay) return;

  // Populate Sidebar
  document.getElementById("detAvatar").textContent = getInitials(p.name);
  document.getElementById("detAvatar").style.background = p.color;
  document.getElementById("detName").textContent = p.name;
  // Show patient_code (PAT-000001) instead of raw UUID below the name
  const codeEl = document.getElementById("detCode");
  if (codeEl) codeEl.textContent = p.patient_code || (p.id ? p.id.slice(0, 8).toUpperCase() : "—");
  document.getElementById("detAge").textContent = p.age ? p.age + " yrs" : "—";
  const genderEl = document.getElementById("detGender");
  if (genderEl) genderEl.textContent = p.gender || "—";
  const phoneEl = document.getElementById("detPhone");
  if (phoneEl) phoneEl.textContent = p.phone || "—";
  // Use chief_complaints from new schema, with fallbacks for compatibility
  const condEl = document.getElementById("detCondition");
  if (condEl) condEl.textContent = p.chief_complaints || p.complaints || p.condition || "—";

  const billBtn = document.getElementById("detNewBillBtn");
  if (billBtn) {
    billBtn.onclick = () => window.location.href = `billing.html?id=${p.id}`;
  }

  const csBtn = document.getElementById("detCaseSheetBtn");
  if (csBtn) {
    csBtn.onclick = () => window.location.href = `register.html?id=${p.id}`;
  }

  // Setup Follow-Up Casesheet Button
  const followUpBtn = document.getElementById("detFollowUpBtn");
  if (followUpBtn) {
    followUpBtn.onclick = () => window.location.href = `register.html?id=${p.id}&followup=true`;
  }

  // Switch to history tab by default
  switchPatientTab('history');

  // Populate History (Real Data from Backend)
  const historyList = document.getElementById("detHistory");
  historyList.innerHTML = '<div style="text-align:center; padding:2rem; color:var(--muted)"><i class="fa-solid fa-spinner fa-spin" style="font-size:2rem;margin-bottom:0.5rem;display:block;"></i>Loading consultation history...</div>';

  try {
    const allApts = await getBackendAppointments();
    const allBills = await getBackendBilling();

    const patientApts = allApts.filter(a => a.patient_id === p.id || a.name === p.name);
    const patientBills = allBills.filter(b => b.patient_id === p.id);
    let patientPrescriptions = [];
    try {
      const allPresc = await getBackendPrescriptions();
      patientPrescriptions = allPresc.filter(pr => pr.patient_id === p.id);
    } catch (e) {
      console.error("Failed to load prescriptions", e);
    }

    // Combine into consultations list
    const consultations = [];

    patientApts.forEach(apt => {
      consultations.push({
        date: apt.date || 'Unknown Date',
        type: 'Appointment',
        title: `${apt.type || 'Consultation'} with ${apt.doctor || 'Doctor'}`,
        doctor: apt.doctor || 'Dr. Priya S.',
        status: apt.status || 'Confirmed',
        medicines: [],
        advice: ''
      });
    });

    patientBills.forEach(bill => {
      let billDate = 'Unknown Date';
      if (bill.date) {
        billDate = getLocalISODate(bill.date);
      }

      let medicines = [];
      try {
        medicines = typeof bill.items_json === 'string' ? JSON.parse(bill.items_json) : bill.items_json;
      } catch (e) {}

      // Try to find matching appointment on same date
      const matching = consultations.find(c => c.date === billDate);
      if (matching) {
        matching.medicines = matching.medicines.concat(medicines);
        matching.amount = bill.total_amount;
        matching.billId = bill.id;
      } else {
        consultations.push({
          date: billDate,
          type: 'Billing',
          title: `Invoice Generated (${bill.id})`,
          doctor: 'Dr. Priya S.',
          status: 'Completed',
          medicines: medicines,
          amount: bill.total_amount,
          billId: bill.id,
          advice: ''
        });
      }
    });

    // Load Casesheets
    const casesheetsContainer = document.getElementById("casesheetsContainer");
    if (casesheetsContainer) {
      casesheetsContainer.innerHTML = '<div style="text-align:center; color:var(--muted)">Loading documents...</div>';
      try {
        const token = localStorage.getItem("token");
        const csRes = await fetch(`${API_URL}/casesheets/${p.id}`, {
          headers: token ? { 'Authorization': `Bearer ${token}` } : {}
        });
        if (csRes.ok) {
          const casesheets = await csRes.json();
          if (casesheets.length === 0) {
            casesheetsContainer.innerHTML = '<div style="text-align:center; color:var(--muted); font-size: 13px; padding: 20px;">No documents available.</div>';
          } else {
            casesheetsContainer.innerHTML = casesheets.map(cs => `
              <div style="border: 1px solid var(--border); border-radius: 8px; padding: 12px; display: flex; justify-content: space-between; align-items: center; background: var(--surface);">
                <div>
                  <div style="font-weight: 600; font-size: 14px; color: var(--text);">${cs.casesheet_type} Casesheet</div>
                  <div style="font-size: 13px; color: var(--text); margin: 4px 0;">Diagnosis: ${cs.disease || 'N/A'}</div>
                  <div style="font-size: 12px; color: var(--muted);"><i class="fa-solid fa-calendar-days"></i> ${new Date(cs.casesheet_date).toLocaleDateString()}</div>
                </div>
                <button class="btn btn-ghost" onclick="window.location.href='register.html?id=${p.id}&casesheet_id=${cs.id}'" style="border: 1px solid var(--border); padding: 5px 10px; font-size: 12px;">
                  <i class="fa-solid fa-folder-open"></i> Open Case Sheet
                </button>
              </div>
            `).join('');
          }
        }
      } catch (err) {
        console.error("Failed to fetch casesheets:", err);
        casesheetsContainer.innerHTML = '<div style="color:var(--amber)">Failed to load documents.</div>';
      }
    }

    patientPrescriptions.forEach(presc => {
      let prescDate = 'Unknown Date';
      if (presc.created_at) {
        prescDate = getLocalISODate(presc.created_at);
      }

      const matching = consultations.find(c => c.date === prescDate);
      if (matching) {
        if (presc.advice) matching.advice = presc.advice;
      } else {
        consultations.push({
          date: prescDate,
          type: 'Prescription',
          title: `Prescription Generated`,
          doctor: 'Dr. Priya S.',
          status: 'Completed',
          medicines: [],
          advice: presc.advice || ''
        });
      }
    });

    // Sort by date descending
    consultations.sort((a, b) => new Date(b.date) - new Date(a.date));

    if (consultations.length === 0) {
      historyList.innerHTML = '<div style="text-align:center; padding:3rem; color:var(--muted)">No consultation history found for this patient.</div>';
    } else {
      historyList.innerHTML = consultations.map(c => {
        let medHtml = '';
        if (c.medicines && c.medicines.length > 0) {
          medHtml = `
            <div style="background:var(--card); padding:0.8rem; border-radius:8px; border:1px solid var(--border); margin-top: 0.8rem;">
              <div style="font-size:0.8rem; font-weight:600; color:var(--muted); margin-bottom:0.4rem">PRESCRIBED MEDICINES</div>
              ${c.medicines.map(m => `
                <div style="display:flex; justify-content:space-between; margin-bottom: 0.2rem; font-size: 0.85rem;">
                  <span style="font-weight:600">${m.name || m.medicine}</span>
                  <span>Qty: ${m.quantity || 1} ${m.dosage ? `| ${m.dosage}` : ''}</span>
                </div>
              `).join("")}
            </div>
          `;
        }

        return `
          <div class="card" style="background:var(--bg); border:1px solid var(--border); padding:1rem">
            <div style="display:flex; justify-content:space-between; margin-bottom:0.5rem">
              <span style="font-weight:700; color:var(--accent)">${c.date}</span>
              <span class="badge badge-${c.status.toLowerCase() === 'completed' || c.status.toLowerCase() === 'confirmed' ? 'confirmed' : 'pending'}">${c.status}</span>
            </div>
            <p style="font-size:0.9rem; margin-bottom:0.4rem"><strong>${c.title}</strong></p>
            ${c.amount ? `<p style="font-size:0.85rem; color: var(--muted); margin: 0;">Total Amount: ₹${c.amount}</p>` : ''}
            ${c.advice ? `<p style="font-size:0.85rem; color: var(--muted); margin: 0.2rem 0; padding: 0.5rem; background: var(--bg-accent, #f0fdfa); border-radius: 4px; border-left: 2px solid var(--accent)"><strong>Advice:</strong> ${c.advice}</p>` : ''}
            ${medHtml}
          </div>
        `;
      }).join("");
    }
  } catch (error) {
    console.error("Error loading consultation history:", error);
    historyList.innerHTML = '<div style="text-align:center; padding:3rem; color:var(--muted)">Error loading consultation history from server.</div>';
  }

  overlay.hidden = false;

  document.getElementById("closeDetailsModal").onclick = () => overlay.hidden = true;
  overlay.onclick = (e) => { if(e.target === overlay) overlay.hidden = true; };
}

// ── FOLLOW-UPS LIST ───────────────────────────────────────────
function renderFollowups() {
  const list = document.getElementById("followupList");
  if (!list) return;
  if (FOLLOWUPS.length === 0) {
    list.innerHTML = `<li class="followup-item" style="justify-content:center;color:var(--muted)">No upcoming follow-ups scheduled.</li>`;
    return;
  }
  list.innerHTML = FOLLOWUPS.slice(0, 6).map(f => `
    <li class="followup-item" role="listitem">
      <div class="fu-icon"><i class="fa-solid fa-rotate-right"></i></div>
      <div>
        <div class="fu-name">${escapeHtml(f.name)}</div>
        <div class="fu-date">${escapeHtml(f.date)}</div>
      </div>
      <span class="fu-urgency fu-${escapeHtml(f.urgency)}">${escapeHtml(f.urgency.charAt(0).toUpperCase() + f.urgency.slice(1))}</span>
    </li>`).join("");
}

// ── MEDICINES TABLE ───────────────────────────────────────────
async function renderMedicines() {
  const tbody = document.getElementById("medicinesBody");
  if (!tbody) return;

  const prescriptions = await getBackendPrescriptions();
  MEDICINE_DATA.length = 0;
  prescriptions.forEach(p => MEDICINE_DATA.push(p));

  if (prescriptions.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:3rem;color:var(--muted)"><i class="fa-solid fa-file-prescription" style="font-size:2rem;margin-bottom:0.8rem;display:block;"></i>No prescriptions recorded yet.<br><a href="register.html" style="color:var(--accent);font-weight:600;">Register a patient case sheet →</a></td></tr>`;
    return;
  }

  const formatDateTime = (isoString) => {
    if (!isoString) return '—';
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return isoString;
    const dateStr = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    const timeStr = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
    if (isoString.length <= 10 || isoString.includes('T00:00:00') || timeStr === '12:00 AM' || timeStr === '00:00') return dateStr;
    return `${dateStr} ${timeStr}`;
  };

  tbody.innerHTML = prescriptions.map((p) => {
    const patientName = escapeHtml(p.patient_name || 'Unknown Patient');
    const diag = escapeHtml(p.diagnosis || p.symptoms_observed || 'General Homoeopathic Consultation');
    const itemsText = Array.isArray(p.items) && p.items.length > 0
      ? p.items.map(it => `${it.medicine_name} (${it.dosage}, ${it.frequency})`).join('\n')
      : '';
    const rx = escapeHtml(p.advice || itemsText || 'Remedy prescribed per case sheet totality');
    const pDate = escapeHtml(formatDateTime(p.prescription_date));
    const rDate = escapeHtml(formatDateTime(p.next_visit_date));
    const patientId = escapeHtml(p.patient_id || '');
    const prescId = escapeHtml(p.id || '');

    return `<tr>
      <td><strong style="color:var(--text)">${patientName}</strong></td>
      <td><span style="font-size:13px; color:var(--text)">${diag}</span></td>
      <td><div style="font-family:monospace; font-size:12px; color:var(--accent); max-width:300px; white-space:pre-wrap;">${rx}</div></td>
      <td><span class="badge" style="background:var(--bg);border:1px solid var(--border);color:var(--muted)">${pDate}</span></td>
      <td><span class="badge" style="background:rgba(16,185,129,0.1);color:#10b981;border:1px solid rgba(16,185,129,0.2)">${rDate}</span></td>
      <td>
        <div class="tbl-actions-group">
          <button class="tbl-action" title="View Case Sheet" onclick="window.location.href='register.html?id=${patientId}'"><i class="fa-solid fa-file-medical" style="color:var(--accent)"></i></button>
          <button class="tbl-action btn-edit-presc" title="Edit Prescription" data-id="${prescId}"><i class="fa-solid fa-pen-to-square"></i></button>
          <button class="tbl-action btn-delete-presc" title="Delete Prescription" data-id="${prescId}" style="color:#ef4444"><i class="fa-solid fa-trash"></i></button>
        </div>
      </td>
    </tr>`;
  }).join("");
}

// ── CHART ─────────────────────────────────────────────────────
let currentPeriod = "weekly";

function renderChart(period) {
  const area = document.getElementById("chartArea");
  const labels = document.getElementById("chartLabels");
  if (!area || !labels) return;

  const data = CHART_DATA[period];
  const max = Math.max(...data.values, 1);

  area.innerHTML = data.values.map((v, i) => {
    const pct = max > 0 ? Math.round((v / max) * 100) : 0;
    return `<div class="chart-bar-wrap">
      <div class="chart-bar" style="height:0%" data-pct="${pct}" title="₹${v.toLocaleString("en-IN")}"></div>
    </div>`;
  }).join("");

  labels.innerHTML = data.labels.map(l => `<span class="chart-label">${l}</span>`).join("");

  // animate bars
  requestAnimationFrame(() => {
    document.querySelectorAll(".chart-bar").forEach(bar => {
      setTimeout(() => { bar.style.height = bar.dataset.pct + "%"; }, 50);
    });
  });

  // Update revenue total value & label on dashboard
  const periodTotal = data.values.reduce((sum, v) => sum + v, 0);
  const revValueEl = document.getElementById("dashboardRevenueValue");
  const revLabelEl = document.getElementById("dashboardRevenueLabel");

  if (revValueEl) {
    revValueEl.dataset.target = periodTotal;
    revValueEl.textContent = "₹" + periodTotal.toLocaleString("en-IN");
  }
  if (revLabelEl) {
    revLabelEl.textContent = period === "weekly" ? "Weekly Revenue" : "Monthly Revenue";
  }
}

// ── SIDEBAR TOGGLE ────────────────────────────────────────────
// ── SIDEBAR TOGGLE ────────────────────────────────────────────
function initSidebar() {
  const sidebar = document.getElementById("sidebar");
  const wrapper = document.getElementById("mainWrapper");
  if (!sidebar || !wrapper) return; // Guard against missing elements

  // Create mobile drawer backdrop
  let backdrop = document.getElementById("sidebarBackdrop");
  if (!backdrop) {
    backdrop = document.createElement("div");
    backdrop.id = "sidebarBackdrop";
    backdrop.className = "sidebar-backdrop";
    document.body.appendChild(backdrop);
  }

  const closeMobileSidebar = () => {
    sidebar.classList.remove("mobile-open");
    backdrop.classList.remove("active");
  };

  // Desktop collapse toggle (inside sidebar)
  const sidebarToggle = document.getElementById("sidebarToggle");
  if (sidebarToggle) {
    sidebarToggle.addEventListener("click", () => {
      sidebar.classList.toggle("collapsed");
      wrapper.classList.toggle("expanded");
    });
  }

  // Mobile hamburger
  const menuBtn = document.getElementById("menuBtn");
  if (menuBtn) {
    menuBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const isOpen = sidebar.classList.toggle("mobile-open");
      backdrop.classList.toggle("active", isOpen);
    });
  }

  backdrop.addEventListener("click", closeMobileSidebar);

  // Close mobile drawer after tapping any navigation link
  sidebar.querySelectorAll(".nav-link").forEach(link => {
    link.addEventListener("click", () => {
      if (window.innerWidth <= 768) closeMobileSidebar();
    });
  });

  // Close mobile sidebar on outside click
  document.addEventListener("click", e => {
    if (window.innerWidth <= 768 &&
        !sidebar.contains(e.target) &&
        menuBtn && !menuBtn.contains(e.target)) {
      closeMobileSidebar();
    }
  });
}

// ── NAV ACTIVE STATE ──────────────────────────────────────────
function initNav() {
  const links = document.querySelectorAll(".nav-link");
  const title = document.getElementById("pageTitle");
  if (!links.length || !title) return; // Guard

  links.forEach(link => {
    link.addEventListener("click", () => {
      document.querySelectorAll(".nav-item").forEach(i => i.classList.remove("active"));
      link.closest(".nav-item").classList.add("active");
      title.textContent = link.querySelector(".nav-label")?.textContent || "Dashboard";
    });
  });
}

// ── ADMIN DROPDOWN ────────────────────────────────────────────
function initAdminDropdown() {
  const profile = document.getElementById("adminProfile");
  if (!profile) return;

  profile.addEventListener("click", (e) => {
    e.stopPropagation();
    const isOpen = profile.classList.contains("open");
    if (isOpen) {
      profile.classList.remove("open");
      profile.setAttribute("aria-expanded", "false");
    } else {
      profile.classList.add("open");
      profile.setAttribute("aria-expanded", "true");
    }
  });

  document.addEventListener("click", () => {
    profile.classList.remove("open");
    profile.setAttribute("aria-expanded", "false");
  });

  const dropdown = document.getElementById("adminDropdown");
  if (!dropdown) return;

  dropdown.addEventListener("click", e => e.stopPropagation());

  const links = dropdown.querySelectorAll("a");

  links.forEach(link => {
    const label = (link.textContent || "").trim().toLowerCase();
    const href = (link.getAttribute("href") || "").trim();

    if (label.includes("my profile")) {
      link.addEventListener("click", e => {
        e.preventDefault();
        profile.classList.remove("open");
        if (typeof showProfileModal === "function") showProfileModal();
        else openProfileModal();
      });
    } else if (label.includes("change password")) {
      link.addEventListener("click", e => {
        e.preventDefault();
        profile.classList.remove("open");
        openChangePasswordModal();
      });
    } else if (label.includes("logout") || href === "login.html") {
      link.addEventListener("click", e => {
        e.preventDefault();
        doLogout();
      });
    }
  });
}

// ── MY PROFILE MODAL ─────────────────────────────────────────
function openProfileModal() {
  let overlay = document.getElementById("profileModalOverlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.id = "profileModalOverlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");

    const clinicName = localStorage.getItem("clinic-name") || "Jireh Homeopathy";

    overlay.innerHTML = `
      <div class="modal" style="max-width:400px">
        <div class="modal-header">
          <h2><i class="fa-solid fa-circle-user" style="color:var(--accent)"></i> My Profile</h2>
          <button class="modal-close" id="profileModalClose" aria-label="Close">&times;</button>
        </div>
        <div style="padding:28px;display:flex;flex-direction:column;align-items:center;gap:20px;">
          <div style="width:84px;height:84px;border-radius:50%;background:linear-gradient(135deg,var(--accent),#818cf8);display:grid;place-items:center;font-size:34px;color:#fff;box-shadow:0 6px 20px rgba(96,165,250,0.35);">
            <i class="fa-solid fa-user-doctor"></i>
          </div>
          <div style="text-align:center;">
            <h3 style="font-size:20px;font-weight:700;color:var(--text)">Dr. Priya S.</h3>
            <p style="color:var(--muted);font-size:14px;margin-top:4px">Administrator</p>
          </div>
          <div style="width:100%;display:flex;flex-direction:column;gap:0;background:var(--bg);border-radius:12px;border:1px solid var(--border);overflow:hidden;">
            <div style="display:flex;justify-content:space-between;padding:13px 16px;font-size:14px;border-bottom:1px solid var(--border)">
              <span style="color:var(--muted)"><i class="fa-solid fa-hospital" style="margin-right:8px;color:var(--accent)"></i>Clinic</span>
              <span style="font-weight:600;color:var(--text)">${clinicName}</span>
            </div>
            <div style="display:flex;justify-content:space-between;padding:13px 16px;font-size:14px;border-bottom:1px solid var(--border)">
              <span style="color:var(--muted)"><i class="fa-solid fa-shield-halved" style="margin-right:8px;color:var(--accent)"></i>Role</span>
              <span style="font-weight:600;color:var(--text)">Administrator</span>
            </div>
            <div style="display:flex;justify-content:space-between;padding:13px 16px;font-size:14px;">
              <span style="color:var(--muted)"><i class="fa-solid fa-circle-dot" style="margin-right:8px;color:#22c55e"></i>Status</span>
              <span style="font-weight:600;color:#22c55e">Online</span>
            </div>
          </div>
          <a href="settings.html" style="width:100%;text-decoration:none;">
            <button class="btn btn-primary" style="width:100%;justify-content:center;">
              <i class="fa-solid fa-gear"></i> Go to Settings
            </button>
          </a>
        </div>
      </div>`;

    document.body.appendChild(overlay);
    overlay.querySelector("#profileModalClose").addEventListener("click", () => overlay.hidden = true);
    overlay.addEventListener("click", e => { if (e.target === overlay) overlay.hidden = true; });
  }
  overlay.hidden = false;
}

// ── CHANGE PASSWORD MODAL ────────────────────────────────────
function openChangePasswordModal() {
  let overlay = document.getElementById("changePassModalOverlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.id = "changePassModalOverlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");

    overlay.innerHTML = `
      <div class="modal" style="max-width:400px">
        <div class="modal-header">
          <h2><i class="fa-solid fa-key" style="color:var(--accent)"></i> Change Password</h2>
          <button class="modal-close" id="changePassModalClose" aria-label="Close">&times;</button>
        </div>
        <form class="modal-form" id="changePassForm" novalidate>
          <div class="form-group">
            <label for="cpCurrent">Current Password</label>
            <input type="password" id="cpCurrent" placeholder="Enter current password" />
          </div>
          <div class="form-group">
            <label for="cpNew">New Password</label>
            <input type="password" id="cpNew" placeholder="Min. 6 characters" />
          </div>
          <div class="form-group">
            <label for="cpConfirm">Confirm New Password</label>
            <input type="password" id="cpConfirm" placeholder="Repeat new password" />
          </div>
          <div class="form-actions">
            <button type="button" class="btn btn-ghost" id="changePassCancelBtn">Cancel</button>
            <button type="submit" class="btn btn-primary">
              <i class="fa-solid fa-lock"></i> Update Password
            </button>
          </div>
        </form>
      </div>`;

    document.body.appendChild(overlay);

    overlay.querySelector("#changePassModalClose").addEventListener("click", () => overlay.hidden = true);
    overlay.querySelector("#changePassCancelBtn").addEventListener("click", () => overlay.hidden = true);
    overlay.addEventListener("click", e => { if (e.target === overlay) overlay.hidden = true; });

    overlay.querySelector("#changePassForm").addEventListener("submit", async e => {
      e.preventDefault();
      const current  = overlay.querySelector("#cpCurrent").value.trim();
      const newPass  = overlay.querySelector("#cpNew").value.trim();
      const confirm  = overlay.querySelector("#cpConfirm").value.trim();

      if (!current || !newPass || !confirm) {
        showToast("Please fill all fields.", "error"); return;
      }
      if (newPass.length < 6) {
        showToast("New password must be at least 6 characters.", "error"); return;
      }
      if (newPass !== confirm) {
        showToast("Passwords don't match.", "error"); return;
      }

      // Submit to backend
      const token = localStorage.getItem("token");
      try {
        const res = await fetch(`${API_URL}/auth/change-password`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
          body: JSON.stringify({ currentPassword: current, newPassword: newPass })
        });
        if (res.ok) {
          showToast("Password updated successfully! Please log in again.");
          overlay.hidden = true;
          overlay.querySelector("#changePassForm").reset();
          setTimeout(() => doLogout(), 1800);
        } else {
          const data = await res.json();
          showToast(data.error || "Failed to update password.", "error");
        }
      } catch {
        showToast("Could not reach server to update password.", "error");
      }
    });
  }
  overlay.hidden = false;
}

// ── LOGOUT ───────────────────────────────────────────────────
function doLogout() {
  localStorage.removeItem("token");
  localStorage.removeItem("clinicName");
  showToast("Logged out. Redirecting…");
  setTimeout(() => { window.location.href = "login.html"; }, 900);
}



// Helper to match a typed patient name / code / UUID against PATIENTS
function findPatientByInput(inputStr) {
  if (!inputStr) return null;
  const q = inputStr.trim().toLowerCase();
  return (
    PATIENTS.find(p =>
      String(p.id).toLowerCase() === q ||
      (p.patient_code && p.patient_code.toLowerCase() === q) ||
      p.name.toLowerCase() === q
    ) ||
    PATIENTS.find(p => p.name.toLowerCase().includes(q)) ||
    null
  );
}

// ── MODAL (BOOK / EDIT APPOINTMENT) ───────────────────────────
let editingAppointmentId = null;

function openAppointmentModal(apt = null) {
  const overlay = document.getElementById("modalOverlay");
  const form = document.getElementById("appointmentForm");
  if (!overlay || !form) return;

  const titleEl = document.getElementById("modalTitle");
  const nameInput = document.getElementById("patientName");
  const dateInput = document.getElementById("aptDate");
  const timeInput = document.getElementById("aptTime");
  const doctorInput = document.getElementById("aptDoctor");
  const typeInput = document.getElementById("aptType");

  if (apt) {
    editingAppointmentId = apt.id;
    if (titleEl) titleEl.innerHTML = '<i class="fa-solid fa-pen-to-square"></i> Edit Appointment';
    if (nameInput) {
      nameInput.value = apt.name || apt.patient_name || "";
      nameInput.disabled = true;
    }
    if (dateInput) dateInput.value = apt.date ? String(apt.date).slice(0, 10) : getLocalISODate(new Date());
    if (timeInput) timeInput.value = apt.time || "10:00";
    if (doctorInput) doctorInput.value = apt.doctor || "";
    if (typeInput) typeInput.value = apt.type || "Consultation";
  } else {
    editingAppointmentId = null;
    if (titleEl) titleEl.innerHTML = '<i class="fa-solid fa-calendar-plus"></i> New Appointment';
    if (nameInput) {
      nameInput.value = "";
      nameInput.disabled = false;
    }
    if (dateInput) dateInput.value = getLocalISODate(new Date());
    if (timeInput) timeInput.value = "10:00";
  }

  overlay.hidden = false;
}

function initModal() {
  const overlay = document.getElementById("modalOverlay");
  const form = document.getElementById("appointmentForm");
  if (!overlay || !form) return;

  const openBtns = [document.getElementById("addAppointmentBtn"), document.getElementById("qa-book-apt")];
  const closeBtns = [document.getElementById("modalClose"), document.getElementById("cancelModal")];

  const closeModal = () => {
    overlay.hidden = true;
    form.reset();
    editingAppointmentId = null;
    const nameInput = document.getElementById("patientName");
    if (nameInput) nameInput.disabled = false;
  };

  openBtns.forEach(btn => btn && btn.addEventListener("click", () => openAppointmentModal(null)));
  closeBtns.forEach(btn => btn && btn.addEventListener("click", closeModal));
  overlay.addEventListener("click", e => { if (e.target === overlay) closeModal(); });

  form.addEventListener("submit", async e => {
    e.preventDefault();
    const nameInput = document.getElementById("patientName");
    const dateInput = document.getElementById("aptDate");
    const timeInput = document.getElementById("aptTime");
    const doctorInput = document.getElementById("aptDoctor");
    const typeInput = document.getElementById("aptType");

    if (!nameInput || !timeInput || !doctorInput || !typeInput) return;

    const typedPatient = nameInput.value.trim();
    const date = (dateInput && dateInput.value) ? dateInput.value : getLocalISODate(new Date());
    const time = timeInput.value;
    const doctor = doctorInput.value;
    const type = typeInput.value;

    if (!typedPatient || !date || !time || !doctor || !type) {
      showToast("Please fill all fields.", "error");
      return;
    }

    const token = localStorage.getItem("token");
    const btn = form.querySelector('button[type="submit"]');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';
    }

    try {
      if (editingAppointmentId) {
        const res = await fetch(`${API_URL}/appointments/${editingAppointmentId}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { 'Authorization': `Bearer ${token}` } : {})
          },
          body: JSON.stringify({ doctor, date, time, type })
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.error || 'Failed to update appointment');
        }
        const existing = APPOINTMENTS.find(a => String(a.id) === String(editingAppointmentId));
        if (existing) {
          existing.date = date;
          existing.time = time;
          existing.doctor = doctor;
          existing.type = type;
        }
        showToast(`Appointment updated!`);
      } else {
        const matchedPatient = findPatientByInput(typedPatient);
        if (!matchedPatient) {
          showToast("Please select a registered patient (or register them first).", "error");
          return;
        }

        const response = await fetch(`${API_URL}/appointments`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { 'Authorization': `Bearer ${token}` } : {})
          },
          body: JSON.stringify({
            patient_id: matchedPatient.id,
            patient_name: matchedPatient.name,
            doctor,
            date,
            time,
            type,
            status: 'Scheduled'
          })
        });

        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'Failed to save appointment');

        const created = data.appointment || {};
        APPOINTMENTS.unshift({
          id: created.id || Date.now(),
          patient_id: matchedPatient.id,
          name: matchedPatient.name,
          patient_name: matchedPatient.name,
          date: created.date || date,
          time: created.time || time,
          doctor: created.doctor || doctor,
          type: created.type || type,
          status: created.status || "Scheduled"
        });
        showToast(`Appointment for ${matchedPatient.name} booked!`);
      }

      refreshDerivedAppointmentLists();
      const filterEl = document.getElementById("aptFilter");
      if (typeof renderAppointments === 'function') renderAppointments(filterEl ? filterEl.value : "all");
      if (typeof renderPastAppointments === 'function') renderPastAppointments();
      if (typeof renderFollowups === 'function') renderFollowups();
      if (typeof renderCalendar === 'function') renderCalendar();
      if (typeof renderAptStatusChart === 'function') renderAptStatusChart();
      if (typeof initCounters === 'function') initCounters();

      closeModal();
    } catch (error) {
      console.error(error);
      showToast(error.message || "Error saving appointment", "error");
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = 'Save Appointment';
      }
    }
  });
}

// ── PRESCRIPTION MODAL ─────────────────────────────────────────
let editingPrescId = null;

function initPrescriptionModal() {
  const overlay = document.getElementById("prescriptionModalOverlay");
  const form = document.getElementById("prescriptionForm");
  const openBtn = document.getElementById("addPrescriptionBtn");
  const titleEl = document.getElementById("prescModalTitle");
  if (!overlay || !form) return;

  const closeBtns = [document.getElementById("prescModalClose"), document.getElementById("cancelPrescModal")];

  const closeModal = () => {
    overlay.hidden = true;
    form.reset();
    editingPrescId = null;
    const patInput = document.getElementById("prescPatient");
    if (patInput) patInput.disabled = false;
    if (titleEl) titleEl.innerHTML = '<i class="fa-solid fa-prescription"></i> New Prescription';
  };

  if (openBtn) {
    openBtn.addEventListener("click", () => {
      editingPrescId = null;
      const patInput = document.getElementById("prescPatient");
      if (patInput) patInput.disabled = false;
      if (titleEl) titleEl.innerHTML = '<i class="fa-solid fa-prescription"></i> New Prescription';
      overlay.hidden = false;
    });
  }

  closeBtns.forEach(btn => btn && btn.addEventListener("click", closeModal));
  overlay.addEventListener("click", e => { if (e.target === overlay) closeModal(); });

  form.addEventListener("submit", async e => {
    e.preventDefault();
    const patientInput = document.getElementById("prescPatient").value.trim();
    const medicine = document.getElementById("prescMedicine").value.trim();
    const dosage = document.getElementById("prescDosage").value.trim();
    const frequency = document.getElementById("prescFreq").value.trim();
    const diagnosis = document.getElementById("prescDiagnosis")?.value.trim() || "";
    const reviewDate = document.getElementById("prescReviewDate")?.value || null;

    if (!patientInput || !medicine || !dosage || !frequency) {
      showToast("Please fill patient, medicine, dosage, and frequency.", "error");
      return;
    }

    const token = localStorage.getItem("token");
    const submitBtn = form.querySelector('button[type="submit"]');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';
    }

    try {
      const advice = `${medicine} — ${dosage} (${frequency})`;
      if (editingPrescId) {
        const res = await fetch(`${API_URL}/prescriptions/${editingPrescId}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { 'Authorization': `Bearer ${token}` } : {})
          },
          body: JSON.stringify({
            diagnosis: diagnosis || undefined,
            advice,
            next_visit_date: reviewDate
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Failed to update prescription');
        showToast(`Prescription updated!`);
      } else {
        const matchedPatient = findPatientByInput(patientInput);
        if (!matchedPatient) {
          showToast("Please select a registered patient.", "error");
          return;
        }
        const res = await fetch(`${API_URL}/prescriptions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { 'Authorization': `Bearer ${token}` } : {})
          },
          body: JSON.stringify({
            patient_id: matchedPatient.id,
            patient_name: matchedPatient.name,
            diagnosis: diagnosis || null,
            advice,
            next_visit_date: reviewDate,
            items: [{ medicine_name: medicine, dosage, frequency }]
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Failed to save prescription');
        syncMedicineInventory(medicine);
        showToast(`Prescription for ${matchedPatient.name} saved!`);
      }

      await renderMedicines();
      closeModal();
    } catch (err) {
      console.error(err);
      showToast(err.message || "Error saving prescription.", "error");
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = 'Save Prescription';
      }
    }
  });

  const tbody = document.getElementById("medicinesBody");
  if (tbody) {
    tbody.addEventListener("click", async e => {
      const btn = e.target.closest(".tbl-action");
      if (!btn) return;
      const id = btn.dataset.id;
      if (!id) return;

      const presc = MEDICINE_DATA.find(p => String(p.id) === String(id));
      if (!presc) return;

      if (btn.classList.contains("btn-edit-presc")) {
        editingPrescId = presc.id;
        const firstItem = Array.isArray(presc.items) && presc.items[0] ? presc.items[0] : null;
        const patInput = document.getElementById("prescPatient");
        if (patInput) {
          patInput.value = presc.patient_name || "";
          patInput.disabled = true;
        }
        document.getElementById("prescMedicine").value = firstItem ? firstItem.medicine_name : (presc.advice || "");
        document.getElementById("prescDosage").value = firstItem ? firstItem.dosage : "5 drops";
        document.getElementById("prescFreq").value = firstItem ? firstItem.frequency : "3 times daily";
        if (document.getElementById("prescDiagnosis")) {
          document.getElementById("prescDiagnosis").value = presc.diagnosis || "";
        }
        if (document.getElementById("prescReviewDate") && presc.next_visit_date) {
          document.getElementById("prescReviewDate").value = String(presc.next_visit_date).slice(0, 10);
        }
        if (titleEl) titleEl.innerHTML = '<i class="fa-solid fa-prescription"></i> Edit Prescription';
        overlay.hidden = false;
      } else if (btn.classList.contains("btn-delete-presc")) {
        if (!confirm(`Delete prescription for ${presc.patient_name || 'this patient'}?`)) return;
        try {
          const token = localStorage.getItem("token");
          const res = await fetch(`${API_URL}/prescriptions/${id}`, {
            method: 'DELETE',
            headers: token ? { 'Authorization': `Bearer ${token}` } : {}
          });
          if (!res.ok) throw new Error('Failed to delete prescription');
          showToast('Prescription deleted.');
          await renderMedicines();
        } catch (err) {
          showToast(err.message || 'Could not delete prescription.', 'error');
        }
      }
    });
  }
}

// ── FILTER ────────────────────────────────────────────────────
function initFilter() {
  const filter = document.getElementById("aptFilter");
  if (!filter) return;
  filter.addEventListener("change", e => {
    renderAppointments(e.target.value);
  });
}

// ── TABLE ACTIONS ─────────────────────────────────────────────
function initTableActions() {
  const body = document.getElementById("appointmentsBody");
  if (!body) return;

  // Status change listener (persists to Supabase)
  body.addEventListener("change", async e => {
    if (!e.target.classList.contains("status-select")) return;
    const id = e.target.dataset.id;
    const newStatus = e.target.value;
    const apt = APPOINTMENTS.find(a => String(a.id) === String(id));
    if (!apt) return;

    const prevStatus = apt.status;
    try {
      const token = localStorage.getItem("token");
      const res = await fetch(`${API_URL}/appointments/${id}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ status: newStatus })
      });
      if (!res.ok) throw new Error('Failed to update status');

      apt.status = newStatus;
      refreshDerivedAppointmentLists();
      renderAppointments(document.getElementById("aptFilter")?.value || "all");
      renderPastAppointments();
      renderCalendar();
      renderAptStatusChart();
      showToast(`Appointment status updated to ${newStatus}`);
    } catch (err) {
      apt.status = prevStatus;
      e.target.value = prevStatus;
      showToast("Failed to update status on server.", "error");
    }
  });

  // Action button click listener
  body.addEventListener("click", async e => {
    const btn = e.target.closest(".tbl-action");
    if (!btn) return;

    const id = btn.dataset.id;
    if (!id) return;

    const aptIndex = APPOINTMENTS.findIndex(a => String(a.id) === String(id));
    const apt = aptIndex > -1 ? APPOINTMENTS[aptIndex] : null;
    if (!apt) return;

    if (btn.classList.contains("btn-view-apt")) {
      showAptDetailsModal(`${apt.name || apt.patient_name}'s Appointment`, [apt]);
    } else if (btn.classList.contains("btn-delete-apt")) {
      if (!confirm(`Are you sure you want to delete ${apt.name || apt.patient_name}'s appointment?`)) return;
      try {
        const token = localStorage.getItem("token");
        const res = await fetch(`${API_URL}/appointments/${id}`, {
          method: 'DELETE',
          headers: token ? { 'Authorization': `Bearer ${token}` } : {}
        });
        if (!res.ok) throw new Error('Failed to delete appointment');

        APPOINTMENTS.splice(aptIndex, 1);
        refreshDerivedAppointmentLists();
        showToast(`Appointment for ${apt.name || apt.patient_name} deleted.`);
        renderAppointments(document.getElementById("aptFilter")?.value || "all");
        renderPastAppointments();
        renderCalendar();
        if (typeof renderAptStatusChart === "function") renderAptStatusChart();
      } catch (err) {
        showToast("Could not delete appointment from server.", "error");
      }
    } else if (btn.classList.contains("btn-edit-apt")) {
      openAppointmentModal(apt);
    }
  });
}

// ── CHART PERIOD TABS ─────────────────────────────────────────
function initChartTabs() {
  document.querySelectorAll(".period-tab").forEach(tab => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".period-tab").forEach(t => t.classList.remove("active"));
      tab.classList.add("active");
      currentPeriod = tab.dataset.period;
      renderChart(currentPeriod);
    });
  });
}

// ── SEARCH ────────────────────────────────────────────────────
function initSearch() {
  const filterPatientsByQuery = (q) => {
    if (!document.getElementById("allPatientsTable")) return;
    if (!q) { renderAllPatients(PATIENTS); return; }
    const filtered = PATIENTS.filter(p =>
      (p.name || "").toLowerCase().includes(q) ||
      (p.complaints || "").toLowerCase().includes(q) ||
      (p.phone || "").toLowerCase().includes(q) ||
      (p.patient_code || "").toLowerCase().includes(q)
    );
    renderAllPatients(filtered);
  };

  const patientsSearch = document.getElementById("patientsPageSearch");
  if (patientsSearch) {
    patientsSearch.addEventListener("input", () => {
      filterPatientsByQuery(patientsSearch.value.trim().toLowerCase());
    });
  }

  const input = document.getElementById("globalSearch");
  if (!input) return;
  input.addEventListener("input", () => {
    const q = input.value.trim().toLowerCase();

    // 1. Patients table page
    if (document.getElementById("allPatientsTable")) {
      if (patientsSearch) patientsSearch.value = input.value;
      filterPatientsByQuery(q);
      return;
    }

    // 2. Appointments table (dashboard or appointments page)
    const tbody = document.getElementById("appointmentsBody");
    if (tbody) {
      const filterEl = document.getElementById("aptFilter");
      if (!q) { renderAppointments(filterEl ? filterEl.value : "all"); return; }
      const filtered = APPOINTMENTS.filter(a =>
        (a.name || "").toLowerCase().includes(q) ||
        (a.doctor || "").toLowerCase().includes(q) ||
        (a.type || "").toLowerCase().includes(q)
      );
      tbody.innerHTML = filtered.map((a, i) => `
        <tr>
          <td>${String(i+1).padStart(2,"0")}</td>
          <td><strong>${escapeHtml(a.name)}</strong></td>
          <td>${escapeHtml(a.time || "10:00")}</td>
          <td>${escapeHtml(a.doctor)}</td>
          <td>${escapeHtml(a.type)}</td>
          <td><span class="badge badge-confirmed">${escapeHtml(a.status)}</span></td>
          <td>
            <button class="tbl-action btn-view-apt" data-id="${escapeHtml(a.id)}"><i class="fa-solid fa-eye"></i></button>
            <button class="tbl-action btn-edit-apt" data-id="${escapeHtml(a.id)}"><i class="fa-solid fa-pen-to-square"></i></button>
          </td>
        </tr>`).join("");
    }
  });
}

// ── NEW PATIENT FORM ──────────────────────────────────────────
function initNewPatientForm() {
  const form = document.getElementById("newPatientForm");
  if (!form) return;

  // We add 'async' here because saving to a database takes a little time, 
  // and we want to "wait" for the server to finish before moving on.
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    
    // 1. Gather all the information the user typed into the boxes
    const patientData = {
      // We create a random ID (like P-1234) for the new patient
      id: "P-" + (Math.floor(Math.random() * 9000) + 1000),
      name: document.getElementById("pName").value,
      age: document.getElementById("pAge").value,
      gender: document.getElementById("pGender").value,
      phone: document.getElementById("pPhone").value,
      address: document.getElementById("pAddress").value,
      complaints: document.getElementById("pComplaints").value
    };

    // Show a loading spinner on the button so the user knows something is happening
    const submitBtn = form.querySelector('button[type="submit"]');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving to Database...';
    }

    try {
      // 2. The FETCH command: This is the actual "Phone Call" to your Backend server.
      // We send the patientData as a "JSON" string (the language servers speak).
      const response = await fetch(`${API_URL}/patients`, {
        method: "POST", // POST means "Create New"
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patientData)
      });

      if (response.ok) {
        // If the server says "OK", show a success message
        showToast("Patient saved to permanent database!");
        form.reset();
        
        // Take the user back to the dashboard after a short delay
        setTimeout(() => { window.location.href = "index.html"; }, 1500);
      } else {
        showToast("Database error: Could not save patient.", "error");
        if (submitBtn) submitBtn.disabled = false;
      }
    } catch (err) {
      // This happens if the server is offline or there is no internet
      showToast("Could not reach the server. Is the backend running?", "error");
      if (submitBtn) submitBtn.disabled = false;
    }
  });
}

// ── INIT ──────────────────────────────────────────────────────
// ── BILLING DATA ─────────────────────────────────────────────
const MEDICINE_PRICES = {
  "Arnica Montana 200": 150,
  "Nux Vomica 30": 120,
  "Rhus Tox 200C": 180,
  "Belladonna 1M": 200,
  "Pulsatilla 30": 140,
  "Lycopodium 200": 160,
  "Ignatia 30": 130
};

let CURRENT_BILL = {
  patient: null,
  consultation: 350,
  medicines: [],
  lab: 0,
  service: 0,
  discount: 0,
  taxRate: Number(CLINIC_SETTINGS.tax_rate) || 0
};

function updateBillSummary() {
  const medicineTotal = CURRENT_BILL.medicines.reduce((sum, item) => sum + (item.quantity * item.price), 0);
  const subtotal = CURRENT_BILL.consultation + medicineTotal + CURRENT_BILL.lab + CURRENT_BILL.service;
  const discountAmount = (subtotal * CURRENT_BILL.discount) / 100;
  const taxable = Math.max(0, subtotal - discountAmount);
  const tax = (taxable * CURRENT_BILL.taxRate) / 100;
  const total = taxable + tax;

  const el = (id) => document.getElementById(id);
  if (el("sumConsultation")) el("sumConsultation").textContent = `₹${CURRENT_BILL.consultation.toFixed(2)}`;
  if (el("sumMedicines")) el("sumMedicines").textContent = `₹${medicineTotal.toFixed(2)}`;
  if (el("sumOther")) el("sumOther").textContent = `₹${(CURRENT_BILL.lab + CURRENT_BILL.service).toFixed(2)}`;
  if (el("sumTaxLabel")) el("sumTaxLabel").textContent = `GST (${CURRENT_BILL.taxRate}%):`;
  if (el("sumTax")) el("sumTax").textContent = `₹${tax.toFixed(2)}`;
  if (el("sumGrandTotal")) el("sumGrandTotal").textContent = `₹${total.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
}

function renderBillItems() {
  const tbody = document.getElementById("billItemsBody");
  if (!tbody) return;
  tbody.innerHTML = CURRENT_BILL.medicines.map((m, i) => `
    <tr>
      <td>${escapeHtml(m.name)}</td>
      <td>${m.quantity}</td>
      <td>₹${m.price}</td>
      <td>₹${m.quantity * m.price}</td>
      <td style="text-align:right">
        <button class="tbl-action" onclick="removeBillItem(${i})"><i class="fa-solid fa-trash"></i></button>
      </td>
    </tr>
  `).join("");
  if (CURRENT_BILL.medicines.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--muted);padding:2rem;font-style:italic">No medicines added</td></tr>';
  }
  updateBillSummary();
}

function addBillItem() {
  const med = document.getElementById("billMedSelect").value;
  const qty = parseInt(document.getElementById("billMedQty").value, 10) || 1;
  if (!med) return;
  const price = MEDICINE_PRICES[med] || 0;
  CURRENT_BILL.medicines.push({ name: med, quantity: qty, price: price });
  renderBillItems();
}

function removeBillItem(index) {
  CURRENT_BILL.medicines.splice(index, 1);
  renderBillItems();
}

// Helper to sync new medicines into inventory and update dropdowns + backend
function syncMedicineInventory(medName, price = 150) {
  if (!medName || typeof medName !== 'string') return;
  const cleanName = medName.trim();
  if (cleanName && cleanName.length > 2 && MEDICINE_PRICES[cleanName] === undefined) {
    MEDICINE_PRICES[cleanName] = price;
    const token = localStorage.getItem("token");
    if (token) {
      fetch(`${API_URL}/medicines`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ name: cleanName, price_per_unit: price, stock_quantity: 10 })
      }).catch(() => {});
    }
  }
  populateMedicineDropdowns();
}

function populateMedicineDropdowns() {
  const medSelects = document.querySelectorAll("#billMedSelect, .medicine-select");
  medSelects.forEach(select => {
    const curVal = select.value;
    select.innerHTML = '<option value="">Select Medicine</option>';
    Object.keys(MEDICINE_PRICES).sort().forEach(med => {
      const opt = document.createElement("option");
      opt.value = med;
      opt.textContent = `${med} (₹${MEDICINE_PRICES[med]})`;
      select.appendChild(opt);
    });
    if (curVal) select.value = curVal;
  });

  const medDatalist = document.getElementById("medicineDatalist");
  if (medDatalist) {
    medDatalist.innerHTML = Object.keys(MEDICINE_PRICES).sort().map(m =>
      `<option value="${escapeHtml(m)}">₹${MEDICINE_PRICES[m]}</option>`
    ).join("");
  }
}

function populatePatientDatalist() {
  const datalist = document.getElementById("patientDatalist");
  if (!datalist) return;
  datalist.innerHTML = PATIENTS.map(p => `
    <option value="${p.name}">${p.patient_code || p.id || ''} - ${p.name}</option>
    ${p.patient_code ? `<option value="${p.patient_code}">${p.name}</option>` : ''}
    ${p.id ? `<option value="${p.id}">${p.name}</option>` : ''}
  `).join("");
}

async function selectPatientForBilling(searchVal) {
  if (!searchVal) return;
  const q = searchVal.trim().toLowerCase();

  const p = PATIENTS.find(pat => 
    pat.name.toLowerCase() === q || 
    pat.name.toLowerCase().includes(q) || 
    pat.id?.toLowerCase() === q || 
    pat.patient_code?.toLowerCase() === q
  );

  if (p) {
    document.getElementById("billPatientName").textContent = p.name;
    document.getElementById("billPatientDetails").textContent = `${p.age || '—'} Years • ${(p.tag || 'NEW').toUpperCase()}`;
    const avatar = document.getElementById("billPatientAvatar");
    if (avatar) avatar.textContent = getInitials(p.name);
    
    CURRENT_BILL.patient = p;

    // Fetch prescribed medicines from backend prescriptions & casesheets
    const medMap = new Map(); // name -> { name, quantity }
    const addPrescMed = (name, qty = 1) => {
      const clean = String(name || '').trim();
      if (!clean || clean.length < 2) return;
      const existing = medMap.get(clean.toLowerCase());
      if (existing) {
        existing.quantity = Math.max(existing.quantity, parseInt(qty, 10) || 1);
      } else {
        medMap.set(clean.toLowerCase(), { name: clean, quantity: parseInt(qty, 10) || 1 });
      }
    };

    try {
      const token = localStorage.getItem("token");
      const headers = token ? { 'Authorization': `Bearer ${token}` } : {};

      // 1. Fetch Prescriptions API (prefer structured prescription_items)
      const res = await fetch(`${API_URL}/prescriptions`, { headers });
      if (res.ok) {
        const allPresc = await res.json();
        const patientPresc = allPresc.filter(pr => pr.patient_id === p.id || pr.patient_name === p.name);
        if (patientPresc.length > 0) {
          const latestPr = patientPresc[0];
          if (Array.isArray(latestPr.items) && latestPr.items.length > 0) {
            latestPr.items.forEach(it => addPrescMed(it.medicine_name, it.quantity || 1));
          } else {
            const rxStr = latestPr.advice || latestPr.prescription || '';
            if (rxStr && rxStr !== 'Case sheet consultation') {
              rxStr.split(/[\n,;]+/).forEach(m => {
                const clean = m.replace(/[-—|(].*$/, '').trim();
                if (clean.length > 2 && MEDICINE_PRICES[clean] !== undefined) addPrescMed(clean, 1);
              });
            }
          }
        }
      }

      // 2. Fetch Casesheets API (prefer structured prescribed_medicines array)
      const csRes = await fetch(`${API_URL}/casesheets/${p.id}`, { headers });
      if (csRes.ok) {
        const casesheets = await csRes.json();
        if (casesheets.length > 0) {
          const latestCs = casesheets[0];
          const d = latestCs.data || {};
          if (Array.isArray(d.prescribed_medicines) && d.prescribed_medicines.length > 0) {
            d.prescribed_medicines.forEach(m => addPrescMed(m.name || m.medicine_name, m.quantity || 1));
          } else if (medMap.size === 0) {
            const rx = d.fs_acute || d.fs_const || '';
            if (rx) {
              rx.split(/[\n,;]+/).forEach(m => {
                const clean = m.replace(/[-—|(].*$/, '').trim();
                if (clean.length > 2) addPrescMed(clean, 1);
              });
            }
          }
        }
      }
    } catch (e) {
      console.error("Error auto-fetching patient medicines for billing:", e);
    }

    const prescList = Array.from(medMap.values());
    if (prescList.length > 0) {
      CURRENT_BILL.medicines = prescList.map(m => {
        syncMedicineInventory(m.name);
        return {
          name: m.name,
          quantity: m.quantity || 1,
          price: MEDICINE_PRICES[m.name] || 150
        };
      });
      showToast(`Auto-fetched ${prescList.length} prescribed medicine(s) from case sheet for ${p.name}`);
    } else {
      CURRENT_BILL.medicines = [];
      showToast(`Selected patient ${p.name}. No prescribed medicines found.`);
    }

    renderBillItems();
    populateMedicineDropdowns();
  } else {
    showToast("Patient not found", "error");
  }
}

function initBillingPage() {
  const billForm = document.getElementById("billing-page-container");
  if (!billForm) return;

  populatePatientDatalist();
  populateMedicineDropdowns();

  // Dynamically set consultation fee based on primary doctor in settings
  const primaryDocName = localStorage.getItem("doctor-name") || "Dr. Priya S.";
  const primaryDoc = AVAILABLE_DOCTORS.find(d => d.name === primaryDocName);
  const defaultFee = primaryDoc ? primaryDoc.charge : 350;
  
  const consInput = document.getElementById("billConsultation");
  if (consInput) {
    consInput.value = defaultFee;
    CURRENT_BILL.consultation = defaultFee;
  }

  document.getElementById("addBillItemBtn")?.addEventListener("click", addBillItem);

  const billPatientInput = document.getElementById("billPatientID");
  if (billPatientInput) {
    billPatientInput.addEventListener("change", (e) => {
      selectPatientForBilling(e.target.value);
    });
  }

  ["billConsultation", "billLab", "billService", "billDiscount"].forEach(id => {
    const input = document.getElementById(id);
    if (input) {
      input.addEventListener("input", () => {
        const val = parseFloat(input.value) || 0;
        if (id === "billConsultation") CURRENT_BILL.consultation = val;
        if (id === "billLab") CURRENT_BILL.lab = val;
        if (id === "billService") CURRENT_BILL.service = val;
        if (id === "billDiscount") CURRENT_BILL.discount = val;
        updateBillSummary();
      });
    }
  });

  document.getElementById("searchPatientBill")?.addEventListener("click", () => {
    const searchVal = document.getElementById("billPatientID").value.trim();
    selectPatientForBilling(searchVal);
  });

  renderBillItems();
  renderRecentBills();
}

async function renderRecentBills() {
  const tbody = document.getElementById("recentBillsBody");
  if (!tbody) return;
  const bills = await getBackendBilling();
  if (bills.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--muted);padding:1.5rem;">No invoices generated yet.</td></tr>`;
    return;
  }
  tbody.innerHTML = bills.slice(0, 25).map(b => {
    const dt = b.date ? new Date(b.date).toLocaleDateString('en-IN') : '—';
    const statusLower = (b.status || 'Paid').toLowerCase();
    const badgeClass = statusLower === 'paid' ? 'confirmed' : statusLower === 'cancelled' ? 'cancelled' : 'pending';
    const bId = escapeHtml(b.id);
    return `<tr>
      <td><strong>${escapeHtml(b.bill_number || b.id.slice(0, 8))}</strong></td>
      <td>${escapeHtml(dt)}</td>
      <td>${escapeHtml(b.patient_name || 'Patient')}</td>
      <td>${escapeHtml(b.payment_mode || 'Cash')}</td>
      <td><strong>₹${Number(b.total_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong></td>
      <td><span class="badge badge-${badgeClass}">${escapeHtml(b.status || 'Paid')}</span></td>
      <td>
        ${statusLower === 'pending' ? `<button class="tbl-action" title="Mark Paid" onclick="markBillPaid('${bId}')" style="color:#16a34a"><i class="fa-solid fa-circle-check"></i></button>` : ''}
        <button class="tbl-action" title="Print Receipt" onclick="reprintStoredBill('${bId}')"><i class="fa-solid fa-print"></i></button>
      </td>
    </tr>`;
  }).join("");
}

window.markBillPaid = async function(billId) {
  try {
    const token = localStorage.getItem("token");
    const res = await fetch(`${API_URL}/billing/${billId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...(token ? { 'Authorization': `Bearer ${token}` } : {}) },
      body: JSON.stringify({ status: 'Paid' })
    });
    if (!res.ok) throw new Error('Failed');
    showToast('Invoice marked as Paid.');
    renderRecentBills();
  } catch {
    showToast('Could not update invoice status.', 'error');
  }
};

window.reprintStoredBill = async function(billId) {
  const bills = await getBackendBilling();
  const b = bills.find(x => x.id === billId);
  if (!b) return;
  applyClinicDetailsToInvoice();
  document.getElementById("printDate").textContent = b.date ? new Date(b.date).toLocaleDateString() : new Date().toLocaleDateString();
  document.getElementById("printBillNo").textContent = b.bill_number || b.id;
  document.getElementById("printPatientName").textContent = b.patient_name || 'Patient';
  document.getElementById("printPatientID").textContent = b.patient_code || b.patient_id;
  document.getElementById("printSubtotal").textContent = "₹" + Number(b.subtotal_amount || b.total_amount || 0).toFixed(2);
  document.getElementById("printDiscount").textContent = "- ₹" + Number(b.discount_amount || 0).toFixed(2);
  document.getElementById("printTax").textContent = "₹" + Number(b.tax_amount || 0).toFixed(2);
  document.getElementById("printTotal").textContent = "₹" + Number(b.total_amount || 0).toFixed(2);
  const printBody = document.getElementById("printTableBody");
  const items = Array.isArray(b.items_json) ? b.items_json : [];
  printBody.innerHTML = items.length > 0
    ? items.map(it => `<tr><td style="padding:10px; border:1px solid #eee">${escapeHtml(it.description || it.name || 'Item')}</td><td style="padding:10px; border:1px solid #eee; text-align:center">${it.quantity || 1}</td><td style="padding:10px; border:1px solid #eee; text-align:right">₹${Number(it.total_price ?? it.unit_price ?? 0).toFixed(2)}</td></tr>`).join("")
    : `<tr><td style="padding:10px; border:1px solid #eee">Clinic Services</td><td style="padding:10px; border:1px solid #eee; text-align:center">1</td><td style="padding:10px; border:1px solid #eee; text-align:right">₹${Number(b.total_amount || 0).toFixed(2)}</td></tr>`;
  document.body.classList.add("printing-invoice");
  window.print();
  document.body.classList.remove("printing-invoice");
};

// ── REPORTS DATA ─────────────────────────────────────────────
const REPORT_DATA = [];

function renderReportTable() {
  const tbody = document.getElementById("reportsTableBody");
  if (!tbody) return;
  if (REPORT_DATA.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; padding: 24px; color: var(--muted); font-size: 14px;"><i class="fa-solid fa-folder-open" style="font-size: 20px; display: block; margin-bottom: 8px;"></i>No revenue records found yet.</td></tr>`;
    return;
  }
  const currentYear = new Date().getFullYear();
  tbody.innerHTML = REPORT_DATA.map((r, idx) => {
    let growthText = "—";
    let growthCls = "confirmed";
    if (idx > 0 && REPORT_DATA[idx - 1].revenue > 0) {
      const pct = Math.round(((r.revenue - REPORT_DATA[idx - 1].revenue) / REPORT_DATA[idx - 1].revenue) * 100);
      growthText = `${pct >= 0 ? '+' : ''}${pct}%`;
      if (pct < 0) growthCls = "cancelled";
    }
    return `
    <tr>
      <td><strong>${escapeHtml(r.month)} ${currentYear}</strong></td>
      <td style="color:var(--accent); font-weight:bold">₹${r.revenue.toLocaleString('en-IN')}</td>
      <td>${r.patients}</td>
      <td>${r.appts}</td>
      <td><span class="badge badge-${growthCls}">${growthText}</span></td>
    </tr>`;
  }).join("");
}

async function initReportsPage() {
  const container = document.getElementById("reports-page-container");
  if (!container) return;

  const currentYear = new Date().getFullYear();
  const trendsTitle = document.getElementById("revenueTrendsTitle");
  if (trendsTitle) trendsTitle.textContent = `Revenue Trends (${currentYear})`;

  try {
    const [patients, appointments, bills] = await Promise.all([
      getBackendPatients(),
      getBackendAppointments(),
      getBackendBilling()
    ]);

    const totalPatients = patients.length;
    const patEl = document.getElementById("reportTotalPatients");
    if (patEl) patEl.textContent = totalPatients;

    const totalApts = appointments.length;
    const aptEl = document.getElementById("reportTotalApts");
    if (aptEl) aptEl.textContent = totalApts;

    const cancellations = appointments.filter(a => (a.status || "").toLowerCase() === "cancelled").length;
    const cancelEl = document.getElementById("reportCancellations");
    if (cancelEl) cancelEl.textContent = cancellations;

    const totalRevenue = bills.reduce((sum, b) => sum + (parseFloat(b.total_amount) || parseFloat(b.subtotal_amount) || 0), 0);
    const revEl = document.getElementById("reportTotalRevenue");
    if (revEl) revEl.textContent = "₹" + Math.round(totalRevenue).toLocaleString("en-IN");

    let newCount = 0, repeatCount = 0, chronicCount = 0;
    patients.forEach(p => {
      if (p.tag === "new" || p.tag === "New") newCount++;
      else if (p.tag === "repeat" || p.tag === "Repeat") repeatCount++;
      else chronicCount++;
    });

    PATIENT_DATA.total = totalPatients || 1;
    PATIENT_DATA.new = newCount;
    PATIENT_DATA.repeat = repeatCount;
    PATIENT_DATA.old = chronicCount;
    renderDonutChart();

    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const monthFullNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

    const monthlyStats = {};
    monthFullNames.forEach(m => {
      monthlyStats[m] = { revenue: 0, patients: new Set(), appts: 0 };
    });

    bills.forEach(b => {
      if (b.date) {
        let d = new Date(b.date);
        if (isNaN(d.getTime())) d = new Date(b.date.replace(" ", "T"));
        if (!isNaN(d.getTime())) {
          const mName = monthFullNames[d.getMonth()];
          monthlyStats[mName].revenue += parseFloat(b.total_amount) || 0;
          if (b.patient_id) monthlyStats[mName].patients.add(b.patient_id);
        }
      }
    });

    appointments.forEach(a => {
      if (a.date) {
        let d = new Date(a.date);
        if (isNaN(d.getTime())) d = new Date(a.date.replace(" ", "T"));
        if (!isNaN(d.getTime())) {
          const mName = monthFullNames[d.getMonth()];
          monthlyStats[mName].appts++;
          if (a.patient_id) monthlyStats[mName].patients.add(a.patient_id);
        }
      }
    });

    REPORT_DATA.length = 0;
    monthFullNames.forEach(mName => {
      const stats = monthlyStats[mName];
      if (stats.revenue > 0 || stats.appts > 0 || stats.patients.size > 0) {
        REPORT_DATA.push({
          month: mName.substring(0, 3),
          revenue: Math.round(stats.revenue),
          patients: stats.patients.size,
          appts: stats.appts,
        });
      }
    });

    renderReportTable();

    // Build last 7 months dynamically
    const today = new Date();
    const chartLabels = [];
    const chartValues = [];
    for (let i = 6; i >= 0; i--) {
      const mDate = new Date(today.getFullYear(), today.getMonth() - i, 1);
      chartLabels.push(monthNames[mDate.getMonth()]);
      chartValues.push(Math.round(monthlyStats[monthFullNames[mDate.getMonth()]]?.revenue || 0));
    }
    CHART_DATA.monthly.labels = chartLabels;
    CHART_DATA.monthly.values = chartValues;
    renderChart("monthly");

  } catch (error) {
    console.error("Failed to dynamically load reports statistics:", error);
    showToast("Error loading analytics data from backend.", "error");
  }

  const downloadBtn = document.getElementById("downloadRevenuePdfBtn");
  if (downloadBtn) {
    downloadBtn.addEventListener("click", () => {
      const printWindow = window.open("", "_blank");
      if (!printWindow) {
        showToast("Popup blocked! Please allow popups to download reports.", "error");
        return;
      }

      const clinicTitle = escapeHtml(localStorage.getItem("clinic-name") || CLINIC_SETTINGS.clinic_name || "Jireh Homeopathy");
      const docTitle = escapeHtml(localStorage.getItem("doctor-name") || CLINIC_SETTINGS.primary_doctor || "Dr. Priya S.");
      const totalRev = REPORT_DATA.reduce((s, r) => s + r.revenue, 0);
      const totalAptsCount = REPORT_DATA.reduce((s, r) => s + r.appts, 0);

      printWindow.document.write(`
        <html>
          <head>
            <title>${clinicTitle} - Revenue Report ${currentYear}</title>
            <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap" rel="stylesheet">
            <style>
              body { font-family: 'Inter', sans-serif; padding: 40px; color: #1e293b; background: white; }
              .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #60a5fa; padding-bottom: 20px; margin-bottom: 30px; }
              .clinic-info h1 { margin: 0; font-size: 24px; color: #1e3a8a; }
              .clinic-info p { margin: 4px 0 0 0; color: #64748b; font-size: 14px; }
              .report-title { font-size: 20px; font-weight: 700; margin-bottom: 20px; text-transform: uppercase; letter-spacing: 0.5px; }
              .stats-summary { display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px; margin-bottom: 30px; }
              .stat-box { border: 1px solid #e2e8f0; padding: 16px; border-radius: 8px; background: #f8fafc; }
              .stat-box .val { font-size: 20px; font-weight: 700; color: #1e293b; margin-top: 4px; }
              .stat-box .lbl { font-size: 12px; color: #64748b; font-weight: 600; }
              table { width: 100%; border-collapse: collapse; margin-top: 20px; }
              th, td { padding: 12px; text-align: left; border-bottom: 1px solid #e2e8f0; }
              th { background: #f1f5f9; color: #475569; font-weight: 600; }
              tr:hover { background: #f8fafc; }
              .footer { margin-top: 50px; text-align: center; font-size: 12px; color: #94a3b8; border-top: 1px solid #e2e8f0; padding-top: 20px; }
            </style>
          </head>
          <body>
            <div class="header">
              <div class="clinic-info">
                <h1>${clinicTitle}</h1>
                <p>Clinic Performance & Revenue Report</p>
              </div>
              <div style="text-align: right">
                <p style="font-weight: 600; margin: 0">${docTitle}</p>
                <p style="color: #64748b; margin: 4px 0 0 0; font-size: 12px;">Generated: ${new Date().toLocaleDateString()}</p>
              </div>
            </div>
            
            <div class="report-title">Annual Revenue & Performance Report (${currentYear})</div>
            
            <div class="stats-summary">
              <div class="stat-box">
                <div class="lbl">TOTAL REVENUE (${currentYear})</div>
                <div class="val">₹${totalRev.toLocaleString('en-IN')}</div>
              </div>
              <div class="stat-box">
                <div class="lbl">TOTAL APPOINTMENTS</div>
                <div class="val">${totalAptsCount}</div>
              </div>
              <div class="stat-box">
                <div class="lbl">STATUS</div>
                <div class="val">Active</div>
              </div>
            </div>

            <h3>Monthly Revenue Breakdown</h3>
            <table>
              <thead>
                <tr>
                  <th>Month</th>
                  <th>Revenue</th>
                  <th>Patients</th>
                  <th>Appointments</th>
                </tr>
              </thead>
              <tbody>
                ${REPORT_DATA.length === 0 
                  ? '<tr><td colspan="4" style="text-align: center; padding: 16px; color: #64748b; font-size: 14px;">No revenue records found yet.</td></tr>'
                  : REPORT_DATA.map(r => `
                    <tr>
                      <td><strong>${escapeHtml(r.month)} ${currentYear}</strong></td>
                      <td style="color:#2563eb; font-weight:700">₹${r.revenue.toLocaleString('en-IN')}</td>
                      <td>${r.patients}</td>
                      <td>${r.appts}</td>
                    </tr>
                  `).join("")}
              </tbody>
            </table>

            <div class="footer">
              Generated by ${clinicTitle} CRM System.
            </div>
            
            <script>
              window.onload = function() {
                window.print();
                setTimeout(function() { window.close(); }, 500);
              }
            </script>
          </body>
        </html>
      `);
      printWindow.document.close();
    });
  }
}

// ── THEME SWITCHER ──────────────────────────────────────────
function setTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("clinic-theme", theme);
  localStorage.setItem("theme", theme);
  showToast(`Switched to ${theme} mode`);
}

function initTheme() {
  const savedTheme = localStorage.getItem("clinic-theme") || localStorage.getItem("theme") || "light";
  document.documentElement.setAttribute("data-theme", savedTheme);
}

// Topbar theme toggle button has been removed as per settings-only requirement.

// ── NOTIFICATION PANEL ────────────────────────────────────────
function initNotificationPanel() {
  const notifBtn = document.getElementById("notifBtn");
  if (!notifBtn) return;

  // Create the dropdown panel
  const panel = document.createElement("div");
  panel.id = "notifPanel";
  panel.style.cssText = `
    display: none; position: absolute; top: calc(100% + 12px); right: 0;
    width: 340px; background: var(--surface); border: 1px solid var(--border);
    border-radius: 14px; box-shadow: 0 12px 40px rgba(0,0,0,0.18);
    z-index: 9999; overflow: hidden; animation: fadeSlideDown 0.18s ease;
  `;

  // Build notification content from today's appointments
  function buildPanelContent() {
    const today = getLocalISODate(new Date());
    const todayApts = APPOINTMENTS.filter(a => {
      const cleanDate = a.date || (a.appointment_datetime && getLocalISODate(a.appointment_datetime));
      return cleanDate === today;
    });

    const followUps = APPOINTMENTS.filter(a => {
      const d = a.date || (a.appointment_datetime && getLocalISODate(a.appointment_datetime));
      return d === today && (a.status === "Pending" || a.status === "pending");
    });

    const notifications = [];

    if (todayApts.length > 0) {
      notifications.push({
        icon: "fa-calendar-check",
        color: "#3b82f6",
        title: `${todayApts.length} appointment${todayApts.length > 1 ? "s" : ""} today`,
        sub: todayApts.slice(0, 2).map(a => a.patient || a.name || "Patient").join(", ") + (todayApts.length > 2 ? ` +${todayApts.length - 2} more` : ""),
        time: "Today"
      });
    }

    if (followUps.length > 0) {
      notifications.push({
        icon: "fa-clock-rotate-left",
        color: "#f59e0b",
        title: `${followUps.length} pending follow-up${followUps.length > 1 ? "s" : ""}`,
        sub: "Awaiting confirmation",
        time: "Today"
      });
    }

    // Add a static system info item if nothing real
    if (notifications.length === 0) {
      notifications.push({
        icon: "fa-circle-check",
        color: "#16a34a",
        title: "All clear for today!",
        sub: "No appointments or follow-ups pending.",
        time: "Now"
      });
    }

    const dot = notifBtn.querySelector(".notif-dot");
    if (dot) {
      // Show dot only if real items exist
      dot.style.display = todayApts.length > 0 || followUps.length > 0 ? "block" : "none";
    }

    return `
      <div style="padding: 14px 18px 10px; border-bottom: 1px solid var(--border); display: flex; justify-content: space-between; align-items: center;">
        <span style="font-weight: 700; font-size: 15px; color: var(--text);">Notifications</span>
        <span style="font-size: 12px; color: var(--muted);">${notifications.length} new</span>
      </div>
      <div style="max-height: 320px; overflow-y: auto;">
        ${notifications.map(n => `
          <div style="display: flex; gap: 12px; padding: 14px 18px; border-bottom: 1px solid var(--border); align-items: flex-start; cursor: pointer; transition: background 0.15s;" 
               onmouseenter="this.style.background='rgba(59,130,246,0.06)'" onmouseleave="this.style.background=''">
            <div style="width: 36px; height: 36px; border-radius: 50%; background: ${n.color}22; display: flex; align-items: center; justify-content: center; flex-shrink: 0;">
              <i class="fa-solid ${n.icon}" style="color: ${n.color}; font-size: 15px;"></i>
            </div>
            <div style="flex: 1;">
              <p style="margin: 0 0 3px; font-weight: 600; font-size: 13.5px; color: var(--text);">${n.title}</p>
              <p style="margin: 0; font-size: 12px; color: var(--muted);">${n.sub}</p>
            </div>
            <span style="font-size: 11px; color: var(--muted); white-space: nowrap; margin-top: 2px;">${n.time}</span>
          </div>
        `).join("")}
      </div>
      <div style="padding: 12px 18px; text-align: center;">
        <a href="appointments.html" style="font-size: 13px; color: var(--accent); font-weight: 600; text-decoration: none;">View All Appointments →</a>
      </div>
    `;
  }

  panel.innerHTML = buildPanelContent();

  // Position panel relative to topbar-right
  const topbarRight = notifBtn.closest(".topbar-right") || notifBtn.parentNode;
  topbarRight.style.position = "relative";
  topbarRight.appendChild(panel);

  // Toggle on bell click
  notifBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const isOpen = panel.style.display === "block";
    if (!isOpen) {
      panel.innerHTML = buildPanelContent();
    }
    panel.style.display = isOpen ? "none" : "block";
  });

  // Close on outside click
  document.addEventListener("click", (e) => {
    if (!panel.contains(e.target) && e.target !== notifBtn) {
      panel.style.display = "none";
    }
  });

  // Add fadeSlideDown keyframe if not already present
  if (!document.getElementById("notif-anim-style")) {
    const style = document.createElement("style");
    style.id = "notif-anim-style";
    style.textContent = `
      @keyframes fadeSlideDown {
        from { opacity: 0; transform: translateY(-8px); }
        to   { opacity: 1; transform: translateY(0); }
      }
    `;
    document.head.appendChild(style);
  }
}

// ── CLINIC NAME PERSISTENCE ──────────────────────────────────
function setClinicName(name) {
  localStorage.setItem("clinic-name", name);
  applyClinicName(name);
}

function applyClinicName(name) {
  const elements = document.querySelectorAll(".clinic-name");
  elements.forEach(el => el.textContent = name);
}

function initClinicName() {
  const savedName = localStorage.getItem("clinic-name") || "Jireh Homeopathy";
  applyClinicName(savedName);

  // Make logos clickable to return to dashboard
  const logos = document.querySelectorAll(".logo");
  logos.forEach(logo => {
    logo.style.cursor = "pointer";
    logo.addEventListener("click", () => {
      window.location.href = "index.html";
    });
  });
}

// ── DOCTOR / ADMIN PROFILE PERSISTENCE ──────────────────────────────────
function setDoctorName(name, role = "Administrator") {
  localStorage.setItem("doctor-name", name);
  localStorage.setItem("admin-role", role);
  applyDoctorName(name, role);
}

function applyDoctorName(name, role) {
  const nameElements = document.querySelectorAll(".admin-name");
  nameElements.forEach(el => el.textContent = name);
  
  const roleElements = document.querySelectorAll(".admin-role");
  if (roleElements) {
    roleElements.forEach(el => el.textContent = role || "Administrator");
  }

  const welcomeStrong = document.querySelector(".breadcrumb strong");
  if (welcomeStrong) {
    welcomeStrong.textContent = name;
  }
  
  // Update Case Sheet select value in register.html if it is present
  const docInput = document.querySelector('[name="fs_doctor"]');
  if (docInput) {
    docInput.value = name;
  }
}

function showProfileModal() {
  const existing = document.getElementById('profileModalOverlay');
  if (existing) existing.remove();

  const currentName = localStorage.getItem("doctor-name") || "Dr. Priya S.";
  const currentRole = localStorage.getItem("admin-role") || "Administrator";

  const modalHtml = `
    <div class="modal-overlay" id="profileModalOverlay" style="display: grid; z-index: 3000;">
      <div class="modal" style="max-width: 400px;">
        <div class="modal-header">
          <h2><i class="fa-solid fa-circle-user"></i> Edit Profile</h2>
          <button class="modal-close" onclick="document.getElementById('profileModalOverlay').remove()">&times;</button>
        </div>
        <div class="modal-form">
          <div style="text-align: center; margin-bottom: 16px;">
            <div style="width: 72px; height: 72px; background: var(--accent-subtle); color: var(--accent); border-radius: 50%; display: grid; place-items: center; font-size: 32px; margin: 0 auto 12px;">
              <i class="fa-solid fa-user-doctor"></i>
            </div>
            <p style="font-size: 13px; color: var(--muted);">Profile details shown across the workspace</p>
          </div>
          <div class="form-group">
            <label>Full Name</label>
            <input type="text" id="editProfileName" value="${currentName}" />
          </div>
          <div class="form-group">
            <label>Role</label>
            <input type="text" id="editProfileRole" value="${currentRole}" />
          </div>
          <div class="form-actions">
            <button class="btn btn-ghost" onclick="document.getElementById('profileModalOverlay').remove()">Cancel</button>
            <button class="btn btn-primary" id="saveProfileBtn">Save Changes</button>
          </div>
        </div>
      </div>
    </div>
  `;

  document.body.insertAdjacentHTML("beforeend", modalHtml);

  document.getElementById("saveProfileBtn").addEventListener("click", () => {
    const newName = document.getElementById("editProfileName").value.trim();
    const newRole = document.getElementById("editProfileRole").value.trim();
    if (newName && newRole) {
      setDoctorName(newName, newRole);
      showToast("Profile updated successfully!");
      document.getElementById('profileModalOverlay').remove();
    }
  });
}

function initDoctorName() {
  const savedName = localStorage.getItem("doctor-name") || "Dr. Priya S.";
  const savedRole = localStorage.getItem("admin-role") || "Administrator";
  applyDoctorName(savedName, savedRole);

  // Bind 'My Profile' links to open the modal
  const profileLinks = document.querySelectorAll('a[href="#"]');
  profileLinks.forEach(link => {
    if (link.textContent.includes("My Profile")) {
      link.addEventListener("click", (e) => {
        e.preventDefault();
        showProfileModal();
      });
    }
  });
}

// ── AVAILABLE DOCTORS MANAGEMENT ─────────────────────────────
let AVAILABLE_DOCTORS = [
  { name: "Dr. Priya S.", charge: 350 },
  { name: "Dr. Arjun K.", charge: 300 }
];

function loadAvailableDoctors() {
  const saved = localStorage.getItem("available-doctors");
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      AVAILABLE_DOCTORS = parsed.map(d => {
        if (typeof d === "string") {
          return { name: d, charge: d === "Dr. Priya S." ? 350 : 300 };
        }
        return d;
      });
    } catch (e) {
      AVAILABLE_DOCTORS = [
        { name: "Dr. Priya S.", charge: 350 },
        { name: "Dr. Arjun K.", charge: 300 }
      ];
    }
  } else {
    localStorage.setItem("available-doctors", JSON.stringify(AVAILABLE_DOCTORS));
  }
}

function saveAvailableDoctors() {
  localStorage.setItem("available-doctors", JSON.stringify(AVAILABLE_DOCTORS));
  CLINIC_SETTINGS.doctors = AVAILABLE_DOCTORS;
  applyAvailableDoctorsToDropdowns();
  const token = localStorage.getItem("token");
  if (token) {
    fetch(`${API_URL}/settings`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
      body: JSON.stringify({ ...CLINIC_SETTINGS, doctors: AVAILABLE_DOCTORS })
    }).catch(() => {});
  }
}

function applyAvailableDoctorsToDropdowns() {
  const dropdowns = document.querySelectorAll(".doctor-select");
  dropdowns.forEach(select => {
    const currentVal = select.value;
    select.innerHTML = "";
    
    // Check if it's an appointment/prescription select which needs a placeholder
    if (select.id === "aptDoctor" || select.id === "prescDoctor") {
      const defaultOpt = document.createElement("option");
      defaultOpt.value = "";
      defaultOpt.textContent = "Select Doctor";
      select.appendChild(defaultOpt);
    }
    
    // Add default referrer options if it is the referredBy dropdown
    if (select.id === "referredBy") {
      const selfOpt = document.createElement("option");
      selfOpt.value = "Self / Walk-in";
      selfOpt.textContent = "Self / Walk-in";
      select.appendChild(selfOpt);
      
      const webOpt = document.createElement("option");
      webOpt.value = "Website / Social Media";
      webOpt.textContent = "Website / Social Media";
      select.appendChild(webOpt);
    }
    
    AVAILABLE_DOCTORS.forEach(doc => {
      const opt = document.createElement("option");
      opt.value = doc.name;
      opt.textContent = `${doc.name} (₹${doc.charge || 0})`;
      select.appendChild(opt);
    });
    
    // Restore value if still in list, or set default referrers / primary doctor as fallback
    if (currentVal) {
      // Find matching option to restore
      const hasOpt = Array.from(select.options).some(opt => opt.value === currentVal);
      if (hasOpt) {
        select.value = currentVal;
      }
    } else if (select.name === "fs_doctor") {
      select.value = localStorage.getItem("doctor-name") || (AVAILABLE_DOCTORS[0] ? AVAILABLE_DOCTORS[0].name : "Dr. Priya S.");
    }
  });
}

function renderSettingsDocsList() {
  const container = document.getElementById("docsListContainer");
  if (!container) return;
  
  container.innerHTML = "";
  if (AVAILABLE_DOCTORS.length === 0) {
    container.innerHTML = `<span style="color: var(--muted); font-size: 13px;">No doctors added yet. Enter a name and fee above to add.</span>`;
    return;
  }
  
  AVAILABLE_DOCTORS.forEach(doc => {
    const badge = document.createElement("div");
    badge.className = "doctor-badge";
    badge.style.display = "flex";
    badge.style.alignItems = "center";
    badge.style.gap = "8px";
    badge.style.background = "var(--bg)";
    badge.style.border = "1px solid var(--border)";
    badge.style.padding = "6px 12px";
    badge.style.borderRadius = "20px";
    badge.style.fontSize = "13px";
    badge.style.fontWeight = "600";
    badge.style.color = "var(--text)";
    
    badge.innerHTML = `
      <span>${doc.name} (₹${doc.charge || 0})</span>
      <i class="fa-solid fa-xmark remove-doc-btn" style="cursor: pointer; color: var(--muted); font-size: 12px;" data-name="${doc.name}"></i>
    `;
    
    container.appendChild(badge);
  });
  
  // Attach remove listeners
  container.querySelectorAll(".remove-doc-btn").forEach(btn => {
    btn.addEventListener("click", (e) => {
      const nameToRemove = e.target.getAttribute("data-name");
      AVAILABLE_DOCTORS = AVAILABLE_DOCTORS.filter(d => d.name !== nameToRemove);
      saveAvailableDoctors();
      renderSettingsDocsList();
    });
  });
}

function initAvailableDoctors() {
  loadAvailableDoctors();
  applyAvailableDoctorsToDropdowns();
  
  const container = document.getElementById("docsListContainer");
  if (container) {
    renderSettingsDocsList();
    
    const addBtn = document.getElementById("addDocBtn");
    const input = document.getElementById("newDocInput");
    const chargeInput = document.getElementById("newDocChargeInput");
    
    if (addBtn && input) {
      addBtn.addEventListener("click", (e) => {
        e.preventDefault();
        const val = input.value.trim();
        const chargeVal = parseInt(chargeInput?.value.trim() || "0", 10);
        
        if (val) {
          const exists = AVAILABLE_DOCTORS.some(d => d.name === val);
          if (!exists) {
            AVAILABLE_DOCTORS.push({ name: val, charge: chargeVal });
            saveAvailableDoctors();
            renderSettingsDocsList();
            input.value = "";
            if (chargeInput) chargeInput.value = "";
            showToast(`Added ${val} with fee ₹${chargeVal}.`);
          } else {
            showToast("Doctor is already in the list!");
          }
        }
      });
      
      const handleEnter = (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          addBtn.click();
        }
      };
      input.addEventListener("keypress", handleEnter);
      if (chargeInput) chargeInput.addEventListener("keypress", handleEnter);
    }
  }
}

async function loadClinicSettings() {
  try {
    const res = await fetch(`${API_URL}/settings`);
    if (res.ok) {
      const s = await res.json();
      CLINIC_SETTINGS = { ...CLINIC_SETTINGS, ...s };
      if (s.clinic_name) {
        localStorage.setItem("clinic-name", s.clinic_name);
        localStorage.setItem("clinicName", s.clinic_name);
        applyClinicName(s.clinic_name);
      }
      if (s.primary_doctor) {
        localStorage.setItem("primary-doctor", s.primary_doctor);
      }
      if (Array.isArray(s.doctors) && s.doctors.length > 0) {
        AVAILABLE_DOCTORS = s.doctors;
        localStorage.setItem("available-doctors", JSON.stringify(AVAILABLE_DOCTORS));
        applyAvailableDoctorsToDropdowns();
      }
      if (s.tax_rate !== undefined) {
        CURRENT_BILL.taxRate = Number(s.tax_rate) || 0;
        if (document.getElementById("billItemsBody")) updateBillSummary();
      }
    }
  } catch (_) {}
}

async function loadBackendMedicines() {
  const token = localStorage.getItem("token");
  if (!token) return;
  try {
    const res = await fetch(`${API_URL}/medicines`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (handleUnauthorized(res)) return;
    if (res.ok) {
      const list = await res.json();
      MEDICINES_LIST = list;
      if (Array.isArray(list) && list.length > 0) {
        list.forEach(m => {
          if (m.name) MEDICINE_PRICES[m.name] = Number(m.price_per_unit) || 0;
        });
        populateMedicineDropdowns();
      }
    }
  } catch (err) {
    console.warn("Could not load medicines catalog:", err);
  }
}

function applyClinicDetailsToInvoice() {
  const addrEl = document.getElementById("printClinicAddress");
  const phoneEl = document.getElementById("printClinicPhone");
  const taxLbl = document.getElementById("printTaxLabel");
  const footerEl = document.getElementById("printFooterText");
  const cName = CLINIC_SETTINGS.clinic_name || localStorage.getItem("clinic-name") || "Jireh Homeopathy";
  if (addrEl && CLINIC_SETTINGS.clinic_address) addrEl.textContent = CLINIC_SETTINGS.clinic_address;
  if (phoneEl && CLINIC_SETTINGS.clinic_phone) phoneEl.textContent = "Tel: " + CLINIC_SETTINGS.clinic_phone;
  if (taxLbl) taxLbl.textContent = `GST (${CURRENT_BILL.taxRate}%):`;
  if (footerEl) footerEl.textContent = `Thank you for choosing ${cName}. Get well soon!`;
}

function initSettingsPage() {
  const settingsContainer = document.getElementById("settings-page-container");
  if (!settingsContainer) return;

  const savedTheme = localStorage.getItem("clinic-theme") || "light";
  const themeToggle = document.getElementById("themeToggle");
  if (themeToggle) {
    themeToggle.value = savedTheme;
    themeToggle.addEventListener("change", (e) => setTheme(e.target.value));
  }

  const populateSettingsInputs = () => {
    const setVal = (id, val) => { const el = document.getElementById(id); if (el && val !== undefined) el.value = val; };
    setVal("setClinicName", CLINIC_SETTINGS.clinic_name || localStorage.getItem("clinic-name") || "Jireh Homeopathy");
    setVal("setDoctorName", CLINIC_SETTINGS.primary_doctor || localStorage.getItem("doctor-name") || "Dr. Priya S.");
    setVal("setClinicEmail", CLINIC_SETTINGS.clinic_email || "");
    setVal("setClinicPhone", CLINIC_SETTINGS.clinic_phone || "");
    setVal("setClinicAddress", CLINIC_SETTINGS.clinic_address || "");
    setVal("setTaxRate", CLINIC_SETTINGS.tax_rate ?? 0);
    const emailNotif = document.getElementById("setEmailNotif");
    if (emailNotif) emailNotif.checked = CLINIC_SETTINGS.email_notifications !== false;
    const autoBackup = document.getElementById("setAutoBackup");
    if (autoBackup) autoBackup.checked = CLINIC_SETTINGS.auto_backup !== false;
  };
  populateSettingsInputs();

  const saveAllSettings = async () => {
    const newName = document.getElementById("setClinicName")?.value.trim() || "Jireh Homeopathy";
    const newDoc = document.getElementById("setDoctorName")?.value.trim() || "Dr. Priya S.";
    const newEmail = document.getElementById("setClinicEmail")?.value.trim() || "";
    const newPhone = document.getElementById("setClinicPhone")?.value.trim() || "";
    const newAddress = document.getElementById("setClinicAddress")?.value.trim() || "";
    const newTaxRate = parseFloat(document.getElementById("setTaxRate")?.value || "0") || 0;
    const emailNotif = document.getElementById("setEmailNotif")?.checked ?? true;
    const autoBackup = document.getElementById("setAutoBackup")?.checked ?? true;

    setClinicName(newName);
    setDoctorName(newDoc, localStorage.getItem("admin-role") || "Administrator");
    localStorage.setItem("primary-doctor", newDoc);

    const payload = {
      clinic_name: newName,
      primary_doctor: newDoc,
      clinic_email: newEmail,
      clinic_phone: newPhone,
      clinic_address: newAddress,
      tax_rate: newTaxRate,
      email_notifications: emailNotif,
      auto_backup: autoBackup,
      doctors: AVAILABLE_DOCTORS
    };

    const saveBtn = document.getElementById("saveSettingsBtn");
    const profileSaveBtn = document.getElementById("saveProfileSettingsBtn");
    [saveBtn, profileSaveBtn].forEach(b => { if (b) b.disabled = true; });

    try {
      const token = localStorage.getItem("token");
      const res = await fetch(`${API_URL}/settings`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...(token ? { "Authorization": `Bearer ${token}` } : {}) },
        body: JSON.stringify(payload)
      });
      if (handleUnauthorized(res)) return;
      if (!res.ok) throw new Error("Failed to save settings");
      const data = await res.json();
      CLINIC_SETTINGS = { ...CLINIC_SETTINGS, ...(data.settings || payload) };
      CURRENT_BILL.taxRate = Number(CLINIC_SETTINGS.tax_rate) || 0;
      showToast("Settings saved to server successfully!");
    } catch (err) {
      showToast("Saved locally, but could not sync settings to server.", "error");
    } finally {
      [saveBtn, profileSaveBtn].forEach(b => { if (b) b.disabled = false; });
    }
  };

  document.getElementById("saveSettingsBtn")?.addEventListener("click", saveAllSettings);
  document.getElementById("saveProfileSettingsBtn")?.addEventListener("click", saveAllSettings);

  // Medicines Catalog Manager on Settings page
  const renderCatalogList = () => {
    const listEl = document.getElementById("medCatalogList");
    if (!listEl) return;
    if (!MEDICINES_LIST || MEDICINES_LIST.length === 0) {
      listEl.innerHTML = `<span style="color:var(--muted);font-size:13px;">No medicines in catalog yet.</span>`;
      return;
    }
    listEl.innerHTML = MEDICINES_LIST.map(m => `
      <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 12px;border:1px solid var(--border);border-radius:8px;background:var(--bg);gap:10px;">
        <div>
          <strong>${escapeHtml(m.name)}</strong>
          ${m.potency ? `<span class="badge" style="margin-left:6px;font-size:11px;">${escapeHtml(m.potency)}</span>` : ''}
          <span style="color:var(--muted);font-size:12px;margin-left:8px;">Stock: ${m.stock_quantity ?? 0}</span>
        </div>
        <div style="display:flex;align-items:center;gap:10px;">
          <strong style="color:var(--accent);">₹${Number(m.price_per_unit || 0).toFixed(0)}</strong>
          <button type="button" class="tbl-action" title="Delete" onclick="deleteCatalogMedicine('${escapeHtml(m.id)}')" style="color:#ef4444"><i class="fa-solid fa-trash"></i></button>
        </div>
      </div>
    `).join("");
  };

  window.deleteCatalogMedicine = async function(medId) {
    if (!confirm("Remove this medicine from catalog?")) return;
    try {
      const token = localStorage.getItem("token");
      const res = await fetch(`${API_URL}/medicines/${medId}`, {
        method: "DELETE",
        headers: token ? { "Authorization": `Bearer ${token}` } : {}
      });
      if (!res.ok) throw new Error("Failed");
      await loadBackendMedicines();
      renderCatalogList();
      showToast("Medicine removed.");
    } catch {
      showToast("Could not remove medicine.", "error");
    }
  };

  document.getElementById("addCatalogMedBtn")?.addEventListener("click", async () => {
    const name = document.getElementById("newMedName")?.value.trim();
    const potency = document.getElementById("newMedPotency")?.value.trim();
    const price = parseFloat(document.getElementById("newMedPrice")?.value || "150") || 150;
    const stock = parseInt(document.getElementById("newMedStock")?.value || "20", 10) || 0;
    if (!name) { showToast("Enter a medicine name.", "error"); return; }
    try {
      const token = localStorage.getItem("token");
      const res = await fetch(`${API_URL}/medicines`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { "Authorization": `Bearer ${token}` } : {}) },
        body: JSON.stringify({ name, potency, price_per_unit: price, stock_quantity: stock })
      });
      if (!res.ok) throw new Error("Failed");
      document.getElementById("newMedName").value = "";
      document.getElementById("newMedPotency").value = "";
      document.getElementById("newMedPrice").value = "";
      await loadBackendMedicines();
      renderCatalogList();
      showToast(`Saved ${name} (₹${price}).`);
    } catch {
      showToast("Could not save medicine.", "error");
    }
  });

  setTimeout(renderCatalogList, 400);

  // Staff Accounts Manager (Admin Only)
  const staffCard = document.getElementById("staffAccountsCard");
  const userRole = (localStorage.getItem("user_role") || "admin").toLowerCase();
  if (staffCard && userRole === "admin") {
    staffCard.style.display = "block";

    const loadStaffUsers = async () => {
      const listEl = document.getElementById("staffUsersList");
      if (!listEl) return;
      try {
        const token = localStorage.getItem("token");
        const res = await fetch(`${API_URL}/users`, { headers: { "Authorization": `Bearer ${token}` } });
        if (!res.ok) return;
        const users = await res.json();
        listEl.innerHTML = users.map(u => `
          <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 12px;border:1px solid var(--border);border-radius:8px;background:var(--bg);gap:10px;flex-wrap:wrap;">
            <div>
              <strong>${escapeHtml(u.full_name || u.username)}</strong>
              <span style="color:var(--muted);font-size:12px;margin-left:6px;">@${escapeHtml(u.username)}</span>
              <span class="badge" style="margin-left:6px;text-transform:capitalize;">${escapeHtml(u.role)}</span>
            </div>
            <button type="button" class="btn btn-ghost" style="padding:4px 10px;font-size:12px;border:1px solid var(--border);" onclick="toggleStaffActive('${escapeHtml(u.id)}', ${!u.is_active})">
              ${u.is_active ? '<span style="color:#16a34a">Active</span> (Disable)' : '<span style="color:#ef4444">Inactive</span> (Enable)'}
            </button>
          </div>
        `).join("");
      } catch (_) {}
    };

    window.toggleStaffActive = async function(userId, nextState) {
      try {
        const token = localStorage.getItem("token");
        const res = await fetch(`${API_URL}/users/${userId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
          body: JSON.stringify({ is_active: nextState })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Failed");
        showToast("Account status updated.");
        loadStaffUsers();
      } catch (err) {
        showToast(err.message || "Could not update user.", "error");
      }
    };

    document.getElementById("createStaffUserBtn")?.addEventListener("click", async () => {
      const full_name = document.getElementById("newUserFullName")?.value.trim();
      const username = document.getElementById("newUserUsername")?.value.trim();
      const email = document.getElementById("newUserEmail")?.value.trim();
      const role = document.getElementById("newUserRole")?.value;
      const password = document.getElementById("newUserPassword")?.value;

      if (!username || !password || password.length < 6) {
        showToast("Username and password (min 6 chars) are required.", "error");
        return;
      }

      try {
        const token = localStorage.getItem("token");
        const res = await fetch(`${API_URL}/users`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
          body: JSON.stringify({ full_name, username, email, role, password })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Failed to create user");
        ["newUserFullName", "newUserUsername", "newUserEmail", "newUserPassword"].forEach(id => {
          const el = document.getElementById(id);
          if (el) el.value = "";
        });
        showToast(`Created account @${username}`);
        loadStaffUsers();
      } catch (err) {
        showToast(err.message || "Could not create user.", "error");
      }
    });

    loadStaffUsers();
  }
}

async function saveBillToServer() {
  const patientName = document.getElementById("billPatientName").textContent;
  const patientId = document.getElementById("billPatientID")?.value || "N/A";

  if (patientName === "No Patient Selected" || !CURRENT_BILL.patient) {
    showToast("Please select a patient first!", "error");
    return null;
  }

  const medicineTotal = CURRENT_BILL.medicines.reduce((sum, item) => sum + (item.quantity * item.price), 0);
  const subtotal = CURRENT_BILL.consultation + medicineTotal + CURRENT_BILL.lab + CURRENT_BILL.service;
  const discountAmount = (subtotal * CURRENT_BILL.discount) / 100;
  const taxable = Math.max(0, subtotal - discountAmount);
  const taxAmount = (taxable * CURRENT_BILL.taxRate) / 100;
  const total = taxable + taxAmount;
  const paymentMode = document.getElementById("billPaymentMethod")?.value || "Cash";

  // Build complete itemized list for bill_items
  const allItems = [];
  if (CURRENT_BILL.consultation > 0) {
    allItems.push({ name: "Consultation Fee", quantity: 1, price: CURRENT_BILL.consultation });
  }
  if (CURRENT_BILL.lab > 0) {
    allItems.push({ name: "Lab / Test Charges", quantity: 1, price: CURRENT_BILL.lab });
  }
  if (CURRENT_BILL.service > 0) {
    allItems.push({ name: "Service Charges", quantity: 1, price: CURRENT_BILL.service });
  }
  CURRENT_BILL.medicines.forEach(m => {
    allItems.push({ name: m.name, quantity: m.quantity, price: m.price });
  });

  try {
    const token = localStorage.getItem("token");
    const response = await fetch(`${API_URL}/billing`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`
      },
      body: JSON.stringify({
        patient_id: CURRENT_BILL.patient.id || patientId,
        subtotal_amount: subtotal,
        discount_amount: discountAmount,
        tax_amount: taxAmount,
        total_amount: total,
        payment_mode: paymentMode,
        status: "Paid",
        items_json: allItems
      })
    });

    const data = await response.json().catch(() => ({}));
    if (response.ok) {
      renderRecentBills();
      return data.bill_number || data.bill_id || "INV-NEW";
    } else {
      showToast(data.error || "Could not save bill to database.", "error");
      return null;
    }
  } catch (err) {
    console.error("Billing save failed:", err);
    showToast("Server error saving bill.", "error");
    return null;
  }
}

async function saveBillOnly() {
  const billNo = await saveBillToServer();
  if (billNo) {
    showToast(`Invoice ${billNo} saved successfully!`);
    resetBillingForm();
  }
}

async function printInvoice() {
  const patientName = document.getElementById("billPatientName").textContent;
  const patientDisplayId = CURRENT_BILL.patient?.patient_code || CURRENT_BILL.patient?.id || document.getElementById("billPatientID")?.value || "N/A";

  if (patientName === "No Patient Selected" || !CURRENT_BILL.patient) {
    showToast("Please select a patient first!", "error");
    return;
  }

  const billNo = await saveBillToServer();
  if (!billNo) return;

  applyClinicDetailsToInvoice();

  // Populate print template
  document.getElementById("printDate").textContent = new Date().toLocaleDateString();
  document.getElementById("printBillNo").textContent = billNo;
  document.getElementById("printPatientName").textContent = patientName;
  document.getElementById("printPatientID").textContent = patientDisplayId;

  const printSubtotal = Array.from(document.querySelectorAll("#billItemsBody tr")).reduce((acc, tr) => {
    const totalCell = tr.children[3];
    return acc + (totalCell ? parseFloat(totalCell.textContent.replace("₹", "")) : 0);
  }, 0) +
    parseFloat(document.getElementById("billConsultation").value || 0) +
    parseFloat(document.getElementById("billLab").value || 0) +
    parseFloat(document.getElementById("billService").value || 0);

  const discountVal = parseFloat(document.getElementById("billDiscount").value || 0);
  const discountAmt = printSubtotal * (discountVal / 100);
  const tax = (Math.max(0, printSubtotal - discountAmt) * CURRENT_BILL.taxRate) / 100;
  const grandTotal = Math.max(0, printSubtotal - discountAmt) + tax;

  document.getElementById("printSubtotal").textContent = "₹" + printSubtotal.toFixed(2);
  document.getElementById("printDiscount").textContent = "- ₹" + discountAmt.toFixed(2) + " (" + discountVal + "%)";
  document.getElementById("printTax").textContent = "₹" + tax.toFixed(2);
  document.getElementById("printTotal").textContent = "₹" + grandTotal.toFixed(2);

  // Populate table rows
  const printBody = document.getElementById("printTableBody");
  printBody.innerHTML = `
    <tr>
      <td style="padding:10px; border:1px solid #eee">Consultation Fee</td>
      <td style="padding:10px; border:1px solid #eee; text-align:center">1</td>
      <td style="padding:10px; border:1px solid #eee; text-align:right">₹${escapeHtml(document.getElementById("billConsultation").value || 0)}</td>
    </tr>
  `;

  if (parseFloat(document.getElementById("billLab").value) > 0) {
    printBody.innerHTML += `<tr><td style="padding:10px; border:1px solid #eee">Lab / Test Charges</td><td style="padding:10px; border:1px solid #eee; text-align:center">1</td><td style="padding:10px; border:1px solid #eee; text-align:right">₹${escapeHtml(document.getElementById("billLab").value)}</td></tr>`;
  }
  if (parseFloat(document.getElementById("billService").value) > 0) {
    printBody.innerHTML += `<tr><td style="padding:10px; border:1px solid #eee">Service Charges</td><td style="padding:10px; border:1px solid #eee; text-align:center">1</td><td style="padding:10px; border:1px solid #eee; text-align:right">₹${escapeHtml(document.getElementById("billService").value)}</td></tr>`;
  }

  Array.from(document.querySelectorAll("#billItemsBody tr")).forEach(tr => {
    if (tr.children.length > 3) {
      const row = `<tr>
        <td style="padding:10px; border:1px solid #eee">${escapeHtml(tr.children[0].textContent)}</td>
        <td style="padding:10px; border:1px solid #eee; text-align:center">${escapeHtml(tr.children[1].textContent)}</td>
        <td style="padding:10px; border:1px solid #eee; text-align:right">${escapeHtml(tr.children[3].textContent)}</td>
      </tr>`;
      printBody.innerHTML += row;
    }
  });

  document.body.classList.add("printing-invoice");
  window.print();
  document.body.classList.remove("printing-invoice");

  resetBillingForm();
}

function resetBillingForm() {
  CURRENT_BILL.patient = null;
  CURRENT_BILL.medicines = [];
  
  const primaryDocName = localStorage.getItem("doctor-name") || "Dr. Priya S.";
  const primaryDoc = AVAILABLE_DOCTORS.find(d => d.name === primaryDocName);
  const defaultFee = primaryDoc ? primaryDoc.charge : 350;
  
  CURRENT_BILL.consultation = defaultFee;
  CURRENT_BILL.lab = 0;
  CURRENT_BILL.service = 0;
  CURRENT_BILL.discount = 0;

  const consInput = document.getElementById("billConsultation");
  if (consInput) consInput.value = defaultFee;
  
  ["billLab", "billService", "billDiscount", "billPatientID"].forEach(id => {
    const input = document.getElementById(id);
    if (input) input.value = "";
  });

  const nameEl = document.getElementById("billPatientName");
  if (nameEl) nameEl.textContent = "No Patient Selected";

  const detEl = document.getElementById("billPatientDetails");
  if (detEl) detEl.textContent = "Enter ID and click Find";

  const avatar = document.getElementById("billPatientAvatar");
  if (avatar) avatar.innerHTML = '<i class="fa-solid fa-user" style="margin:auto"></i>';

  renderBillItems();
}

// ── CALENDAR LOGIC ──────────────────────────────────────────
let currentCalDate = new Date(); // Dynamic current date (month & year)

function initCalendar() {
  const viewListBtn = document.getElementById("viewList");
  const viewCalBtn = document.getElementById("viewCalendar");
  const listSection = document.getElementById("appointmentsList");
  const calSection = document.getElementById("appointmentsCalendar");
  const pastSection = document.getElementById("past-appointments-section");

  if (!viewListBtn || !viewCalBtn) return;

  viewListBtn.onclick = () => {
    viewListBtn.classList.add("active");
    viewCalBtn.classList.remove("active");
    viewListBtn.style.background = "var(--accent)";
    viewListBtn.style.color = "#000";
    viewCalBtn.style.background = "transparent";
    viewCalBtn.style.color = "var(--muted)";
    listSection.style.display = "block";
    pastSection.style.display = "block";
    calSection.style.display = "none";
  };

  viewCalBtn.onclick = () => {
    viewCalBtn.classList.add("active");
    viewListBtn.classList.remove("active");
    viewCalBtn.style.background = "var(--accent)";
    viewCalBtn.style.color = "#000";
    viewListBtn.style.background = "transparent";
    viewListBtn.style.color = "var(--muted)";
    listSection.style.display = "none";
    pastSection.style.display = "none";
    calSection.style.display = "block";
    renderCalendar();
  };

  document.getElementById("prevMonth")?.addEventListener("click", () => {
    currentCalDate.setMonth(currentCalDate.getMonth() - 1);
    renderCalendar();
  });
  document.getElementById("nextMonth")?.addEventListener("click", () => {
    currentCalDate.setMonth(currentCalDate.getMonth() + 1);
    renderCalendar();
  });
}

function renderCalendar() {
  const grid = document.getElementById("calendarGrid");
  const monthLabel = document.getElementById("currentMonthYear");
  if (!grid || !monthLabel) return;

  // Clear previous days (keep headers)
  const headers = Array.from(grid.children).slice(0, 7);
  grid.innerHTML = "";
  headers.forEach(h => grid.appendChild(h));

  const year = currentCalDate.getFullYear();
  const month = currentCalDate.getMonth();
  const today = new Date();
  monthLabel.textContent = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" }).format(currentCalDate);

  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  // Empty slots for previous month
  for (let i = 0; i < firstDay; i++) {
    const empty = document.createElement("div");
    empty.className = "calendar-day empty";
    empty.style.background = "transparent";
    empty.style.border = "none";
    grid.appendChild(empty);
  }

  // Deduplicate appointments by ID (APPOINTMENTS already includes all statuses/dates)
  const seenAptIds = new Set();
  const allApts = APPOINTMENTS.filter(a => {
    const key = String(a.id || `${a.patient_id}-${a.date}-${a.time}`);
    if (seenAptIds.has(key)) return false;
    seenAptIds.add(key);
    return true;
  });

  // Days of month
  for (let d = 1; d <= daysInMonth; d++) {
    const dayBox = document.createElement("div");
    dayBox.className = "calendar-day";
    
    // Highlight today
    const isToday = year === today.getFullYear() && month === today.getMonth() && d === today.getDate();
    if (isToday) {
      dayBox.classList.add("today");
    }

    const mStr = String(month + 1).padStart(2, "0");
    const dStr = String(d).padStart(2, "0");
    const fullDateStr = `${year}-${mStr}-${dStr}`;

    const dayApts = allApts.filter(a => {
      if (!a.date) return false;
      const cleanAptDate = a.date.split("T")[0];
      return cleanAptDate === fullDateStr;
    });

    let dayHtml = `<span class="calendar-date" style="${isToday ? 'font-weight:800; color:var(--accent);' : ''}">${d}</span>`;
    if (dayApts.length > 0) {
      dayBox.classList.add("has-apt");
      dayHtml += `<div style="margin-top:4px; display:flex; flex-direction:column; gap:3px; width:100%; overflow:hidden;">`;
      dayApts.slice(0, 3).forEach(a => {
        const isFollowUp = a.type === "Follow-up";
        const isCompleted = a.status === "Completed" || a.status === "completed" || a.status === "Attended";
        
        let badgeBg, badgeColor, statusLabel;
        if (isCompleted) {
          badgeBg = "rgba(16, 185, 129, 0.25)";
          badgeColor = "#10b981";
          statusLabel = "Attended";
        } else if (isFollowUp) {
          badgeBg = "rgba(168, 85, 247, 0.25)";
          badgeColor = "#c084fc";
          statusLabel = "Follow-up";
        } else {
          badgeBg = "rgba(59, 130, 246, 0.25)";
          badgeColor = "#60a5fa";
          statusLabel = a.status || "Scheduled";
        }

        const displayName = a.name || a.patient_name || (a.patient_id ? `Patient ${a.patient_id}` : 'Patient');
        dayHtml += `<span style="background:${badgeBg}; color:${badgeColor}; font-size:10px; font-weight:600; padding:2px 5px; border-radius:4px; text-overflow:ellipsis; overflow:hidden; white-space:nowrap; display:block;" title="${displayName} - ${statusLabel}">
          <i class="fa-solid ${isCompleted ? 'fa-circle-check' : 'fa-clock'}" style="font-size:9px; margin-right:3px"></i>${displayName}
        </span>`;
      });
      if (dayApts.length > 3) {
        dayHtml += `<span style="font-size:9px; color:var(--muted); font-weight:700; align-self:flex-end;">+${dayApts.length - 3} more</span>`;
      }
      dayHtml += `</div>`;
    }
    dayBox.innerHTML = dayHtml;

    // Hover tooltip event listener
    if (dayApts.length > 0) {
      dayBox.addEventListener("mouseenter", (e) => {
        let tooltip = document.getElementById("calendar-tooltip");
        if (!tooltip) {
          tooltip = document.createElement("div");
          tooltip.id = "calendar-tooltip";
          tooltip.style.position = "absolute";
          tooltip.style.background = "var(--surface, #1e293b)";
          tooltip.style.border = "1px solid var(--border)";
          tooltip.style.padding = "14px";
          tooltip.style.borderRadius = "12px";
          tooltip.style.boxShadow = "0 10px 30px rgba(0,0,0,0.6)";
          tooltip.style.zIndex = "2500";
          tooltip.style.pointerEvents = "none";
          tooltip.style.fontSize = "12px";
          tooltip.style.color = "var(--text)";
          tooltip.style.minWidth = "240px";
          tooltip.style.transition = "opacity 0.2s ease";
          document.body.appendChild(tooltip);
        }
        
        const monthName = monthLabel.textContent.split(' ')[0];
        let html = `<div style="font-weight:700; margin-bottom:10px; border-bottom:1px solid var(--border); padding-bottom:8px; color:var(--accent); display:flex; align-items:center; gap:6px;"><i class="fa-solid fa-calendar-check"></i> ${monthName} ${d}, ${year} Schedule</div>`;
        dayApts.forEach(a => {
          const displayName = a.name || a.patient_name || 'Patient';
          const isComp = a.status === "Completed" || a.status === "completed" || a.status === "Attended";
          const statusColor = isComp ? "#10b981" : "var(--accent)";
          const statusTxt = isComp ? "Attended" : (a.status || 'Scheduled');
          html += `
            <div style="margin-bottom:8px; display:flex; flex-direction:column; gap:2px; line-height:1.4;">
              <div style="display:flex; justify-content:space-between; font-weight:600; color:var(--text);">
                <span>${displayName}</span>
                <span style="color:var(--accent); font-weight:500;">${a.time || '10:00'}</span>
              </div>
              <div style="display:flex; justify-size:between; font-size:11px; color:var(--muted);">
                <span>${a.doctor || 'Dr. Priya S.'} • ${a.type || 'Consultation'}</span>
                <span style="color:${statusColor}; font-weight:700;">${statusTxt}</span>
              </div>
            </div>
          `;
        });
        
        tooltip.innerHTML = html;
        
        const rect = dayBox.getBoundingClientRect();
        tooltip.style.left = `${rect.left + window.scrollX + 15}px`;
        tooltip.style.top = `${rect.bottom + window.scrollY + 8}px`;
        tooltip.style.opacity = "1";
        tooltip.style.display = "block";
      });
      
      dayBox.addEventListener("mouseleave", () => {
        const tooltip = document.getElementById("calendar-tooltip");
        if (tooltip) tooltip.style.display = "none";
      });
    }

    dayBox.onclick = () => {
      const monthName = monthLabel.textContent.split(' ')[0];
      showAptDetailsModal(`${monthName} ${d}, ${year}`, dayApts);
    };
    grid.appendChild(dayBox);
  }
}

// ── APPOINTMENT DETAILS MODAL ────────────────────────────────
function showAptDetailsModal(dateLabel, apts) {
  let modal = document.getElementById("apt-details-modal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "apt-details-modal";
    modal.className = "modal-overlay";
    modal.style.position = "fixed";
    modal.style.top = "0";
    modal.style.left = "0";
    modal.style.width = "100%";
    modal.style.height = "100%";
    modal.style.background = "rgba(0,0,0,0.6)";
    modal.style.display = "flex";
    modal.style.alignItems = "center";
    modal.style.justifyContent = "center";
    modal.style.zIndex = "3000";
    modal.style.backdropFilter = "blur(4px)";
    
    modal.innerHTML = `
      <div class="modal" style="width: 100%; max-width: 650px; max-height: 85vh; display: flex; flex-direction: column; animation: slideUp 0.3s ease; background: var(--bg); border: 1px solid var(--border); border-radius: 16px; overflow: hidden; box-shadow: 0 20px 40px rgba(0,0,0,0.4)">
        <div class="modal-header" style="padding: 20px 24px; border-bottom: 1px solid var(--border); display: flex; justify-content: space-between; align-items: center;">
          <h2 id="aptModalTitle" style="font-size: 1.25rem; font-weight: 700; margin: 0; color: var(--text)"><i class="fa-solid fa-calendar-check" style="color:var(--accent); margin-right:8px"></i> Appointments</h2>
          <button class="modal-close" onclick="document.getElementById('apt-details-modal').style.display='none'" style="background: none; border: none; font-size: 24px; color: var(--muted); cursor: pointer;">&times;</button>
        </div>
        <div style="padding: 24px; overflow-y: auto; flex: 1;" id="aptModalContent">
          <!-- Table goes here -->
        </div>
        <div class="form-actions" style="border-top: 1px solid var(--border); padding: 16px 24px; display: flex; justify-content: flex-end; background: rgba(0,0,0,0.05)">
          <button type="button" class="btn btn-ghost" onclick="document.getElementById('apt-details-modal').style.display='none'" style="border: 1px solid var(--border); padding: 8px 16px; border-radius: 8px; font-weight: 600; cursor: pointer; color: var(--text); background: none;">Close</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
  }
  
  document.getElementById("aptModalTitle").innerHTML = `<i class="fa-solid fa-calendar-check" style="color:var(--accent); margin-right:8px"></i> Schedule for ${dateLabel}`;
  
  let html = `
    <div class="table-wrapper" style="border: 1px solid var(--border); border-radius: 12px; overflow: hidden;">
    <table class="data-table" style="width: 100%; border-collapse: collapse; text-align: left;">
      <thead>
        <tr style="background: rgba(255,255,255,0.02)">
          <th style="padding: 12px 16px; font-weight: 600; color: var(--muted); border-bottom: 1px solid var(--border)">Time</th>
          <th style="padding: 12px 16px; font-weight: 600; color: var(--muted); border-bottom: 1px solid var(--border)">Patient Name</th>
          <th style="padding: 12px 16px; font-weight: 600; color: var(--muted); border-bottom: 1px solid var(--border)">Doctor</th>
          <th style="padding: 12px 16px; font-weight: 600; color: var(--muted); border-bottom: 1px solid var(--border)">Type</th>
          <th style="padding: 12px 16px; font-weight: 600; color: var(--muted); border-bottom: 1px solid var(--border)">Status</th>
          <th style="padding: 12px 16px; font-weight: 600; color: var(--muted); border-bottom: 1px solid var(--border)">Case Sheet</th>
        </tr>
      </thead>
      <tbody>
  `;
  
  if (apts.length === 0) {
    html += `<tr><td colspan="6" style="text-align: center; padding: 32px; color: var(--muted); font-size: 14px;"><i class="fa-solid fa-calendar-xmark" style="font-size: 24px; margin-bottom: 8px; display: block;"></i>No appointments scheduled for this day.</td></tr>`;
  } else {
    apts.forEach(a => {
      const statusLower = (a.status || '').toLowerCase();
      const statusClass = (statusLower === "confirmed" || statusLower === "completed") ? "status-paid" : "status-pending";
      const followUrl = `register.html?id=${encodeURIComponent(a.patient_id || '')}&followup=true&apt_id=${encodeURIComponent(a.id || '')}`;
      html += `
        <tr style="border-bottom: 1px solid var(--border)">
          <td style="padding: 14px 16px; font-weight: 600; color: var(--accent);">${escapeHtml(a.time || '10:00')}</td>
          <td style="padding: 14px 16px; font-weight: 700; color: var(--text);">${escapeHtml(a.name || a.patient_name || 'Patient')}</td>
          <td style="padding: 14px 16px; color: var(--text);">${escapeHtml(a.doctor || 'Dr. Priya S.')}</td>
          <td style="padding: 14px 16px;"><span class="badge" style="background: var(--sidebar-hover); padding: 4px 10px; border-radius: 6px; font-size: 11px; font-weight: 600; color: var(--muted);">${escapeHtml(a.type || 'Consultation')}</span></td>
          <td style="padding: 14px 16px;"><span class="status-indicator ${statusClass}" style="padding: 4px 8px; border-radius: 6px; font-size: 11px; font-weight: 700; display: inline-block;">${escapeHtml(a.status || 'Scheduled')}</span></td>
          <td style="padding: 14px 16px;"><a href="${followUrl}" class="btn btn-primary" style="padding: 5px 10px; font-size: 11px; text-decoration: none; white-space: nowrap;"><i class="fa-solid fa-file-circle-plus"></i> Follow-up</a></td>
        </tr>
      `;
    });
  }
  
  html += `</tbody></table></div>`;
  document.getElementById("aptModalContent").innerHTML = html;
  modal.style.display = "flex";
}

function initLoginPage() {
  const form = document.getElementById("loginForm");
  if (!form) return;

  const togglePass = document.getElementById("togglePass");
  const passInput = document.getElementById("password");

  if (togglePass && passInput) {
    togglePass.addEventListener("click", () => {
      const isPass = passInput.type === "password";
      passInput.type = isPass ? "text" : "password";
      togglePass.classList.toggle("fa-eye");
      togglePass.classList.toggle("fa-eye-slash");
    });
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = document.getElementById("email").value;
    const password = document.getElementById("password").value;
    const btn = document.getElementById("loginBtn");
    
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Authenticating...';

    try {
      const response = await fetch(`${API_URL}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: email, password: password })
      });

      const data = await response.json();

      if (response.ok) {
        localStorage.setItem("token", data.token);
        localStorage.setItem("clinicName", data.clinic_name);
        const nameToSave = (data.user && (data.user.full_name || data.user.username)) || "Dr. Priya S.";
        localStorage.setItem("doctor-name", nameToSave);
        localStorage.setItem("user_name", nameToSave);
        showToast("Login successful! Welcome back.");
        setTimeout(() => {
          window.location.href = "index.html";
        }, 1000);
      } else {
        showToast(data.error || "Login failed", "error");
        btn.disabled = false;
        btn.innerHTML = 'Sign In to Dashboard <i class="fa-solid fa-arrow-right"></i>';
      }
    } catch (err) {
      showToast("Server is not responding. Is the backend running?", "error");
      btn.disabled = false;
      btn.innerHTML = 'Sign In to Dashboard <i class="fa-solid fa-arrow-right"></i>';
    }
  });
}

async function getBackendPatients() {
  const token = localStorage.getItem("token");
  try {
    const headers = {};
    if (token) headers["Authorization"] = `Bearer ${token}`;
    const response = await fetch(`${API_URL}/patients`, { headers });
    if (handleUnauthorized(response)) return [];
    if (response.ok) return await response.json();
  } catch (err) {
    console.error("Backend error:", err);
  }
  return [];
}

async function getBackendAppointments() {
  const token = localStorage.getItem("token");
  try {
    const headers = {};
    if (token) headers["Authorization"] = `Bearer ${token}`;
    const response = await fetch(`${API_URL}/appointments`, { headers });
    if (handleUnauthorized(response)) return [];
    if (response.ok) return await response.json();
  } catch (err) {
    console.error("Appointments Fetch Error:", err);
  }
  return [];
}

async function getBackendBilling() {
  const token = localStorage.getItem("token");
  try {
    const headers = {};
    if (token) headers["Authorization"] = `Bearer ${token}`;
    const response = await fetch(`${API_URL}/billing`, { headers });
    if (handleUnauthorized(response)) return [];
    if (response.ok) return await response.json();
  } catch (err) {
    console.error("Billing Fetch Error:", err);
  }
  return [];
}

async function getBackendPrescriptions() {
  const token = localStorage.getItem("token");
  try {
    const headers = {};
    if (token) headers["Authorization"] = `Bearer ${token}`;
    const response = await fetch(`${API_URL}/prescriptions`, { headers });
    if (handleUnauthorized(response)) return [];
    if (response.ok) return await response.json();
  } catch (err) {
    console.error("Prescriptions Fetch Error:", err);
  }
  return [];
}

function refreshDerivedAppointmentLists() {
  const todayStr = getLocalISODate(new Date());
  PAST_APPOINTMENTS.length = 0;
  FOLLOWUPS.length = 0;

  APPOINTMENTS.forEach(a => {
    const aptDate = a.date ? String(a.date).slice(0, 10) : '';
    const sLower = (a.status || '').toLowerCase();
    if ((aptDate && aptDate < todayStr) || sLower === 'completed' || sLower === 'attended' || sLower === 'cancelled' || sLower === 'no show') {
      PAST_APPOINTMENTS.push(a);
    } else if ((a.type || '').toLowerCase() === 'follow-up' || a.follow_up_required) {
      const daysDiff = aptDate ? Math.ceil((new Date(aptDate) - new Date(todayStr)) / 86400000) : 7;
      FOLLOWUPS.push({
        name: a.name || a.patient_name || 'Patient',
        date: aptDate || 'Upcoming',
        urgency: daysDiff <= 1 ? 'high' : daysDiff <= 4 ? 'medium' : 'low'
      });
    }
  });
}

// ── CASE SHEET SUBMISSION (register.html) ─────────────────────
async function submitCaseSheet() {
  const form = document.getElementById('caseSheetForm');
  if (!form) return;

  // Validate required fields
  const name = document.getElementById('fullName')?.value.trim();
  const phone = document.getElementById('phone')?.value.trim();
  const gender = document.getElementById('gender')?.value;
  const complaints = document.getElementById('complaints')?.value.trim();

  if (!name) { showToast('Full Name is required.', 'error'); return; }
  if (!gender) { showToast('Gender is required.', 'error'); return; }
  if (!phone) { showToast('Phone number is required.', 'error'); return; }
  if (!complaints) { showToast('Chief Complaints are required.', 'error'); return; }

  // Generate a unique patient ID if not already set
  let regNo = document.getElementById('regNo')?.value.trim();
  if (!regNo || regNo === '') {
    regNo = 'P-' + (Math.floor(Math.random() * 90000) + 10000);
  }

  const patientData = {
    id: regNo,
    name: name,
    age: document.getElementById('age')?.value || '',
    gender: gender,
    phone: phone,
    email: '',
    address: document.getElementById('address')?.value.trim() || '',
    occupation: document.getElementById('occupation')?.value.trim() || '',
    complaints: complaints
  };

  const submitBtn = document.querySelector('.sticky-footer .btn-primary');
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';
  }

  try {
    const token = localStorage.getItem("token");
    const headers = {
      'Content-Type': 'application/json',
      ...(token ? { 'Authorization': `Bearer ${token}` } : {})
    };

    const response = await fetch(`${API_URL}/patients`, {
      method: 'POST',
      headers,
      body: JSON.stringify(patientData)
    });

    if (response.ok) {
      const result = await response.json();
      const resolvedPatientId = result.patient.id;

      // Prepare full casesheet data
      const formData = new FormData(form);
      const dataObj = {};
      for (let [key, value] of formData.entries()) {
        if (key.endsWith('[]')) {
          if (!dataObj[key]) dataObj[key] = [];
          dataObj[key].push(value);
        } else {
          dataObj[key] = value;
        }
      }

      // Check if it's follow-up or initial
      const urlParams = new URLSearchParams(window.location.search);
      const isFollowUp = urlParams.get('followup') === 'true';

      // Save Casesheet
      await fetch(`${API_URL}/casesheets`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          patient_id: resolvedPatientId,
          casesheet_type: isFollowUp ? 'Follow-up' : 'Initial',
          data: dataObj
        })
      });

      // Check if Review Date is set, create follow-up appointment
      const reviewDate = document.querySelector('[name="fs_review"]')?.value;
      if (reviewDate) {
        await fetch(`${API_URL}/appointments`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            patient_id: resolvedPatientId,
            doctor: document.querySelector('[name="fs_doctor"]')?.value || 'Dr. Priya S.',
            date: reviewDate,
            time: '10:00', // Default time
            type: 'Follow-up',
            status: 'Scheduled'
          })
        });
      }

      // Extract prescribed medicines and update medicine inventory
      const rxText = dataObj['fs_rx'] || '';
      const acuteText = dataObj['fs_acute'] || '';
      const constText = dataObj['fs_const'] || '';
      [rxText, acuteText, constText].forEach(txt => {
        if (txt) {
          txt.split(/[\n,;]+/).forEach(item => {
            const clean = item.replace(/[-|].*$/, '').trim();
            if (clean.length > 2) {
              syncMedicineInventory(clean);
            }
          });
        }
      });

      // Clear the draft from localStorage
      localStorage.removeItem('homeo_case_sheet_draft');
      showToast(`Patient "${name}" casesheet saved successfully!`);
      setTimeout(() => { window.location.href = 'patients.html'; }, 1500);
    } else {
      const errData = await response.json();
      showToast(errData.error || 'Failed to register patient.', 'error');
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Save Case Sheet';
      }
    }
  } catch (err) {
    showToast('Could not reach the server. Is the backend running?', 'error');
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Save Case Sheet';
    }
  }
}

// ── QUICK ACTIONS ─────────────────────────────────────────────
function initQuickActions() {
  const commBtn = document.getElementById('qa-communications');
  if (commBtn) {
    commBtn.addEventListener('click', () => {
      window.location.href = 'communications.html';
    });
  }

  const bookAptBtn = document.getElementById('qa-book-apt');
  if (bookAptBtn) {
    bookAptBtn.addEventListener('click', () => {
      const overlay = document.getElementById('modalOverlay');
      if (overlay) {
        if (typeof openAppointmentModal === 'function') openAppointmentModal(null);
        else overlay.hidden = false;
      } else {
        window.location.href = 'appointments.html?book=1';
      }
    });
  }

  const billingBtn = document.getElementById('qa-billing');
  if (billingBtn) {
    billingBtn.addEventListener('click', () => {
      window.location.href = 'billing.html';
    });
  }
}

// ── COMMUNICATIONS PAGE ────────────────────────────────────────
async function initCommunicationsPage() {
  const msgBody      = document.getElementById('msgBody');
  const charCount    = document.getElementById('charCount');
  const previewBox   = document.getElementById('previewBox');
  const sendBtn      = document.getElementById('sendMsgBtn');
  const patSearch    = document.getElementById('patientSearch');
  const patListBox   = document.getElementById('patientListBox');
  const recipMode    = document.getElementById('recipMode');
  const templateList = document.getElementById('templateList');

  if (!msgBody) return; // Not on communications page

  const MAX_CHARS = 500;
  const token = localStorage.getItem('token');

  // ── 1. Load real patients from backend
  let allPatients = [];
  let selectedPatients = new Set();

  patListBox.innerHTML = '<p style="color:var(--text-muted);padding:6px;">Loading patients…</p>';

  try {
    const res = await fetch(`${API_URL}/patients`, {
      headers: token ? { 'Authorization': `Bearer ${token}` } : {}
    });
    if (res.ok) {
      allPatients = await res.json();
    }
  } catch (e) {
    console.error('Failed to load patients for Communications:', e);
  }

  // ── 2. Render patient list
  function renderPatientList(filter = '') {
    if (!patListBox) return;
    const mode = recipMode ? recipMode.value : 'individual';

    if (mode === 'all') {
      patListBox.innerHTML = '<p style="color:var(--text-muted);padding:6px;font-size:0.85rem;"><i class="fa-solid fa-check-circle" style="color:#22c55e;margin-right:6px;"></i>All patients will receive this message</p>';
      selectedPatients = new Set(allPatients.map(p => p.id));
      return;
    }

    if (allPatients.length === 0) {
      patListBox.innerHTML = '<p style="color:var(--text-muted);padding:6px;font-size:0.85rem;">No patients registered yet. <a href="register.html" style="color:var(--accent);">Register one →</a></p>';
      return;
    }

    const filtered = allPatients.filter(p => p.name.toLowerCase().includes(filter.toLowerCase()));
    if (filtered.length === 0) {
      patListBox.innerHTML = '<p style="color:var(--text-muted);padding:6px;font-size:0.85rem;">No patients found</p>';
      return;
    }

    patListBox.innerHTML = filtered.map(p => `
      <label style="display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:6px;cursor:pointer;color:var(--text);transition:background 0.15s;" onmouseenter="this.style.background='var(--surface-hover,#1e1e1e)'" onmouseleave="this.style.background='transparent'">
        <input type="${mode === 'individual' ? 'radio' : 'checkbox'}" name="selectedPat" value="${p.id}" style="accent-color:var(--accent);">
        <span style="flex:1;">${p.name}</span>
        ${p.phone ? `<span style="font-size:0.75rem;color:var(--text-muted);">${p.phone}</span>` : ''}
      </label>
    `).join('');

    patListBox.querySelectorAll('input[name="selectedPat"]').forEach(inp => {
      inp.addEventListener('change', () => {
        if (mode === 'individual') {
          selectedPatients.clear();
          selectedPatients.add(inp.value);
        } else {
          if (inp.checked) selectedPatients.add(inp.value);
          else selectedPatients.delete(inp.value);
        }
      });
    });
  }

  renderPatientList();

  if (recipMode) {
    recipMode.addEventListener('change', () => {
      selectedPatients.clear();
      renderPatientList(patSearch ? patSearch.value : '');
    });
  }

  if (patSearch) {
    patSearch.addEventListener('input', () => renderPatientList(patSearch.value));
  }

  // ── 3. Character counter & live preview
  function updatePreview() {
    const text = msgBody.value;
    if (charCount) {
      const len = text.length;
      charCount.textContent = `${len} / ${MAX_CHARS}`;
      charCount.style.color = len > MAX_CHARS ? '#ef4444' : 'var(--text-muted)';
    }
    if (previewBox) {
      previewBox.innerHTML = text
        ? text.replace(/\n/g, '<br>')
        : '<span style="color:var(--text-muted);font-style:italic;">Your message will appear here…</span>';
    }
  }

  msgBody.addEventListener('input', updatePreview);
  updatePreview();

  // ── 4. Template injection
  if (templateList) {
    templateList.querySelectorAll('li[data-text]').forEach(li => {
      li.addEventListener('click', () => {
        msgBody.value = li.dataset.text;
        updatePreview();
        showToast('Template loaded', 'success');
      });
    });
  }

  // ── 5. Helpers
  function getSelectedChannel() {
    const ch = document.querySelector('input[name="channel"]:checked');
    const val = ch ? ch.value : 'whatsapp';
    const channelMap = { whatsapp: 'WhatsApp', email: 'Email', sms: 'SMS' };
    return channelMap[val.toLowerCase()] || 'WhatsApp';
  }

  function getRecipientLabel() {
    const mode = recipMode ? recipMode.value : 'individual';
    if (mode === 'all') return 'All Patients';
    if (selectedPatients.size === 0) return '—';
    const names = [...selectedPatients].map(id => {
      const p = allPatients.find(x => x.id === id);
      return p ? p.name : id;
    });
    return names.join(', ');
  }

  // ── 6. Load history from backend
  async function loadHistory() {
    const tbody = document.querySelector('#commHistoryTable tbody');
    if (!tbody) return;

    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:12px;">Loading…</td></tr>';

    try {
      const res = await fetch(`${API_URL}/communications`, {
        headers: token ? { 'Authorization': `Bearer ${token}` } : {}
      });
      if (!res.ok) throw new Error('Failed');
      const logs = await res.json();

      if (logs.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:16px;">No messages sent yet</td></tr>';
        return;
      }

      tbody.innerHTML = logs.map((entry, i) => {
        const when = new Date(entry.sent_at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' });
        const ch = escapeHtml(entry.channel);
        const rec = escapeHtml(entry.recipients);
        const msg = escapeHtml(entry.message);
        return `<tr>
          <td>${i + 1}</td>
          <td style="white-space:nowrap;">${escapeHtml(when)}</td>
          <td><span class="ch-badge ch-${ch.toLowerCase()}">${ch}</span></td>
          <td style="max-width:100px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${rec}">${rec}</td>
          <td style="max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${msg}">${msg}</td>
        </tr>`;
      }).join('');
    } catch (e) {
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:16px;">Could not load history — is the server running?</td></tr>';
    }
  }

  // Launch external WhatsApp / Email app for direct delivery
  const openExtBtn = document.getElementById('openExternalMsgBtn');
  if (openExtBtn) {
    openExtBtn.addEventListener('click', () => {
      const text = msgBody.value.trim();
      if (!text) { showToast('Please type a message first', 'error'); return; }
      const channel = getSelectedChannel();
      const firstId = [...selectedPatients][0];
      const pat = firstId ? allPatients.find(p => p.id === firstId) : null;

      if (channel === 'WhatsApp') {
        const rawPhone = pat && pat.phone ? pat.phone.replace(/[^\d]/g, '') : '';
        const phone = rawPhone.length === 10 ? `91${rawPhone}` : rawPhone;
        const url = phone
          ? `https://wa.me/${phone}?text=${encodeURIComponent(text)}`
          : `https://wa.me/?text=${encodeURIComponent(text)}`;
        window.open(url, '_blank');
      } else if (channel === 'Email') {
        const email = pat && pat.email ? pat.email : '';
        window.location.href = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(CLINIC_SETTINGS.clinic_name || 'Jireh Homeopathy')}&body=${encodeURIComponent(text)}`;
      } else {
        const phone = pat && pat.phone ? pat.phone : '';
        window.location.href = `sms:${phone}?body=${encodeURIComponent(text)}`;
      }
    });
  }

  // ── 7. Send button — POST to backend
  if (sendBtn) {
    sendBtn.addEventListener('click', async () => {
      const text = msgBody.value.trim();
      if (!text) { showToast('Please type a message', 'error'); return; }
      if (text.length > MAX_CHARS) { showToast(`Message too long (max ${MAX_CHARS} chars)`, 'error'); return; }
      if (selectedPatients.size === 0 && (recipMode && recipMode.value !== 'all')) {
        showToast('Please select at least one recipient', 'error'); return;
      }

      const channel    = getSelectedChannel();
      const recipients = getRecipientLabel();
      const singlePatientId = selectedPatients.size === 1 ? [...selectedPatients][0] : null;

      sendBtn.disabled = true;
      sendBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Logging…';

      try {
        const res = await fetch(`${API_URL}/communications`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { 'Authorization': `Bearer ${token}` } : {})
          },
          body: JSON.stringify({
            channel,
            recipients,
            message: text,
            patient_id: singlePatientId
          })
        });

        if (res.ok) {
          showToast(`Message logged (${channel}) for ${recipients}. Use "Send via App" to deliver directly if needed.`, 'success');
          msgBody.value = '';
          updatePreview();
          selectedPatients.clear();
          renderPatientList();
          await loadHistory();
        } else {
          const err = await res.json();
          showToast(err.error || 'Failed to log message', 'error');
        }
      } catch (e) {
        showToast('Server not reachable. Is the backend running?', 'error');
      } finally {
        sendBtn.disabled = false;
        sendBtn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Log & Send';
      }
    });
  }

  await loadHistory();
}

// MAIN STARTUP LOGIC
console.log("Jireh Homeopathy Script Loading...");

document.addEventListener("DOMContentLoaded", async () => {
  const headerUserName = localStorage.getItem('user_name') || 'Dr. Priya S.';
  document.querySelectorAll('.admin-name').forEach(span => span.textContent = headerUserName);
  const welcomeStr = document.querySelector('.breadcrumb strong');
  if (welcomeStr) welcomeStr.textContent = headerUserName;

  // 0. Sync clinic settings and medicines catalog from server first
  await loadClinicSettings();
  await loadBackendMedicines();

  // 1. Initialize UI
  initTheme();
  initNotificationPanel();
  initClinicName();
  initDoctorName();
  initAvailableDoctors();
  initSidebar();
  initNav();
  initAdminDropdown();
  initModal();
  initPrescriptionModal();
  initFilter();
  initTableActions();
  initChartTabs();
  initSearch();
  initQuickActions();
  initNewPatientForm();
  initBillingPage();
  initReportsPage();
  initSettingsPage();
  initCalendar();
  initLoginPage();
  initCommunicationsPage();

  // 2. Load patients from backend
  const backendPatients = await getBackendPatients();
  if (backendPatients.length > 0) {
    PATIENTS.length = 0;
    PATIENT_DATA.total = backendPatients.length;
    PATIENT_DATA.new = 0;
    PATIENT_DATA.repeat = 0;
    PATIENT_DATA.old = 0;

    const colors = ['#60a5fa','#34d399','#f59e0b','#a78bfa','#f87171','#38bdf8','#fb923c'];
    backendPatients.forEach((p, i) => {
      const tagValue = p.tag || 'new';
      PATIENTS.push({
        id: p.id,
        patient_code: p.patient_code || null,
        name: p.name,
        age: p.age || '—',
        gender: p.gender || null,
        phone: p.phone || null,
        email: p.email || null,
        address: p.address || null,
        occupation: p.occupation || null,
        chief_complaints: p.chief_complaints || p.complaints || null,
        condition: p.chief_complaints || p.complaints || '—',
        complaints: p.chief_complaints || p.complaints || '—',
        color: colors[i % colors.length],
        tag: tagValue
      });

      if (tagValue === 'new') PATIENT_DATA.new++;
      else if (tagValue === 'repeat') PATIENT_DATA.repeat++;
      else PATIENT_DATA.old++;
    });
  }

  if (document.getElementById("allPatientsTable")) {
    renderAllPatients(PATIENTS);
  }

  // 3. Load appointments from backend & compute derived lists
  const apts = await getBackendAppointments();
  if (apts.length > 0) {
    APPOINTMENTS.length = 0;
    apts.forEach(a => APPOINTMENTS.push({ ...a, name: a.patient_name || a.name }));
  }
  refreshDerivedAppointmentLists();

  if (document.getElementById("appointmentsBody")) {
    renderAppointments("all");
  }

  // 4. Load billing data and compute revenue for Weekly and Monthly charts
  try {
    const bills = await getBackendBilling();
    const today = new Date();

    const currentDay = today.getDay();
    const distToMon = (currentDay + 6) % 7;
    const monday = new Date(today);
    monday.setDate(today.getDate() - distToMon);
    monday.setHours(0, 0, 0, 0);

    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    sunday.setHours(23, 59, 59, 999);

    const weeklyValues = [0, 0, 0, 0, 0, 0, 0];
    const monthAbbrs = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    const monthlyLabels = [];
    const monthlyValues = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
      monthlyLabels.push(monthAbbrs[d.getMonth()]);
      monthlyValues.push(0);
    }

    bills.forEach(b => {
      if (b.date) {
        let bd = new Date(b.date);
        if (isNaN(bd.getTime())) bd = new Date(b.date.replace(" ", "T"));
        if (!isNaN(bd.getTime())) {
          const amt = parseFloat(b.total_amount) || parseFloat(b.subtotal_amount) || 0;
          if (bd >= monday && bd <= sunday) {
            const dayIdx = (bd.getDay() + 6) % 7;
            weeklyValues[dayIdx] += amt;
          }
          for (let i = 6; i >= 0; i--) {
            const mDate = new Date(today.getFullYear(), today.getMonth() - i, 1);
            if (bd.getFullYear() === mDate.getFullYear() && bd.getMonth() === mDate.getMonth()) {
              monthlyValues[6 - i] += amt;
            }
          }
        }
      }
    });

    CHART_DATA.weekly.values = weeklyValues.map(v => Math.round(v));
    CHART_DATA.monthly.labels = monthlyLabels;
    CHART_DATA.monthly.values = monthlyValues.map(v => Math.round(v));
  } catch (e) {
    console.error("Failed to compute live revenue chart data:", e);
  }

  // 5. Final Renderings
  if (document.getElementById("calendarGrid")) {
    renderCalendar();
  }

  renderPastAppointments();
  renderPatients();
  renderMedicines();
  renderFollowups();
  renderChart(currentPeriod);
  renderDonutChart();
  renderAptStatusChart();
  initCounters();
  populatePatientDatalist();
  populateMedicineDropdowns();

  // Auto-load patient on billing.html after PATIENTS array is populated
  if (document.getElementById("billing-page-container")) {
    const billPid = new URLSearchParams(window.location.search).get("id");
    if (billPid) {
      const billInput = document.getElementById("billPatientID");
      if (billInput) billInput.value = billPid;
      selectPatientForBilling(billPid);
    }
  }

  // Open appointment modal if navigated via ?book=1
  if (new URLSearchParams(window.location.search).get("book") === "1" && document.getElementById("modalOverlay")) {
    openAppointmentModal(null);
  }
});

// Global Tab Switch for Patient Details
window.switchPatientTab = function(tabName) {
  const tabHistory = document.getElementById('tabHistory');
  const tabDocs = document.getElementById('tabDocuments');
  const histContent = document.getElementById('detHistory');
  const docContent = document.getElementById('detDocuments');
  
  if (!tabHistory || !tabDocs || !histContent || !docContent) return;
  
  if (tabName === 'history') {
    tabHistory.style.borderBottom = '2px solid var(--accent)';
    tabHistory.style.color = 'var(--text)';
    tabDocs.style.borderBottom = '2px solid transparent';
    tabDocs.style.color = 'var(--muted)';
    histContent.style.display = 'flex';
    docContent.style.display = 'none';
  } else if (tabName === 'documents') {
    tabDocs.style.borderBottom = '2px solid var(--accent)';
    tabDocs.style.color = 'var(--text)';
    tabHistory.style.borderBottom = '2px solid transparent';
    tabHistory.style.color = 'var(--muted)';
    docContent.style.display = 'flex';
    histContent.style.display = 'none';
  }
};
