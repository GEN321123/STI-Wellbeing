// Separate persistent sessions for student and counselor accounts in one browser.
const SUPABASE_URL='https://dpbedsqfxuzbxjufchnk.supabase.co';
const SUPABASE_PUBLISHABLE_KEY='sb_publishable_zOLFsYDdqnwWAOy5CplVPw_SsRPHSVC';
function portalStorage(role){const rememberKey='sti_'+role+'_remember';return{pick(){return localStorage.getItem(rememberKey)==='0'?sessionStorage:localStorage;},getItem(k){try{return this.pick().getItem(k)}catch(e){return null}},setItem(k,v){try{const t=this.pick();t.setItem(k,v);(t===localStorage?sessionStorage:localStorage).removeItem(k)}catch(e){}},removeItem(k){try{localStorage.removeItem(k);sessionStorage.removeItem(k)}catch(e){}}}}
if(window.supabase){
  const makeClient=role=>window.supabase.createClient(SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY,{auth:{storage:portalStorage(role),storageKey:'sti-wellbeing-'+role+'-auth',persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
  window.STIAuthClients={student:makeClient('student'),counselor:makeClient('counselor')};
  window.createSTILoginClient=()=>{let id;if(globalThis.crypto?.randomUUID)id=crypto.randomUUID();else id=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);const m=new Map();const memory={getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};return window.supabase.createClient(SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY,{auth:{storage:memory,storageKey:'sti-wellbeing-login-'+id,persistSession:false,autoRefreshToken:false,detectSessionInUrl:true}})};
  const pageRole=document.documentElement.dataset.role;window.sbClient=pageRole==='counselor'?window.STIAuthClients.counselor:pageRole==='student'?window.STIAuthClients.student:window.createSTILoginClient();
}else{window.STIAuthClients=null;window.createSTILoginClient=()=>null;window.sbClient=null;console.error('The Supabase library could not be loaded (check the internet connection).')}
window.ALLOWED_EMAIL_DOMAIN='ortigas-cainta.sti.edu.ph';
