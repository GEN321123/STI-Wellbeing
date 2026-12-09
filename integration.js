/* Shared Supabase data services and realtime subscriptions. This file adds no UI or styles. */
(() => {
  const sb = window.sbClient;
  const KEY = 'sti_notifications';
  let channel = null;
  let activeRole = 'student';
  const fmtTime = (value) => new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const event = (name, detail = {}) => window.dispatchEvent(new CustomEvent(`sti:${name}`, { detail }));
  const api = {
    async listAnnouncements(includeUnpublished = false) {
      let query = sb.from('announcements').select('*').order('created_at', { ascending: false });
      if (!includeUnpublished) query = query.eq('published', true);
      const { data, error } = await query;
      if (error) throw error; return data || [];
    },
    async publishAnnouncement(input) {
      let query = input.id
        ? sb.from('announcements').update({ title:input.title, body:input.body, published:input.published ?? true }).eq('id', input.id)
        : sb.from('announcements').insert({ title:input.title, body:input.body, published:input.published ?? true });
      const { data, error } = await query.select().single();
      if (error) throw error; return data;
    },
    async listActivities(includeAll = false) {
      let query = sb.from('wellbeing_activities').select('*').order('starts_at');
      if (!includeAll) query = query.eq('status', 'Published');
      const { data, error } = await query;
      if (error) throw error; return data || [];
    },
    async saveActivity(input) {
      const query = input.id ? sb.from('wellbeing_activities').update(input).eq('id', input.id) : sb.from('wellbeing_activities').insert(input);
      const { data, error } = await query.select().single(); if (error) throw error; return data;
    },
    async registerForActivity(activityId) {
      const { data, error } = await sb.from('activity_registrations').insert({ activity_id: activityId }).select().single();
      if (error?.code === '23505') {
        const { data: existing, error: lookupError } = await sb.from('activity_registrations').select('*').eq('activity_id', activityId).single();
        if (lookupError) throw lookupError; return existing;
      }
      if (error) throw error; return data;
    },
    async cancelActivityRegistration(registrationId) {
      const { data, error } = await sb.from('activity_registrations').update({ status:'Cancelled' }).eq('id', registrationId).select().single();
      if (error) throw error; return data;
    },
    async submitConcern(subject, message) {
      const { data, error } = await sb.from('student_concerns').insert({ subject, message }).select().single();
      if (error) throw error; return data;
    },
    async respondToConcern(concernId, message) {
      const { data: concern, error: concernError } = await sb.from('student_concerns').select('student_id').eq('id', concernId).single();
      if (concernError) throw concernError;
      const { data, error } = await sb.from('counselor_responses').insert({ concern_id: concernId, student_id: concern.student_id, message }).select().single();
      if (error) throw error; return data;
    },
    async listConcerns() {
      const { data, error } = await sb.from('student_concerns').select('id,student_id,subject,message,status,created_at,updated_at').order('created_at', { ascending:false });
      if (error) throw error; return data || [];
    },
    async listRegistrations(activityId) {
      let query = sb.from('activity_registrations').select('*').order('created_at', { ascending:false });
      if (activityId) query = query.eq('activity_id', activityId);
      const { data, error } = await query; if (error) throw error; return data || [];
    },
    async listMyResponses() {
      const { data, error } = await sb.from('counselor_responses').select('*').order('created_at', { ascending: false });
      if (error) throw error;
      const saved = JSON.parse(localStorage.getItem('sti_messages') || '[]');
      const replies = (data || []).map(r => ({ id:`response-${r.id}`, from:'Guidance Counselor', to:'Student', senderRole:'counselor', body:r.message, time:fmtTime(r.created_at), readByCounselor:true, readByStudent:false }));
      const merged = [...replies, ...saved.filter(m => !String(m.id).startsWith('response-'))];
      localStorage.setItem('sti_messages', JSON.stringify(merged)); event('messages', { messages:merged }); return data || [];
    },
    async listNotifications() {
      const { data, error } = await sb.from('notifications').select('*').order('created_at', { ascending: false }).limit(100);
      if (error) throw error;
      const mapped = (data || []).map(n => ({ id:n.id, title:n.title, body:n.body, time:fmtTime(n.created_at), read:!!n.read_at, targetRole:activeRole, kind:n.kind, relatedTable:n.related_table, relatedId:n.related_id }));
      localStorage.setItem(KEY, JSON.stringify(mapped)); event('notifications', { notifications:mapped }); return mapped;
    },
    async markNotificationRead(id) {
      const { error } = await sb.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', id);
      if (error) throw error; return this.listNotifications();
    },
    async markAllNotificationsRead() {
      const { data: sessionData } = await sb.auth.getUser();
      const { error } = await sb.from('notifications').update({ read_at: new Date().toISOString() }).eq('user_id', sessionData.user.id).is('read_at', null);
      if (error) throw error; return this.listNotifications();
    }
  };
  window.STIShared = api;
  async function start() {
    if (!sb || !window.STIAuth) return;
    const ctx = await window.STIAuth.ready;
    if (!ctx?.session?.user) return;
    activeRole = ctx.profile?.role || 'student';
    const userId = ctx.session.user.id;
    await api.listNotifications().catch(err => console.error('[Supabase] notifications:', err));
    if (ctx.profile?.role !== 'counselor') await api.listMyResponses().catch(err => console.error('[Supabase] counselor responses:', err));
    const tables = ['appointments','notifications','announcements','wellbeing_activities','activity_registrations','student_concerns','counselor_responses'];
    channel = sb.channel(`sti-portal-${userId}`);
    tables.forEach(table => {
      const studentField = { appointments:'user_id', student_concerns:'student_id', counselor_responses:'student_id', activity_registrations:'student_id' }[table];
      const filter = table === 'notifications' ? `user_id=eq.${userId}` : studentField && ctx.profile?.role !== 'counselor' ? `${studentField}=eq.${userId}` : undefined;
      channel.on('postgres_changes', { event:'*', schema:'public', table, ...(filter ? { filter } : {}) }, payload => {
        if (table === 'notifications') api.listNotifications().catch(err => console.error('[Supabase] notifications:', err));
        if (table === 'counselor_responses' && ctx.profile?.role !== 'counselor') api.listMyResponses().catch(err => console.error('[Supabase] counselor responses:', err));
        event(table, payload);
      });
    });
    channel.subscribe(status => { if (status === 'CHANNEL_ERROR') console.error('[Supabase] realtime subscription failed'); });
    window.addEventListener('beforeunload', () => { if (channel) sb.removeChannel(channel); }, { once:true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once:true }); else start();
})();

