// ============================================================
//  Counselor pages: sign-in is handled by auth.js (counselor accounts only).
//  Student appointment requests come from Supabase; counselors can confirm / reschedule them.
//  Sample rows, walk-ins and check-ins the counselor logs by hand stay in this browser only
//  (they are not linked to a student account), as do alerts, referrals and follow-up tasks.
// ============================================================
const sb = window.sbClient;
const Auth = window.STIAuth;
const LOCAL_APPTS_KEY = "sti_counselor_local_appointments";
let dbSnapshot = new Map(); // id -> fields last saved in the database (to detect what changed)
let pendingWrites = 0;      // unsaved changes in flight; do not reload from the database meanwhile

function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function appointmentFromRow(a, profile) {
    return {
        id: a.id,
        db: true,
        studentName: profile?.full_name || "Student",
        studentId: profile?.student_id || "",
        studentYear: profile?.program || "",
        counselor: a.counselor,
        mode: a.mode || "In-person",
        topic: a.topic,
        rawDate: a.date || "",
        dateDisplay: a.date ? formatCounselorDate(a.date, a.date) : "Upcoming Date",
        time: a.time,
        reason: a.reason || "",
        status: a.status || (a.confirmed ? "Confirmed" : "Pending Review"),
        counselorNote: a.counselor_note || "",
        rescheduled: !!a.rescheduled,
        hiddenFromStudent: false
    };
}

function dbFields(appt) {
    return {
        status: appt.status,
        date: appt.rawDate || null,
        time: appt.time,
        
        rescheduled: !!appt.rescheduled
    };
}

function readLocalAppointments() {
    try { return JSON.parse(localStorage.getItem(LOCAL_APPTS_KEY)) || []; } catch (e) { return []; }
}

// Rebuild the appointment cache = every student's requests from the database + this browser's local-only rows.
async function loadAppointmentsFromDatabase() {
    const { data: rows, error } = await sb.from("appointments").select("id,user_id,counselor,mode,topic,date,time,reason,status,confirmed,rescheduled,created_at").order("id", { ascending: false });
    if (error) {
        console.error("[Supabase] appointments:", error);
        return false;
    }
    const ids = [...new Set((rows || []).map(r => r.user_id))];
    let profiles = {};
    if (ids.length) {
        const res = await sb.from("profiles").select("id, full_name, student_id, program").in("id", ids);
        if (res.error) console.error("[Supabase] profiles:", res.error);
        (res.data || []).forEach(p => { profiles[p.id] = p; });
    }
    const noteResult = await sb.from("counselor_private_notes").select("appointment_id,note");
    if (noteResult.error) console.error("[Supabase] private counselor notes:", noteResult.error);
    const notes = Object.fromEntries((noteResult.data || []).map(n => [n.appointment_id, n.note]));
    const fromDb = (rows || []).map(r => appointmentFromRow({ ...r, counselor_note: notes[r.id] || "" }, profiles[r.user_id]));
    dbSnapshot = new Map(fromDb.map(a => [a.id, { fields: dbFields(a), note: a.counselorNote || "" }]));
    localStorage.setItem("sti_appointments", JSON.stringify([...fromDb, ...readLocalAppointments()]));
    return true;
}

const COUNSELOR_EXAMPLE_APPOINTMENTS = [
    {
        id: 1001,
        studentName: "Jann Heaven Gabriel Munda",
        studentId: "02000304769",
        studentYear: "BSIT-3rd Year",
        counselor: "Ms. Elena Reyes (RGC)",
        rawDate: "2026-12-12",
        dateDisplay: "Dec 12, 2026",
        time: "1:00 PM",
        mode: "In-person",
        topic: "Academic Stress",
        reason: "Struggling with capstone defense preparation and finals workload.",
        status: "Pending Review",
        hiddenFromStudent: true
    },
    {
        id: 1002,
        studentName: "Anna Marie Cadapan",
        studentId: "02000310945",
        studentYear: "BSHM - 2nd Year",
        counselor: "Ms. Elena Reyes (RGC)",
        rawDate: "2026-12-15",
        dateDisplay: "Dec 15, 2026",
        time: "3:00 PM",
        mode: "Online",
        topic: "Anxiety & Stress",
        reason: "Feeling overwhelmed balancing part-time shift and hospitality practicum.",
        status: "Pending Review",
        hiddenFromStudent: true
    },
    {
        id: 1003,
        studentName: "Kevin Russel Gabriel",
        studentId: "02000298412",
        studentYear: "BSTM - 4th Year",
        counselor: "Ms. Elena Reyes (RGC)",
        rawDate: "2026-12-10",
        dateDisplay: "Dec 10, 2026",
        time: "10:00 AM",
        mode: "In-person",
        topic: "Career / Future Orientation",
        reason: "Requesting guidance on internship placement requirements and interview preparation.",
        status: "Confirmed",
        hiddenFromStudent: true
    }
];

const DAILY_TIME_SLOTS = [
    "09:00-10:00AM",
    "10:00-11:00AM",
    "01:00-02:00PM",
    "02:00-03:00PM",
    "03:00-04:00PM"
];

const STUDENT_GUARDIAN_DIRECTORY = {
    "2026-10482": {
        name: "Jon Rnell Kobe Cruz",
        program: "BSCS - 2nd Year",
        guardian: "Mrs. Maricel Cruz (Mother) â€” 0917-442-8891",
        phone: "09174428891"
    },
    "02000319402": {
        name: "Christian Jorge Brusola",
        program: "BSBA - 2nd Year",
        guardian: "Mr. Eduardo Brusola (Father) â€” 0918-634-1209",
        phone: "09186341209"
    },
    "02000330188": {
        name: "Rephael Barlaan",
        program: "BSTM - 1st Year",
        guardian: "Mrs. Rowena Barlaan (Mother) â€” 0927-819-5540",
        phone: "09278195540"
    },
    "02000314820": {
        name: "Nayeon Lim",
        program: "BSIT - 3rd Year",
        guardian: "Mrs. Grace Lim (Mother) â€” 0917-512-3390",
        phone: "09175123390"
    }
};

let currentCalendarDate = new Date(2026, 11, 1);
let selectedDateISO = getLocalTodayISO();
let currentAlertContext = { name: "", studentId: "", program: "" };
let incomingListFilter = "all"; 

document.addEventListener("DOMContentLoaded", async () => {
    const ctx = await Auth.ready;           // signed-in counselor only (others were redirected)
    if (ctx && sb) await loadAppointmentsFromDatabase();
    window.addEventListener("sti:appointments", async () => {
        if (pendingWrites === 0 && sb) {
            await loadAppointmentsFromDatabase();
            ensureExamplesInStorage();
            refreshAllCounselorViews();
        }
    });
    ensureExamplesInStorage();
    bindWorkspaceControls();
    initCounselorChecklist();
    refreshAllCounselorViews();
});

window.addEventListener("storage", (event) => {
    if (
        event.key === "sti_appointments" ||
        event.key === "sti_mood_history" ||
        event.key === "user_daily_mood" ||
        event.key === "sti_resolved_alerts" ||
        event.key === "sti_live_student_alerts" ||
        event.key === "sti_today_slot_meta" ||
        event.key === "sti_counselor_tasks"
    ) {
        ensureExamplesInStorage();
        refreshAllCounselorViews();
    }
});

document.addEventListener("visibilitychange", () => {
    if (!document.hidden) syncAndRefresh();
});

// Pick up new student requests without a manual reload.
async function syncAndRefresh() {
    if (sb && pendingWrites === 0) await loadAppointmentsFromDatabase();
    ensureExamplesInStorage();
    refreshAllCounselorViews();
}
setInterval(() => { if (!document.hidden) syncAndRefresh(); }, 30000);

function refreshAllCounselorViews() {
    renderCalendar();
    renderSelectedDateSlots();
    renderPendingRequestsQueue();
    renderIncomingAppointments();
    renderTodaysConfirmedSchedule();
    renderCounselorTasks();
    renderLiveStudentAlerts();
    updateCounselorKPIs();
}

function getLocalTodayISO() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
}

function getLocalTodayMonthDay() {
    const now = new Date();
    return `${now.getMonth() + 1}/${now.getDate()}`;
}

