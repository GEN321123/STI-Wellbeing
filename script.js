// ============================================================
//  Student pages: data comes from Supabase (see database/*.sql).
//  localStorage is only a per-session cache so the existing UI code can read
//  data synchronously; auth.js clears it on logout. Sign-in itself lives in auth.js.
// ============================================================
const sb = window.sbClient;
const Auth = window.STIAuth;
const logActivity = (action, details) => Auth.logActivity(action, details);
const reportError = (context, error) => Auth.reportError(context, error);

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const moodLevels = [
    { key: 'Great',    emoji: 'ðŸ˜', score: 5, msg: 'Wonderful! Keep that positive energy glowing today.' },
    { key: 'Good',     emoji: 'ðŸ˜Š', score: 4, msg: 'Great to hear! Stay focused and stay calm.' },
    { key: 'Okay',     emoji: 'ðŸ˜', score: 3, msg: 'Taking it one step at a time is completely okay.' },
    { key: 'Stressed', emoji: 'ðŸ˜ž', score: 2, msg: 'Remember to take deep breaths. We are here if you need to talk.' },
    { key: 'Tired',    emoji: 'ðŸ«©', score: 1, msg: 'Be gentle with yourself. Rest is part of progress.' }
];

const analyticsMap = {
    5: { text: 'Optimal (Great)',     percent: '100%', color: '#22c55e', note: 'Keep believing in yourself, stay motivated, and let your hard work shine.' },
    4: { text: 'Optimal (Good)',      percent: '80%',  color: '#3b82f6', note: 'Stay consistent, celebrate your small wins, and keep showing up for yourself each day.' },
    3: { text: 'Moderate (Okay)',     percent: '60%',  color: '#eab308', note: 'Stay focused, take mindful breaks, and give yourself time to recharge.' },
    2: { text: 'Elevated (Stressed)', percent: '40%',  color: '#f97316', note: 'Breathe deeply and be kind to yourself.' },
    1: { text: 'High Risk (Tired)',   percent: '20%',  color: '#ef4444', note: 'Take your time and give yourself the grace you deserve today.' }
};

function safeGetJSON(key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
        localStorage.removeItem(key);
        return fallback;
    }
}

