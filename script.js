// ============================================================
//  Supabase data layer
//  localStorage is kept only as a per-session cache so the existing
//  UI code keeps working; Supabase is the source of truth.
// ============================================================
const sb = window.sbClient;
const CACHE_KEYS = ['sti_mood_history', 'user_daily_mood', 'sti_appointments', 'sti_todo_tasks'];
const IS_PROTECTED_PAGE = /user_dashboard|MyWellBeing/i.test(window.location.pathname);

function clearCache() {
    CACHE_KEYS.forEach(k => localStorage.removeItem(k));
    localStorage.removeItem('isLoggedIn');
    localStorage.removeItem('currentUser');
}

async function logActivity(action, details = {}) {
    try {
        if (!sb) return;
        const page = window.location.pathname.split('/').pop() || 'index.html';
        const { error } = await sb.from('activity_log').insert({ action, details, page });
        if (error) console.error('[Supabase] activity log:', error.message);
    } catch (err) {
        console.error('[Supabase] activity log:', err);
    }
}

// ---------- User profile ----------
let currentProfile = null;

function initialsOf(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
    return (parts[0][0] + last).toUpperCase();
}

function fallbackName(user) {
    const fromSignUp = user?.user_metadata?.full_name;
    if (fromSignUp && fromSignUp.trim()) return fromSignUp.trim().slice(0, 60);
    return (user?.email || 'Student').split('@')[0].slice(0, 60);
}

function applyProfileToUI() {
    const name = currentProfile?.full_name || 'Student';
    const setText = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
    setText('userName', name);
    setText('userAvatar', initialsOf(name));
    setText('welcomeName', name.split(/\s+/)[0]);
}

async function loadProfile(user) {
    const { data, error } = await sb.from('profiles').select('id, full_name').eq('id', user.id).maybeSingle();
    if (error) console.error('[Supabase] load profile:', error.message);

    if (data) {
        currentProfile = { ...data };
    } else {
        // Older accounts (or a missed trigger): create the profile now.
        const full_name = fallbackName(user);
        const created = await sb.from('profiles').insert({ id: user.id, full_name }).select('id, full_name').single();
        if (created.error) console.error('[Supabase] create profile:', created.error.message);
        currentProfile = { id: user.id, full_name };
    }
    currentProfile.email = user.email || '';
    applyProfileToUI();
}

function setupProfileModal() {
    const trigger = document.getElementById('userProfile');
    if (!trigger || !currentProfile) return;

    const modal = document.createElement('div');
    modal.className = 'profile-modal';
    modal.innerHTML = `
        <div class="profile-box" role="dialog" aria-modal="true" aria-labelledby="profileTitle">
            <div class="avatar-initials" id="profileAvatar"></div>
            <h3 id="profileTitle">Your Profile</h3>
            <label for="profileName">Full name</label>
            <input type="text" id="profileName" maxlength="60" autocomplete="name">
            <label for="profileEmail">Email</label>
            <input type="email" id="profileEmail" readonly>
            <p class="profile-msg" id="profileMsg"></p>
            <div class="profile-actions">
                <button type="button" class="cancel" id="profileCancel">Cancel</button>
                <button type="button" class="save" id="profileSave">Save</button>
            </div>
        </div>`;
    document.body.appendChild(modal);

    const nameInput = modal.querySelector('#profileName');
    const emailInput = modal.querySelector('#profileEmail');
    const avatar = modal.querySelector('#profileAvatar');
    const msg = modal.querySelector('#profileMsg');
    const saveBtn = modal.querySelector('#profileSave');

    const open = () => {
        nameInput.value = currentProfile.full_name;
        emailInput.value = currentProfile.email;
        avatar.textContent = initialsOf(currentProfile.full_name);
        msg.textContent = '';
        modal.classList.add('active');
        nameInput.focus();
    };
    const close = () => modal.classList.remove('active');

    window.openProfile = open;
    trigger.addEventListener('click', open);
    modal.querySelector('#profileCancel').addEventListener('click', close);
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
    nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') saveBtn.click(); });

    saveBtn.addEventListener('click', async () => {
        const newName = nameInput.value.trim().replace(/\s+/g, ' ');
        if (!newName) { msg.textContent = 'Please enter your name.'; return; }
        saveBtn.disabled = true;
        const { error } = await sb.from('profiles')
            .update({ full_name: newName, updated_at: new Date().toISOString() })
            .eq('id', currentProfile.id);
        saveBtn.disabled = false;
        if (error) {
            console.error('[Supabase] update profile:', error.message);
            msg.textContent = 'Could not save. Please try again.';
            return;
        }
        currentProfile.full_name = newName;
        applyProfileToUI();
        logActivity('profile_updated');
        close();
    });
}