function toISODateString(year, monthIndex, day) {
    return `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function formatCounselorDate(rawDate, fallbackDisplay) {
    if (rawDate && !isNaN(Date.parse(rawDate))) {
        const d = new Date(rawDate + "T00:00:00");
        return d.toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric"
        });
    }
    return fallbackDisplay || "Upcoming Date";
}

function formatFullHeadingDate(isoDate) {
    if (!isoDate || isNaN(Date.parse(isoDate))) return "Schedule for Date";
    const d = new Date(isoDate + "T00:00:00");
    return "Schedule for " + d.toLocaleDateString("en-US", {
        weekday: "long",
        month: "long",
        day: "numeric",
        year: "numeric"
    });
}

function normalizeSlotMatch(apptTime, slotLabel) {
    if (!apptTime) return false;
    const cleanAppt = apptTime.replace(/^0/, "").toLowerCase().trim();
    const cleanSlot = slotLabel.replace(/^0/, "").toLowerCase().trim();
    return cleanAppt.startsWith(cleanSlot.split(" ")[0]);
}

function findStudentRecord(studentId, studentName) {
    if (STUDENT_GUARDIAN_DIRECTORY[studentId]) {
        return STUDENT_GUARDIAN_DIRECTORY[studentId];
    }

    const liveAlerts = JSON.parse(localStorage.getItem("sti_live_student_alerts") || "[]");
    const liveMatch = liveAlerts.find(
        item => item.studentId === studentId || (item.studentName || "").toLowerCase() === (studentName || "").toLowerCase().trim()
    );
    if (liveMatch) {
        return {
            name: liveMatch.studentName,
            program: liveMatch.program,
            guardian: liveMatch.guardian || `Guardian of ${liveMatch.studentName} â€” 0917-512-3390`,
            phone: liveMatch.phone || "09175123390"
        };
    }

    const lowerName = (studentName || "").toLowerCase().trim();
    return Object.values(STUDENT_GUARDIAN_DIRECTORY).find(
        entry => entry.name.toLowerCase() === lowerName
    ) || {};
}

function getAppointments() {
    try {
        return JSON.parse(localStorage.getItem("sti_appointments")) || [];
    } catch (e) {
        return [];
    }
}

function ensureExamplesInStorage() {
    const current = getAppointments();
    let modified = false;

    COUNSELOR_EXAMPLE_APPOINTMENTS.forEach(example => {
        const existingIndex = current.findIndex(item => !item.db && Number(item.id) === example.id);
        if (existingIndex === -1) {
            current.push({ ...example });
            modified = true;
        } else if (!current[existingIndex].hiddenFromStudent) {
            current[existingIndex].hiddenFromStudent = true;
            modified = true;
        }
    });

    if (modified) {
        localStorage.setItem("sti_appointments", JSON.stringify(current));
    }

    if (!localStorage.getItem("sti_counselor_baseline_alerts")) {
        const todayMD = getLocalTodayMonthDay();
        localStorage.setItem("sti_counselor_baseline_alerts", JSON.stringify([
            { id: "alert-1", studentName: "Carlos Mendoza", mood: "Tired", score: 1, date: todayMD, resolved: false },
            { id: "alert-2", studentName: "Angela Santos", mood: "Stressed", score: 2, date: todayMD, resolved: false },
            { id: "alert-3", studentName: "Rafael Bautista", mood: "Stressed", score: 2, date: todayMD, resolved: false }
        ]));
    }
}

function saveAppointments(list) {
    localStorage.setItem("sti_appointments", JSON.stringify(list));

    // Local-only rows (walk-ins, check-ins) stay in this browser; sample rows are re-created on every load.
    const exampleIds = COUNSELOR_EXAMPLE_APPOINTMENTS.map(e => e.id);
    localStorage.setItem(LOCAL_APPTS_KEY, JSON.stringify(
        list.filter(a => !a.db && !exampleIds.includes(Number(a.id)))
    ));

    // Student requests: save approvals / reschedules to the database.
    if (sb) {
        list.filter(a => a.db).forEach(appt => {
            const next = dbFields(appt);
            const prev = dbSnapshot.get(appt.id) || { fields: null, note: "" };
            const fieldsChanged = JSON.stringify(prev.fields) !== JSON.stringify(next);
            const note = appt.counselorNote || "";
            const noteChanged = prev.note !== note;
            if (!fieldsChanged && !noteChanged) return;
            dbSnapshot.set(appt.id, { fields: next, note });
            if (noteChanged) {
                const noteWrite = note
                    ? sb.from("counselor_private_notes").upsert({ appointment_id: appt.id, note }, { onConflict: "appointment_id" })
                    : sb.from("counselor_private_notes").delete().eq("appointment_id", appt.id);
                noteWrite.then(({ error }) => {
                    if (error) console.error("[Supabase] save private counselor note:", error);
                });
            }
            if (!fieldsChanged) return;
            pendingWrites++;
            sb.from("appointments").update({ ...next, confirmed: next.status === "Confirmed" }).eq("id", appt.id)
                .then(({ error }) => {
                    pendingWrites--;
                    if (error) {
                        console.error("[Supabase] update appointment:", error);
                        alert("Sorry, that change could not be saved. Please check your connection and try again.");
                        syncAndRefresh();
                    } else {
                        Auth.logActivity("appointment_" + String(next.status).toLowerCase().replace(/\s+/g, "_"), { appointment_id: appt.id });
                    }
                });
        });
    }
    refreshAllCounselorViews();
}

function bindWorkspaceControls() {
    document.getElementById("prev-month-btn")?.addEventListener("click", () => {
        currentCalendarDate.setMonth(currentCalendarDate.getMonth() - 1);
        renderCalendar();
    });

    document.getElementById("next-month-btn")?.addEventListener("click", () => {
        currentCalendarDate.setMonth(currentCalendarDate.getMonth() + 1);
        renderCalendar();
    });

    document.getElementById("open-walkin-btn")?.addEventListener("click", () => {
        logWalkInSession(selectedDateISO);
    });

    document.querySelectorAll(".welcome-banner .booking").forEach(btn => {
        if (btn.dataset.bound === "true") return;
        btn.dataset.bound = "true";
        btn.addEventListener("click", () => {
            logWalkInSession(getLocalTodayISO());
        });
    });
}

function renderCalendar() {
    const grid = document.getElementById("calendar-grid");
    const monthLabel = document.getElementById("calendar-month-list");
    if (!grid || !monthLabel) return;

    const year = currentCalendarDate.getFullYear();
    const month = currentCalendarDate.getMonth();

    monthLabel.textContent = currentCalendarDate.toLocaleDateString("en-US", {
        month: "long",
        year: "numeric"
    });

    const firstDayIndex = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const todayISO = getLocalTodayISO();
    const appointments = getAppointments();

    grid.innerHTML = "";

    for (let i = 0; i < firstDayIndex; i++) {
        const emptyCell = document.createElement("div");
        emptyCell.className = "calendar-day empty";
        grid.appendChild(emptyCell);
    }

    for (let day = 1; day <= daysInMonth; day++) {
        const iso = toISODateString(year, month, day);
        const dateObj = new Date(year, month, day);
        const dayOfWeek = dateObj.getDay();
        const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

        const confirmedOnDay = appointments.filter(
            appt => (appt.status || "").toLowerCase() === "confirmed" && appt.rawDate === iso
        );

        const cell = document.createElement("button");
        cell.type = "button";
        cell.className = "calendar-day";
        if (isWeekend) cell.classList.add("weekend");
        if (iso === todayISO) cell.classList.add("today");
        if (iso === selectedDateISO) cell.classList.add("selected");
        if (confirmedOnDay.length > 0) cell.classList.add("has-approved");

        let dotClass = "open";
        if (isWeekend && confirmedOnDay.length === 0) dotClass = "closed";
        else if (confirmedOnDay.length > 0) dotClass = "approved";

        const countBadge = confirmedOnDay.length > 0
            ? `<span class="day-session-count">${confirmedOnDay.length} booked</span>`
            : "";

        cell.innerHTML = `
            <span class="day-number">${day}</span>
            <span class="legend-dot ${dotClass}"></span>
            ${countBadge}
        `;

        cell.addEventListener("click", () => {
            selectedDateISO = iso;
            renderCalendar();
            renderSelectedDateSlots();
        });

        grid.appendChild(cell);
    }
}

function renderSelectedDateSlots() {
    const heading = document.getElementById("selected-date-heading");
    const slotsContainer = document.getElementById("selected-date-slots");
    if (!slotsContainer) return;

    if (heading) {
        heading.textContent = formatFullHeadingDate(selectedDateISO);
    }

    const d = new Date(selectedDateISO + "T00:00:00");
    const isWeekend = d.getDay() === 0 || d.getDay() === 6;
    const appointments = getAppointments();

    const confirmedForDate = appointments.filter(
        appt => (appt.status || "").toLowerCase() === "confirmed" && appt.rawDate === selectedDateISO
    );

    if (isWeekend && confirmedForDate.length === 0) {
        slotsContainer.innerHTML = `
            <div class="slot-closed-notice">
                <i class="fa-solid fa-calendar-xmark"></i>
                <span>Guidance Office is closed on weekends. Select a weekday (Monâ€“Sat) to view open slots.</span>
            </div>
        `;
        return;
    }

    slotsContainer.innerHTML = DAILY_TIME_SLOTS.map(slotTime => {
        const bookedAppt = confirmedForDate.find(appt => normalizeSlotMatch(appt.time, slotTime));

        if (bookedAppt) {
            const name = bookedAppt.studentName || "Student";
            const idNum = bookedAppt.studentId || "No ID on file";
            return `
                <div class="slot-row booked">
                    <div class="slot-time">${slotTime}</div>
                    <div class="slot-details">
                        <strong>${escapeHtml(name)}</strong> <span class="slot-id">(${escapeHtml(idNum)})</span>
                        <span class="slot-topic">â€¢ ${escapeHtml(bookedAppt.topic || "Counseling")} (${escapeHtml(bookedAppt.mode || "In-person")})</span>
                    </div>
                    <div class="slot-actions">
                        <span class="slot-badge approved">Approved</span>
                        <button type="button" class="slot-btn-undo" onclick="undoApproval(${bookedAppt.id})" title="Return to Pending">
                            <i class="fa-solid fa-rotate-left"></i>
                        </button>
                    </div>
                </div>
            `;
        }

        return `
            <div class="slot-row open">
                <div class="slot-time">${slotTime}</div>
                <div class="slot-details">
                    <span class="slot-open-label">Available Counselor Slot</span>
                </div>
                <div class="slot-actions">
                    <button type="button" class="slot-btn-walkin" onclick="logWalkInSession('${selectedDateISO}', '${slotTime}')">
                        + Book Walk-in
                    </button>
                </div>
            </div>
        `;
    }).join("");
}

function renderPendingRequestsQueue() {
    const queueContainer = document.getElementById("pending-requests-queue");
    const countBadge = document.getElementById("pending-queue-badge");
    if (!queueContainer) return;

    const appointments = getAppointments();
    const pendingList = appointments.filter(
        appt => (appt.status || "").toLowerCase() === "pending review"
    );

    if (countBadge) {
        countBadge.textContent = `${pendingList.length} pending`;
    }

    if (pendingList.length === 0) {
        queueContainer.innerHTML = `
            <div class="empty-requests-state">
                <i class="fa-solid fa-circle-check"></i>
                <p class="empty-title">No pending requests to review</p>
                <p class="empty-subtitle">All student booking requests have been reviewed and placed on your calendar</p>
            </div>
        `;
        return;
    }

    queueContainer.innerHTML = pendingList.map(appt => {
        const name = appt.studentName || "Student";
        const idNum = appt.studentId || "No ID on file";
        const yearLevel = appt.studentYear || "Program not set";
        const formattedDate = formatCounselorDate(appt.rawDate, appt.dateDisplay);

        const isOnline = (appt.mode || "").toLowerCase().includes("online") ||
                         (appt.mode || "").toLowerCase().includes("teams");
        const modeClass = isOnline ? "mode-online" : "mode-inperson";
        const modeIcon = isOnline ? "fa-video" : "fa-building";
        const modeLabel = isOnline ? "Online" : "In-person";

        const reasonHtml = appt.reason && appt.reason.trim() !== ""
            ? `<p class="request-reason"><strong>Reason:</strong> ${escapeHtml(appt.reason)}</p>`
            : "";

        return `
            <div class="queue-request-card" data-id="${appt.id}">
                <div class="queue-card-top">
                    <div>
                        <div class="queue-student-name">${escapeHtml(name)}</div>
                        <div class="queue-student-meta">${escapeHtml(idNum)} â€¢ ${escapeHtml(yearLevel)}</div>
                    </div>
                    <span class="mode-badge ${modeClass}">
                        <i class="fa-solid ${modeIcon}"></i> ${modeLabel}
                    </span>
                </div>

                <div class="queue-schedule-row">
                    <span><i class="fa-solid fa-calendar"></i> ${escapeHtml(formattedDate)} at ${escapeHtml(appt.time)}</span>
                    <span class="concern-tag">${escapeHtml(appt.topic || "General Counseling")}</span>
                </div>

                ${reasonHtml}

                <div class="queue-card-actions">
                    <button type="button" class="approve" onclick="approveAppointment(${appt.id})">
                        <i class="fa-solid fa-check"></i> Approve
                    </button>
                    <button type="button" class="reschedule" onclick="rescheduleAppointment(${appt.id})">
                        <i class="fa-solid fa-calendar-days"></i> Reschedule
                    </button>
                </div>
            </div>
        `;
    }).join("");
}

window.approveAppointment = function (id) {
    const appointments = getAppointments();
    let approvedDate = null;

    const updated = appointments.map(appt => {
        if (Number(appt.id) === Number(id)) {
            approvedDate = appt.rawDate;
            return { ...appt, status: "Confirmed" };
        }
        return appt;
    });

    if (approvedDate && !isNaN(Date.parse(approvedDate))) {
        selectedDateISO = approvedDate;
        const d = new Date(approvedDate + "T00:00:00");
        currentCalendarDate = new Date(d.getFullYear(), d.getMonth(), 1);
    }

    saveAppointments(updated);
};

window.undoApproval = function (id) {
    const appointments = getAppointments();
    const updated = appointments.map(appt =>
        Number(appt.id) === Number(id) ? { ...appt, status: "Pending Review" } : appt
    );
    saveAppointments(updated);
};

window.viewAppointmentDetails = function (id) {
    const appt = getAppointments().find(item => Number(item.id) === Number(id));
    if (!appt) return;

    const modal = document.getElementById("appointmentDetailsModal");
    if (!modal) return;

    document.getElementById("detailsStudentSubtitle").textContent =
        `${appt.studentName || "Student"} â€¢ ${appt.studentId || ""}`;
    document.getElementById("detailsProgram").textContent = appt.studentYear || "N/A";
    document.getElementById("detailsStatus").textContent = appt.status || "Confirmed";
    document.getElementById("detailsSchedule").textContent =
        `${formatCounselorDate(appt.rawDate, appt.dateDisplay)} at ${appt.time}`;
    document.getElementById("detailsMode").textContent = appt.mode || "In-person";
    document.getElementById("detailsTopic").textContent = appt.topic || "General Counseling";
    document.getElementById("detailsReason").textContent = appt.reason || "Student counseling consultation.";

    const noteWrapper = document.getElementById("detailsCounselorNoteWrapper");
    const noteText = document.getElementById("detailsCounselorNote");
    if (noteWrapper && noteText) {
        if (appt.counselorNote && appt.counselorNote.trim() !== "") {
            noteWrapper.style.display = "block";
            noteText.textContent = appt.counselorNote;
        } else {
            noteWrapper.style.display = "none";
        }
    }

    const reschedBtn = document.getElementById("detailsRescheduleTrigger");
    if (reschedBtn) {
        reschedBtn.onclick = () => {
            closeModal("appointmentDetailsModal");
            rescheduleAppointment(appt.id);
        };
    }

    openModal("appointmentDetailsModal");
};

window.rescheduleAppointment = function (id) {
    const target = getAppointments().find(appt => Number(appt.id) === Number(id));
    if (!target) return;

    const modal = document.getElementById("rescheduleModal");
    if (!modal) return;

    document.getElementById("rescheduleAppointmentId").value = target.id;
    document.getElementById("rescheduleStudentSubtitle").textContent =
        `${target.studentName || "Student"} â€¢ ${target.studentId || ""}`;
    document.getElementById("rescheduleNewDate").value =
        target.rawDate || selectedDateISO || getLocalTodayISO();

    const timeSelect = document.getElementById("rescheduleNewTime");
    if (timeSelect && target.time) {
        const matchedOption = Array.from(timeSelect.options).find(opt =>
            normalizeSlotMatch(target.time, opt.value)
        );
        if (matchedOption) timeSelect.value = matchedOption.value;
    }

    document.getElementById("rescheduleNote").value = target.counselorNote || "";
    openModal("rescheduleModal");
};

window.submitRescheduleModal = function (event) {
    event.preventDefault();

    const id = document.getElementById("rescheduleAppointmentId")?.value;
    const cleanDate = document.getElementById("rescheduleNewDate")?.value;
    const newTime = document.getElementById("rescheduleNewTime")?.value;
    const counselorNote = document.getElementById("rescheduleNote")?.value.trim() || "";

    if (!id || !cleanDate || !newTime) return;

    const updated = getAppointments().map(appt => {
        if (Number(appt.id) === Number(id)) {
            return {
                ...appt,
                rawDate: cleanDate,
                dateDisplay: formatCounselorDate(cleanDate, cleanDate),
                time: newTime,
                status: "Confirmed",
                rescheduled: true,
                counselorNote: counselorNote
            };
        }
        return appt;
    });

    if (!isNaN(Date.parse(cleanDate))) {
        selectedDateISO = cleanDate;
        const d = new Date(cleanDate + "T00:00:00");
        currentCalendarDate = new Date(d.getFullYear(), d.getMonth(), 1);
    }

    saveAppointments(updated);
    document.getElementById("rescheduleForm")?.reset();
    closeModal("rescheduleModal");
};

window.logWalkInSession = function (dateISO = selectedDateISO, presetTime = "") {
    const modal = document.getElementById("walkinModal");
    if (!modal) return;

    const dateInput = document.getElementById("walkinPresetDate");
    const timeInput = document.getElementById("walkinPresetTime");
    const form = document.getElementById("walkinForm");

    if (form) form.reset();
    if (dateInput) dateInput.value = dateISO || selectedDateISO || getLocalTodayISO();
    if (timeInput) timeInput.value = presetTime || "";

    openModal("walkinModal");
    setTimeout(() => document.getElementById("walkinStudentName")?.focus(), 50);
};

window.submitWalkinModal = function (event) {
    event.preventDefault();

    const studentName = document.getElementById("walkinStudentName")?.value.trim();
    const studentId = document.getElementById("walkinStudentId")?.value.trim() || "Walk-in";
    const programYear = document.getElementById("walkinProgramYear")?.value.trim() || "Walk-in Student";
    const topic = document.getElementById("walkinTopic")?.value || "Walk-in Consultation";
    const concern = document.getElementById("walkinConcern")?.value.trim() || "Logged walk-in session by guidance counselor.";

    const dateISO = document.getElementById("walkinPresetDate")?.value || selectedDateISO || getLocalTodayISO();
    let timeSlot = document.getElementById("walkinPresetTime")?.value || "";

    const appointments = getAppointments();

    if (!timeSlot) {
        const confirmedOnDate = appointments.filter(
            appt => (appt.status || "").toLowerCase() === "confirmed" && appt.rawDate === dateISO
        );
        const nextOpenSlot = DAILY_TIME_SLOTS.find(
            slot => !confirmedOnDate.some(appt => normalizeSlotMatch(appt.time, slot))
        );
        timeSlot = nextOpenSlot || "02:00 PM";
    }

    appointments.unshift({
        id: Date.now(),
        studentName: studentName,
        studentId: studentId,
        studentYear: programYear,
        counselor: "Ms. Elena Reyes (RGC)",
        rawDate: dateISO,
        dateDisplay: formatCounselorDate(dateISO, dateISO),
        time: timeSlot,
        mode: "In-person",
        topic: topic,
        reason: concern,
        status: "Confirmed",
        hiddenFromStudent: true
    });

    selectedDateISO = dateISO;
    const d = new Date(dateISO + "T00:00:00");
    if (!isNaN(d)) {
        currentCalendarDate = new Date(d.getFullYear(), d.getMonth(), 1);
    }

    saveAppointments(appointments);
    document.getElementById("walkinForm")?.reset();
    closeModal("walkinModal");
};

function bindIncomingFilterTabs() {
    document.querySelectorAll(".filter-pills .appt-filter-btn").forEach(btn => {
        if (btn.dataset.bound === "true") return;
        btn.dataset.bound = "true";

        btn.addEventListener("click", () => {
            document.querySelectorAll(".filter-pills .appt-filter-btn").forEach(b => {
                b.classList.remove("active");
            });
            btn.classList.add("active");

            const label = (btn.textContent || "").toLowerCase().trim();
            if (label.includes("pending")) incomingListFilter = "pending";
            else if (label.includes("confirmed")) incomingListFilter = "confirmed";
            else incomingListFilter = "all";

            renderIncomingAppointments();
        });
    });
}

function renderIncomingAppointments() {
    const container = document.querySelector(".incoming-appointments-list .container");
    if (!container) return;

    bindIncomingFilterTabs();

    const appointments = getAppointments();
    const filtered = appointments.filter(appt => {
        const status = (appt.status || "").toLowerCase();
        if (incomingListFilter === "pending") return status === "pending review";
        if (incomingListFilter === "confirmed") return status === "confirmed";
        return true;
    });

    if (filtered.length === 0) {
        container.innerHTML = `
            <div style="padding: 2rem; text-align: center; color: #64748b; font-size: 0.9rem;">
                No ${incomingListFilter === "all" ? "" : incomingListFilter} appointment requests found.
            </div>
        `;
        return;
    }

    container.innerHTML = filtered.map(appt => {
        const name = appt.studentName || "Student";
        const idNum = appt.studentId || "No ID on file";
        const yearLevel = appt.studentYear || "Program not set";
        const formattedDate = formatCounselorDate(appt.rawDate, appt.dateDisplay);
        const isConfirmed = (appt.status || "").toLowerCase() === "confirmed";

        const isOnline = (appt.mode || "").toLowerCase().includes("online") ||
                         (appt.mode || "").toLowerCase().includes("teams");
        const modeClass = isOnline ? "mode-online" : "mode-inperson";
        const modeIcon = isOnline ? "fa-video" : "fa-building";
        const modeLabel = isOnline ? "Online" : "In-person";

        const statusHtml = isConfirmed
            ? `<span class="status confirmed"><span class="status-dot"></span> Confirmed</span>`
            : `<span class="status"><span class="status-dot"></span> Pending Review</span>`;

        const primaryButtonHtml = isConfirmed
            ? `<button type="button" class="view-details" onclick="viewAppointmentDetails(${appt.id})">
                   <i class="fa-solid fa-eye"></i>
                   Details
               </button>`
            : `<button type="button" class="approve" onclick="approveAppointment(${appt.id})">
                   <i class="fa-solid fa-check"></i>
                   Approve
               </button>`;

        return `
            <div class="inner-container" data-id="${appt.id}">
                <div class="student-info">
                    <div class="student-info-container">
                        <span class="student-name">${escapeHtml(name)}</span>
                        <span class="student-id">${escapeHtml(idNum)}</span>
                        <span class="student-year">${escapeHtml(yearLevel)}</span>
                    </div>

                    <div class="second-container">
                        <span>
                            <i class="fa-solid fa-calendar"></i>
                            ${escapeHtml(formattedDate)} at ${escapeHtml(appt.time)}
                        </span>
                        <span class="separator">â€¢</span>
                        <span class="mode-badge ${modeClass}">
                            <i class="fa-solid ${modeIcon}"></i>
                            ${modeLabel}
                        </span>
                        <span class="separator">â€¢</span>
                        <span class="concern-tag">${escapeHtml(appt.topic || "General Counseling")}</span>
                    </div>

                    <p class="appointment-text">
                        <strong>Reason:</strong>
                        ${escapeHtml(appt.reason || "Student counseling consultation.")}
                    </p>
                </div>

                <div class="action-controls">
                    ${statusHtml}

                    <div class="button-actions">
                        ${primaryButtonHtml}

                        <button type="button" class="reschedule" onclick="rescheduleAppointment(${appt.id})">
                            <i class="fa-solid fa-calendar-days"></i>
                            Reschedule
                        </button>
                    </div>
                </div>
            </div>
        `;
    }).join("");
}

function updateCounselorKPIs() {
    const todayISO = getLocalTodayISO();
    const appointments = getAppointments();

    const pendingCount = appointments.filter(
        appt => (appt.status || "").toLowerCase() === "pending review"
    ).length;

    const confirmedTodayCount = appointments.filter(
        appt => (appt.status || "").toLowerCase() === "confirmed" && appt.rawDate === todayISO
    ).length;

    let baselineAlerts = [];
    try {
        baselineAlerts = JSON.parse(localStorage.getItem("sti_counselor_baseline_alerts")) || [];
    } catch (e) {
        baselineAlerts = [];
    }
    const activeBaseline = baselineAlerts.filter(a => !a.resolved).length;

    const liveAlertsList = JSON.parse(localStorage.getItem("sti_live_student_alerts") || "[]");
    const detectedNayeon = detectNayeonMoodAlertFromStorage();
    const hasNayeonAlert = detectedNayeon && !liveAlertsList.some(a => a.studentId === detectedNayeon.studentId);
    const totalAlerts = activeBaseline + liveAlertsList.length + (hasNayeonAlert ? 1 : 0);

    const pendingEl = document.getElementById("pendingCount");
    const confirmedEl = document.getElementById("confirmedCount");
    const alertsEl = document.getElementById("alertsCount");

    if (pendingEl) pendingEl.textContent = pendingCount;
    if (confirmedEl) confirmedEl.textContent = confirmedTodayCount;
    if (alertsEl) alertsEl.textContent = totalAlerts;

    const reminderSpans = document.querySelectorAll(".welcome-banner .reminder");
    if (reminderSpans[0]) {
        reminderSpans[0].textContent = `${pendingCount} pending appointment request${pendingCount === 1 ? "" : "s"}`;
    }
    if (reminderSpans[1]) {
        reminderSpans[1].textContent = ` ${totalAlerts} student mood alert${totalAlerts === 1 ? "" : "s"}`;
    }
}

window.openModal = function (modalId) {
    const modal = document.getElementById(modalId);
    if (!modal) return;
    modal.style.display = "flex";
    modal.classList.add("active");
};

window.closeModal = function (modalId) {
    const modal = document.getElementById(modalId);
    if (!modal) return;
    modal.style.display = "none";
    modal.classList.remove("active");
};

document.addEventListener("click", (e) => {
    if (
        e.target.classList.contains("cares-modal-overlay") ||
        e.target.classList.contains("walkin-modal-overlay")
    ) {
        closeModal(e.target.id);
    }
});

document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
        document
            .querySelectorAll(".cares-modal-overlay.active, .walkin-modal-overlay.active")
            .forEach((modal) => closeModal(modal.id));
    }
});

window.openReferralModal = function (studentName, studentId, program = "") {
    const record = findStudentRecord(studentId, studentName);
    const resolvedName = record.name || studentName;
    const resolvedProgram = program || record.program || "";

    currentAlertContext = {
        name: resolvedName,
        studentId: studentId,
        program: resolvedProgram
    };

    const nameInput = document.getElementById("referralStudentName");
    const idInput = document.getElementById("referralStudentId");
    const progInput = document.getElementById("referralProgram");
    if (nameInput) nameInput.value = resolvedName;
    if (idInput) idInput.value = studentId;
    if (progInput) progInput.value = resolvedProgram;

    const subtitleEl = document.getElementById("referralStudentSubtitle");
    if (subtitleEl) {
        subtitleEl.textContent = `${resolvedName} â€¢ ${studentId}${resolvedProgram ? ` (${resolvedProgram})` : ""}`;
    }

    const guardianEl = document.getElementById("guardianNameDisplay");
    if (guardianEl) {
        guardianEl.textContent = record.guardian || `Guardian of ${resolvedName} â€” 0917-442-8891`;
    }

    const callLink = document.getElementById("guardianCallLink");
    if (callLink) {
        callLink.href = `tel:${record.phone || "09174428891"}`;
    }

    openModal("referralModal");
};

window.openScheduleModal = function (studentName, studentId, actionTitle = "Schedule Check-in") {
    const record = findStudentRecord(studentId, studentName);
    const resolvedName = record.name || studentName;

    currentAlertContext = {
        name: resolvedName,
        studentId: studentId,
        program: record.program || ""
    };

    const titleEl = document.getElementById("scheduleModalTitle");
    if (titleEl) titleEl.textContent = actionTitle;

    const subtitleEl = document.getElementById("scheduleStudentSubtitle");
    if (subtitleEl) subtitleEl.textContent = `${resolvedName} â€¢ ${studentId}`;

    const nameInput = document.getElementById("checkinStudentName");
    const idInput = document.getElementById("checkinStudentId");
    if (nameInput) nameInput.value = resolvedName;
    if (idInput) idInput.value = studentId;

    const dateInput = document.getElementById("checkinDate");
    if (dateInput && !dateInput.value) {
        dateInput.value = getLocalTodayISO();
    }

    const firstName = resolvedName.split(" ")[0];
    const msgEl = document.getElementById("checkinMessage");
    if (msgEl) {
        msgEl.value = actionTitle.toLowerCase().includes("reschedule")
            ? `Hi ${firstName}, weâ€™d like to adjust your upcoming wellness check-in so we can support you sooner at the Guidance Office.`
            : `Hi ${firstName}! Checking in on youâ€”let's have a quick, supportive 1-on-1 chat at the Guidance Office.`;
    }

    openModal("scheduleCheckinModal");
};

