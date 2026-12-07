// Supabase connection (the publishable key is safe in the browser;
// Row Level Security policies protect each student's data).
const SUPABASE_URL = 'https://dpbedsqfxuzbxjufchnk.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_zOLFsYDdqnwWAOy5CplVPw_SsRPHSVC';

window.sbClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
