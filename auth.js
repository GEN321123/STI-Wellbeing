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
    let sb = window.sbClient;
    let activePortalRole = document.documentElement.dataset.role || sessionStorage.getItem('sti_last_portal') || 'student';
    const PAGE_ROLE = document.documentElement.dataset.role || null; // 'student' | 'counselor' | null (public page)

    // Per-session copies of database rows. Supabase is the source of truth; these only let the
    // existing page code read data synchronously. They are wiped on logout.
    const CACHE_KEYS = [
        'sti_mood_history', 'user_daily_mood', 'sti_appointments', 'sti_todo_tasks',
        'sti_journals', 'sti_student_name'
    ];

    function clearCache() {
        if (activePortalRole === 'student') {
            CACHE_KEYS.forEach((k) => localStorage.removeItem(k));
            localStorage.removeItem('isLoggedIn');
            localStorage.removeItem('currentUser');
        }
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

    // ---------- Sign out ----------
    async function signOut() {
        await logActivity('logout');
        if (sb) await sb.auth.signOut();
        clearCache();
        window.location.href = 'index.html';
    }

    function wireLogoutLinks() {
        document.querySelectorAll('.sidebar a[href="index.html"]').forEach((link) => {
            link.addEventListener('click', (e) => { e.preventDefault(); signOut(); });
        });
    }

    // ---------- Page guard for student / counselor pages ----------
    const never = new Promise(() => {}); // used after a redirect so no page code keeps running

    async function protectPage() {
        if (!sb) {
            showConnectionBanner();
            document.documentElement.classList.remove('app-loading');
            return null;
        }
        const { data: { session } } = await sb.auth.getSession();
        if (!session) {
            clearCache();
            window.location.replace('index.html');
            return never;
        }
        const profile = await loadProfile(session.user);
        if ((profile.role || 'student') !== PAGE_ROLE) {
            window.location.replace(homeFor(profile.role));
            return never;
        }

        // If the session ends (signed out in another tab, expired), go back to the home page.
        sb.auth.onAuthStateChange((event) => {
            if (event === 'SIGNED_OUT') { clearCache(); window.location.replace('index.html'); }
        });

        applyProfileToUI();
        setupProfileModal();
        wireLogoutLinks();
        document.documentElement.classList.remove('app-loading');
        logActivity('page_view');
        return { session, profile };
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
        const portalSelect = document.getElementById('portalRole');
        let signedInHome = null;
        const choosePortal = (role) => {
            activePortalRole = role === 'counselor' ? 'counselor' : 'student';
            sb = window.selectSTIPortal?.(activePortalRole) || window.sbClient;
            sessionStorage.setItem('sti_last_portal', activePortalRole);
            if (window.STIAuth) window.STIAuth.sb = sb;
        };
        if (portalSelect) {
            portalSelect.value = sessionStorage.getItem('sti_last_portal') === 'counselor' ? 'counselor' : 'student';
            choosePortal(portalSelect.value);
            portalSelect.addEventListener('change', () => { choosePortal(portalSelect.value); checkSelectedSession(); });
        }

        if (!sb) showConnectionBanner();

        // Already signed in? The Login button becomes "My Dashboard" (counselor or student, by role).
        async function checkSelectedSession() {
            signedInHome = null;
            const client = sb;
            const selectedRole = activePortalRole;
            if (!client || !openBtn) return;
            const { data: { session } } = await client.auth.getSession();
            if (activePortalRole !== selectedRole) return;
            if (!session) { openBtn.textContent = 'Login'; return; }
            const { data } = await client.from('profiles').select('role').eq('id', session.user.id).maybeSingle();
            if (activePortalRole !== selectedRole) return;
            if (data?.role === selectedRole) { signedInHome = homeFor(data.role); openBtn.textContent = 'My Dashboard'; }
            else openBtn.textContent = 'Login';
        }
        checkSelectedSession();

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
            if (portalSelect) {
                if (signingUp) { portalSelect.value = 'student'; choosePortal('student'); }
                portalSelect.disabled = signingUp || verifying;
            }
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
            const { data, error } = await sb.from('profiles').select('role').eq('id', userId).maybeSingle();
            if (error || !data?.role) { showErrorModal('Profile Not Found', 'Your account role could not be verified. Please contact the project administrator.'); return; }
            if (data.role !== activePortalRole) {
                await sb.auth.signOut({ scope: 'local' });
                setAuthMode('login');
                showErrorModal('Choose the Correct Portal', 'This account is registered as a ' + data.role + '. Select the ' + data.role + ' portal and log in again.');
                return;
            }
            sessionStorage.setItem('sti_last_portal', data.role);
            clearCache();
            window.location.href = homeFor(data.role);
        }

        async function handleAuthSubmit() {
            // "Remember me" decides where the login is kept (see supabase-config.js)
            if (authMode !== 'verify') choosePortal(portalSelect?.value || activePortalRole);
            localStorage.setItem('sti_' + activePortalRole + '_remember', document.getElementById('rememberMe')?.checked === false ? '0' : '1');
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
            const start = () => protectPage().then(resolve).catch((err) => {
                console.error('[Supabase] page start:', err);
                showConnectionBanner();
                document.documentElement.classList.remove('app-loading');
                resolve(null);
            });
            if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
            else start();
        });
    } else if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', setupLoginPopup);
    } else {
        setupLoginPopup();
    }
})();