window.submitReferral = function (event) {
    event.preventDefault();

    const studentName = document.getElementById("referralStudentName")?.value || currentAlertContext.name;
    const studentId = document.getElementById("referralStudentId")?.value || currentAlertContext.studentId;
    const program = document.getElementById("referralProgram")?.value || currentAlertContext.program;
    const facility = document.getElementById("referralFacility")?.value || "";
    const urgency = document.getElementById("referralUrgency")?.value || "";
    const notes = document.getElementById("referralNotes")?.value.trim() || "";

    const referrals = JSON.parse(localStorage.getItem("sti_clinical_referrals") || "[]");
    referrals.unshift({
        id: `REF-2026-${String(referrals.length + 1).padStart(3, "0")}`,
        studentName,
        studentId,
        program,
        facility,
        urgency,
        notes,
        counselor: "Ms. Elena Reyes, RGC",
        dateIssued: getLocalTodayISO()
    });
    localStorage.setItem("sti_clinical_referrals", JSON.stringify(referrals));

    markCardUpdated(studentId, `Clinical referral logged â€¢ ${facility.split("â€”")[0].trim()}`);
    document.getElementById("referralForm")?.reset();
    closeModal("referralModal");
};

window.submitCheckinSchedule = function (event) {
    event.preventDefault();

    const studentName = document.getElementById("checkinStudentName")?.value || currentAlertContext.name;
    const studentId = document.getElementById("checkinStudentId")?.value || currentAlertContext.studentId;
    const rawDate = document.getElementById("checkinDate")?.value || getLocalTodayISO();
    const time = document.getElementById("checkinTime")?.value || "09:00 AM";
    const mode = document.getElementById("checkinMode")?.value || "In-person";
    const message = document.getElementById("checkinMessage")?.value.trim() || "";

    const isNayeon = studentId === "02000314820" || (studentName || "").toLowerCase().includes("nayeon");

    const appointments = getAppointments();
    appointments.unshift({
        id: Date.now(),
        studentName,
        studentId,
        studentYear: currentAlertContext.program || "Priority Watchlist",
        counselor: "Ms. Elena Reyes (RGC)",
        rawDate: rawDate,
        dateDisplay: formatCounselorDate(rawDate, rawDate),
        time: time,
        mode: mode,
        topic: "Priority Well-Being Check-in",
        reason: message,
        status: "Confirmed",
        hiddenFromStudent: !isNayeon
    });

    saveAppointments(appointments);
    markCardUpdated(studentId, `Check-in confirmed â€¢ ${formatCounselorDate(rawDate, rawDate)} at ${time}`);
    closeModal("scheduleCheckinModal");
};

