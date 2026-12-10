// ============================================================
//  Authentication + shared helpers (loaded on EVERY page after supabase-config.js)
//
//  * Public pages  (index, faqs, getsupport, learnmore): login / sign-up popup.
//  * Student pages (<html data-role="student">):         must be signed in as a student.
//  * Counselor pages (<html data-role="counselor">):     must be signed in as a counselor.
//
//  script.js (student pages) and counselor.js (counselor pages) wait for
//  `STIAuth.ready` before they touch any data, so they never run for a visitor
//  who is not signed in.
// ============================================================
(function () {
    const PAGE_ROLE = document.documentElement.dataset.role || null; // 'student' | 'counselor' | null (public page)
    let sb = window.sbClient;
    let activePortalRole = PAGE_ROLE || sessionStorage.getItem('sti_last_portal') || 'student';

    // Per-session copies of database rows. Supabase is the source of truth; these only let the
    // existing page code read data synchronously. They are wiped on logout.
    const CACHE_KEYS = [
        'sti_mood_history', 'user_daily_mood', 'sti_appointments', 'sti_todo_tasks',
        'sti_journals', 'sti_student_name'
    ];

    function clearCache() {
        try {
            // Clear app data, but preserve both portal auth sessions. They use
            // sti-wellbeing-*-auth storage keys, so deleting every sti_* key here
            // erased the session immediately after goToDashboard saved it.
            [localStorage, sessionStorage].forEach((storage) => {
                for (let i = storage.length - 1; i >= 0; i--) {
                    const key = storage.key(i);
                    const isPortalAuth = /^sti-wellbeing-(student|counselor)-auth$/.test(key || '');
                    if (key && key.startsWith('sti_') && !key.endsWith('_remember') && key !== 'sti_last_portal' && !isPortalAuth) {
                        storage.removeItem(key);
                    }
                }
                ['user_daily_mood', 'isLoggedIn', 'currentUser'].forEach((key) => storage.removeItem(key));
            });
        } catch (e) { /* storage may be unavailable */ }
    }

    function homeFor(role) {
        return role === 'counselor' ? 'counselor_dashboard.html' : 'user_dashboard.html';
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

    // ---------- Small UI helpers ----------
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

    function reportError(context, error) {
        console.error(`[Supabase] ${context}:`, error);
        alert(`Sorry, something went wrong (${context}). Please check your connection and try again.`);
    }

    // ---------- Profile ----------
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
        setText('welcomeFullName', name);
        // notif.js / script.js use this as the student's display name in messages
        try {
            if (currentProfile?.role === 'counselor') localStorage.removeItem('sti_student_name');
            else localStorage.setItem('sti_student_name', name);
        } catch (e) { /* storage blocked */ }
    }

    const PROFILE_COLUMNS = 'id, full_name, role, student_id, program, settings';

    async function loadProfile(user) {
        const { data, error } = await sb.from('profiles').select(PROFILE_COLUMNS).eq('id', user.id).maybeSingle();
        if (error) console.error('[Supabase] load profile:', error.message);

        if (data) {
            currentProfile = { ...data };
        } else {
            // Older accounts (or a missed trigger): create the profile now.
            const full_name = fallbackName(user);
            const created = await sb.from('profiles').insert({ id: user.id, full_name }).select(PROFILE_COLUMNS).maybeSingle();
            if (created.error) console.error('[Supabase] create profile:', created.error.message);
            currentProfile = created.data ? { ...created.data } : { id: user.id, full_name, role: 'student', settings: {} };
        }
        currentProfile.settings = currentProfile.settings || {};
        currentProfile.email = user.email || '';
        return currentProfile;
    }

    function setupProfileModal() {
        const trigger = document.getElementById('userProfile');
        if (!trigger || !currentProfile) return;
        trigger.classList.add('clickable');
        trigger.title = 'Edit your profile';

        const isStudent = currentProfile.role !== 'counselor';
        const modal = document.createElement('div');
        modal.className = 'profile-modal';
        modal.innerHTML = `
            <div class="profile-box" role="dialog" aria-modal="true" aria-labelledby="profileTitle">
                <div class="avatar-initials" id="profileAvatar"></div>
                <h3 id="profileTitle">Your Profile</h3>
                <label for="profileName">Full name</label>
                <input type="text" id="profileName" maxlength="60" autocomplete="name">
                ${isStudent ? `
                <label for="profileStudentId">Student ID</label>
                <input type="text" id="profileStudentId" maxlength="30" placeholder="e.g. 02000314820">
                <label for="profileProgram">Program &amp; year</label>
                <input type="text" id="profileProgram" maxlength="60" placeholder="e.g. BSIT - 3rd Year">` : ''}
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
        const idInput = modal.querySelector('#profileStudentId');
        const programInput = modal.querySelector('#profileProgram');
        const emailInput = modal.querySelector('#profileEmail');
        const avatar = modal.querySelector('#profileAvatar');
        const msg = modal.querySelector('#profileMsg');
        const saveBtn = modal.querySelector('#profileSave');

        const open = () => {
            nameInput.value = currentProfile.full_name;
            if (idInput) idInput.value = currentProfile.student_id || '';
            if (programInput) programInput.value = currentProfile.program || '';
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
        modal.addEventListener('keydown', (e) => { if (e.key === 'Enter') saveBtn.click(); });

        saveBtn.addEventListener('click', async () => {
            const newName = nameInput.value.trim().replace(/\s+/g, ' ');
            if (!newName) { msg.textContent = 'Please enter your name.'; return; }
            const update = { full_name: newName, updated_at: new Date().toISOString() };
            if (idInput) update.student_id = idInput.value.trim() || null;
            if (programInput) update.program = programInput.value.trim() || null;

            saveBtn.disabled = true;
            const { error } = await sb.from('profiles').update(update).eq('id', currentProfile.id);
            saveBtn.disabled = false;
            if (error) {
                console.error('[Supabase] update profile:', error.message);
                msg.textContent = 'Could not save. Please try again.';
                return;
            }
            Object.assign(currentProfile, update);
            applyProfileToUI();
            logActivity('profile_updated');
            close();
            document.dispatchEvent(new CustomEvent('sti:profile-updated', { detail: currentProfile }));
        });
    }

    let authGuard = null;
    let pageRedirecting = false;
    let protectedUiInitialized = false;
    let protectedValidation = null;
    let logoutInProgress = null;

    function blockProtectedPage(message = 'Checking your sign-in…', retry = null) {
        if (!PAGE_ROLE) return;
        document.body?.setAttribute('inert', '');
        document.body?.setAttribute('aria-hidden', 'true');
        if (!authGuard) {
            authGuard = document.createElement('div');
            authGuard.id = 'stiAuthGuard';
            authGuard.setAttribute('role', 'alert');
            authGuard.setAttribute('aria-live', 'assertive');
            authGuard.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#f8fafc;color:#0f172a;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;text-align:center;font:600 16px Arial,sans-serif;';
            document.documentElement.appendChild(authGuard);
        }
        authGuard.replaceChildren();
        const text = document.createElement('p'); text.textContent = message; text.style.margin = '0'; authGuard.appendChild(text);
        if (retry) {
            const button = document.createElement('button'); button.type = 'button'; button.textContent = 'Retry';
            button.style.cssText = 'padding:10px 18px;border:0;border-radius:8px;background:#1d61e7;color:#fff;font:600 14px Arial,sans-serif;cursor:pointer;';
            button.addEventListener('click', retry, { once: true }); authGuard.appendChild(button);
        }
    }
    function unblockProtectedPage() {
        document.body?.removeAttribute('inert'); document.body?.removeAttribute('aria-hidden'); authGuard?.remove(); authGuard = null;
    }
    function redirectToLogin() {
        blockProtectedPage('Your session has ended. Returning to sign in…'); clearCache();
        if (!pageRedirecting) { pageRedirecting = true; window.location.replace('index.html'); }
    }

    async function signOut() {
        if (logoutInProgress) return logoutInProgress;
        blockProtectedPage('Signing out securely…');
        logoutInProgress = (async () => {
            await logActivity('logout');
            const { error } = await sb.auth.signOut({ scope: 'local' });
            if (error) throw error;
            clearCache(); redirectToLogin();
        })().catch((error) => {
            console.error('[Supabase] sign out:', error); logoutInProgress = null;
            blockProtectedPage('Sign out could not be confirmed. Check your connection and retry.', () => signOut());
        });
        return logoutInProgress;
    }
    function wireLogoutLinks() {
        document.querySelectorAll('.sidebar a[href="index.html"]').forEach((link) => {
            link.addEventListener('click', (e) => { e.preventDefault(); signOut(); });
        });
    }

    // Shown in the login popup after a redirect, so a failed login explains itself.
    function rememberLoginProblem(text) {
        try { sessionStorage.setItem('sti_login_problem', text); } catch (e) { /* storage blocked */ }
    }

    const never = new Promise(() => {});
    function sendToPage(url) {
        blockProtectedPage('Checking your sign-in…');
        if (!pageRedirecting) { pageRedirecting = true; window.location.replace(url); }
        return never;
    }
    async function validateProtectedPage() {
        if (!PAGE_ROLE || !sb) return null;
        if (protectedValidation) return protectedValidation;
        protectedValidation = (async () => {
            blockProtectedPage();
            const { data: { user }, error } = await sb.auth.getUser();
            if (error || !user) {
                rememberLoginProblem('The dashboard could not confirm your session' + (error ? ' (' + error.message + ')' : ' (no user found)') + '. Please log in again.');
                clearCache(); return sendToPage('index.html');
            }
            const profile = await loadProfile(user);
            if (!profile?.role) { rememberLoginProblem('Your account has no role set in the profiles table.'); return sendToPage('index.html'); }
            if (profile.role !== PAGE_ROLE) return sendToPage(homeFor(profile.role));
            if (!protectedUiInitialized) {
                sb.auth.onAuthStateChange((event) => { if (event === 'SIGNED_OUT') redirectToLogin(); });
                setupProfileModal(); wireLogoutLinks(); protectedUiInitialized = true;
            }
            applyProfileToUI(); document.documentElement.classList.remove('app-loading'); unblockProtectedPage();
            if (!validateProtectedPage.pageViewed) { validateProtectedPage.pageViewed = true; logActivity('page_view'); }
            return { user, profile };
        })().catch((error) => {
            console.error('[Supabase] protected page validation:', error);
            blockProtectedPage('Could not verify your sign-in. Check your connection and retry.', () => { protectedValidation = null; validateProtectedPage(); });
            return null;
        }).finally(() => { protectedValidation = null; });
        return protectedValidation;
    }
    function protectPage() {
        if (!sb) { showConnectionBanner(); blockProtectedPage('Could not connect to sign in. Check your connection and retry.', () => protectPage()); return never; }
        return validateProtectedPage();
    }
    if (PAGE_ROLE) {
        window.addEventListener('pagehide', () => blockProtectedPage('Checking your sign-in…'));
        window.addEventListener('pageshow', (event) => { if (event.persisted) validateProtectedPage(); });
        document.addEventListener('visibilitychange', () => { if (!document.hidden && protectedUiInitialized) validateProtectedPage(); });
    }

    // ---------- Login / sign-up popup (public pages) ----------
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

    function setupLoginPopup() {
        if (typeof injectLoginModals === 'function' && document.getElementById('openBtn')) injectLoginModals();

        const openBtn = document.getElementById('openBtn');
        let signedInHome = null;
        if (!sb) showConnectionBanner();

        // Existing sessions are checked independently; the account role comes from profiles.
        async function checkPortalSession() {
            signedInHome = null;
            if (!openBtn || !window.STIAuthClients) return;
            const preferred = sessionStorage.getItem('sti_last_portal');
            const roles = preferred === 'counselor' ? ['counselor', 'student'] : ['student', 'counselor'];
            for (const role of roles) {
                const client = window.STIAuthClients[role];
                const { data: { session } } = await client.auth.getSession();
                if (!session) continue;
                const { data } = await client.from('profiles').select('role').eq('id', session.user.id).maybeSingle();
                if (data?.role !== role) continue;
                activePortalRole = role;
                signedInHome = homeFor(role);
                sessionStorage.setItem('sti_last_portal', role);
                openBtn.textContent = 'My Dashboard';
                return;
            }
            openBtn.textContent = 'Login';
        }
        checkPortalSession();

        const modal = document.getElementById('id01');
        const errorModal = document.getElementById('errorModal');
        const loginForm = document.getElementById('loginForm');
        const passwordInput = document.getElementById('password');
        const eyeIcon = document.getElementById('eye-icon');
        const navbar = document.querySelector('.navbar');

        function openModal() {
            if (signedInHome) { window.location.href = signedInHome; return; }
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
        function closeErrorModal() {
            if (errorModal) errorModal.style.display = 'none';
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

        openBtn?.addEventListener('click', openModal);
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

        async function goToDashboard(userId) {
            const { data: { session } } = await sb.auth.getSession();
            if (!session || session.user.id !== userId) { showErrorModal('Login Expired', 'Please log in again.'); return; }
            const { data, error } = await sb.from('profiles').select('role').eq('id', userId).maybeSingle();
            if (error || !['student', 'counselor'].includes(data?.role)) { showErrorModal('Profile Not Found', 'Your account role could not be verified. Please contact the project administrator.'); return; }

            const role = data.role;
            const targetClient = window.STIAuthClients?.[role];
            if (!targetClient) { showErrorModal('Connection Problem', 'Could not prepare your portal session. Please try again.'); return; }
            localStorage.setItem('sti_' + role + '_remember', sessionStorage.getItem('sti_login_remember') || '1');
            const { error: sessionError } = await targetClient.auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token });
            if (sessionError) { console.error('[Supabase] save portal session:', sessionError.message); showErrorModal('Login Could Not Be Saved', 'Please try signing in again.'); return; }

            // Make sure the saved session can actually read the database before we leave this page.
            const check = await targetClient.from('profiles').select('role').eq('id', userId).maybeSingle();
            if (check.error || check.data?.role !== role) {
                console.error('[Supabase] portal session check:', check.error);
                showErrorModal('Login Could Not Be Completed', 'You signed in, but the database refused the session' + (check.error ? ' (' + check.error.message + ')' : '') + '. Please tell the project administrator.');
                return;
            }

            activePortalRole = role;
            clearCache();
            // Remember which portal to prefer (after clearCache, which wipes sti_* keys).
            sessionStorage.setItem('sti_last_portal', role);
            // IMPORTANT: do NOT call sb.auth.signOut() here. The login client only keeps its session in
            // memory, so it vanishes on navigation. signOut() (even scope 'local') revokes the session
            // on the server, and the portal client is using that very same session.
            window.location.href = homeFor(role);
        }

        async function handleAuthSubmit() {
            // "Remember me" decides where the login is kept (see supabase-config.js)
            if (authMode !== 'verify') sessionStorage.setItem('sti_login_remember', document.getElementById('rememberMe')?.checked === false ? '0' : '1');
            const email = emailInput?.value.trim();
            const pass = passwordInput?.value;

            if (authMode === 'verify') {
                const token = codeInput?.value.trim();
                const { data, error } = await sb.auth.verifyOtp({ email, token, type: verifyType });
                if (error) {
                    console.error('[Supabase] verify code:', error.message);
                    showErrorModal('Incorrect Code', 'That code is wrong or has expired. Check it and try again, or tap "Resend code" for a new one.');
                    if (codeInput) codeInput.value = '';
                    return;
                }
                await logActivity(verifyType === 'signup' ? 'sign_up' : 'login', { method: verifyType === 'signup' ? 'email_code' : verifyMethod });
                await goToDashboard(data?.user?.id);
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
                    await goToDashboard(data.user?.id);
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
                return;
            }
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

        loginForm?.addEventListener('submit', async (e) => {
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

        try {
            const problem = sessionStorage.getItem('sti_login_problem');
            if (problem) { sessionStorage.removeItem('sti_login_problem'); showErrorModal('Sign-in Problem', problem); }
        } catch (e) { /* storage blocked */ }

        if (eyeIcon && passwordInput) {
            eyeIcon.addEventListener('click', () => {
                const isHidden = passwordInput.type === 'password';
                passwordInput.type = isHidden ? 'text' : 'password';
                const iconEl = eyeIcon.querySelector('i') || eyeIcon;
                iconEl.classList.toggle('fa-eye', !isHidden);
                iconEl.classList.toggle('fa-eye-slash', isHidden);
            });
        }
    }

    // ---------- Start ----------
    window.STIAuth = {
        sb, clearCache, logActivity, showToast, reportError, initialsOf, homeFor, signOut,
        getProfile: () => currentProfile,
        ready: Promise.resolve(null)
    };

    if (PAGE_ROLE) {
        // Resolves to { session, profile } for a correctly signed-in user; never resolves if we redirected away.
        window.STIAuth.ready = new Promise((resolve) => {
            const start = () => {
                protectPage().then(resolve).catch((err) => {
                    console.error('[Supabase] page start:', err);
                    showConnectionBanner();
                    blockProtectedPage('Could not verify your sign-in. Check your connection and retry.', () => protectPage());
                });
            };
            if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
            else start();
        });
    } else if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', setupLoginPopup);
    } else {
        setupLoginPopup();
    }
})();
