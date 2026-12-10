// Supabase connection (the publishable key is safe in the browser;
// Row Level Security policies protect each student's data).
const SUPABASE_URL = 'https://dpbedsqfxuzbxjufchnk.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_zOLFsYDdqnwWAOy5CplVPw_SsRPHSVC';

// "Remember me": keep the login after the browser closes (default),
// or only for this tab (useful on shared school computers).
const authStorage = {
    pick() { return localStorage.getItem('sti_remember') === '0' ? sessionStorage : localStorage; },
    getItem(key) { try { return this.pick().getItem(key); } catch (e) { return null; } },
    setItem(key, value) {
        try {
            const target = this.pick();
            target.setItem(key, value);
            (target === localStorage ? sessionStorage : localStorage).removeItem(key);
        } catch (e) { /* storage blocked */ }
    },
    removeItem(key) {
        try { localStorage.removeItem(key); sessionStorage.removeItem(key); } catch (e) { /* storage blocked */ }
    }
};

if (window.supabase) {
    window.sbClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
        auth: { storage: authStorage }
    });
} else {
    window.sbClient = null; // script.js shows a friendly message
    console.error('The Supabase library could not be loaded (check the internet connection).');
}

// Only students with this email domain may sign up (also enforced in the database: database/05-school-email-only.sql)
window.ALLOWED_EMAIL_DOMAIN = 'ortigas-cainta.sti.edu.ph';