function markCardUpdated(studentId, newText) {
    document.querySelectorAll(".alert-card").forEach((card) => {
        const idEl = card.querySelector(".alert-student-id");
        if (idEl && idEl.textContent.trim() === studentId) {
            const statusEl = card.querySelector(".footer-status");
            if (statusEl) {
                statusEl.innerHTML = `<i class="fa-solid fa-circle-check"></i> ${newText}`;
                statusEl.style.color = "#059669";
            }
        }
    });
}

function detectNayeonMoodAlertFromStorage() {
    const moodHistory = JSON.parse(localStorage.getItem("sti_mood_history") || "{}");
    const dailyMood = JSON.parse(localStorage.getItem("user_daily_mood") || "{}");
    const appointments = getAppointments();

    const entries = Object.entries(moodHistory).map(([dateKey, item]) => ({
        dateKey,
        score: Number(item.score ?? item.moodScore ?? item),
        note: item.note || item.journal || item.emotion || "Logged low mood check-ins on student portal."
    })).filter(e => !isNaN(e.score));

    if (dailyMood && dailyMood.score && !entries.some(e => e.dateKey === dailyMood.date)) {
        entries.push({
            dateKey: dailyMood.date || getLocalTodayISO(),
            score: Number(dailyMood.score),
            note: dailyMood.note || dailyMood.emotion || "Feeling overwhelmed and tired lately."
        });
    }

    const recentLogs = entries.slice(-4);
    const lowLogs = recentLogs.filter(e => e.score <= 2);

    if (lowLogs.length < 2) return null;

    const completedSessions = appointments.filter(
        a => (a.studentId === "02000314820" || (a.studentName || "").toLowerCase().includes("nayeon")) &&
             (a.status || "").toLowerCase() === "confirmed"
    ).length;

    const isEscalation = completedSessions >= 3 && lowLogs.filter(l => l.score === 1).length >= 2;
    const latestQuote = lowLogs[lowLogs.length - 1]?.note || "Logged consecutive low mood check-ins.";
    const scorePills = recentLogs.map(e => `${e.score}/5`);

    return {
        studentId: "02000314820",
        studentName: "Nayeon Lim",
        program: "BSIT - 3rd Year",
        guardian: "Mrs. Grace Lim (Mother) â€” 0917-512-3390",
        phone: "09175123390",
        level: isEscalation ? "escalation" : "outreach",
        summaryText: isEscalation
            ? `BSIT - 3rd Year â€¢ ${completedSessions}+ sessions with persistent low mood (1/5)`
            : `BSIT - 3rd Year â€¢ ${lowLogs.length} low mood logs detected on student portal`,
        scores: scorePills,
        quote: latestQuote,
        footerText: isEscalation
            ? `${completedSessions} sessions completed â€¢ Clinical referral advised`
            : "Needs Outreach â€¢ Flagged from Student Dashboard"
    };
}

