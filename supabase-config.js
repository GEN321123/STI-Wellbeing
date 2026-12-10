// One shared Supabase project, with an isolated persistent auth session per portal.
const SUPABASE_URL = 'https://dpbedsqfxuzbxjufchnk.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_zOLFsYDdqnwWAOy5CplVPw_SsRPHSVC';
function portalStorage(role) {
  const rememberKey = 'sti_' + role + '_remember';
  return {
    pick() { return localStorage.getItem(rememberKey) === '0' ? sessionStorage : localStorage; },
    getItem(key) { try { return this.pick().getItem(key); } catch (e) { return null; } },
    setItem(key, value) { try { const target=this.pick(); target.setItem(key,value); (target===localStorage?sessionStorage:localStorage).removeItem(key); } catch(e) {} },
    removeItem(key) { try { localStorage.removeItem(key); sessionStorage.removeItem(key); } catch(e) {} }
  };
}
if (window.supabase) {
  const makeClient = role => window.supabase.createClient(SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY,{auth:{storage:portalStorage(role),storageKey:'sti-wellbeing-'+role+'-auth',persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
  window.STIAuthClients={student:makeClient('student'),counselor:makeClient('counselor')};
  window.selectSTIPortal=role=>window.sbClient=window.STIAuthClients[role==='counselor'?'counselor':'student'];
  window.sbClient=window.STIAuthClients[document.documentElement.dataset.role==='counselor'?'counselor':'student'];
} else { window.STIAuthClients=null; window.sbClient=null; window.selectSTIPortal=()=>null; console.error('The Supabase library could not be loaded (check the internet connection).'); }
window.ALLOWED_EMAIL_DOMAIN='ortigas-cainta.sti.edu.ph';