function getLocalTodayKey() {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function updateDashboardBar(score) {
    const config = analyticsMap[Number(score)];
    if (!config) return;

    const stressText = document.querySelector('.stress-score span:last-child');
    const stressBar = document.querySelector('.stress-line div');
    const progressNote = document.querySelector('.card-note p');

    if (stressText) stressText.textContent = config.text;
    if (stressBar) {
        stressBar.style.width = config.percent;
        stressBar.style.backgroundColor = config.color;
        stressBar.style.transition = 'width 0.4s ease, background-color 0.4s ease';
    }
    if (progressNote) progressNote.textContent = config.note;
}

window.selectMood = function(moodLabel, messageText, buttonElement, opts = {}) {
    const container = document.getElementById('mood-buttons') || document.querySelector('.emotions');
    const messageSpan = document.getElementById('mood-message');
    const feedbackDiv = document.getElementById('mood-feedback');

    const buttons = container ? Array.from(container.querySelectorAll('.emotion-item, button')) : [];

    let info = moodLevels.find(m =>
        String(moodLabel).toLowerCase().includes(m.key.toLowerCase()) ||
        String(moodLabel).includes(m.emoji)
    );

    if (!info && buttonElement) {
        const btnIndex = buttons.indexOf(buttonElement);
        info = moodLevels.find(m => buttonElement.textContent.includes(m.emoji)) || moodLevels[btnIndex];
    }
    if (!info) info = moodLevels[2];

    let targetBtn = buttonElement;
    if (!targetBtn && buttons.length > 0) {
        targetBtn = buttons.find(btn =>
            btn.getAttribute('onclick')?.includes(info.key) ||
            btn.textContent.includes(info.emoji)
        ) || buttons[moodLevels.indexOf(info)];
    }

    if (buttons.length > 0 && targetBtn) {
        buttons.forEach(btn => btn.classList.remove('active'));
        targetBtn.classList.add('active');
    }

    const finalMsg = messageText || info.msg;
    const stressPercent = info.score * 20;

    if (feedbackDiv) {
        feedbackDiv.style.setProperty('display', 'flex', 'important');
        feedbackDiv.style.alignItems = 'center';
        feedbackDiv.style.gap = '0.5rem';
    }
    if (messageSpan) {
        messageSpan.textContent = finalMsg;
    }

    updateDashboardBar(info.score);

    const now = new Date();
    const dateKey = `${now.getMonth() + 1}/${now.getDate()}`;
    const isoToday = getLocalTodayKey();

    const history = safeGetJSON('sti_mood_history', {});
    history[dateKey] = {
        score: info.score,
        stressPercent: stressPercent,
        stressLabel: analyticsMap[info.score].text,
        mood: info.key,
        msg: finalMsg,
        emoji: info.emoji
    };
    localStorage.setItem('sti_mood_history', JSON.stringify(history));

    localStorage.setItem('user_daily_mood', JSON.stringify({
        date: isoToday,
        mood: info.key,
        score: info.score,
        stressPercent: stressPercent,
        msg: finalMsg,
        emoji: info.emoji
    }));

    // Save to the database (one row per student per day), unless we are only re-showing today's saved mood.
    if (!opts.skipSave && sb) {
        sb.from('mood_history')
            .upsert({ score: info.score, mood_date: isoToday }, { onConflict: 'user_id,mood_date' })
            .then(({ error }) => { if (error) console.error('[Supabase] save mood:', error); });
        logActivity('mood_selected', { mood: info.key, score: info.score });
    }
};

// ---------- Load this student's data from Supabase into the session cache ----------
function formatApptDate(isoDate) {
    if (!isoDate) return 'Upcoming Date';
    const d = new Date(isoDate + 'T00:00:00');
    return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

function formatJournalTime(iso) {
    const d = new Date(iso);
    const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (d.toDateString() === new Date().toDateString()) return 'Today, ' + time;
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ', ' + time;
}

function appointmentFromRow(a, profile) {
    return {
        id: a.id,
        db: true,
        studentName: profile?.full_name || '',
        studentId: profile?.student_id || '',
        studentYear: profile?.program || '',
        counselor: a.counselor,
        mode: a.mode || 'In-person',
        topic: a.topic,
        rawDate: a.date || '',
        dateDisplay: formatApptDate(a.date),
        time: a.time,
        reason: a.reason || '',
        status: a.status || (a.confirmed ? 'Confirmed' : 'Pending Review'),
        counselorNote: a.counselor_note || '',
        rescheduled: !!a.rescheduled,
        hiddenFromStudent: false
    };
}

async function hydrateFromSupabase(profile) {
    const since = new Date();
    since.setDate(since.getDate() - 60);
    const sinceIso = `${since.getFullYear()}-${String(since.getMonth() + 1).padStart(2, '0')}-${String(since.getDate()).padStart(2, '0')}`;

    const [moodRes, apptRes, taskRes, journalRes] = await Promise.all([
        sb.from('mood_history').select('score, mood_date').gte('mood_date', sinceIso).order('mood_date', { ascending: true }),
        sb.from('appointments').select('id,user_id,counselor,mode,topic,date,time,reason,status,confirmed,rescheduled,created_at').order('id', { ascending: false }),
        sb.from('tasks').select('*').order('id', { ascending: true }),
        sb.from('journal_entries').select('*').order('created_at', { ascending: false })
    ]);

    if (moodRes.error) console.error('[Supabase] mood_history:', moodRes.error);
    if (apptRes.error) console.error('[Supabase] appointments:', apptRes.error);
    if (taskRes.error) console.error('[Supabase] tasks:', taskRes.error);
    if (journalRes.error) console.error('[Supabase] journal_entries:', journalRes.error);

    // Mood history -> { "M/D": entry }
    const history = {};
    let todayEntry = null;
    const todayIso = getLocalTodayKey();
    (moodRes.data || []).forEach(row => {
        const info = moodLevels.find(m => m.score === row.score);
        if (!info) return;
        const [, mm, dd] = row.mood_date.split('-').map(Number);
        const entry = {
            score: info.score,
            stressPercent: info.score * 20,
            stressLabel: analyticsMap[info.score].text,
            mood: info.key,
            msg: info.msg,
            emoji: info.emoji
        };
        history[`${mm}/${dd}`] = entry;
        if (row.mood_date === todayIso) todayEntry = { date: todayIso, ...entry };
    });
    localStorage.setItem('sti_mood_history', JSON.stringify(history));
    if (todayEntry) localStorage.setItem('user_daily_mood', JSON.stringify(todayEntry));
    else localStorage.removeItem('user_daily_mood');

    localStorage.setItem('sti_appointments', JSON.stringify((apptRes.data || []).map(a => appointmentFromRow(a, profile))));

    localStorage.setItem('sti_todo_tasks', JSON.stringify((taskRes.data || []).map(t => ({
        id: t.id,
        text: t.text || '',
        completed: !!t.done
    }))));

    localStorage.setItem('sti_journals', JSON.stringify((journalRes.data || []).map(j => ({
        id: j.id,
        title: j.title,
        mood: j.mood || 'ðŸ˜Š Good',
        text: j.body || '',
        time: formatJournalTime(j.created_at)
    }))));
}

document.addEventListener('DOMContentLoaded', async () => {
    // Wait for auth.js: signed-in student only (anyone else was already redirected).
    const ctx = await Auth.ready;
    if (!ctx || !sb) return;
    const profile = ctx.profile;
    await hydrateFromSupabase(profile);

    // The cache only ever holds this student's own appointments (row-level security), so no filtering is needed.
    function getStudentAppointments() {
        return safeGetJSON('sti_appointments', []);
    }

    function updateDashboardReminders() {
        const appointments = getStudentAppointments();
        const tasks = safeGetJSON('sti_todo_tasks', []);
        const remainingTasks = tasks.filter(t => !t.completed && t.text.trim() !== '');

        const apptSpan = document.getElementById('appointment-reminder');
        const todoSpan = document.getElementById('todo-reminder');

        if (apptSpan || todoSpan) {
            if (apptSpan) {
                apptSpan.textContent = `${appointments.length} counseling session${appointments.length === 1 ? '' : 's'} scheduled`;
            }
            if (todoSpan) {
                todoSpan.textContent = `${remainingTasks.length} task${remainingTasks.length === 1 ? '' : 's'}`;
            }
        } else {
            const reminderEl = document.querySelector('.reminder');
            if (reminderEl) {
                reminderEl.textContent = `${appointments.length} counseling session${appointments.length === 1 ? '' : 's'} scheduled and ${remainingTasks.length} task${remainingTasks.length === 1 ? '' : 's'} in your to-do list`;
            }
        }
    }

    const bookingDate = document.getElementById('preferred-date') || document.getElementById('bookDate');
    if (bookingDate) bookingDate.min = getLocalTodayKey(); // no dates in the past

    const bookingModal = document.getElementById('booking-modal');
    const confirmModal = document.getElementById('confirm-Modal');
    const bookingForm = document.getElementById('booking-form');
    const tabBookingForm = document.getElementById('tabBookingForm');

    const closeBookingModal = () => bookingModal?.classList.remove('active');
    window.closeConfirmModal = () => confirmModal?.classList.remove('active');

    document.querySelector('.booking')?.addEventListener('click', (e) => {
        e.preventDefault();
        bookingModal?.classList.add('active');
    });

    document.getElementById('close-modal-btn')?.addEventListener('click', closeBookingModal);
    document.getElementById('cancel-modal-btn')?.addEventListener('click', closeBookingModal);
    document.getElementById('close-confirm-btn')?.addEventListener('click', window.closeConfirmModal);

    function formatAppointmentDates(rawDate) {
        if (rawDate && !isNaN(Date.parse(rawDate))) {
            const d = new Date(rawDate + 'T00:00:00');
            return {
                display: d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
                modal: `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}-${d.getFullYear()}`
            };
        }
        return { display: 'Upcoming Date', modal: rawDate || 'Upcoming Date' };
    }

    // Saves the request to the database as "Pending Review"; the counselor confirms it later.
    async function addAppointmentToStorage({ counselor, mode, topic, rawDate, time, reason = '' }) {
        const dates = formatAppointmentDates(rawDate);

        const { data: saved, error } = await sb.from('appointments')
        .insert({ counselor, mode, topic, date: rawDate || null, time, reason: reason || null, status: 'Pending Review' })
            .select('id,user_id,counselor,mode,topic,date,time,reason,status,confirmed,rescheduled,created_at')
            .single();
        if (error) {
            reportError('saving your appointment', error);
            return false;
        }
        logActivity('appointment_booked', { appointment_id: saved.id, counselor, mode, topic, date: rawDate || null, time });

        const appointments = safeGetJSON('sti_appointments', []);
        appointments.unshift(appointmentFromRow(saved, profile));
        localStorage.setItem('sti_appointments', JSON.stringify(appointments));
        renderUpcomingSessions();

        const modalDesc = document.getElementById('modal-desc');
        if (modalDesc) {
            modalDesc.textContent = `Your ${mode.toLowerCase()} session request with ${counselor} on ${dates.modal} at ${time} has been submitted and is pending counselor review.`;
        }
        return true;
    }

    function renderUpcomingSessions() {
        const appointments = getStudentAppointments();
        updateDashboardReminders();

        const studentListEl = document.getElementById('studentAppointmentList');
        if (studentListEl) {
            if (appointments.length === 0) {
                studentListEl.innerHTML = `<p style="color: #64748b; font-size: 0.9rem; margin: 0;">No scheduled or pending sessions yet.</p>`;
            } else {
                studentListEl.innerHTML = appointments.map((appt) => {
                    const isConfirmed = appt.status === 'Confirmed';
                    const badgeClass = isConfirmed ? 'confirmed' : 'pending';
                    const isCancelled = appt.status === 'Cancelled';
                    const badgeLabel = isConfirmed ? 'Confirmed' : (isCancelled ? 'Cancelled' : (appt.status || 'Pending Review'));
                    const dateText = appt.rawDate || appt.dateDisplay || 'Upcoming Date';
                    const modeText = appt.mode || 'In-person';
                    const reasonText = appt.reason ? `<p class="session-reason">${escapeHtml(appt.reason)}</p>` : '';

                    return `
                        <div class="session-item">
                            <div class="session-item-top">
                                <div class="session-title-group">
                                    <span class="session-topic">${escapeHtml(appt.topic)}</span>
                                    <span class="session-badge ${badgeClass}">${badgeLabel}</span>
                                </div>
                                <button type="button" class="delete-appt-btn" onclick="deleteAppointment(${appt.id})" title="Cancel session">
                                    <i class="fa-solid fa-trash-can"></i>
                                </button>
                            </div>
                            <p class="session-meta">${escapeHtml(dateText)} â€¢ ${escapeHtml(appt.time)} â€¢ ${escapeHtml(modeText)}</p>
                            ${reasonText}
                        </div>
                    `;
                }).join('');
            }
        }

        const counselorEl = document.querySelector('.profile .counselor');
        const topicEl = document.querySelector('.profile .topic');
        const timeEl = document.querySelector('.profile .time-sched');
        const statusBadge = document.getElementById('session-status');

        if (appointments.length === 0) {
            if (counselorEl) counselorEl.textContent = 'No Upcoming Session';
            if (topicEl) topicEl.textContent = 'Book a session with a guidance counselor';
            if (timeEl) timeEl.textContent = '--';
            if (statusBadge) statusBadge.style.display = 'none';
            return;
        }

        const latest = appointments[0];

        if (counselorEl) counselorEl.textContent = latest.counselor;
        if (topicEl) topicEl.textContent = latest.topic;
        if (timeEl) timeEl.textContent = `${latest.dateDisplay} â€¢ ${latest.time} (${latest.mode || 'In-person'})`;

        if (statusBadge) {
            const isConfirmed = latest.status === 'Confirmed';
            statusBadge.style.display = 'inline-flex';
            statusBadge.className = `status-badge ${isConfirmed ? 'confirmed' : 'pending'}`;
            statusBadge.innerHTML = isConfirmed
                ? `<i class="fa-solid fa-circle-check"></i> Confirmed`
                : `<i class="fa-solid fa-clock"></i> ${escapeHtml(latest.status || 'Pending Review')}`;
        }
    }

    // Cancelling a session removes it from the database too.
    window.deleteAppointment = async function (id) {
        const { error } = await sb.from('appointments').update({ status: 'Cancelled', confirmed: false }).eq('id', id);
        if (error) {
            reportError('cancelling your session', error);
            return;
        }
        logActivity('appointment_cancelled', { appointment_id: id });
        const appointments = safeGetJSON('sti_appointments', []);
        localStorage.setItem('sti_appointments', JSON.stringify(appointments.map(appt => Number(appt.id) === Number(id) ? { ...appt, status: 'Cancelled' } : appt)));
        renderUpcomingSessions();
    };

    // Only a counselor can confirm a session (enforced by the database); the student page just shows the status.

    if (bookingForm) {
        bookingForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const saved = await addAppointmentToStorage({
                counselor: document.getElementById('counselor-select')?.value || 'Ms. Elena Reyes (RGC)',
                mode: document.getElementById('session-mode-select')?.value || 'In-person',
                topic: document.querySelector('input[name="session-topic"]:checked')?.value || 'General Counseling',
                rawDate: document.getElementById('preferred-date')?.value || '',
                time: document.getElementById('preferred-time')?.value || '01:00 PM'
            });
            if (!saved) return;

            closeBookingModal();
            confirmModal?.classList.add('active');
            bookingForm.reset();
        });
    }

    if (tabBookingForm) {
        tabBookingForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const saved = await addAppointmentToStorage({
                counselor: document.getElementById('bookCounselor')?.value || 'Ms. Elena Reyes (RGC)',
                mode: document.getElementById('bookMode')?.value || 'In-person',
                topic: document.getElementById('bookTopic')?.value || 'Academic Stress',
                rawDate: document.getElementById('bookDate')?.value || '',
                time: document.getElementById('bookTime')?.value || '09:00-10:00AM',
                reason: document.getElementById('bookReason')?.value.trim() || ''
            });
            if (!saved) return;

            confirmModal?.classList.add('active');
            tabBookingForm.reset();
        });
    }

    renderUpcomingSessions();

    const moodContainer = document.getElementById('mood-buttons') || document.querySelector('.emotions');
    if (moodContainer) {
        const buttons = Array.from(moodContainer.querySelectorAll('.emotion-item, button'));

        buttons.forEach((btn, idx) => {
            btn.style.cursor = 'pointer';
            btn.style.position = 'relative';
            btn.style.zIndex = '5';
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                const level = moodLevels[idx] || moodLevels[2];
                window.selectMood(level.key, level.msg, btn);
            });
        });

        const saved = safeGetJSON('user_daily_mood', {});
        const todayIso = getLocalTodayKey();
        const now = new Date();
        const monthDayKey = `${now.getMonth() + 1}/${now.getDate()}`;
        const history = safeGetJSON('sti_mood_history', {});

        const activeEntry = (saved.date === todayIso && saved.mood) ? saved : history[monthDayKey];

        if (activeEntry && activeEntry.mood) {
            const matchedIdx = moodLevels.findIndex(m => m.key === activeEntry.mood);
            const matchedBtn = buttons[matchedIdx] || buttons.find(b => b.textContent.includes(activeEntry.emoji || ''));
            if (matchedBtn) {
                window.selectMood(activeEntry.mood, activeEntry.msg, matchedBtn, { skipSave: true });
            }
        }
    }

    const heatmap = document.getElementById('calendarHeatmap');
    const trendCanvas = document.getElementById('moodTrendChart');
    const emotionCanvas = document.getElementById('emotionChart');

    if (heatmap || trendCanvas || emotionCanvas) {
        const history = safeGetJSON('sti_mood_history', {});
        const rollingDays = [];
        const today = new Date();

        for (let i = 29; i >= 0; i--) {
            const d = new Date(today);
            d.setDate(today.getDate() - i);
            const key = `${d.getMonth() + 1}/${d.getDate()}`;

            let entry = history[key] || null;
            if (entry && (!entry.score || isNaN(Number(entry.score)))) {
                const fb = moodLevels.find(m => m.emoji === entry.emoji || m.key === entry.mood);
                if (fb) {
                    entry.score = fb.score;
                    entry.mood = fb.key;
                }
            }

            rollingDays.push({ dateKey: key, isToday: i === 0, entry });
        }

        const scoreStyles = {
            5: { bg: '#d1fae5', border: '#10b981' },
            4: { bg: '#ccfbf1', border: '#14b8a6' },
            3: { bg: '#dbeafe', border: '#3b82f6' },
            2: { bg: '#fef3c7', border: '#f59e0b' },
            1: { bg: '#ffe4e6', border: '#f43f5e' }
        };

        if (heatmap) {
            heatmap.innerHTML = '';
            rollingDays.forEach(day => {
                const div = document.createElement('div');
                div.className = 'day';

                const dateSpan = document.createElement('span');
                dateSpan.className = 'text';
                dateSpan.textContent = day.dateKey;

                const iconSpan = document.createElement('span');

                if (day.entry) {
                    const numScore = Number(day.entry.score);
                    const style = scoreStyles[numScore];
                    iconSpan.textContent = day.entry.emoji;
                    if (style) {
                        div.style.setProperty('background-color', style.bg, 'important');
                        div.style.setProperty('border', `2px solid ${style.border}`, 'important');
                    }
                    div.title = `${day.dateKey}: ${day.entry.mood} (${numScore}/5) - Stress Balance: ${day.entry.stressPercent ?? numScore * 20}%`;
                } else {
                    iconSpan.textContent = 'â€¢';
                    iconSpan.style.color = '#cbd5e1';
                    if (day.isToday) {
                        div.style.setProperty('border', '2px solid #1d61e7', 'important');
                    }
                }

                div.append(dateSpan, iconSpan);
                heatmap.appendChild(div);
            });
        }

        if (trendCanvas && typeof Chart !== 'undefined') {
            const logged = rollingDays.filter(d => d.entry && !isNaN(Number(d.entry.score)));

            new Chart(trendCanvas, {
                type: 'line',
                data: {
                    labels: logged.map(d => d.dateKey),
                    datasets: [
                        {
                            label: 'Mood Score (1-5)',
                            data: logged.map(d => Number(d.entry.score)),
                            borderColor: '#1d61e7',
                            backgroundColor: 'rgba(29, 97, 231, 0.12)',
                            borderWidth: 3,
                            fill: true,
                            tension: 0.35,
                            yAxisID: 'y',
                            pointBackgroundColor: '#1d61e7',
                            pointRadius: 6
                        },
                        {
                            label: 'Stress Balance Score (%)',
                            data: logged.map(d => d.entry.stressPercent ?? Number(d.entry.score) * 20),
                            borderColor: '#0284c7',
                            backgroundColor: 'rgba(2, 132, 199, 0.08)',
                            borderWidth: 2,
                            borderDash: [5, 5],
                            tension: 0.35,
                            yAxisID: 'y1',
                            pointBackgroundColor: '#0284c7',
                            pointRadius: 5
                        }
                    ]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    layout: { padding: { left: 10, right: 20, top: 15, bottom: 5 } },
                    scales: {
                        y: {
                            type: 'linear',
                            position: 'left',
                            min: 1,
                            max: 5,
                            ticks: { stepSize: 1 }
                        },
                        y1: {
                            type: 'linear',
                            position: 'right',
                            min: 20,
                            max: 100,
                            grid: { drawOnChartArea: false },
                            ticks: { stepSize: 20, callback: (val) => `${val}%` }
                        }
                    },
                    plugins: {
                        tooltip: {
                            callbacks: {
                                label: (context) => {
                                    const dayInfo = logged[context.dataIndex];
                                    if (context.datasetIndex === 1 && dayInfo?.entry) {
                                        const label = dayInfo.entry.stressLabel || analyticsMap[dayInfo.entry.score]?.text || '';
                                        return ` Stress Balance: ${context.raw}% (${label})`;
                                    }
                                    return ` Mood Score: ${context.raw}/5 ${dayInfo?.entry?.emoji || ''}`;
                                }
                            }
                        }
                    }
                }
            });
        }

        if (emotionCanvas && typeof Chart !== 'undefined') {
            const counts = { Great: 0, Good: 0, Okay: 0, Stressed: 0, Tired: 0 };
            rollingDays.forEach(d => {
                if (d.entry && counts[d.entry.mood] !== undefined) counts[d.entry.mood]++;
            });

            new Chart(emotionCanvas, {
                type: 'doughnut',
                data: {
                    labels: ['Great (5)', 'Good (4)', 'Okay (3)', 'Stressed (2)', 'Tired (1)'],
                    datasets: [{
                        data: [counts.Great, counts.Good, counts.Okay, counts.Stressed, counts.Tired],
                        backgroundColor: ['#10b981', '#14b8a6', '#3b82f6', '#f59e0b', '#f43f5e'],
                        borderWidth: 2
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { position: 'bottom' } }
                }
            });
        }
    }

    const addTaskBtn = document.getElementById('add-task-btn');
    const todoList = document.getElementById('todo-list');
    const STORAGE_KEY = 'sti_todo_tasks';
    const taskSaveTimers = {};

    function getTasks() {
        return safeGetJSON(STORAGE_KEY, []);
    }

    function saveTasks(tasks) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
        updateDashboardReminders();
    }

    function createTaskElement(task, autoFocus = false) {
        if (!todoList) return;

        const li = document.createElement('li');
        li.className = `todo-item ${task.completed ? 'completed' : ''}`;
        li.dataset.id = task.id;

        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.className = 'todo-checkbox';
        checkbox.checked = task.completed;

        const textInput = document.createElement('input');
        textInput.type = 'text';
        textInput.className = 'todo-text';
        textInput.value = task.text;
        textInput.placeholder = 'Write your task here...';

        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.className = 'delete-btn';
        deleteBtn.innerHTML = '<i class="fa-solid fa-trash"></i>';
        deleteBtn.title = 'Delete task';

        checkbox.addEventListener('change', () => {
            li.classList.toggle('completed', checkbox.checked);
            const tasks = getTasks().map(t =>
                t.id === task.id ? { ...t, completed: checkbox.checked } : t
            );
            saveTasks(tasks);
            sb.from('tasks').update({ done: checkbox.checked }).eq('id', task.id)
                .then(({ error }) => { if (error) console.error('[Supabase] update task:', error); });
            logActivity(checkbox.checked ? 'task_completed' : 'task_reopened', { task_id: task.id });
        });

        textInput.addEventListener('input', () => {
            const tasks = getTasks().map(t =>
                t.id === task.id ? { ...t, text: textInput.value } : t
            );
            saveTasks(tasks);
            // Wait until the student pauses typing before saving.
            clearTimeout(taskSaveTimers[task.id]);
            taskSaveTimers[task.id] = setTimeout(() => {
                sb.from('tasks').update({ text: textInput.value }).eq('id', task.id)
                    .then(({ error }) => { if (error) console.error('[Supabase] save task text:', error); });
            }, 500);
        });

        textInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                addTaskBtn?.click();
            }
        });

        deleteBtn.addEventListener('click', () => {
            li.remove();
            const tasks = getTasks().filter(t => t.id !== task.id);
            saveTasks(tasks);
            clearTimeout(taskSaveTimers[task.id]);
            sb.from('tasks').delete().eq('id', task.id)
                .then(({ error }) => { if (error) console.error('[Supabase] delete task:', error); });
            logActivity('task_deleted', { task_id: task.id });
        });

        li.append(checkbox, textInput, deleteBtn);
        todoList.appendChild(li);

        if (autoFocus) textInput.focus();
    }

    if (todoList) {
        getTasks().forEach(task => createTaskElement(task, false));
    }

    if (addTaskBtn && todoList) {
        addTaskBtn.addEventListener('click', async () => {
            const { data: saved, error } = await sb.from('tasks')
                .insert({ text: '', done: false })
                .select()
                .single();
            if (error) {
                reportError('adding your task', error);
                return;
            }
            logActivity('task_added', { task_id: saved.id });
            const newTask = {
                id: saved.id,
                text: '',
                completed: false
            };
            const tasks = getTasks();
            tasks.push(newTask);
            saveTasks(tasks);

            createTaskElement(newTask, true);
        });
    }

    const pendingModal = document.getElementById('pending-tasks-modal');
    const viewTasksLink = document.querySelector('.tasks');
    const closePendingBtn = document.getElementById('close-pending-btn');
    const pendingList = document.getElementById('pending-tasks-list');
    const pendingSubtitle = document.getElementById('pending-subtitle');

    function renderPendingTasksPopup() {
        if (!pendingList) return;

        const allTasks = getTasks();
        const remaining = allTasks.filter(t => !t.completed && t.text.trim() !== '');

        pendingList.innerHTML = '';

        if (pendingSubtitle) {
            pendingSubtitle.textContent = remaining.length > 0
                ? `You have ${remaining.length} task${remaining.length === 1 ? '' : 's'} left to finish today.`
                : 'All caught up for today!';
        }

        if (remaining.length === 0) {
            const emptyLi = document.createElement('li');
            emptyLi.className = 'pending-empty';
            emptyLi.textContent = 'Nothing left to do â€” great job!';
            pendingList.appendChild(emptyLi);
            return;
        }

        remaining.forEach(task => {
            const li = document.createElement('li');
            li.className = 'pending-task-row';
            li.textContent = task.text;
            pendingList.appendChild(li);
        });
    }

    const closePendingModal = () => pendingModal?.classList.remove('active');

    viewTasksLink?.addEventListener('click', (e) => {
        e.preventDefault();
        renderPendingTasksPopup();
        pendingModal?.classList.add('active');
    });

    closePendingBtn?.addEventListener('click', closePendingModal);
    pendingModal?.addEventListener('click', (e) => {
        if (e.target === pendingModal) closePendingModal();
    });

    updateDashboardReminders();
    window.addEventListener('sti:appointments', async () => {
        await hydrateFromSupabase(profile);
        renderUpcomingSessions();
    });

    const supportModal = document.getElementById('support-modal');
    const closeSupportBtn = document.getElementById('close-support-btn');

    document.querySelectorAll('.contact-support, #open-support-btn, [data-open-support]').forEach((trigger) => {
        trigger.addEventListener('click', (e) => {
            e.preventDefault();
            supportModal?.classList.add('active');
        });
    });

    const closeSupportModal = () => supportModal?.classList.remove('active');
    closeSupportBtn?.addEventListener('click', closeSupportModal);

    supportModal?.addEventListener('click', (e) => {
        if (e.target === supportModal) closeSupportModal();
    });

    let journalEntries = safeGetJSON('sti_journals', []);
    let activeJournalId = null;

    const journalMoodSettings = {
        'ðŸ˜ Great': { bg: '#dcfce7', color: '#15803d', quote: '"Remember to celebrate every small victory. You are making continuous progress!"' },
        'ðŸ˜Š Good':  { bg: '#dbeafe', color: '#1d4ed8', quote: '"Steady, positive days build lasting resilience. Keep nurturing what works for you!"' },
        'ðŸ˜ Okay':  { bg: '#f1f5f9', color: '#475569', quote: '"Neutral days are completely normal. Taking time to check in with yourself already counts."' },
        'ðŸ˜ž Stressed': { bg: '#ffe4e6', color: '#be123c', quote: '"Take things one step at a time. Pause, breathe, and reach out to Guidance if things feel heavy."' },
        'ðŸ«© Tired': { bg: '#fef3c7', color: '#b45309', quote: '"Rest is productive too. Give yourself permission to recharge before pushing forward."' }
    };

    async function deleteJournalEntry(id) {
        const { error } = await sb.from('journal_entries').delete().eq('id', id);
        if (error) {
            reportError('deleting your journal entry', error);
            return;
        }
        logActivity('journal_deleted', { entry_id: id });
        journalEntries = journalEntries.filter(entry => Number(entry.id) !== Number(id));
        localStorage.setItem('sti_journals', JSON.stringify(journalEntries));
        renderJournalList();

        if (Number(activeJournalId) === Number(id)) {
            activeJournalId = null;
            document.getElementById('journalModal')?.classList.remove('active');
        }
    }

    function openJournalModal(entry) {
        const modal = document.getElementById('journalModal');
        if (!modal) return;

        activeJournalId = Number(entry.id);

        const style = journalMoodSettings[entry.mood] || journalMoodSettings['ðŸ˜Š Good'];
        document.getElementById('modalMoodBadge').textContent = entry.mood;
        document.getElementById('modalMoodBadge').style.backgroundColor = style.bg;
        document.getElementById('modalMoodBadge').style.color = style.color;
        document.getElementById('modalJournalTitle').textContent = entry.title;
        document.getElementById('modalJournalDate').textContent = entry.time;
        document.getElementById('modalJournalBody').textContent = entry.text || 'No additional notes written.';
        document.getElementById('modalJournalQuote').textContent = style.quote;

        modal.classList.add('active');
    }

    function renderJournalList() {
        const list = document.querySelector('#tab-journal #journal-list');
        if (!list) return;

        list.innerHTML = '';

        if (journalEntries.length === 0) {
            list.innerHTML = `<div class="empty-journal-state">No journal reflections yet. Write your first entry on the right!</div>`;
            return;
        }

        journalEntries.forEach((entry) => {
            const emoji = entry.mood.split(' ')[0];
            const card = document.createElement('div');
            card.className = 'journal-card';
            card.innerHTML = `
                <div class="journal-left">
                    <div class="journal-emoji">${emoji}</div>
                    <div class="journal-info">
                        <div class="journal-title">${escapeHtml(entry.title)}</div>
                        <div class="journal-preview">${escapeHtml(entry.text || 'No reflection notes added.')}</div>
                    </div>
                </div>
                <div class="journal-time">
                    <span>${escapeHtml(entry.time)}</span>
                    <i class="fa-solid fa-chevron-right"></i>
                </div>
            `;

            card.addEventListener('click', () => openJournalModal(entry));
            list.appendChild(card);
        });
    }

    const journalForm = document.querySelector('#tab-journal form');
    if (journalForm) {
        journalForm.addEventListener('submit', async (e) => {
            e.preventDefault();

            const title = journalForm.querySelector('#j-title')?.value.trim() || '';
            const mood = journalForm.querySelector('#j-mood')?.value || 'ðŸ˜Š Good';
            const text = journalForm.querySelector('#j-text')?.value.trim() || '';

            if (!title) return;

            const { data: saved, error } = await sb.from('journal_entries')
                .insert({ title, mood, body: text })
                .select()
                .single();
            if (error) {
                reportError('saving your journal entry', error);
                return;
            }
            logActivity('journal_added', { entry_id: saved.id });

            journalEntries.unshift({
                id: saved.id,
                title: saved.title,
                mood: saved.mood,
                text: saved.body || '',
                time: formatJournalTime(saved.created_at)
            });

            localStorage.setItem('sti_journals', JSON.stringify(journalEntries));
            renderJournalList();
            journalForm.reset();
        });
    }

    document.getElementById('deleteModalEntryBtn')?.addEventListener('click', () => {
        if (activeJournalId !== null) {
            deleteJournalEntry(activeJournalId);
        }
    });

    const journalModal = document.getElementById('journalModal');
    document.getElementById('closeJournalModal')?.addEventListener('click', () => {
        activeJournalId = null;
        journalModal?.classList.remove('active');
    });
    journalModal?.addEventListener('click', (e) => {
        if (e.target === journalModal) {
            activeJournalId = null;
            journalModal.classList.remove('active');
        }
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && journalModal?.classList.contains('active')) {
            activeJournalId = null;
            journalModal.classList.remove('active');
        }
    });

    renderJournalList();

    (function () {
        function initSettingsForm() {
            const settingsForm = document.querySelector('#view-settings form');
            if (!settingsForm) return;

            const fields = {
                name: document.getElementById('setGuardianName'),
                relationship: document.getElementById('setGuardianRelationship'),
                phone: document.getElementById('setGuardianPhone'),
                email: document.getElementById('setGuardianEmail'),
                consent: document.getElementById('setGuardianConsent'),
                moodAlerts: document.getElementById('setShareMoodAlerts'),
                dailyReminder: document.getElementById('setDailyReminder')
            };

            // Settings live in the student's profile row (profiles.settings).
            function loadSavedSettings() {
                const saved = profile.settings || {};
                if (fields.name && saved.name !== undefined) fields.name.value = saved.name;
                if (fields.relationship && saved.relationship !== undefined) fields.relationship.value = saved.relationship;
                if (fields.phone && saved.phone !== undefined) fields.phone.value = saved.phone;
                if (fields.email && saved.email !== undefined) fields.email.value = saved.email;
                if (fields.consent && typeof saved.consent === 'boolean') fields.consent.checked = saved.consent;
                if (fields.moodAlerts && typeof saved.moodAlerts === 'boolean') fields.moodAlerts.checked = saved.moodAlerts;
                if (fields.dailyReminder && typeof saved.dailyReminder === 'boolean') fields.dailyReminder.checked = saved.dailyReminder;
            }

            loadSavedSettings();

            settingsForm.addEventListener('submit', async function (e) {
                e.preventDefault();
                e.stopPropagation();

                const dataToSave = {
                    name: fields.name ? fields.name.value.trim() : '',
                    relationship: fields.relationship ? fields.relationship.value : 'Mother',
                    phone: fields.phone ? fields.phone.value.trim() : '',
                    email: fields.email ? fields.email.value.trim() : '',
                    consent: fields.consent ? fields.consent.checked : false,
                    moodAlerts: fields.moodAlerts ? fields.moodAlerts.checked : false,
                    dailyReminder: fields.dailyReminder ? fields.dailyReminder.checked : false
                };

                const { error: settingsError } = await sb.from('profiles')
                    .update({ settings: dataToSave, updated_at: new Date().toISOString() })
                    .eq('id', profile.id);
                if (settingsError) {
                    reportError('saving your settings', settingsError);
                    return;
                }
                profile.settings = dataToSave;
                logActivity('settings_updated');
                loadSavedSettings();

                const submitBtn = settingsForm.querySelector('button[type="submit"]');
                const statusText = submitBtn ? submitBtn.previousElementSibling : null;

                if (submitBtn && statusText) {
                    const originalBtnText = submitBtn.textContent;
                    statusText.textContent = 'âœ“ Contact & privacy settings saved';
                    statusText.style.color = '#15803d';
                    statusText.style.fontWeight = '600';

                    submitBtn.textContent = 'Saved âœ“';
                    submitBtn.style.backgroundColor = '#15803d';

                    setTimeout(() => {
                        statusText.textContent = 'Changes are saved to your account';
                        statusText.style.color = '';
                        statusText.style.fontWeight = '';
                        submitBtn.textContent = originalBtnText;
                        submitBtn.style.backgroundColor = '';
                    }, 2500);
                }
            });
        }

        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', initSettingsForm);
        } else {
            initSettingsForm();
        }
    })();

    const isCounselor = window.location.pathname.toLowerCase().includes('counselor');
    const currentUserRole = isCounselor ? 'counselor' : 'student';
    const currentStudentName = profile.full_name || 'Student';
    const counselorName = 'Ms. Elena Reyes (RGC)';

    const quickSupportForm = document.getElementById('quickSupportForm');
    const quickSupportInput = document.getElementById('quickSupportNote');
    const quickSupportFeedback = document.getElementById('quickSupportFeedback');

    const msgIconBtn = document.getElementById('msgIconBtn');
    const msgDropdown = document.getElementById('msgDropdown');
    const msgBadge = document.getElementById('msgBadge');
    const msgListContainer = document.getElementById('msgListContainer');

    const notifIconBtn = document.getElementById('notifIconBtn');
    const notifDropdown = document.getElementById('notifDropdown');
    const notifBadge = document.getElementById('notifBadge');
    const notifListContainer = document.getElementById('notifListContainer');
    const markAllReadBtn = document.getElementById('markAllReadBtn');

    const composeModal = document.getElementById('composeMsgModal');
    const openComposeBtn = document.getElementById('openComposeBtn');
    const closeComposeModal = document.getElementById('closeComposeModal');
    const cancelComposeBtn = document.getElementById('cancelComposeBtn');
    const sendMessageForm = document.getElementById('sendMessageForm');
    const msgRecipientInput = document.getElementById('msgRecipient');
    const msgContentInput = document.getElementById('msgContentInput');

    const getNotifications = () => safeGetJSON('sti_notifications', []);
    const saveNotifications = (list) => localStorage.setItem('sti_notifications', JSON.stringify(list));

    const getMessages = () => safeGetJSON('sti_messages', []);
    const saveMessages = (list) => localStorage.setItem('sti_messages', JSON.stringify(list));

    if (quickSupportForm) {
        quickSupportForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const note = quickSupportInput ? quickSupportInput.value.trim() : '';
            try {
                await window.STIShared?.submitConcern('Student check-in request', note || 'Student requested a counselor check-in.');
            } catch (error) {
                console.error('[Supabase] submit student concern:', error);
                if (quickSupportFeedback) { quickSupportFeedback.style.display = 'block'; quickSupportFeedback.style.color = '#b91c1c'; quickSupportFeedback.textContent = 'Your request could not be sent. Please try again.'; }
                return;
            }
            const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

            const notifs = getNotifications();
            notifs.unshift({
                id: Date.now(),
                targetRole: 'counselor',
                title: `Check-In Signal from ${currentStudentName}`,
                body: note ? `"${note}"` : 'Student requested a counselor check-in (no note provided).',
                studentName: currentStudentName,
                time: timestamp,
                read: false
            });
            saveNotifications(notifs);

            const messages = getMessages();
            messages.unshift({
                id: Date.now() + 1,
                from: currentStudentName,
                to: counselorName,
                senderRole: 'student',
                body: note || "Hi Ms. Elena, I'm feeling a bit overwhelmed and would appreciate a check-in.",
                time: timestamp,
                readByCounselor: false,
                readByStudent: true
            });
            saveMessages(messages);

            if (quickSupportInput) quickSupportInput.value = '';
            if (quickSupportFeedback) {
                quickSupportFeedback.style.display = 'block';
                quickSupportFeedback.style.color = '#16a34a';
                quickSupportFeedback.style.marginTop = '10px';
                quickSupportFeedback.style.fontSize = '0.85rem';
                quickSupportFeedback.style.fontWeight = '600';
                quickSupportFeedback.textContent = 'âœ“ Signal sent! Ms. Elena Reyes has been notified and will message you soon.';
                setTimeout(() => {
                    quickSupportFeedback.style.display = 'none';
                }, 5000);
            }
        });
    }

    function renderNotifications() {
        if (!notifListContainer) return;
        const allNotifs = getNotifications().filter(n => n.targetRole === currentUserRole);
        const unreadCount = allNotifs.filter(n => !n.read).length;

        if (notifBadge) {
            notifBadge.style.display = unreadCount > 0 ? 'inline-block' : 'none';
            notifBadge.textContent = unreadCount;
        }

        if (allNotifs.length === 0) {
            notifListContainer.innerHTML = `<p class="empty-dropdown">No notifications yet.</p>`;
            return;
        }

        notifListContainer.innerHTML = allNotifs.map(n => `
            <div class="dropdown-item ${n.read ? '' : 'unread'}" data-id="${n.id}" data-student="${n.studentName || ''}">
                <div class="dropdown-item-title">${n.title}</div>
                <div class="dropdown-item-text">${n.body}</div>
                <div class="dropdown-item-time">${n.time} ${isCounselor ? 'â€¢ Click to message student' : ''}</div>
            </div>
        `).join('');

        notifListContainer.querySelectorAll('.dropdown-item').forEach(item => {
            item.addEventListener('click', (e) => {
                e.stopPropagation();
                const id = Number(item.dataset.id);
                const updated = getNotifications().map(n => n.id === id ? { ...n, read: true } : n);
                saveNotifications(updated);
                window.STIShared?.markNotificationRead(id).catch(err => console.error('[Supabase] mark notification read:', err));
                renderNotifications();

                if (isCounselor && composeModal) {
                    if (notifDropdown) notifDropdown.style.display = 'none';
                    if (msgRecipientInput) msgRecipientInput.value = item.dataset.student || currentStudentName;
                    composeModal.style.setProperty('display', 'flex', 'important');
                    if (msgContentInput) msgContentInput.focus();
                }
            });
        });
    }

    if (markAllReadBtn) {
        markAllReadBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const updated = getNotifications().map(n =>
                n.targetRole === currentUserRole ? { ...n, read: true } : n
            );
            saveNotifications(updated);
            window.STIShared?.markAllNotificationsRead().catch(err => console.error('[Supabase] mark notifications read:', err));
            renderNotifications();
        });
    }

    function renderMessages() {
        if (!msgListContainer) return;
        const msgs = getMessages();
        const unreadCount = msgs.filter(m =>
            isCounselor ? !m.readByCounselor : !m.readByStudent
        ).length;

        if (msgBadge) {
            msgBadge.style.display = unreadCount > 0 ? 'inline-block' : 'none';
            msgBadge.textContent = unreadCount;
        }

        if (msgs.length === 0) {
            msgListContainer.innerHTML = `<p class="empty-dropdown">No messages yet.</p>`;
            return;
        }

        msgListContainer.innerHTML = msgs.map(m => {
            const isUnread = isCounselor ? !m.readByCounselor : !m.readByStudent;
            const replyTarget = isCounselor
                ? (m.senderRole === 'student' ? m.from : m.to)
                : counselorName;

            return `
                <div class="dropdown-item ${isUnread ? 'unread' : ''}" data-id="${m.id}" data-reply-to="${replyTarget}">
                    <div class="dropdown-item-title">${m.from} â†’ ${m.to}</div>
                    <div class="dropdown-item-text">${m.body}</div>
                    <div class="dropdown-item-time">${m.time} â€¢ Click to reply</div>
                </div>
            `;
        }).join('');

        msgListContainer.querySelectorAll('.dropdown-item').forEach(item => {
            item.addEventListener('click', (e) => {
                e.stopPropagation();
                const id = Number(item.dataset.id);
                const replyTo = item.dataset.replyTo || (isCounselor ? currentStudentName : counselorName);

                const updated = getMessages().map(m => {
                    if (m.id === id) {
                        return isCounselor ? { ...m, readByCounselor: true } : { ...m, readByStudent: true };
                    }
                    return m;
                });
                saveMessages(updated);
                renderMessages();

                if (msgDropdown) msgDropdown.style.display = 'none';
                if (composeModal) {
                    if (msgRecipientInput) msgRecipientInput.value = replyTo;
                    composeModal.style.setProperty('display', 'flex', 'important');
                    if (msgContentInput) msgContentInput.focus();
                }
            });
        });
    }

    if (openComposeBtn && composeModal) {
        openComposeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (msgDropdown) msgDropdown.style.display = 'none';
            if (msgRecipientInput) msgRecipientInput.value = isCounselor ? currentStudentName : counselorName;
            composeModal.style.setProperty('display', 'flex', 'important');
            if (msgContentInput) msgContentInput.focus();
        });
    }

    [closeComposeModal, cancelComposeBtn].forEach(btn => {
        if (btn) btn.addEventListener('click', () => {
            if (composeModal) composeModal.style.display = 'none';
        });
    });

    if (sendMessageForm) {
        sendMessageForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const text = msgContentInput ? msgContentInput.value.trim() : '';
            if (!text) return;

            const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            const msgs = getMessages();
            msgs.unshift({
                id: Date.now(),
                from: isCounselor ? counselorName : currentStudentName,
                to: msgRecipientInput ? msgRecipientInput.value : (isCounselor ? currentStudentName : counselorName),
                senderRole: currentUserRole,
                body: text,
                time: timestamp,
                readByCounselor: isCounselor,
                readByStudent: !isCounselor
            });
            saveMessages(msgs);

            const notifs = getNotifications();
            notifs.unshift({
                id: Date.now() + 2,
                targetRole: isCounselor ? 'student' : 'counselor',
                title: `New Message from ${isCounselor ? counselorName : currentStudentName}`,
                body: text,
                studentName: currentStudentName,
                time: timestamp,
                read: false
            });
            saveNotifications(notifs);

            if (msgContentInput) msgContentInput.value = '';
            if (composeModal) composeModal.style.display = 'none';
            renderMessages();
            renderNotifications();
        });
    }

    if (msgIconBtn && msgDropdown) {
        msgIconBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const isOpen = msgDropdown.style.display === 'block';
            msgDropdown.style.display = isOpen ? 'none' : 'block';
            if (notifDropdown) notifDropdown.style.display = 'none';
        });
    }

    if (notifIconBtn && notifDropdown) {
        notifIconBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const isOpen = notifDropdown.style.display === 'block';
            notifDropdown.style.display = isOpen ? 'none' : 'block';
            if (msgDropdown) msgDropdown.style.display = 'none';
        });
    }

    document.addEventListener('click', () => {
        if (msgDropdown) msgDropdown.style.display = 'none';
        if (notifDropdown) notifDropdown.style.display = 'none';
    });

    window.addEventListener('storage', () => {
        renderNotifications();
        renderMessages();
    });

    setInterval(() => {
        renderNotifications();
        renderMessages();
    }, 2000);

    renderNotifications();
    renderMessages();
});