function renderLiveStudentAlerts() {
    const grid = document.getElementById("alertsGrid");
    if (!grid) return;

    grid.querySelectorAll(".alert-card.live-student-alert").forEach(el => el.remove());

    let liveAlerts = [];
    try {
        liveAlerts = JSON.parse(localStorage.getItem("sti_live_student_alerts")) || [];
    } catch (e) {
        liveAlerts = [];
    }

    const detectedNayeon = detectNayeonMoodAlertFromStorage();
    if (detectedNayeon && !liveAlerts.some(a => a.studentId === detectedNayeon.studentId)) {
        liveAlerts.unshift(detectedNayeon);
    }

    liveAlerts.forEach(student => {
        const isEscalation = student.level === "escalation";
        const card = document.createElement("div");
        card.className = `alert-card ${isEscalation ? "escalation" : "outreach"} live-student-alert`;

        const badgeHtml = isEscalation
            ? `<span class="badge-escalation"><i class="fa-solid fa-triangle-exclamation"></i> Escalation Recommended</span>`
            : "";

        const pillsHtml = (student.scores || ["2/5", "1/5", "1/5"])
            .map(score => `<span class="score-pill">${score}</span>`)
            .join("");

        const buttonsHtml = isEscalation
            ? `
                <button type="button" class="btn-call-refer" onclick="openReferralModal('${student.studentName}', '${student.studentId}', '${student.program}')">
                    <i class="fa-solid fa-phone"></i>
                    <span>Call / Refer</span>
                </button>
                <button type="button" class="btn-reschedule-checkin" onclick="openScheduleModal('${student.studentName}', '${student.studentId}', 'Reschedule Check-in')">
                    Reschedule Check-in
                </button>
              `
            : `
                <button type="button" class="btn-schedule-checkin" onclick="openScheduleModal('${student.studentName}', '${student.studentId}', 'Schedule Check-in')">
                    Schedule Check-in
                </button>
              `;

        card.innerHTML = `
            <div class="alert-card-top">
                <div class="alert-student-meta">
                    <div class="alert-name-row">
                        <span class="alert-student-name">${student.studentName}</span>
                        <span class="alert-student-id">${student.studentId}</span>
                        ${badgeHtml}
                    </div>
                    <p class="alert-program-info">${student.summaryText}</p>
                </div>
                <div class="mood-score-pills">${pillsHtml}</div>
            </div>

            <div class="alert-quote-box">â€œ${student.quote}â€</div>

            <div class="alert-card-footer">
                <span class="footer-status ${isEscalation ? "escalation" : "outreach"}">
                    <i class="fa-solid ${isEscalation ? "fa-hospital-user" : "fa-circle-exclamation"}"></i>
                    ${student.footerText}
                </span>
                <div class="alert-card-buttons">${buttonsHtml}</div>
            </div>
        `;

        grid.prepend(card);
    });
}