function showToast(message) {
    let toast = document.getElementById('appToast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'appToast';
        toast.className = 'app-toast';
        toast.setAttribute('role', 'status');
        document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => toast.classList.remove('show'), 2200);
}

function showConnectionBanner() {
    if (document.getElementById('connBanner')) return;
    const bar = document.createElement('div');
    bar.id = 'connBanner';
    bar.setAttribute('role', 'alert');
    bar.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:20000;background:#b91c1c;color:#fff;' +
        'padding:10px 16px;text-align:center;font:600 14px Arial,sans-serif;';
    bar.textContent = 'Cannot reach the server. Please check your internet connection and refresh the page.';
    document.body.appendChild(bar);
}

// Sidebar toggle (hamburger), "Coming soon" links and notification buttons on the dashboard pages.
function setupDashboardChrome() {
    const mobile = window.matchMedia('(max-width: 900px)');
    const toggle = document.querySelector('.navbar > .icon-btn');

    if (document.querySelector('.sidebar')) {
        const backdrop = document.createElement('div');
        backdrop.className = 'sidebar-backdrop';
        document.body.appendChild(backdrop);

        toggle?.addEventListener('click', () => {
            document.body.classList.toggle(mobile.matches ? 'sidebar-open' : 'sidebar-collapsed');
        });
        backdrop.addEventListener('click', () => document.body.classList.remove('sidebar-open'));
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') document.body.classList.remove('sidebar-open');
        });
        mobile.addEventListener?.('change', () => document.body.classList.remove('sidebar-open'));
    }

    document.querySelectorAll('.sidebar a[href="#"]').forEach((link) => {
        const label = link.textContent.trim();
        if (/settings/i.test(label)) {
            link.addEventListener('click', (e) => {
                e.preventDefault();
                document.body.classList.remove('sidebar-open');
                window.openProfile?.();
            });
        } else {
            link.classList.add('coming-soon');
            link.addEventListener('click', (e) => {
                e.preventDefault();
                showToast(`${label} is coming soon`);
            });
        }
    });

    document.querySelectorAll('.navbar-right .icon-btn').forEach((btn) => {
        btn.addEventListener('click', () => showToast('Coming soon'));
    });
}

// "Outlook" for school emails, plain "Email" otherwise; plus a short tip for finding the message.
function inboxName(email) {
    const domain = (window.ALLOWED_EMAIL_DOMAIN || '').toLowerCase();
    return domain && (email || '').toLowerCase().endsWith('@' + domain) ? 'Outlook' : 'Email';
}
function inboxTip(email) {
    return inboxName(email) === 'Outlook'
        ? " Can't find it? Check your Junk Email folder."
        : " Can't find it? Check your spam folder.";
}

function friendlyAuthError(message = '') {
    const m = message.toLowerCase();
    if (m.includes('rate limit') || m.includes('too many') || m.includes('seconds')) return 'Too many emails were sent. Please wait a minute or two and try again.';
    if (m.includes('signups not allowed') || m.includes('user not found')) return 'No account was found for that email. Please sign up first.';
    if (m.includes('already registered')) return 'That email is already registered. Please log in instead.';
    if (m.includes('database error saving new user')) return "That email can't be used to sign up. Please use your school email.";
    if (m.includes('invalid email')) return 'Please enter a valid email address.';
    if (m.includes('error sending') || m.includes('smtp')) return 'The code could not be emailed right now. Please try again later.';
    return message || 'Something went wrong. Please try again.';
}

function reportError(context, error) {
    console.error(`[Supabase] ${context}:`, error);
    alert(`Sorry, something went wrong (${context}). Please check your connection and try again.`);
}