function getTodayScheduleSlots() {
    const todayISO = getLocalTodayISO();
    const storedMeta = JSON.parse(localStorage.getItem("sti_today_slot_meta") || "{}");

    const confirmedToday = getAppointments()
        .filter(appt => (appt.status || "").toLowerCase() === "confirmed" && appt.rawDate === todayISO)
        .sort((a, b) => {
            const toMinutes = (t) => {
                const match = (t || "").match(/(\d+):(\d+)\s*(AM|PM)/i);
                if (!match) return 0;
                let h = parseInt(match[1], 10);
                const m = parseInt(match[2], 10);
                const period = match[3].toUpperCase();
                if (period === "PM" && h !== 12) h += 12;
                if (period === "AM" && h === 12) h = 0;
                return h * 60 + m;
            };
            return toMinutes(a.time) - toMinutes(b.time);
        });

    return confirmedToday.map(appt => {
        const key = `${todayISO}_${appt.id}`;
        const meta = storedMeta[key] || {};
        return {
            id: String(appt.id),
            metaKey: key,
            rawDate: appt.rawDate,
            time: appt.time,
            studentName: appt.studentName,
            studentId: appt.studentId || "",
            topic: appt.topic || "Counseling Session",
            mode: appt.mode || "In-Person",
            done: Boolean(meta.done),
            notes: meta.notes || "",
            clinicalData: meta.clinicalData || {}
        };
    });
}

function renderTodaysConfirmedSchedule() {
    const listEl = document.querySelector(".sub-panel-left .today-schedule-list");
    if (!listEl) return;

    const todayISO = getLocalTodayISO();

    const subtitleEl = document.querySelector(".sub-panel-left .panel-header p");
    if (subtitleEl) {
        const formattedToday = formatCounselorDate(todayISO, todayISO);
        subtitleEl.textContent = `${formattedToday} â€¢ Guidance Rm. 3rd Floor`;
    }

    const slots = getTodayScheduleSlots();

    const badgeEl = document.querySelector(".sub-panel-left .slots-badge");
    if (badgeEl) {
        badgeEl.textContent = `${slots.length} Slot${slots.length === 1 ? "" : "s"}`;
    }

    if (slots.length === 0) {
        listEl.innerHTML = `
            <div style="padding: 2.25rem 1.25rem; text-align: center; color: #94a3b8; font-size: 0.875rem; border: 1px dashed #e2e8f0; border-radius: 14px; background: #f8fafc;">
                <i class="fa-regular fa-calendar" style="font-size: 1.35rem; margin-bottom: 0.5rem; display: block; color: #cbd5e1;"></i>
                <strong style="display: block; color: #475569; margin-bottom: 0.2rem;">No confirmed sessions today</strong>
                <span>Approved appointments or walk-ins for ${formatCounselorDate(todayISO, todayISO)} will appear here.</span>
            </div>
        `;
        return;
    }

    listEl.innerHTML = slots.map(slot => {
        const isDone = Boolean(slot.done);
        const hasNotes = slot.notes && slot.notes.trim() !== "";
        const notesLabel = (isDone || hasNotes) ? "Edit Notes" : "Open Notes";
        const notesBtnClass = isDone ? "btn-notes is-muted" : "btn-notes";

        return `
            <div class="schedule-card ${isDone ? "is-done" : ""}" data-slot-id="${slot.id}">
                <div class="schedule-card-top">
                    <div class="schedule-primary">
                        <span class="schedule-time">${escapeHtml(slot.time)}</span>
                        <span class="schedule-student-name">${escapeHtml(slot.studentName)}</span>
                    </div>
                    <span class="status-badge ${isDone ? "done" : "upcoming"}">
                        ${isDone ? "Done" : "Upcoming"}
                    </span>
                </div>
                <p class="schedule-student-meta">${escapeHtml(slot.topic)} â€¢ ${escapeHtml(slot.mode)}</p>

                <div class="schedule-card-actions">
                    <button type="button" class="${notesBtnClass}" onclick="openSessionNotesModal('${slot.id}')">
                        <i class="fa-solid fa-lock"></i>
                        <span>${notesLabel}</span>
                    </button>

                    <button type="button" class="btn-action ${isDone ? "reopen" : "mark-done"}" onclick="toggleTodaySlotStatus('${slot.id}')">
                        ${isDone ? "Reopen" : "Mark Done"}
                    </button>
                </div>
            </div>
        `;
    }).join("");
}

window.toggleTodaySlotStatus = function (slotId) {
    const todayISO = getLocalTodayISO();
    const key = `${todayISO}_${slotId}`;
    const storedMeta = JSON.parse(localStorage.getItem("sti_today_slot_meta") || "{}");

    storedMeta[key] = {
        ...(storedMeta[key] || {}),
        done: !(storedMeta[key]?.done)
    };

    localStorage.setItem("sti_today_slot_meta", JSON.stringify(storedMeta));
    renderTodaysConfirmedSchedule();
};

window.selectRiskLevel = function (level) {
    const input = document.getElementById("notesRiskLevel");
    if (input) input.value = level;

    document.querySelectorAll("#sessionNotesModal .risk-card").forEach((card) => {
        card.classList.toggle("active", card.dataset.risk === level);
    });

    const badge = document.getElementById("clinicalRoutineBadge");
    if (badge) {
        if (level === "High / Acute") {
            badge.textContent = "High Priority";
            badge.style.color = "#e11d48";
        } else if (level === "Moderate") {
            badge.textContent = "Monitor";
            badge.style.color = "#d97706";
        } else {
            badge.textContent = "Routine";
            badge.style.color = "#64748b";
        }
    }
};

window.openSessionNotesModal = function (slotId) {
    const slot = getTodayScheduleSlots().find(s => String(s.id) === String(slotId));
    if (!slot) return;

    document.getElementById("notesSlotId").value = slot.id;
    document.getElementById("notesStudentSubtitle").textContent =
        `${slot.studentName}${slot.studentId ? ` â€¢ ${slot.studentId}` : ""}`;

    const completedCount = getAppointments().filter(
        a => (a.studentName || "").toLowerCase() === (slot.studentName || "").toLowerCase() &&
             (a.status || "").toLowerCase() === "confirmed"
    ).length;

    const moodHistory = JSON.parse(localStorage.getItem("sti_mood_history") || "{}");
    const lowMoodCount = Object.values(moodHistory).filter(
        m => Number(m.score) === 1 || Number(m.score) === 2
    ).length;

    const historyEl = document.getElementById("clinicalHistoryText");
    if (historyEl) {
        historyEl.innerHTML = `<strong>Clinical History:</strong> ${completedCount} completed session(s), ${lowMoodCount} low mood log(s).`;
    }

    const saved = slot.clinicalData || {};
    selectRiskLevel(saved.riskLevel || "Low");

    const ind1 = document.getElementById("indPersistentMood");
    const ind2 = document.getElementById("indClinicalScope");
    const ind3 = document.getElementById("indImpairment");
    if (ind1) ind1.checked = Boolean(saved.indPersistentMood);
    if (ind2) ind2.checked = Boolean(saved.indClinicalScope);
    if (ind3) ind3.checked = Boolean(saved.indImpairment);

    document.getElementById("sessionNotesTextarea").value = saved.observations || slot.notes || "";
    const planEl = document.getElementById("notesFollowUpPlan");
    const statusEl = document.getElementById("notesSessionStatus");
    if (planEl) planEl.value = saved.followUpPlan || "Follow-up in 1 week";
    if (statusEl) statusEl.value = saved.sessionStatus || (slot.done ? "Completed / Done" : "Confirmed / Active");

    openModal("sessionNotesModal");
    setTimeout(() => document.getElementById("sessionNotesTextarea")?.focus(), 50);
};

window.saveSessionNotes = function (event) {
    event.preventDefault();
    const slotId = document.getElementById("notesSlotId")?.value;
    const todayISO = getLocalTodayISO();
    const key = `${todayISO}_${slotId}`;

    const riskLevel = document.getElementById("notesRiskLevel")?.value || "Low";
    const indPersistentMood = document.getElementById("indPersistentMood")?.checked || false;
    const indClinicalScope = document.getElementById("indClinicalScope")?.checked || false;
    const indImpairment = document.getElementById("indImpairment")?.checked || false;
    const observations = document.getElementById("sessionNotesTextarea")?.value.trim() || "";
    const followUpPlan = document.getElementById("notesFollowUpPlan")?.value || "Follow-up in 1 week";
    const sessionStatus = document.getElementById("notesSessionStatus")?.value || "Confirmed / Active";

    const storedMeta = JSON.parse(localStorage.getItem("sti_today_slot_meta") || "{}");
    const prev = storedMeta[key] || {};

    storedMeta[key] = {
        ...prev,
        notes: observations,
        done: sessionStatus === "Completed / Done" ? true : Boolean(prev.done),
        clinicalData: {
            riskLevel,
            indPersistentMood,
            indClinicalScope,
            indImpairment,
            observations,
            followUpPlan,
            sessionStatus
        }
    };

    localStorage.setItem("sti_today_slot_meta", JSON.stringify(storedMeta));
    closeModal("sessionNotesModal");
    renderTodaysConfirmedSchedule();
};

let lastRenderedDateISO = getLocalTodayISO();
setInterval(() => {
    const currentISO = getLocalTodayISO();
    if (currentISO !== lastRenderedDateISO) {
        lastRenderedDateISO = currentISO;
        selectedDateISO = currentISO;
        refreshAllCounselorViews();
    }
}, 30000);

function getCounselorTasks() {
    try {
        return JSON.parse(localStorage.getItem("sti_counselor_tasks")) || [];
    } catch (e) {
        return [];
    }
}

function saveCounselorTasks(tasks) {
    localStorage.setItem("sti_counselor_tasks", JSON.stringify(tasks));
    renderCounselorTasks();
}

function initCounselorChecklist() {
    const form = document.getElementById("counselor-task-form");
    if (form && form.dataset.bound !== "true") {
        form.dataset.bound = "true";
        form.addEventListener("submit", (e) => {
            e.preventDefault();
            const input = document.getElementById("new-task-input");
            const text = input?.value.trim();
            if (!text) return;

            const tasks = getCounselorTasks();
            tasks.unshift({
                id: Date.now(),
                text: text,
                completed: false
            });

            input.value = "";
            saveCounselorTasks(tasks);
        });
    }
    renderCounselorTasks();
}

function renderCounselorTasks() {
    const listEl = document.getElementById("counselor-task-list");
    const counterEl = document.getElementById("task-counter");
    if (!listEl) return;

    const tasks = getCounselorTasks();
    const completedCount = tasks.filter(t => t.completed).length;

    if (counterEl) {
        counterEl.textContent = `${completedCount}/${tasks.length} Done`;
    }

    if (tasks.length === 0) {
        listEl.innerHTML = `<li class="empty-tasks-msg">No follow-up tasks yet. Add one above!</li>`;
        return;
    }

    listEl.innerHTML = tasks.map(task => `
        <li class="task-item ${task.completed ? "completed" : ""}">
            <label class="task-item-left">
                <input type="checkbox" class="task-checkbox" ${task.completed ? "checked" : ""} onchange="toggleCounselorTask(${task.id})">
                <span class="task-label">${task.text}</span>
            </label>
            <button type="button" class="btn-delete-task" title="Remove task" onclick="deleteCounselorTask(${task.id})">
                <i class="fa-solid fa-trash-can"></i>
            </button>
        </li>
    `).join("");
}

window.toggleCounselorTask = function (id) {
    const updated = getCounselorTasks().map(t =>
        Number(t.id) === Number(id) ? { ...t, completed: !t.completed } : t
    );
    saveCounselorTasks(updated);
};

window.deleteCounselorTask = function (id) {
    const updated = getCounselorTasks().filter(t => Number(t.id) !== Number(id));
    saveCounselorTasks(updated);
};