function formatApptDate(isoDate) {
    if (!isoDate) return 'Upcoming Date';
    const d = new Date(isoDate + 'T00:00:00');
    return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

async function hydrateFromSupabase() {
    const since = new Date();
    since.setDate(since.getDate() - 60);
    const sinceIso = `${since.getFullYear()}-${String(since.getMonth() + 1).padStart(2, '0')}-${String(since.getDate()).padStart(2, '0')}`;

    const [moodRes, apptRes, taskRes] = await Promise.all([
        sb.from('mood_history').select('score, mood_date').gte('mood_date', sinceIso).order('mood_date', { ascending: true }),
        sb.from('appointments').select('*').order('id', { ascending: false }),
        sb.from('tasks').select('*').order('id', { ascending: true })
    ]);

    if (moodRes.error) console.error('[Supabase] mood_history:', moodRes.error);
    if (apptRes.error) console.error('[Supabase] appointments:', apptRes.error);
    if (taskRes.error) console.error('[Supabase] tasks:', taskRes.error);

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

    // Appointments
    const appts = (apptRes.data || []).map(a => ({
        id: a.id,
        counselor: a.counselor,
        topic: a.topic,
        dateDisplay: formatApptDate(a.date),
        time: a.time,
        status: a.confirmed ? 'Confirmed' : 'Pending Review'
    }));
    localStorage.setItem('sti_appointments', JSON.stringify(appts));

    // Tasks
    const tasks = (taskRes.data || []).map(t => ({
        id: t.id,
        text: t.text || '',
        completed: !!t.done
    }));
    localStorage.setItem('sti_todo_tasks', JSON.stringify(tasks));
}

const moodLevels = [
    { key: 'Great',    emoji: '😁', score: 5, msg: 'Wonderful! Keep that positive energy glowing today.' },
    { key: 'Good',     emoji: '😊', score: 4, msg: 'Great to hear! Stay focused and stay calm.' },
    { key: 'Okay',     emoji: '😐', score: 3, msg: 'Taking it one step at a time is completely okay.' },
    { key: 'Stressed', emoji: '😞', score: 2, msg: 'Remember to take deep breaths. We are here if you need to talk.' },
    { key: 'Tired',    emoji: '🫩', score: 1, msg: 'Be gentle with yourself. Rest is part of progress.' }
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

    if (!opts.skipSave) {
        sb.from('mood_history')
            .upsert({ score: info.score, mood_date: isoToday }, { onConflict: 'user_id,mood_date' })
            .then(({ error }) => { if (error) console.error('[Supabase] save mood:', error); });
        logActivity('mood_selected', { mood: info.key, score: info.score });
    }
};

document.addEventListener('DOMContentLoaded', async () => {
    if (typeof injectLoginModals === 'function' && document.getElementById('openBtn')) injectLoginModals();

    if (!sb) {
        showConnectionBanner();
        document.documentElement.classList.remove('app-loading');
        if (IS_PROTECTED_PAGE) return;
    }

    // Public pages: if the student is already signed in, the Login button becomes "My Dashboard".
    let signedIn = false;
    if (sb && !IS_PROTECTED_PAGE) {
        sb.auth.getSession().then(({ data: { session } }) => {
            if (!session) return;
            signedIn = true;
            const btn = document.getElementById('openBtn');
            if (btn) btn.textContent = 'My Dashboard';
        });
    }

    // Booking: no dates in the past
    const bookingDate = document.getElementById('preferred-date');
    if (bookingDate) bookingDate.min = getLocalTodayKey();

    if (IS_PROTECTED_PAGE) {
        const { data: { session } } = await sb.auth.getSession();
        if (!session) {
            clearCache();
            window.location.replace('index.html');
            return;
        }
        await Promise.all([hydrateFromSupabase(), loadProfile(session.user)]);
        setupProfileModal();
        document.documentElement.classList.remove('app-loading');
        setupDashboardChrome();
        logActivity('page_view');
    }

    document.querySelector('.sidebar-footer a[href="index.html"]')?.addEventListener('click', async (e) => {
        e.preventDefault();
        await logActivity('logout');
        await sb.auth.signOut();
        clearCache();
        window.location.href = 'index.html';
    });

    function updateDashboardReminders() {
        const appointments = safeGetJSON('sti_appointments', []);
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

    const modal = document.getElementById('id01');
    const errorModal = document.getElementById('errorModal');
    const loginForm = document.getElementById('loginForm');
    const passwordInput = document.getElementById('password');
    const eyeIcon = document.getElementById('eye-icon');
    const navbar = document.querySelector('.navbar');

    function openModal() {
        if (signedIn) { window.location.href = 'user_dashboard.html'; return; }
        if (modal) modal.style.display = 'block';
        if (navbar) navbar.classList.add('hide-nav');
    }
    function closeModal() {
        if (modal) modal.style.display = 'none';
        if (navbar) navbar.classList.remove('hide-nav');
    }
    function showErrorModal(title = 'Incorrect Email or Password', text = "We couldn't log you in with those details. Please check your email and password, then try again.", kind = 'error') {
        const t = document.getElementById('errorTitle');
        const p = document.getElementById('errorText');
        const icon = document.getElementById('errorIcon');
        const box = errorModal ? errorModal.querySelector('.error-box') : null;
        if (t) t.textContent = title;
        if (p) p.textContent = text;
        if (icon) icon.textContent = kind === 'info' ? '📧' : '⚠️';
        if (box) box.classList.toggle('info', kind === 'info');
        if (errorModal) errorModal.style.display = 'block';
    }

    // Modes: 'login' | 'signup' | 'verify' (enter the emailed code)
    let authMode = 'login';
    let verifyType = 'signup'; // 'signup' (new account) or 'email' (login code)
    const emailInput = document.getElementById('studEmail');
    const passwordWrap = document.getElementById('passwordWrap');
    const emailHint = document.getElementById('emailHint');
    const nameWrap = document.getElementById('nameWrap');
    const fullNameInput = document.getElementById('fullName');
    const confirmWrap = document.getElementById('confirmWrap');
    const confirmInput = document.getElementById('confirmPassword');
    const codeWrap = document.getElementById('codeWrap');
    const codeInput = document.getElementById('otpCode');
    const submitBtn = document.getElementById('authSubmitBtn');
    const toggleLink = document.getElementById('toggleAuthMode');
    const toggleText = document.getElementById('toggleText');
    const emailCodeLink = document.getElementById('emailCodeLink');
    const resendLink = document.getElementById('resendCodeLink');
    let resendAvailableAt = 0;
    let verifyMethod = 'email_code'; // 'email_code' (code only) or 'password+code'

    function setAuthMode(mode) {
        authMode = mode;
        const verifying = mode === 'verify';
        const signingUp = mode === 'signup';

        if (passwordWrap) passwordWrap.style.display = verifying ? 'none' : 'block';
        if (emailHint) {
            emailHint.textContent = `Use your school email. Example: delacruz.123456@${window.ALLOWED_EMAIL_DOMAIN || 'school.edu'}`;
            emailHint.style.display = signingUp ? 'block' : 'none';
        }
        if (nameWrap) nameWrap.style.display = signingUp ? 'block' : 'none';
        if (fullNameInput) fullNameInput.required = signingUp;
        if (confirmWrap) confirmWrap.style.display = signingUp ? 'block' : 'none';
        if (codeWrap) codeWrap.style.display = verifying ? 'block' : 'none';
        if (passwordInput) passwordInput.required = !verifying;
        if (confirmInput) confirmInput.required = signingUp;
        if (codeInput) codeInput.required = verifying;
        if (emailInput) emailInput.readOnly = verifying;
        if (emailCodeLink) emailCodeLink.style.display = mode === 'login' ? 'inline' : 'none';
        if (resendLink) resendLink.style.display = verifying ? 'inline' : 'none';

        if (submitBtn) submitBtn.textContent = verifying ? 'Verify Code' : signingUp ? 'Create Account' : 'Login';
        if (toggleText) toggleText.textContent = verifying ? '' : signingUp ? 'Already have an account?' : 'New student?';
        if (toggleLink) toggleLink.textContent = verifying ? 'Back to login' : signingUp ? 'Log in' : 'Sign up';
    }

    toggleLink?.addEventListener('click', (e) => {
        e.preventDefault();
        setAuthMode(authMode === 'login' ? 'signup' : 'login');
    });

    emailCodeLink?.addEventListener('click', async (e) => {
        e.preventDefault();
        if (!sb) { showErrorModal('Connection Problem', 'Cannot reach the server. Please check your internet connection and refresh the page.'); return; }
        const email = emailInput?.value.trim();
        if (!email) {
            showErrorModal('Email Needed', 'Please type your school email first, then click "Email me a login code".');
            return;
        }
        const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
        if (error) {
            console.error('[Supabase] send login code:', error.message);
            showErrorModal('Could Not Send Code', friendlyAuthError(error.message));
            return;
        }
        resendAvailableAt = Date.now() + 60000;
        verifyType = 'email';
        verifyMethod = 'email_code';
        setAuthMode('verify');
        showErrorModal(`Check Your ${inboxName(email)}`, `We sent a 6-digit code to ${email}. Enter it below to log in.${inboxTip(email)}`, 'info');
    });

    function closeErrorModal() {
        if (errorModal) errorModal.style.display = 'none';
    }

    resendLink?.addEventListener('click', async (e) => {
        e.preventDefault();
        if (!sb) return;
        const wait = Math.ceil((resendAvailableAt - Date.now()) / 1000);
        if (wait > 0) {
            showErrorModal('Please Wait', `You can ask for a new code in ${wait} seconds.`, 'info');
            return;
        }
        const email = emailInput?.value.trim();
        const { error } = verifyType === 'signup'
            ? await sb.auth.resend({ type: 'signup', email })
            : await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
        if (error) {
            console.error('[Supabase] resend code:', error.message);
            showErrorModal('Could Not Resend', friendlyAuthError(error.message));
            return;
        }
        resendAvailableAt = Date.now() + 60000;
        showErrorModal('New Code Sent', `We sent a new code to ${email}. It can take a minute to arrive.${inboxTip(email)}`, 'info');
    });

    document.getElementById('openBtn')?.addEventListener('click', openModal);
    document.getElementById('closeBtn')?.addEventListener('click', closeModal);
    document.getElementById('cancelBtn')?.addEventListener('click', closeModal);
    document.getElementById('closeErrorBtn')?.addEventListener('click', closeErrorModal);
    document.getElementById('errorOkBtn')?.addEventListener('click', closeErrorModal);

    window.addEventListener('click', (event) => {
        if (event.target === modal) closeModal();
        if (event.target === errorModal) closeErrorModal();
    });
    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        if (errorModal && errorModal.style.display === 'block') closeErrorModal();
        else closeModal();
    });

    if (loginForm) {
        loginForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!sb) {
                showErrorModal('Connection Problem', 'Cannot reach the server. Please check your internet connection and refresh the page.');
                return;
            }
            if (submitBtn?.disabled) return;
            if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Please wait…'; }
            try {
                await handleAuthSubmit();
            } finally {
                if (submitBtn) submitBtn.disabled = false;
                setAuthMode(authMode);
            }
        });

        async function handleAuthSubmit() {
            // "Remember me" decides where the login is kept (see supabase-config.js)
            localStorage.setItem('sti_remember', document.getElementById('rememberMe')?.checked === false ? '0' : '1');
            const email = emailInput?.value.trim();
            const pass = passwordInput?.value;

            if (authMode === 'verify') {
                const token = codeInput?.value.trim();
                const { error } = await sb.auth.verifyOtp({ email, token, type: verifyType });
                if (error) {
                    console.error('[Supabase] verify code:', error.message);
                    showErrorModal('Incorrect Code', 'That code is wrong or has expired. Check it and try again, or tap "Resend code" for a new one.');
                    if (codeInput) codeInput.value = '';
                    return;
                }
                await logActivity(verifyType === 'signup' ? 'sign_up' : 'login', { method: verifyType === 'signup' ? 'email_code' : verifyMethod });
                clearCache();
                window.location.href = 'user_dashboard.html';
                return;
            }

            if (authMode === 'signup') {
                const fullName = (fullNameInput?.value || '').trim().replace(/\s+/g, ' ');
                if (!fullName) {
                    showErrorModal('Sign Up Failed', 'Please enter your full name.');
                    return;
                }
                const schoolDomain = (window.ALLOWED_EMAIL_DOMAIN || '').toLowerCase();
                if (schoolDomain && !(email || '').toLowerCase().endsWith('@' + schoolDomain)) {
                    const typedDomain = (email || '').toLowerCase().split('@')[1] || '';
                    const closeToSchool = typedDomain.includes('ortigas') || typedDomain.includes('sti');
                    if (closeToSchool) {
                        showErrorModal('Check Your Email Spelling', `It should end with @${schoolDomain}\nExample: delacruz.123456@${schoolDomain}`);
                    } else {
                        showErrorModal('Use Your School Email', `Only school emails can sign up.\nExample: delacruz.123456@${schoolDomain}`);
                    }
                    return;
                }
                if (!pass || pass.length < 6) {
                    showErrorModal('Sign Up Failed', 'Password must be at least 6 characters.');
                    return;
                }
                if (pass !== confirmInput?.value) {
                    showErrorModal('Sign Up Failed', 'Passwords do not match. Please try again.');
                    return;
                }
                const { data, error } = await sb.auth.signUp({ email, password: pass, options: { data: { full_name: fullName } } });
                if (error) {
                    console.error('[Supabase] sign up:', error.message);
                    showErrorModal('Sign Up Failed', friendlyAuthError(error.message));
                    return;
                }
                // With email confirmation on, Supabase hides "already registered" by returning a user with no identities.
                if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
                    showErrorModal('Account Already Exists', 'That email already has an account. Please log in instead.');
                    setAuthMode('login');
                    return;
                }
                if (data.session) {
                    // Email confirmation is turned off in Supabase: logged in right away.
                    await logActivity('sign_up', { method: 'password' });
                    clearCache();
                    window.location.href = 'user_dashboard.html';
                } else {
                    verifyType = 'signup';
                    resendAvailableAt = Date.now() + 60000;
                    setAuthMode('verify');
                    if (passwordInput) passwordInput.value = '';
                    if (confirmInput) confirmInput.value = '';
                    showErrorModal(`Check Your ${inboxName(email)}`, `Almost there! We sent a 6-digit code to ${email}. Enter it below to finish creating your account.${inboxTip(email)}`, 'info');
                }
                return;
            }

            const { error } = await sb.auth.signInWithPassword({ email, password: pass });
            if (error) {
                console.error('[Supabase] login:', error.message);
                showErrorModal();
                if (passwordInput) passwordInput.value = '';
            } else {
                // Password is correct. Drop this password-only session, then require the emailed code.
                await sb.auth.signOut({ scope: 'local' });
                const { error: codeError } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
                if (codeError) {
                    console.error('[Supabase] send login code:', codeError.message);
                    showErrorModal('Could Not Send Code', friendlyAuthError(codeError.message));
                    return;
                }
                resendAvailableAt = Date.now() + 60000;
                verifyType = 'email';
                verifyMethod = 'password+code';
                if (passwordInput) passwordInput.value = '';
                setAuthMode('verify');
                showErrorModal(`Check Your ${inboxName(email)}`, `Password accepted! We sent a 6-digit code to ${email}. Enter it below to finish logging in.${inboxTip(email)}`, 'info');
            }
        }
    }

    if (eyeIcon && passwordInput) {
        eyeIcon.addEventListener('click', () => {
            const isHidden = passwordInput.type === 'password';
            passwordInput.type = isHidden ? 'text' : 'password';

            const iconEl = eyeIcon.querySelector('i') || eyeIcon;
            iconEl.classList.toggle('fa-eye', !isHidden);
            iconEl.classList.toggle('fa-eye-slash', isHidden);
        });
    }

    const bookingModal = document.getElementById('booking-modal');
    const confirmModal = document.getElementById('confirm-Modal');
    const bookingForm = document.getElementById('booking-form');

    const closeBookingModal = () => bookingModal?.classList.remove('active');
    window.closeConfirmModal = () => confirmModal?.classList.remove('active');

    document.querySelector('.booking')?.addEventListener('click', (e) => {
        e.preventDefault();
        bookingModal?.classList.add('active');
    });
    document.getElementById('close-modal-btn')?.addEventListener('click', closeBookingModal);
    document.getElementById('cancel-modal-btn')?.addEventListener('click', closeBookingModal);
    document.getElementById('close-confirm-btn')?.addEventListener('click', window.closeConfirmModal);

    function renderUpcomingSessions() {
        const appointments = safeGetJSON('sti_appointments', []);
        updateDashboardReminders();

        if (appointments.length === 0) return;

        const latest = appointments[0];
        const counselorEl = document.querySelector('.profile .counselor');
        const topicEl = document.querySelector('.profile .topic');
        const timeEl = document.querySelector('.profile .time-sched');
        const statusBadge = document.getElementById('session-status');

        if (counselorEl) counselorEl.textContent = latest.counselor;
        if (topicEl) topicEl.textContent = latest.topic;
        if (timeEl) timeEl.textContent = `${latest.dateDisplay} • ${latest.time}`;

        if (statusBadge) {
            const isConfirmed = latest.status === 'Confirmed';
            statusBadge.style.display = 'inline-flex';
            statusBadge.className = `status-badge ${isConfirmed ? 'confirmed' : 'pending'}`;
            statusBadge.innerHTML = isConfirmed
                ? `<i class="fa-solid fa-circle-check"></i> Confirmed`
                : `<i class="fa-solid fa-clock"></i> Pending Review`;
        }
    }

    window.confirmLatestAppointment = function () {
        const appointments = safeGetJSON('sti_appointments', []);
        if (appointments.length > 0) {
            appointments[0].status = 'Confirmed';
            localStorage.setItem('sti_appointments', JSON.stringify(appointments));
            renderUpcomingSessions();
            sb.from('appointments').update({ confirmed: true }).eq('id', appointments[0].id)
                .then(({ error }) => { if (error) console.error('[Supabase] confirm appointment:', error); });
            logActivity('appointment_confirmed', { appointment_id: appointments[0].id });
        }
    };

    if (bookingForm) {
        bookingForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const counselor = document.getElementById('counselor-select')?.value || 'Guidance Counselor';
            const topic = document.querySelector('input[name="session-topic"]:checked')?.value || 'General Counseling';
            const rawDate = document.getElementById('preferred-date')?.value || '';
            const time = document.getElementById('preferred-time')?.value || '01:30 PM';

            let formattedDateDisplay = 'Upcoming Date';
            let formattedModalDate = rawDate;
            if (rawDate && !isNaN(Date.parse(rawDate))) {
                const d = new Date(rawDate + 'T00:00:00');
                formattedDateDisplay = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
                formattedModalDate = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}-${d.getFullYear()}`;
            }

            const { data: saved, error: saveError } = await sb.from('appointments')
                .insert({ counselor, topic, date: rawDate || null, time })
                .select()
                .single();
            if (saveError) {
                reportError('saving your appointment', saveError);
                return;
            }

            logActivity('appointment_booked', { appointment_id: saved.id, counselor, topic, date: rawDate || null, time });

            const appointments = safeGetJSON('sti_appointments', []);
            appointments.unshift({
                id: saved.id,
                counselor,
                topic,
                dateDisplay: formattedDateDisplay,
                time,
                status: 'Pending Review'
            });
            localStorage.setItem('sti_appointments', JSON.stringify(appointments));

            renderUpcomingSessions();

            const modalDesc = document.getElementById('modal-desc');
            if (modalDesc) {
                modalDesc.textContent = `Your session request with ${counselor} on ${formattedModalDate} at ${time} has been submitted and is pending counselor review.`;
            }

            closeBookingModal();
            confirmModal?.classList.add('active');
            bookingForm.reset();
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
                    iconSpan.textContent = '•';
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
            logActivity(checkbox.checked ? 'task_completed' : 'task_reopened', { task_id: task.id, text: textInput.value });
        });

        textInput.addEventListener('input', () => {
            const tasks = getTasks().map(t =>
                t.id === task.id ? { ...t, text: textInput.value } : t
            );
            saveTasks(tasks);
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
            logActivity('task_deleted', { task_id: task.id, text: textInput.value });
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
            emptyLi.textContent = 'Nothing left to do — great job!';
            pendingList.appendChild(emptyLi);
            return;
        }

        remaining.forEach(task => {
            const li = document.createElement('li');
            li.className = 'pending-task-row';
            li.innerHTML = `<i class="fa-regular fa-circle"></i><span></span>`;
            li.querySelector('span').textContent = task.text;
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
});