const SEEDED_REFERRALS = [
  {
    id: "REF-2026-001",
    studentName: "Jon Rnell Kobe Cruz",
    studentId: "2026-10482",
    program: "BSCS - 2nd Year",
    guardian: "Mrs. Maricel Cruz (Mother) â€” 0917-442-8891",
    facility: "National Center for Mental Health (NCMH) â€” Outpatient Psychiatric Unit",
    urgency: "Immediate / Crisis",
    notes: "Completed 4 guidance sessions with persistent 1/5 mood logs, severe sleep disruption, and acute emotional distress. Parent contacted and advised for external psychiatric evaluation.",
    counselor: "Ms. Elena Reyes, RGC",
    dateIssued: "2026-12-08",
    status: "Under Specialist Care"
  }
];

let activeSlipRefId = null;

function getReferralLogbook() {
  let list = [];
  try {
    list = JSON.parse(localStorage.getItem("sti_clinical_referrals")) || [];
  } catch (e) {
    list = [];
  }

  if (list.length === 0) {
    list = [...SEEDED_REFERRALS];
    localStorage.setItem("sti_clinical_referrals", JSON.stringify(list));
  }

  return list.map((item, index) => ({
    id: item.id || `REF-2026-${String(index + 1).padStart(3, "0")}`,
    studentName: item.studentName || "Unknown Student",
    studentId: item.studentId || "N/A",
    program: item.program || "STI College Student",
    guardian: item.guardian || "Parent / Legal Guardian Notified",
    facility: item.facility || "External Clinical Specialist",
    urgency: item.urgency || "Urgent (Within 24-48h)",
    notes: item.notes || "Referred for specialized clinical mental health evaluation.",
    counselor: item.counselor || "Ms. Elena Reyes, RGC",
    dateIssued: item.dateIssued || new Date().toISOString().split("T")[0],
    status: item.status || "Referred / Pending Intake"
  }));
}

function saveReferralLogbook(list) {
  localStorage.setItem("sti_clinical_referrals", JSON.stringify(list));
  renderReferralLogbook();
}

function formatLogDate(isoDate) {
  if (!isoDate || isNaN(Date.parse(isoDate))) return isoDate || "â€”";
  const d = new Date(isoDate + "T00:00:00");
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric"
  });
}

function renderReferralLogbook() {
  const tbody = document.getElementById("referralLogbookBody");
  if (!tbody) return;

  const all = getReferralLogbook();

  const totalEl = document.getElementById("kpiTotalReferrals");
  const urgentEl = document.getElementById("kpiUrgentReferrals");
  const completedEl = document.getElementById("kpiCompletedReferrals");

  if (totalEl) totalEl.textContent = all.length;
  if (urgentEl) {
    urgentEl.textContent = all.filter(
      r => r.urgency.toLowerCase().includes("immediate") || r.urgency.toLowerCase().includes("urgent")
    ).length;
  }
  if (completedEl) {
    completedEl.textContent = all.filter(r => r.status === "Follow-up Completed").length;
  }

  const search = (document.getElementById("referralSearchInput")?.value || "").toLowerCase().trim();
  const urgencyFilter = document.getElementById("referralUrgencyFilter")?.value || "all";

  const filtered = all.filter(item => {
    const matchesSearch =
      !search ||
      item.studentName.toLowerCase().includes(search) ||
      item.studentId.toLowerCase().includes(search) ||
      item.facility.toLowerCase().includes(search) ||
      item.id.toLowerCase().includes(search);

    const matchesUrgency =
      urgencyFilter === "all" ||
      item.urgency.toLowerCase().includes(urgencyFilter.toLowerCase());

    return matchesSearch && matchesUrgency;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" style="text-align: center; padding: 2.5rem; color: #94a3b8;">
          No student referral records match your filter.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered.map(item => {
    const uLower = item.urgency.toLowerCase();
    let urgencyClass = "routine";
    if (uLower.includes("immediate") || uLower.includes("crisis")) urgencyClass = "immediate";
    else if (uLower.includes("urgent")) urgencyClass = "urgent";

    let statusClass = "pending";
    if (item.status === "Under Specialist Care") statusClass = "active";
    else if (item.status === "Follow-up Completed") statusClass = "completed";

    const facilityParts = item.facility.split("â€”");
    const facilityMain = facilityParts[0].trim();
    const facilitySub = facilityParts[1] ? facilityParts[1].trim() : "External Clinical Referral";

    return `
      <tr>
        <td>
          <span class="ref-id-badge">${item.id}</span>
          <span class="ref-date">${formatLogDate(item.dateIssued)}</span>
        </td>
        <td class="student-cell">
          <strong>${item.studentName}</strong>
          <span>${item.studentId} â€¢ ${item.program}</span>
        </td>
        <td class="facility-cell">
          <strong>${facilityMain}</strong>
          <span>${facilitySub}</span>
        </td>
        <td style="max-width: 210px; color: #334155;">${item.guardian}</td>
        <td><span class="urgency-pill ${urgencyClass}">${item.urgency}</span></td>
        <td><span class="status-pill ${statusClass}">${item.status}</span></td>
        <td>
          <div class="table-actions">
            <button type="button" class="btn-view-slip" onclick="openReferralSlipModal('${item.id}')">
              <i class="fa-solid fa-file-lines"></i> Full Details
            </button>
            <button type="button" class="btn-delete-log" title="Delete record" onclick="deleteReferralLog('${item.id}')">
              <i class="fa-solid fa-trash-can"></i>
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join("");
}

window.openReferralSlipModal = function (refId) {
  const item = getReferralLogbook().find(r => r.id === refId);
  if (!item) return;

  activeSlipRefId = item.id;
  document.getElementById("slipRefIdTitle").textContent = item.id;
  document.getElementById("slipStudentName").textContent = item.studentName;
  document.getElementById("slipStudentMeta").textContent = `${item.studentId} â€¢ ${item.program}`;
  document.getElementById("slipDateIssued").textContent = formatLogDate(item.dateIssued);
  document.getElementById("slipUrgency").textContent = item.urgency;
  document.getElementById("slipFacility").textContent = item.facility;
  document.getElementById("slipGuardian").textContent = item.guardian;
  document.getElementById("slipNotes").textContent = item.notes;
  document.getElementById("slipCounselor").textContent = item.counselor;
  document.getElementById("slipStatusSelect").value = item.status;

  document.getElementById("viewReferralModal").classList.add("active");
};

window.updateReferralStatusFromModal = function () {
  if (!activeSlipRefId) return;
  const newStatus = document.getElementById("slipStatusSelect").value;
  const updated = getReferralLogbook().map(r =>
    r.id === activeSlipRefId ? { ...r, status: newStatus } : r
  );
  saveReferralLogbook(updated);
};

window.openNewReferralLogModal = function () {
  document.getElementById("newReferralLogForm")?.reset();
  document.getElementById("newReferralLogModal").classList.add("active");
};

window.closeLogModal = function (modalId) {
  document.getElementById(modalId)?.classList.remove("active");
};

window.saveNewReferralEntry = function (event) {
  event.preventDefault();

  const list = getReferralLogbook();
  const nextNum = String(list.length + 1).padStart(3, "0");
  const now = new Date();
  const todayISO = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

  list.unshift({
    id: `REF-2026-${nextNum}`,
    studentName: document.getElementById("logStudentName").value.trim(),
    studentId: document.getElementById("logStudentId").value.trim(),
    program: document.getElementById("logProgram").value.trim(),
    urgency: document.getElementById("logUrgency").value,
    facility: document.getElementById("logFacility").value,
    guardian: document.getElementById("logGuardian").value.trim(),
    notes: document.getElementById("logNotes").value.trim(),
    counselor: "Ms. Elena Reyes, RGC",
    dateIssued: todayISO,
    status: "Referred / Pending Intake"
  });

  saveReferralLogbook(list);
  closeLogModal("newReferralLogModal");
};

window.deleteReferralLog = function (refId) {
  const updated = getReferralLogbook().filter(r => r.id !== refId);
  localStorage.setItem("sti_clinical_referrals", JSON.stringify(updated));
  renderReferralLogbook();
};

document.addEventListener("DOMContentLoaded", renderReferralLogbook);
window.addEventListener("storage", (e) => {
  if (e.key === "sti_clinical_referrals") {
    renderReferralLogbook();
  }
});


