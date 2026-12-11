// Keep the Socialboss brand theme consistent before the dashboard paints.
(() => {
  const phoneOrigin = window.SOCIALBOSS_PHONE_ORIGIN;
  if (phoneOrigin && /iPhone|iPad|Android|Mobile/i.test(navigator.userAgent) &&
      location.origin !== phoneOrigin) {
    const view = /^#(?:overview|posts|stories|calendar|assistant|feed|history|analytics|accounts)$/.test(location.hash)
      ? location.hash : '';
    location.replace(`${phoneOrigin}/${view}`);
    return;
  }
  document.documentElement.dataset.theme = 'dark';

  async function startDashboard() {
    const $ = selector => document.querySelector(selector);
    const $$ = selector => [...document.querySelectorAll(selector)];
    const icons = {
      moon: '<path d="M20 15.2A8.6 8.6 0 0 1 8.8 4a8.6 8.6 0 1 0 11.2 11.2Z"/>',
      sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
      grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
      layers: '<rect x="5" y="3" width="14" height="15" rx="2"/><path d="M9 7h6M9 11h6M3 8v11a2 2 0 0 0 2 2h11"/>',
      link: '<path d="m10 13 4-4m-6 6-2 2a4 4 0 0 1-5-5l4-4a4 4 0 0 1 6 0m2 3a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-2 2" transform="translate(1 1) scale(.91)"/>',
      folder: '<path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/><path d="M3 10h18"/>',
      plus: '<path d="M12 5v14M5 12h14"/>',
      clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
      calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 11h18m-13 4h2m4 0h2m-8 3h2"/>',
      sparkles: '<path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3Zm7 0v4m-2-2h4"/>',
      chart: '<path d="M3 3v18h18M7 16v-5m5 5V7m5 9V4"/>',
      settings: '<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2" fill="currentColor"/><circle cx="15" cy="12" r="2" fill="currentColor"/><circle cx="8" cy="18" r="2" fill="currentColor"/>',
      gear: '<path d="M9.2 3.2 9.8 1h4.4l.6 2.2 1.8 1 2.2-.6 2.2 3.8-1.6 1.6v2l1.6 1.6-2.2 3.8-2.2-.6-1.8 1-.6 2.2H9.8l-.6-2.2-1.8-1-2.2.6L3 12.6 4.6 11V9L3 7.4l2.2-3.8 2.2.6 1.8-1Z" transform="translate(0 2)"/><circle cx="12" cy="12" r="3"/>',
      search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
      shield: '<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z"/><path d="m8 12 3 3 5-6"/>',
      close: '<path d="m6 6 12 12M6 18 18 6"/>',
      trash: '<path d="M4 7h16M9 7V4h6v3m3 0-1 14H7L6 7m4 4v6m4-6v6"/>',
      image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.5"/><path d="m21 15-5-5L5 21"/>',
      layout: '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M10 18h4"/>',
      heart: '<path d="M20 5c-3-3-7 0-8 2-1-2-5-5-8-2-4 5 3 11 8 15 5-4 12-10 8-15Z"/>',
      comment: '<path d="M21 11a9 9 0 0 1-9 9H3l2-5a9 9 0 1 1 16-4Z"/>',
      share: '<path d="m15 3 6 6-6 6V11C9 11 5 14 3 19c0-10 4-12 12-12V3Z"/>',
      arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
      check: '<path d="m5 12 4 4L19 6"/>',
      edit: '<path d="m15 4 5 5M4 20l5-1L21 7a2 2 0 0 0-4-4L5 15l-1 5ZM12 20h8"/>',
      more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
      eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
      refresh: '<path d="M20 7v5h-5M4 17v-5h5M20 12a8 8 0 0 0-14-5M4 12a8 8 0 0 0 14 5"/>',
      upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 16v4h16v-4"/>',
      download: '<path d="M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4"/>',
      users: '<circle cx="9" cy="8" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 4v3"/>',
      percent: '<path d="m5 19 14-14"/><circle cx="7" cy="7" r="3"/><circle cx="17" cy="17" r="3"/>',
      cursor: '<path d="m4 3 6 18 3-7 7-3L4 3Z"/>',
      instagram: '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r=".6" fill="currentColor"/>',
      x: '<path d="m4 3 12 18h4L8 3H4Zm16 0L4 21"/>',
      outlook: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 6 9 7 9-7"/>',
    };
    const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.layers}</svg>`;
    $$('[data-icon]').forEach(element => { element.innerHTML = icon(element.dataset.icon); });
    const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
    const socialPlatformNames = { linkedin: 'LinkedIn', instagram: 'Instagram', facebook: 'Facebook', x: 'X' };
    const platformNames = { ...socialPlatformNames, outlook: 'Outlook' };
    const platformMarks = {
      linkedin: '<path d="M5.3 3a2.3 2.3 0 1 1 0 4.6 2.3 2.3 0 0 1 0-4.6ZM3.3 9h4v12h-4V9Zm6.5 0h3.8v1.6h.1a4.2 4.2 0 0 1 3.7-2c4 0 4.7 2.6 4.7 6V21h-4v-5.7c0-1.4 0-3.2-2-3.2s-2.3 1.5-2.3 3.1V21h-4V9Z"/>',
      facebook: '<path d="M14 22v-9h3l.5-3.5H14V7.3c0-1 .3-1.7 1.8-1.7h1.9V2.5c-.3 0-1.5-.1-2.8-.1-2.8 0-4.6 1.7-4.6 4.7v2.4H7V13h3.3v9H14Z"/>',
      x: '<path d="M18.9 2H22l-6.8 7.8L23.2 22h-6.3l-4.9-7.4L5.5 22H2.3l7.9-9.1L2.5 2H9l4.5 6.8L18.9 2Zm-1.1 18h1.7L8.1 4H6.3l11.5 16Z"/>',
    };
    const statusNames = { draft: 'Draft', scheduled: 'Scheduled', queued: 'Queued', publishing: 'Publishing', published: 'Published', awaiting_integration: 'Setup needed', failed: 'Failed', needs_attention: 'Check needed', missed: 'Missed schedule', cancelled: 'Cancelled' };
    const replyStatusNames = { confirmed: 'Sent', draft: 'Preview', skipped: 'Skipped', pending: 'Checking delivery', checking_language: 'Checking comment', generating: 'Writing reply', failed_before_submit: 'Not sent', needs_attention: 'Check needed' };
    const canPublish = id => state.accounts.some(account => account.id === id && account.publishing);
    const badge = platform => `<span class="platform-badge ${escape(platform)}" aria-label="${escape(platformNames[platform])}">${platformMarks[platform] ? `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${platformMarks[platform]}</svg>` : icon(platform)}</span>`;
    const statusBadge = status => `<span class="badge ${escape(status)}">${status === 'published' ? '✓ ' : ''}${escape(statusNames[status] || status)}</span>`;
    const editable = post => ['draft', 'scheduled', 'queued', 'awaiting_integration', 'failed', 'cancelled', 'missed'].includes(post.status);
    const cancellable = post => ['draft', 'scheduled', 'queued', 'awaiting_integration', 'failed', 'missed'].includes(post.status);
    const deletable = post => post.status !== 'publishing';
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    let state = { posts: [], accounts: [], token: null };
    let currentView = 'overview';
    let editing = null, draftMedia = [], requestId = null, saving = false, detailsId = null;
    let toastTimer;
    let renderedMedia = null;
    let clearingSession = false, sessionToClear = null;
    let changingNetworkMode = false;
    const listPages = { posts: 0, stories: 0, calendar: 0, recovery: 0, history: 0, feed: 0, analyticsPosts: 0, analyticsUpdates: 0 };
    const locked = $('#dashboard-locked');
    const shell = $('.app-shell');
    const isPhone = location.hostname.endsWith('.ts.net');
    const workerOrigin = window.SOCIALBOSS_WORKER_ORIGIN === 'http://127.0.0.1:4310'
      && location.origin !== window.SOCIALBOSS_WORKER_ORIGIN ? window.SOCIALBOSS_WORKER_ORIGIN : '';
    let workerConnected = !workerOrigin;
    try { sessionStorage.removeItem('socialboss-worker-access'); } catch { /* Browser storage is optional. */ }

    function workerUrl(route, media = false) {
      if (!workerOrigin || !route?.startsWith('/api/')) return route;
      const url = new URL(route, workerOrigin);
      if (media && state.mediaAccess) url.searchParams.set('mediaAccess', state.mediaAccess);
      return url.href;
    }

    function setDashboardLocked(isLocked, message) {
      locked.hidden = !isLocked;
      shell.hidden = isLocked;
      shell.inert = isLocked;
      $('#phone-pair-form').hidden = !isLocked || !isPhone;
      if (message) $('#dashboard-lock-message').textContent = message;
      if (isLocked) for (const dialog of $$('dialog[open]')) dialog.close();
    }

    $('#connect-local-worker').addEventListener('click', async () => {
      const button = $('#connect-local-worker');
      button.disabled = true;
      workerConnected = true;
      try {
        setDashboardLocked(true, 'Connecting to Socialboss on this PC…');
        await refresh();
      } finally { button.disabled = false; }
    });
    $('#phone-pair-form').addEventListener('submit', async event => {
      event.preventDefault();
      const button = $('#phone-pair-form button');
      button.disabled = true;
      $('#phone-pair-error').textContent = '';
      try {
        await api('/api/phone-pair', 'POST', { code: $('#phone-pair-code').value.trim() });
        $('#phone-pair-code').value = '';
        await refresh();
      } catch (error) { $('#phone-pair-error').textContent = error.message; }
      finally { button.disabled = false; }
    });
    $('#phone-access-code').addEventListener('click', async () => {
      const button = $('#phone-access-code');
      button.disabled = true;
      try {
        const pairing = await api('/api/phone-code', 'POST', {});
        $('#phone-access-url').href = pairing.url;
        $('#phone-access-url').textContent = pairing.url;
        $('#phone-access-secret').textContent = pairing.code.replace(/(\d{5})(\d{5})/, '$1 $2');
        $('#phone-access-details').hidden = false;
        setTimeout(() => {
          if (Date.now() >= Date.parse(pairing.expiresAt)) $('#phone-access-details').hidden = true;
        }, 5 * 60_000 + 1000);
      } catch (error) { toast(error.message, true); }
      finally { button.disabled = false; }
    });
    $('#phone-access-revoke').addEventListener('click', async () => {
      const button = $('#phone-access-revoke');
      button.disabled = true;
      try {
        await api('/api/phone-revoke', 'POST', {});
        $('#phone-access-details').hidden = true;
        $('#phone-access-secret').textContent = '';
        toast('Phone sessions disconnected. Generate a new code to reconnect.');
      } catch (error) { toast(error.message, true); }
      finally { button.disabled = false; }
    });

    function toast(message, error = false) {
      clearTimeout(toastTimer);
      $('#toast').textContent = message;
      $('#toast').classList.toggle('error', error);
      $('#toast').hidden = false;
      toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 5500);
    }
    async function workerFetch(route, options = {}) {
      const headers = { 'X-Socialboss-Token': state.token || '', ...options.headers };
      return fetch(workerUrl(route), { ...options, headers,
        ...(workerOrigin ? { credentials: 'omit', targetAddressSpace: 'loopback' } : {}),
      });
    }
    async function api(route, method = 'GET', body) {
      let response;
      try {
        response = await workerFetch(route, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      } catch {
        throw new Error('Cannot reach Socialboss. Check the connection, then refresh this page.');
      }
      if (!(response.headers.get('Content-Type') || '').toLowerCase().includes('application/json')) {
        if (response.status === 502) throw new Error('The Socialboss server could not complete this request. Check that its AI service is running, then try again.');
        throw new Error('Socialboss returned a web page instead of data. Refresh this page and sign in again if asked.');
      }
      let result;
      try { result = await response.json(); }
      catch { throw new Error('Socialboss returned an unreadable response. Refresh this page and try again.'); }
      if (!response.ok) {
        const error = new Error(result.error || 'The request could not be completed.');
        error.status = response.status;
        throw error;
      }
      return result;
    }
    document.addEventListener('click', async event => {
      const link = event.target.closest('a[download]');
      const route = link?.getAttribute('href');
      if (!workerOrigin || !route?.startsWith('/api/')) return;
      event.preventDefault();
      try {
        const response = await workerFetch(route);
        if (!response.ok) throw new Error('Could not download this file from Socialboss.');
        const data = await response.blob();
        const href = URL.createObjectURL(data);
        const download = document.createElement('a');
        download.href = href;
        download.download = /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') || '')?.[1] || 'socialboss-export';
        download.click();
        setTimeout(() => URL.revokeObjectURL(href), 30_000);
      } catch (error) { toast(error.message, true); }
    });
    function formatDate(value, time = false, timezone = zone) {
      const date = new Date(value);
      if (!value || !Number.isFinite(date.getTime())) return 'Not recorded';
      const options = { year: 'numeric', month: 'short', day: 'numeric', ...(time ? { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' } : {}), timeZone: timezone || zone };
      try { return new Intl.DateTimeFormat(undefined, options).format(date); }
      catch { return new Intl.DateTimeFormat(undefined, { ...options, timeZone: zone }).format(date); }
    }
    function activityTime(value, label, timezone = zone) {
      if (!value || !Number.isFinite(new Date(value).getTime())) return '';
      return `<time datetime="${escape(value)}">${escape(label)} ${escape(formatDate(value, true, timezone))}</time>`;
    }
    function localDate(date = new Date()) {
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    }
    function dateTimeInZone(value, timezone = zone) {
      try { new Intl.DateTimeFormat('en', { timeZone: timezone }).format(); } catch { timezone = zone; }
      const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value));
      const get = name => parts.find(part => part.type === name)?.value;
      return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
    }
    let calendarSelected = dateTimeInZone(new Date()).date;
    let calendarMonth = calendarSelected.slice(0, 7);
    function timezoneOptions(selected = zone) {
      const zones = new Set([selected, zone, 'UTC', 'Asia/Kolkata', ...(Intl.supportedValuesOf?.('timeZone') || [])]);
      return [...zones].sort().map(value => `<option value="${escape(value)}" ${value === selected ? 'selected' : ''}>${escape(value.replaceAll('_', ' '))}</option>`).join('');
    }
    $('#feed-auto-timezone').innerHTML = timezoneOptions('Asia/Kolkata');
    for (const selector of ['#calendar-kind', '#calendar-status']) $(selector).addEventListener('change', () => { listPages.calendar = 0; renderCalendar(); });
    function changeCalendarMonth(amount) {
      const [year, month] = calendarMonth.split('-').map(Number);
      calendarMonth = new Date(Date.UTC(year, month - 1 + amount, 1)).toISOString().slice(0, 7);
      calendarSelected = calendarMonth + '-01'; listPages.calendar = 0; renderCalendar();
    }
    $('#calendar-prev').addEventListener('click', () => changeCalendarMonth(-1));
    $('#calendar-next').addEventListener('click', () => changeCalendarMonth(1));
    $('#calendar-today').addEventListener('click', () => { calendarSelected = dateTimeInZone(new Date()).date; calendarMonth = calendarSelected.slice(0, 7); listPages.calendar = 0; renderCalendar(); });
    $('#calendar-grid').addEventListener('click', event => {
      const day = event.target.closest('[data-calendar-day]');
      if (!day) return;
      calendarSelected = day.dataset.calendarDay; calendarMonth = calendarSelected.slice(0, 7); listPages.calendar = 0; renderCalendar();
    });
    $('#calendar-create').addEventListener('click', () => {
      if (calendarSelected < dateTimeInZone(new Date()).date) return;
      openComposer(null, 'schedule', $('#calendar-kind').value === 'story' ? 'story' : 'post');
      if (calendarSelected > dateTimeInZone(new Date()).date) $('#schedule-date').value = calendarSelected;
      updateComposer();
    });
    function renderCalendar() {
      const [year, month] = calendarMonth.split('-').map(Number);
      const start = new Date(Date.UTC(year, month - 1, 1));
      const offset = (start.getUTCDay() + 6) % 7;
      const kind = $('#calendar-kind').value, filter = $('#calendar-status').value;
      const matching = state.posts.filter(post => (kind === 'all' || (post.placement === 'story' ? 'story' : 'post') === kind) &&
        (filter === 'all' || (filter === 'attention' ? ['failed', 'needs_attention', 'missed'].includes(post.status) : post.status === filter)));
      const groups = new Map();
      for (const post of matching) {
        const value = post.status === 'published' ? post.publishedAt || post.scheduledAt || post.createdAt : post.scheduledAt || post.createdAt;
        if (!value || !Number.isFinite(Date.parse(value))) continue;
        const day = dateTimeInZone(value).date;
        if (!groups.has(day)) groups.set(day, []);
        groups.get(day).push(post);
      }
      $('#calendar-month').textContent = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(start);
      $('#calendar-zone').textContent = `Calendar times: ${zone}. Drafts appear on their creation date.`;
      const today = dateTimeInZone(new Date()).date;
      $('#calendar-create').disabled = calendarSelected < today;
      $('#calendar-create').title = calendarSelected < today ? 'Choose today or a future date to plan content.' : '';
      const focusedDay = document.activeElement?.dataset?.calendarDay;
      const calendarMarkup = Array.from({ length: 42 }, (_, index) => {
        const date = new Date(Date.UTC(year, month - 1, index - offset + 1));
        const day = date.toISOString().slice(0, 10), items = groups.get(day) || [];
        return `<button type="button" class="calendar-day ${day.slice(0, 7) !== calendarMonth ? 'outside-month' : ''} ${day === calendarSelected ? 'selected' : ''} ${day === today ? 'is-today' : ''}" data-calendar-day="${day}" aria-pressed="${day === calendarSelected}" aria-label="${escape(formatDate(day + 'T12:00:00Z', false, 'UTC'))}: ${items.length} items"><span class="calendar-day-number">${date.getUTCDate()}</span>${items.length ? `<span class="calendar-item-count">${items.length} <span>items</span></span><span class="calendar-day-previews">${items.slice(0, 2).map(post => `<span class="calendar-event ${escape(post.status)}">${escape(platformNames[post.platform])} · ${escape(post.placement === 'story' ? 'Story' : 'Post')}</span>`).join('')}${items.length > 2 ? `<span>+${items.length - 2} more</span>` : ''}</span>` : ''}</button>`;
      }).join('');
      if ($('#calendar-grid').dataset.markup !== calendarMarkup) {
        $('#calendar-grid').innerHTML = calendarMarkup;
        $('#calendar-grid').dataset.markup = calendarMarkup;
        if (focusedDay) $(`[data-calendar-day="${focusedDay}"]`)?.focus({ preventScroll: true });
      }
      const selected = groups.get(calendarSelected) || [];
      $('#calendar-day-title').textContent = formatDate(calendarSelected + 'T12:00:00Z', false, 'UTC');
      $('#calendar-day-summary').textContent = selected.length ? `${selected.length} ${selected.length === 1 ? 'item' : 'items'} · Open an item to review or reschedule.` : calendarSelected < today ? 'No saved content on this day. Choose today or a future date to plan content.' : 'Nothing planned here. Use Plan content to add a post or story.';
      $('#calendar-day-items').innerHTML = pagedList(selected, 'calendar', 6, post => postRow({ ...post, timezone: zone }));
    }
    function renderRecovery() {
      const tasks = state.posts.filter(post => ['failed', 'needs_attention', 'missed', 'awaiting_integration'].includes(post.status)).map(post => ({
        title: (post.text || (post.placement === 'story' ? 'Media story' : 'Media post')).slice(0, 100),
        tag: statusNames[post.status], status: post.status, platform: post.platform,
        message: post.status === 'missed' ? 'The planned time passed. Choose a new time before sharing.' : post.status === 'needs_attention' ? 'Check the platform first. This content may already have been shared.' : post.status === 'awaiting_integration' ? 'Finish account setup before sharing this content.' : 'This attempt did not finish. Review the details before trying again.',
        at: post.updatedAt || post.createdAt, action: `<button class="button secondary small" type="button" data-details="${escape(post.id)}">Review ${post.placement === 'story' ? 'story' : 'post'}</button>`,
      }));
      if (state.feedSettings?.autoEnabled && state.feedSettings.autoPaused) tasks.push({ title: 'Automatic replies', tag: state.feedSettings.autoPauseReason === 'stopped' ? 'Paused' : 'Check needed', status: 'needs_attention', message: state.feedSettings.autoPauseReason === 'stopped' ? 'Your progress is saved. Resume the schedule when you are ready.' : 'Check the pending reply, then resume without losing your successful count.', at: state.feedSettings.autoLastAt, action: '<a class="button secondary small" href="#feed">Review schedule</a>' });
      for (const account of visibleAccounts().filter(account => ['expired', 'invalid'].includes(account.session))) tasks.push({ title: `${account.name} connection`, tag: 'Reconnect', status: 'needs_attention', platform: account.id, message: 'The saved login needs another sign-in before live actions can continue.', at: account.lastSaved, action: '<a class="button secondary small" href="#accounts">Open Accounts</a>' });
      if (state.analytics?.sync?.status === 'failed') tasks.push({ title: 'Analytics check', tag: 'Check needed', status: 'needs_attention', message: 'The latest check stopped. Your previous results are still saved.', at: state.analytics.sync.finishedAt, action: '<a class="button secondary small" href="#analytics">Review analytics</a>' });
      $('#recovery-panel').hidden = !tasks.length;
      $('#recovery-summary').textContent = `${tasks.length} ${tasks.length === 1 ? 'task needs' : 'tasks need'} your attention. Each one has a clear next step.`;
      $('#recovery-list').innerHTML = pagedList(tasks, 'recovery', 4, task => `<article class="recovery-task"><div class="recovery-task-heading">${task.platform ? badge(task.platform) : icon('clock')}<strong>${escape(task.title)}</strong><span class="badge ${escape(task.status)}">${escape(task.tag)}</span></div><p>${escape(task.message)}</p><div class="recovery-task-foot"><span class="activity-times">${activityTime(task.at, 'Last activity')}</span>${task.action}</div></article>`);
      document.title = tasks.length ? `(${tasks.length}) Socialboss — Your social workspace` : 'Socialboss — Your social workspace';
    }
    function empty(title, description, action = true) {
      return `<div class="empty-state">${icon('layers')}<h3>${escape(title)}</h3><p>${escape(description)}</p>${action ? '<button class="button secondary small new-post" type="button">Create your first post</button>' : ''}</div>`;
    }
    function pagedList(items, key, size, renderItem) {
      if (!items.length) return '';
      const pages = Math.ceil(items.length / size);
      const page = listPages[key] = Math.min(Math.max(listPages[key] || 0, 0), pages - 1);
      const start = page * size;
      const controls = pages < 2 ? '' : `<nav class="list-pagination" aria-label="${escape(key)} pages">
        <span>Showing ${start + 1}–${Math.min(start + size, items.length)} of ${items.length}</span>
        <div><button type="button" data-list-page="${key}" data-page-index="${page - 1}" ${page === 0 ? 'disabled' : ''} aria-label="Previous page">←</button>
        <strong>Page ${page + 1} of ${pages}</strong>
        <button type="button" data-list-page="${key}" data-page-index="${page + 1}" ${page === pages - 1 ? 'disabled' : ''} aria-label="Next page">→</button></div></nav>`;
      return items.slice(start, start + size).map(renderItem).join('') + controls;
    }
    function hasPostLink(post) {
      if (post.status !== 'published' || !post.postUrl) return false;
      try {
        const url = new URL(post.postUrl);
        if (url.protocol !== 'https:' || url.username || url.password) return false;
        return (post.platform === 'facebook' && ['facebook.com', 'www.facebook.com'].includes(url.hostname) && (/^\/(?:[^/]+\/posts\/[A-Za-z0-9]+|reel\/[0-9]+)\/?$/.test(url.pathname) || (['/permalink.php', '/story.php'].includes(url.pathname) && url.searchParams.has('story_fbid') && url.searchParams.has('id')))) ||
          (post.platform === 'x' && ['x.com', 'www.x.com'].includes(url.hostname) && /^\/[A-Za-z0-9_]+\/status\/[0-9]+$/.test(url.pathname)) ||
          (post.platform === 'linkedin' && ['linkedin.com', 'www.linkedin.com'].includes(url.hostname)) ||
          (post.platform === 'instagram' && ['instagram.com', 'www.instagram.com'].includes(url.hostname) && /^\/(?:[A-Za-z0-9_.]+\/)?(?:p|reel)\/[A-Za-z0-9_-]+\/?$/.test(url.pathname));
      } catch { return false; }
    }
    function canRecoverPostLink(post) {
      return post.status === 'published' && post.placement !== 'story' && post.platform === 'instagram' && !post.postUrl;
    }
    function mediaPreview(item, { className = '', controls = false } = {}) {
      const src = escape(workerUrl(item.src || item.url, true));
      const label = escape(item.originalName || item.file?.name || 'Post attachment');
      return item.kind === 'video'
        ? `<video class="${className}" src="${src}" aria-label="${label}" preload="metadata" playsinline ${controls ? 'controls' : 'muted'}></video>`
        : `<img class="${className}" src="${src}" alt="${label}" ${className === 'post-thumb' ? 'loading="lazy"' : ''}>`;
    }
    function postPlatform(post) {
      const label = `${badge(post.platform)}<span>${escape(platformNames[post.platform])}</span>`;
      return !state.offline && hasPostLink(post)
        ? `<a class="post-platform-link" href="${escape(post.postUrl)}" target="_blank" rel="noopener noreferrer" title="Open published post on ${escape(platformNames[post.platform])}" aria-label="Open published post on ${escape(platformNames[post.platform])} (new tab)">${label}<span aria-hidden="true">↗</span></a>`
        : label;
    }
    function postRow(post) {
      const [timeLabel, when] = post.publishedAt ? ['Published', post.publishedAt]
        : post.status === 'scheduled' && post.scheduledAt ? ['Scheduled', post.scheduledAt]
        : post.updatedAt && post.updatedAt !== post.createdAt ? ['Updated', post.updatedAt] : ['Created', post.createdAt];
      return `<article class="post-row" data-post="${escape(post.id)}">
        ${post.media.length ? mediaPreview(post.media[0], { className: 'post-thumb' }) : `<span class="post-thumb text-thumb">${icon('layers')}</span>`}
        <div class="post-summary"><p class="post-excerpt">${escape(post.text || (post.placement === 'story' ? 'Media story' : 'Video post'))}</p><div class="post-meta">${postPlatform(post)}${post.placement === 'story' ? '<span>· Story</span>' : ''}<span>·</span>${activityTime(when, timeLabel, post.timezone)}${post.media.length > 1 ? `<span>· ${post.media.length} images</span>` : ''}</div></div>
        <div class="post-actions">${statusBadge(post.status)}${hasPostLink(post) || canRecoverPostLink(post) ? `<button class="button secondary small" type="button" data-details="${escape(post.id)}">Comments</button>` : ''}<button class="icon-button delete-post-button" type="button" data-delete-post="${escape(post.id)}" aria-label="Delete saved post" title="Delete saved post" ${deletable(post) ? '' : 'disabled'}>${icon('trash')}</button><button class="icon-button" type="button" data-details="${escape(post.id)}" aria-label="View post details" title="View post details">${icon('eye')}</button></div></article>`;
    }
    function accountStatus(account) {
      if (account.id === 'x') return account.oauth?.connected ? 'Connected' : account.oauth?.username ? 'Verification needed' : 'Not connected';
      if (account.id === 'outlook') return ({ saved: 'Connected', connecting: 'Connecting…', expired: 'Reconnect needed', missing: account.configured ? 'Not connected' : 'Setup needed' })[account.session] || 'Not connected';
      if (state.worker?.type === 'login' && state.worker.platform === account.id) return 'Sign in in browser';
      return ({ saved: 'Session saved', expired: 'Sign in again', missing: 'Not connected', invalid: 'Reconnect needed', coming_soon: 'Coming next' })[account.session] || 'Not connected';
    }
    let accountGridMarkup = '';
    function visibleAccounts() {
      // Keep planned channels visible while the server reports actual capabilities.
      const reported = new Map(state.accounts.map(account => [account.id, account]));
      return Object.entries(platformNames).map(([id, name]) => ({
        id, name, publishing: false, session: 'coming_soon', lastSaved: null,
        postPreparation: reported.has(id), ...reported.get(id),
      }));
    }
    function accountCard(account) {
      if (account.id === 'x') {
        const auth = account.oauth || {};
        const disabled = state.offline || !account.oauth;
        return `<article class="account-card" data-account="x">${badge('x')}<h2>X</h2>
          <span class="badge ${auth.connected ? 'published' : 'draft'}">${accountStatus(account)}</span>
          <p>${auth.connected ? 'X has verified your account.' : auth.username ? 'Verify your account to renew access.' : 'Authorize @Idsspl_pvt on X to connect your account.'}</p>
          ${auth.username ? `<small>@${escape(auth.username)} · Last verified ${escape(formatDate(auth.verifiedAt, true))}</small>` : ''}
          <div class="account-actions">
            <button type="button" class="button primary small" data-x-oauth="${auth.username ? 'verify' : 'begin'}" ${disabled ? 'disabled' : ''}>${auth.username ? 'Verify connection' : 'Connect account'}</button>
            ${auth.username ? '<button type="button" class="button clear-session-button small" data-x-oauth="disconnect">Disconnect account</button>' : auth.configured ? '<button type="button" class="button secondary small" data-x-oauth="setup">App settings</button>' : ''}
          </div>
        </article>`;
      }
      if (account.id === 'outlook') {
        const enabled = state.features?.outlook === true;
        const connecting = account.session === 'connecting';
        return `<article class="account-card" data-account="outlook">${badge('outlook')}<h2>Outlook</h2>
          <span class="badge ${account.session === 'saved' ? 'published' : 'draft'}">${escape(accountStatus(account))}</span>
          <p>Connect with Microsoft to save your Outlook account on this computer.</p>
          <small>${escape(account.email || (account.configured ? 'Microsoft sign-in is ready.' : 'Set up your Microsoft OAuth client to connect.'))}</small>
          ${account.lastSaved ? `<small>Verified ${escape(formatDate(account.lastSaved, true))}</small>` : ''}
          <div class="account-actions">
            <button type="button" class="button primary small" data-outlook-connect ${!enabled || connecting || (state.offline && account.configured) ? 'disabled' : ''}>${!account.configured ? 'Set up Outlook' : connecting ? 'Finish Microsoft sign-in…' : account.hasSavedSession ? 'Reconnect' : 'Connect account'}</button>
            ${account.hasSavedSession ? `<button type="button" class="button secondary small" data-outlook-verify ${!enabled || connecting || state.offline ? 'disabled' : ''}>Verify connection</button><button type="button" class="button clear-session-button small" data-outlook-disconnect ${!enabled || connecting ? 'disabled' : ''}>Disconnect</button>` : ''}
            ${connecting ? '<button type="button" class="button secondary small" data-outlook-cancel>Cancel sign-in</button>' : ''}
            ${account.configured ? `<button type="button" class="button secondary small" data-outlook-setup ${!enabled || connecting ? 'disabled' : ''}>Connection setup</button>` : ''}
          </div>
          ${!enabled ? '<small>Restart Socialboss to enable Outlook.</small>' : ''}
        </article>`;
      }
      const canLogin = account.login ?? account.publishing;
      const terminalLogin = canLogin && state.features?.terminalSocialLogin === true;
      const hasSession = account.hasSavedSession ?? ['saved', 'expired', 'invalid'].includes(account.session);
      const clearSupported = state.features?.clearSession === true;
      const busy = Boolean(state.worker);
      const clearHint = !clearSupported ? 'Restart Socialboss to enable session clearing.'
        : busy ? 'Wait for the current browser task to finish.'
        : !hasSession ? 'No saved session on this device.' : 'Remove saved cookies and site storage from this device.';
      const description = canLogin
        ? account.publishing
          ? account.session === 'saved' ? (terminalLogin ? 'Login saved on the server.' : 'Login saved. Use Verify / reconnect to check access.') : 'Sign in to publish and check this channel.'
          : 'Sign in to save this channel. Publishing is coming later.'
        : account.postPreparation ? 'Create drafts for this channel.' : 'Connection is coming later.';
      const savedInfo = account.lastSaved ? `Session saved ${formatDate(account.lastSaved, true)}`
        : canLogin ? account.publishing ? 'Scheduled posts wait until you connect.' : 'Sign in once to save your session on this device.'
        : account.postPreparation ? 'Draft storage is available now.' : 'Account integration is coming next.';
      const connectLabel = !canLogin ? 'Coming next'
        : state.worker?.type === 'login' && state.worker.platform === account.id ? 'Waiting for sign-in…'
        : account.session === 'saved' ? 'Verify / reconnect' : 'Connect account';
      const linkedinLoginHint = account.id === 'linkedin' && state.worker?.type === 'login' && state.worker.platform === 'linkedin'
        ? '<p class="account-login-hint" role="status">Sign in as Satyam Singh with LinkedIn email and password in the separate Chrome window. Google sign-in may be blocked there. Socialboss will check IDSSPL company admin access and save the login automatically.</p>'
        : '';
      return `<article class="account-card" data-account="${escape(account.id)}">
        ${badge(account.id)}<h2>${escape(account.name)}</h2>
        <span class="badge ${account.session === 'saved' ? 'published' : 'draft'}">${escape(accountStatus(account))}</span>
        <p>${escape(description)}</p>
        ${account.targetPage ? `<small>${account.id === 'x' || account.id === 'instagram' ? 'Official profile' : 'Configured page'}: <a href="${escape(account.targetPage.url)}" target="_blank" rel="noopener noreferrer">${escape(account.targetPage.name)}</a></small>` : ''}
        <small>${escape(savedInfo)}</small>
        ${terminalLogin ? `<details class="server-signin"><summary>${hasSession ? 'How to verify or reconnect' : 'How to sign in'}</summary><p>In an SSH session with X11 forwarding, run this command, finish signing in, then refresh Accounts.</p><code>cd ~/socialboss &amp;&amp; ./scripts/connect-account.sh ${escape(account.id)}</code></details>` : ''}
        ${linkedinLoginHint}
        <div class="account-actions">
          ${terminalLogin ? '' : `<button type="button" class="button ${canLogin ? 'primary' : 'secondary'} small" data-connect="${escape(account.id)}" ${!canLogin || busy || state.offline ? 'disabled' : ''}>${connectLabel}</button>`}
          ${account.id === 'x' || (!terminalLogin && account.id === 'linkedin' && hasSession) ? `<button type="button" class="button secondary small" data-connect-fresh="${escape(account.id)}" ${(!terminalLogin && (busy || state.offline)) ? 'disabled' : ''}>${icon('users')} Switch account</button>` : ''}
          ${account.id === 'x' ? `<button type="button" class="button secondary small" data-import-x ${busy ? 'disabled' : ''}>Paste cookies</button>` : ''}
          ${canLogin || hasSession ? `<button type="button" class="button clear-session-button small" data-clear-session="${escape(account.id)}" title="${escape(clearHint)}" ${!hasSession || busy || !clearSupported ? 'disabled' : ''}>Clear saved session</button>` : ''}
        </div>
        ${canLogin && !clearSupported ? `<small class="session-action-hint">${escape(clearHint)}</small>` : ''}
      </article>`;
    }
    function render() {
      const accounts = visibleAccounts();
      $('#local-mode-banner').hidden = !state.offline;
      $('#network-mode-panel').hidden = typeof state.offline !== 'boolean';
      $('#network-mode-status').textContent = state.offline
        ? 'On. Work with drafts and saved data on this device.'
        : 'Off. Live account actions are available and queued posts can publish.';
      $('#network-mode-toggle').textContent = state.offline ? 'Go online' : 'Go offline';
      $('#network-mode-toggle').disabled = changingNetworkMode;
      $('#phone-access-code').hidden = !state.features?.phoneAccess || isPhone;
      $('#phone-access-revoke').hidden = !state.features?.phoneAccess || isPhone;
      $('#phone-access-status').textContent = state.features?.phoneAccess
        ? isPhone ? 'This phone is connected to your private Socialboss workspace.' : 'Use your private Tailscale link and a one-time code to connect your phone.'
        : 'Phone access is not set up on this PC yet.';
      $('#outlook-setup-links').hidden = Boolean(state.offline);
      for (const link of $$('#outlook-setup-links [data-online-href]')) {
        if (state.offline) link.removeAttribute('href');
        else link.href = link.dataset.onlineHref;
      }
      const regularPosts = state.posts.filter(post => post.placement !== 'story');
      const stories = state.posts.filter(post => post.placement === 'story');
      $('#nav-post-count').textContent = regularPosts.length;
      const attention = regularPosts.filter(post => ['failed', 'needs_attention', 'missed'].includes(post.status)).length;
      $('#overview-attention').hidden = !attention;
      $('#overview-attention-text').textContent = `${attention} ${attention === 1 ? 'post needs' : 'posts need'} attention`;
      const storyAttention = stories.filter(post => ['failed', 'needs_attention', 'missed'].includes(post.status)).length;
      $('#overview-story-attention').hidden = !storyAttention;
      $('#overview-story-attention-text').textContent = `${storyAttention} ${storyAttention === 1 ? 'story needs' : 'stories need'} attention`;
      const counts = [
        ['Published', state.posts.filter(post => post.status === 'published').length, 'Successfully shared', 'check'],
        ['Scheduled & queued', state.posts.filter(post => ['scheduled', 'queued', 'publishing'].includes(post.status)).length, 'Waiting to publish', 'clock'],
        ['Drafts', state.posts.filter(post => post.status === 'draft').length, 'Saved for later', 'edit'],
      ];
      $('#stats').innerHTML = counts.map(([label, count, caption, glyph]) => `<div class="stat-card"><div class="stat-icon">${icon(glyph)}</div><div class="stat-main"><p class="stat-label">${label}</p><p class="stat-number">${String(count).padStart(2, '0')}</p><p class="stat-caption">${caption}</p></div><span class="stat-arrow">↗</span></div>`).join('');
      const upcoming = state.posts.filter(post => ['scheduled', 'queued', 'publishing'].includes(post.status))
        .sort((a, b) => Date.parse(a.scheduledAt || a.createdAt) - Date.parse(b.scheduledAt || b.createdAt)).slice(0, 3);
      $('#upcoming-posts').innerHTML = upcoming.length ? upcoming.map(post => `<button type="button" class="upcoming-row" data-details="${escape(post.id)}">${badge(post.platform)}<span><strong>${escape((post.text || 'Media story').slice(0, 65))}</strong><small>${escape(post.status === 'scheduled' ? 'Scheduled' : statusNames[post.status])} · ${escape(formatDate(post.scheduledAt || post.updatedAt || post.createdAt, true, post.timezone))}</small></span>${icon('eye')}</button>`).join('') : '<p class="compact-empty">No posts scheduled yet. Pick a date when you create your next post.</p>';
      const feedSchedule = state.feedSettings || {}, metricSchedule = state.analytics?.autoSync || {};
      const nextCheck = (enabled, paused, next) => !enabled ? 'Off' : paused ? 'Paused — check details' : next ? `Next: ${formatDate(next, true)}` : 'Waiting for the next check';
      $('#automation-summary').innerHTML = `<a href="#feed" class="automation-row"><span>Feed replies</span><strong>${escape(nextCheck(feedSchedule.autoEnabled, state.offline || feedSchedule.autoPaused, feedSchedule.autoNextAt))}</strong></a><a href="#analytics" class="automation-row"><span>Analytics</span><strong>${escape(nextCheck(metricSchedule.enabled, state.offline, metricSchedule.nextAt))}</strong></a>`;
      $('#recent-posts').innerHTML = regularPosts.length ? regularPosts.slice(0, 4).map(postRow).join('') : empty('Your next chapter starts here.', 'Write a thought, add an image, and give it a place in your calendar.');
      $('#channel-summary').innerHTML = accounts.map(account => `<div class="channel-row">${badge(account.id)}<div><p class="channel-name">${escape(account.name)}</p><p class="channel-subtitle">${account.id === 'outlook' ? 'Email' : account.publishing ? 'Posts and updates' : account.login ? 'Connect to use' : 'Coming later'}</p></div><span class="channel-status ${account.session === 'saved' ? 'ready' : ''}">${escape(accountStatus(account))}</span></div>`).join('');
      renderPosts();
      renderCalendar();
      renderRecovery();
      renderAssistantContext();
      if (currentView === 'assistant') void loadAssistant();
      $('#story-list').innerHTML = stories.length ? pagedList(stories, 'stories', 8, postRow) : empty('No stories yet.', 'Create a Story for Facebook or Instagram.', false);
      const accountGrid = $('#accounts-grid');
      const accountMarkup = accounts.map(accountCard).join('');
      if (accountMarkup !== accountGridMarkup) {
        const expanded = [...accountGrid.querySelectorAll('details[open]')].map(el => el.closest('article').dataset.account);
        accountGrid.innerHTML = accountMarkup;
        for (const id of expanded) accountGrid.querySelector(`[data-account="${CSS.escape(id)}"] details`)?.setAttribute('open', '');
        accountGridMarkup = accountMarkup;
      }
      renderBackupControls();
      $('#account-result').hidden = !state.accountResult;
      if (state.accountResult) {
        $('#account-result').innerHTML = `<span>${escape(state.accountResult.message)}</span><div class="activity-times">${activityTime(state.accountResult.at, 'Updated')}</div>`;
        $('#account-result').classList.toggle('danger', !state.accountResult.ok);
      }
      $('#storage-root').textContent = state.storageRoot || '';
      renderFeed();
      renderCommentHistory();
      renderAnalytics();
    }
    function renderPosts() {
      const search = $('#post-search').value.toLowerCase();
      const platform = $('#platform-filter').value, status = $('#status-filter').value;
      const posts = state.posts.filter(post => post.placement !== 'story' && (!search || post.text.toLowerCase().includes(search)) && (platform === 'all' || post.platform === platform) && (status === 'all' || (status === 'attention' ? ['failed', 'needs_attention', 'missed'].includes(post.status) : post.status === status)));
      $('#all-posts').innerHTML = posts.length ? pagedList(posts, 'posts', 8, postRow) : state.posts.some(post => post.placement !== 'story') ? empty('Nothing here just yet.', 'Try another search or change your filters.', false) : empty('No posts yet.', 'Create a draft or schedule your first post. Stories are in Meta stories.');
      $('#library-count').textContent = `${posts.length} ${posts.length === 1 ? 'post' : 'posts'} · Each platform has a separate record`;
    }
    let refreshRevision = 0;
    async function refresh() {
      if (!workerConnected) return false;
      const revision = ++refreshRevision;
      try {
        const previous = state.posts.find(post => post.id === detailsId);
        const wasOffline = state.offline;
        const nextState = await api('/api/state');
        if (revision !== refreshRevision) return true;
        state = nextState;
        setDashboardLocked(false);
        $('#connect-local-worker').hidden = true;
        $('#offline-banner').hidden = true;
        $('#connection-dot').classList.remove('offline');
        $('#connection-label').textContent = state.offline ? 'Offline mode on' : state.worker?.type === 'publishing' ? 'Publishing a post' : state.scheduler === 'running' ? 'Local server running' : 'Test workspace';
        render();
        if (state.offline !== wasOffline && $('#composer-dialog').open && !saving) updateComposer();
        void maybeCheckMorningHistory();
        const current = state.posts.find(post => post.id === detailsId);
        if ($('#details-dialog').open && current && (current.updatedAt !== previous?.updatedAt ||
            $('#details-dialog').dataset.offline !== String(Boolean(state.offline)))) showDetails(detailsId);
        return true;
      } catch (error) {
        if (revision !== refreshRevision) return false;
        if (error.status === 401) {
          state = { posts: [], accounts: [], token: null };
          const storage = $('#storage-root');
          storage.textContent = '';
          for (const selector of ['#recent-posts', '#all-posts', '#accounts-grid', '#feed-results',
            '#comment-history-list', '#analytics-stats', '#analytics-recent-updates', '#details-content',
            '#channel-summary', '#account-result']) $(selector).replaceChildren();
          setDashboardLocked(true, error.message);
          if (workerOrigin) $('#connect-local-worker').hidden = false;
          return false;
        }
        if (workerOrigin && locked.hidden === false) {
          $('#dashboard-lock-message').textContent = 'Start Socialboss on this PC and allow this site to connect to local devices, then try again.';
          $('#connect-local-worker').hidden = false;
        }
        if (locked.hidden) setDashboardLocked(false);
        $('#offline-banner').hidden = false;
        $('#connection-dot').classList.add('offline');
        $('#connection-label').textContent = 'Server disconnected';
        return false;
      }
    }
    $('#network-mode-toggle').addEventListener('click', async () => {
      if (changingNetworkMode) return;
      if (state.offline && !window.confirm('Go online? Live account actions will be enabled, and queued or overdue posts may publish.')) return;
      changingNetworkMode = true;
      $('#network-mode-toggle').disabled = true;
      try {
        await api('/api/network-mode', 'POST', { offline: !state.offline });
        await refresh();
      } catch (error) { toast(error.message, true); }
      finally { changingNetworkMode = false; $('#network-mode-toggle').disabled = false; }
    });
    let contentBackupBusy = '', contentBackupArchive = null, contentBackupPreview = null;
    function contentBackupRequirements() {
      const requirements = [];
      if (state.offline !== true) requirements.push('Turn on Offline mode in Accounts.');
      if (state.feedSettings?.autoEnabled) requirements.push('Turn off Automatic replies in Feed replies and save.');
      if (state.analytics?.autoSync?.enabled) requirements.push('Turn off automatic collection in Analytics and save.');
      if (state.worker || state.feedReplies?.status === 'running' || state.analytics?.sync?.status === 'running' ||
          state.commentHistory?.check?.status === 'running' || state.accounts?.some(account => account.session === 'connecting')) {
        requirements.push('Wait for the current task to finish.');
      }
      return requirements;
    }
    function renderBackupControls() {
      const supported = state.features?.backup === true;
      $('#download-content-backup').disabled = !supported || Boolean(contentBackupBusy);
      $('#choose-content-backup').disabled = !supported || Boolean(contentBackupBusy);
      $('#content-backup-file').disabled = !supported || Boolean(contentBackupBusy);
      $('#download-content-backup').innerHTML = `${icon('download')}${contentBackupBusy === 'export' ? 'Preparing backup…' : 'Download backup'}`;
      $('#choose-content-backup').innerHTML = `${icon('upload')}${contentBackupBusy === 'preview' ? 'Checking backup…' : 'Preview restore'}`;
      $('#content-backup-panel').setAttribute('aria-busy', String(Boolean(contentBackupBusy)));
      if (!supported) $('#content-backup-status').textContent = 'Restart Socialboss to enable workspace backups.';
      const requirements = contentBackupRequirements();
      $('#backup-requirements').textContent = requirements.length
        ? `Before restoring: ${requirements.join(' ')}`
        : 'Ready to restore. Offline mode is on and automatic actions are off.';
      $('#confirm-content-restore').disabled = !supported || Boolean(contentBackupBusy) || !contentBackupPreview?.canRestore || requirements.length > 0;
      $('#confirm-content-restore').textContent = contentBackupBusy === 'restore' ? 'Restoring…' : 'Restore backup';
      $$('[data-dismiss-backup]').forEach(button => { button.disabled = contentBackupBusy === 'restore'; });
      $('#backup-dialog').setAttribute('aria-busy', String(contentBackupBusy === 'restore'));
    }
    $('#download-content-backup').addEventListener('click', async () => {
      if (contentBackupBusy || $('#download-content-backup').disabled) return;
      contentBackupBusy = 'export'; renderBackupControls();
      $('#content-backup-status').textContent = 'Preparing your backup…';
      try {
        const archive = await api('/api/backup/export');
        const href = URL.createObjectURL(new Blob([JSON.stringify(archive)], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = href;
        link.download = `socialboss-backup-${localDate()}.json`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(href), 30_000);
        $('#content-backup-status').textContent = 'Backup download started. Store it somewhere safe.';
      } catch (error) { $('#content-backup-status').textContent = error.message; }
      finally { contentBackupBusy = ''; renderBackupControls(); }
    });
    $('#choose-content-backup').addEventListener('click', () => {
      if (!contentBackupBusy) $('#content-backup-file').click();
    });
    $('#content-backup-file').addEventListener('change', async () => {
      const file = $('#content-backup-file').files?.[0];
      if (!file || contentBackupBusy) return;
      contentBackupBusy = 'preview'; contentBackupArchive = null; contentBackupPreview = null;
      $('#content-backup-status').textContent = 'Checking the selected backup…'; renderBackupControls();
      try {
        if (file.size > 50 * 1024 ** 2) throw new Error('Choose a backup that is 50 MB or smaller.');
        let archive;
        try { archive = JSON.parse(await file.text()); }
        catch { throw new Error('Choose a valid Socialboss JSON backup.'); }
        const preview = await api('/api/backup/preview', 'POST', { backup: archive });
        contentBackupArchive = archive; contentBackupPreview = preview;
        const size = preview.totalBytes >= 1024 ** 2 ? `${(preview.totalBytes / 1024 ** 2).toFixed(1)} MB` : `${Math.ceil(preview.totalBytes / 1024)} KB`;
        $('#backup-preview-summary').innerHTML = `<dt>Created</dt><dd>${escape(formatDate(preview.createdAt, true))}</dd><dt>Content</dt><dd>${escape(preview.postCount)} ${preview.postCount === 1 ? 'post' : 'posts'} · ${escape(preview.fileCount)} ${preview.fileCount === 1 ? 'file' : 'files'} · ${escape(size)}</dd>`;
        $('#backup-conflicts').hidden = !preview.conflictCount;
        $('#backup-conflicts').innerHTML = preview.conflictCount
          ? `<strong>${escape(preview.conflictCount)} existing files or records conflict with this backup.</strong><p>Restore is blocked to protect your current workspace.</p><ul>${(preview.conflicts || []).map(name => `<li>${escape(name)}</li>`).join('')}</ul>` : '';
        $('#backup-restore-error').hidden = true;
        $('#backup-restore-error').textContent = '';
        $('#content-backup-status').textContent = preview.fileCount ? 'Backup checked. Review the details before restoring.' : 'This backup has no content to restore.';
        openDialog($('#backup-dialog'));
      } catch (error) { $('#content-backup-status').textContent = error.message; }
      finally { contentBackupBusy = ''; $('#content-backup-file').value = ''; renderBackupControls(); }
    });
    $$('[data-dismiss-backup]').forEach(button => button.addEventListener('click', () => {
      if (contentBackupBusy !== 'restore') closeDialog($('#backup-dialog'));
    }));
    $('#backup-dialog').addEventListener('cancel', event => { if (contentBackupBusy === 'restore') event.preventDefault(); });
    $('#backup-dialog').addEventListener('close', () => {
      contentBackupArchive = null; contentBackupPreview = null; renderBackupControls();
    });
    $('#confirm-content-restore').addEventListener('click', async () => {
      if ($('#confirm-content-restore').disabled || !contentBackupArchive || contentBackupRequirements().length) return;
      contentBackupBusy = 'restore'; $('#backup-restore-error').hidden = true; renderBackupControls();
      try {
        const result = await api('/api/backup/restore', 'POST', { backup: contentBackupArchive, confirm: true });
        closeDialog($('#backup-dialog'));
        $('#content-backup-status').textContent = `${result.restored} files restored. ${result.message}`;
        toast('Backup restored. Automatic actions remain off.');
        await refresh();
      } catch (error) {
        $('#backup-restore-error').textContent = error.message;
        $('#backup-restore-error').hidden = false;
      } finally { contentBackupBusy = ''; renderBackupControls(); }
    });
    function navigate() {
      const previousView = currentView;
      currentView = ['overview', 'posts', 'stories', 'calendar', 'assistant', 'accounts', 'feed', 'history', 'analytics'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'overview';
      $$('.view').forEach(element => { element.hidden = element.id !== `view-${currentView}`; });
      $$('nav a').forEach(element => { element.classList.toggle('active', element.dataset.view === currentView); element.setAttribute('aria-current', element.dataset.view === currentView ? 'page' : 'false'); });
      $('#breadcrumb-view').textContent = currentView === 'feed' ? 'Feed replies' : currentView === 'history' ? 'Comment history' : currentView[0].toUpperCase() + currentView.slice(1);
      if (previousView !== currentView) window.scrollTo({ top: 0, behavior: 'instant' });
      if (currentView === 'analytics') { if (analyticsError) analyticsKey = null; renderAnalytics(); }
      if (currentView === 'assistant') { renderAssistantContext(); void loadAssistant(); }
    }
    $('.sidebar nav').addEventListener('focusin', event => {
      if (innerWidth <= 520) event.target.closest('a')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    let assistantLoaded = false, assistantLoading = false, assistantBusy = false, assistantBrandDirty = false;
    let assistantBrandRevision = 0;
    let assistantMessages = [];
    let assistantPrompts = [], assistantWorkspace = null, savingAssistantPrompt = false, assistantPromptRevision = 0;
    let assistantProvider = { provider: 'auto', effectiveProvider: 'local', configured: false, cloudConsent: false }, assistantProviderLoaded = false;
    let assistantProviderLoading = false, assistantProviderBusy = false, assistantProviderDirty = false, assistantProviderRevision = 0;
    const brandFields = { name: '#assistant-brand-name', about: '#assistant-brand-about', tone: '#assistant-brand-tone', rules: '#assistant-brand-rules' };
    Object.values(brandFields).forEach(selector => $(selector).addEventListener('input', () => { assistantBrandDirty = true; assistantBrandRevision++; $('#assistant-brand-status').textContent = 'Unsaved brand instructions.'; }));
    function renderAssistantContext() {
      const selected = $('#assistant-context-post').value;
      const posts = state.posts.filter(post => editable(post) || (post.status === 'published' && post.placement !== 'story'));
      const markup = '<option value="">General workspace</option>' + posts.map(post => `<option value="${escape(post.id)}">${escape(platformNames[post.platform])} · ${escape(statusNames[post.status])} · ${escape((post.text || 'Media post').slice(0, 80))}</option>`).join('');
      if ($('#assistant-context-post').dataset.markup !== markup) {
        $('#assistant-context-post').innerHTML = markup;
        $('#assistant-context-post').dataset.markup = markup;
        if (posts.some(post => post.id === selected)) $('#assistant-context-post').value = selected;
      }
      $('#assistant-send').disabled = assistantBusy || !state.features?.assistant;
      renderAssistantProvider();
      $('.assistant-welcome')?.classList.toggle('thinking', assistantBusy);
    }
    function renderAssistantProvider() {
      const busy = assistantProviderBusy || assistantBusy;
      $('#assistant-cloud-consent').required = Boolean($('#assistant-api-key').value.trim());
      $('#assistant-provider-label').textContent = `Automatic · ${!state.offline && (assistantProvider.effectiveProvider || assistantProvider.provider) === 'gemini' ? 'Gemini' : 'Local'}`;
      $('#assistant-api-key').placeholder = assistantProvider.configured ? 'Key saved · paste only to replace it' : 'Paste your key here';
      $('#assistant-provider-save').disabled = busy || !state.features?.assistant;
      $('#assistant-provider-test').disabled = busy || assistantProviderDirty || !assistantProviderLoaded;
      $('#assistant-provider-remove').hidden = !assistantProvider.configured;
      $('#assistant-provider-remove').disabled = busy;
      $('#close-assistant-provider').disabled = assistantProviderBusy;
      $('#assistant-send').disabled = assistantBusy || assistantProviderBusy || !state.features?.assistant;
    }
    async function loadAssistantProvider() {
      if (assistantProviderLoading || assistantProviderLoaded || !state.features?.assistant) return;
      assistantProviderLoading = true;
      const revision = assistantProviderRevision;
      try {
        const result = await api('/api/assistant/provider');
        if (revision !== assistantProviderRevision) return;
        assistantProvider = result; assistantProviderLoaded = true;
        if (!assistantProviderDirty) {
          $('#assistant-cloud-consent').checked = Boolean(result.cloudConsent);
        }
        $('#assistant-provider-status').textContent = result.warning || (result.configured ? 'Automatic switching is ready. Socialboss uses local AI whenever Gemini is unavailable.' : 'Local AI is ready. Add a free-tier Gemini key for automatic cloud assistance.');
      } catch (error) { $('#assistant-provider-status').textContent = error.message; }
      finally { assistantProviderLoading = false; renderAssistantProvider(); }
    }
    ['#assistant-provider', '#assistant-api-key', '#assistant-cloud-consent'].forEach(selector => $(selector).addEventListener('input', () => {
      assistantProviderDirty = true; assistantProviderRevision++;
      $('#assistant-provider-status').textContent = 'Unsaved connection changes.';
      renderAssistantProvider();
    }));
    $('#open-assistant-provider').addEventListener('click', () => {
      openDialog($('#assistant-provider-settings'));
      void loadAssistantProvider();
    });
    $('#close-assistant-provider').addEventListener('click', () => {
      if (!assistantProviderBusy) closeDialog($('#assistant-provider-settings'));
    });
    $('#assistant-provider-settings').addEventListener('cancel', event => { if (assistantProviderBusy) event.preventDefault(); });
    $('#assistant-provider-form').addEventListener('submit', async event => {
      event.preventDefault();
      if (assistantProviderBusy || assistantBusy) return;
      const apiKey = $('#assistant-api-key').value.trim();
      const revision = ++assistantProviderRevision;
      assistantProviderBusy = true; renderAssistantProvider();
      try {
        const result = await api('/api/assistant/provider', 'PUT', { provider: 'auto', cloudConsent: $('#assistant-cloud-consent').checked, ...(apiKey ? { apiKey } : {}) });
        assistantProvider = result; assistantProviderLoaded = true;
        if ($('#assistant-api-key').value.trim() === apiKey) $('#assistant-api-key').value = '';
        assistantProviderDirty = revision !== assistantProviderRevision;
        $('#assistant-provider-status').textContent = assistantProviderDirty ? 'Previous settings saved. Save again to include your newest changes.' : result.configured && result.cloudConsent ? 'Saved. Socialboss will switch automatically between Gemini and local AI.' : 'Automatic mode is ready using local AI.';
        if (!assistantProviderDirty) $('#assistant-cloud-consent').checked = Boolean(result.cloudConsent);
        $('#assistant-chat-status').textContent = 'Review before sharing.';
      } catch (error) { $('#assistant-provider-status').textContent = error.message; }
      finally { assistantProviderBusy = false; renderAssistantProvider(); }
    });
    $('#assistant-provider-test').addEventListener('click', async () => {
      if ($('#assistant-provider-test').disabled) return;
      assistantProviderBusy = true; renderAssistantProvider();
      $('#assistant-provider-status').textContent = 'Testing with a short message…';
      try {
        const result = await api('/api/assistant/provider/test', 'POST', {});
        if (['local', 'gemini'].includes(result.provider)) assistantProvider.effectiveProvider = result.provider;
        $('#assistant-provider-status').textContent = `${result.provider === 'gemini' ? 'Gemini' : 'Local AI'} is ready. Checked ${formatDate(result.checkedAt, true)}.`;
      } catch (error) { $('#assistant-provider-status').textContent = error.message; }
      finally { assistantProviderBusy = false; renderAssistantProvider(); }
    });
    $('#assistant-provider-remove').addEventListener('click', async () => {
      if (assistantProviderBusy || assistantBusy) return;
      assistantProviderBusy = true; const revision = ++assistantProviderRevision; renderAssistantProvider();
      try {
        assistantProvider = await api('/api/assistant/provider/key', 'DELETE'); assistantProviderLoaded = true;
        if (revision === assistantProviderRevision) {
          $('#assistant-api-key').value = ''; $('#assistant-cloud-consent').checked = false; assistantProviderDirty = false;
        }
        $('#assistant-provider-status').textContent = 'Saved key removed. Local AI is active.';
        $('#assistant-chat-status').textContent = 'Review before sharing.';
      } catch (error) { $('#assistant-provider-status').textContent = error.message; }
      finally { assistantProviderBusy = false; renderAssistantProvider(); }
    });
    function renderAssistantPrompts() {
      $('#assistant-prompt-count').textContent = assistantPrompts.length;
      $('#assistant-saved-prompts').innerHTML = assistantPrompts.length ? assistantPrompts.map(prompt => `<div class="assistant-saved-prompt"><button type="button" data-use-assistant-prompt="${escape(prompt.id)}"><strong>${escape(prompt.title)}</strong><span>${escape(prompt.prompt.slice(0, 130))}</span></button><button type="button" class="icon-button" data-delete-assistant-prompt="${escape(prompt.id)}" aria-label="Delete saved prompt: ${escape(prompt.title)}" title="Delete saved prompt">${icon('trash')}</button></div>`).join('') : '<p class="field-hint">Save a prompt you use often. It will be ready here next time.</p>';
    }
    async function loadAssistant() {
      void loadAssistantProvider();
      if (assistantLoaded || assistantLoading || !state.features?.assistant) return;
      assistantLoading = true;
      const requestedRevision = assistantBrandRevision;
      const requestedPromptRevision = assistantPromptRevision;
      try {
        const data = await api('/api/assistant');
        if (!assistantBrandDirty && requestedRevision === assistantBrandRevision) Object.entries(brandFields).forEach(([key, selector]) => { $(selector).value = data.brand?.[key] || ''; });
        if (data.warning) $('#assistant-brand-status').textContent = data.warning;
        assistantWorkspace = data.workspace || null;
        if (requestedPromptRevision === assistantPromptRevision) { assistantPrompts = data.prompts || []; renderAssistantPrompts(); }
        renderAssistantContext();
        if (requestedRevision === assistantBrandRevision) $('#assistant-brand-source').textContent = data.workspace?.brandSource === 'saved_brand' ? 'Your saved IDSSPL instructions guide every draft.' : 'Uses your linked profiles and saved Socialboss information. Add anything else you want it to remember.';
        if (data.workspace?.suggestions?.length) $('.assistant-suggestions').innerHTML = data.workspace.suggestions.slice(0, 4).map(item => `<button type="button" data-assistant-prompt="${escape(item.prompt)}">${escape(item.title)}</button>`).join('');
        if (!assistantBusy) $('#assistant-chat-status').textContent = 'Review before sharing.';
        assistantLoaded = true;
      } catch (error) { $('#assistant-chat-status').textContent = error.message; }
      finally { assistantLoading = false; }
    }
    function renderAssistantMessages() {
      $('#assistant-messages').innerHTML = assistantMessages.map((item, index) => {
        const proposal = item.proposal;
        return `<article class="assistant-message ${item.role}"><div class="assistant-message-meta"><strong>${item.role === 'user' ? 'You' : 'Socialboss AI'}</strong>${activityTime(item.createdAt, '')}${item.role !== 'user' && item.provider ? `<span class="assistant-answer-source" title="${escape(item.model || 'Saved workspace data')}">${item.provider === 'gemini' ? 'Gemini' : item.provider === 'local' ? 'Local AI' : 'Your workspace'}</span>` : ''}</div><p>${escape(item.message)}</p>${proposal ? `<div class="assistant-proposal"><div class="assistant-proposal-tags"><span class="badge draft">${proposal.kind === 'reply' ? 'Reply draft' : proposal.delivery === 'schedule' ? 'Schedule proposal' : 'Content draft'}</span>${(proposal.platforms || [proposal.platform]).map(platform => badge(platform) + `<span>${escape(platformNames[platform])}</span>`).join('')}</div>${proposal.kind === 'reply' ? `<p class="field-hint">Reply to ${escape(proposal.target?.author || 'the selected comment')}: ${escape(proposal.target?.text)}</p>` : `<p class="field-hint">${proposal.placement === 'story' ? 'Meta story · Add your photo or video in the editor.' : 'Post'}${proposal.scheduledLocal ? ` · ${escape(proposal.scheduledLocal.replace('T', ' '))} · ${escape(proposal.timezone)}` : ''}</p>`}<p class="assistant-proposal-caption">${escape(proposal.caption || proposal.text)}</p><div class="assistant-proposal-actions"><button type="button" class="button primary small" data-assistant-review="${index}">${icon('eye')}Review ${proposal.kind === 'reply' ? 'reply' : 'in editor'}</button><span class="field-hint">Nothing has been sent.</span></div></div>` : ''}</article>`;
      }).join('');
      $('#assistant-messages').scrollTop = $('#assistant-messages').scrollHeight;
    }
    $('#assistant-brand-form').addEventListener('submit', async event => {
      event.preventDefault();
      const button = $('#assistant-save-brand'); if (button.disabled) return;
      button.disabled = true;
      const savedRevision = ++assistantBrandRevision;
      try {
        await api('/api/assistant/brand', 'PUT', Object.fromEntries(Object.entries(brandFields).map(([key, selector]) => [key, $(selector).value.trim()])));
        assistantBrandDirty = savedRevision !== assistantBrandRevision; assistantLoaded = true;
        $('#assistant-brand-source').textContent = 'Your saved IDSSPL instructions guide every draft.';
        $('#assistant-brand-status').textContent = assistantBrandDirty ? 'Previous version saved. Save again to include your newest edits.' : 'Saved. These instructions will guide your next request.';
      } catch (error) { $('#assistant-brand-status').textContent = error.message; }
      finally { button.disabled = false; }
    });
    $('.assistant-suggestions').addEventListener('click', event => {
      const button = event.target.closest('[data-assistant-prompt]'); if (!button) return;
      $('#assistant-message').value = button.dataset.assistantPrompt; $('#assistant-message').focus();
    });
    $('#assistant-chat-form').addEventListener('submit', async event => {
      event.preventDefault();
      const message = $('#assistant-message').value.trim();
      if (assistantBusy || assistantProviderBusy || $('#assistant-send').disabled || !message || !state.features?.assistant) return;
      const history = assistantMessages.slice(-6).map(item => ({ role: item.role === 'user' ? 'user' : 'assistant', content: (item.message + (item.proposal ? '\nDraft proposal: ' + JSON.stringify(item.proposal) : '')).slice(0, 2000) }));
      assistantBusy = true; renderAssistantContext();
      assistantMessages = [...assistantMessages.slice(-18), { role: 'user', message, createdAt: new Date().toISOString() }]; renderAssistantMessages();
      $('#assistant-chat-status').textContent = 'Socialboss is choosing the available AI and thinking…';
      try {
        const result = await api('/api/assistant/chat', 'POST', { message, postId: $('#assistant-context-post').value || undefined, history });
        assistantMessages.push({ ...result, role: 'bot' }); renderAssistantMessages();
        if (['local', 'gemini'].includes(result.provider)) { assistantProvider.effectiveProvider = result.provider; renderAssistantProvider(); }
        if ($('#assistant-message').value.trim() === message) $('#assistant-message').value = '';
        $('#assistant-chat-status').textContent = 'Ready. Review any proposal before sharing.';
      } catch (error) { $('#assistant-chat-status').textContent = error.message; }
      finally { assistantBusy = false; renderAssistantContext(); }
    });
    $('#assistant-save-prompt').addEventListener('click', () => {
      if (savingAssistantPrompt) return;
      const message = $('#assistant-message').value.trim() || assistantMessages.filter(item => item.role === 'user').at(-1)?.message;
      if (!message) return toast('Write a prompt first, then save it here.', true);
      if (assistantPrompts.length >= 12) return toast('You have 12 saved prompts. Remove one before adding another.', true);
      $('#assistant-prompt-name').value = message.slice(0, 60);
      $('#assistant-prompt-text').value = message.slice(0, 2000);
      $('#assistant-prompt-error').textContent = '';
      openDialog($('#assistant-prompt-dialog'));
    });
    $('#close-assistant-prompt').addEventListener('click', () => { if (!savingAssistantPrompt) closeDialog($('#assistant-prompt-dialog')); });
    $('#assistant-prompt-dialog').addEventListener('cancel', event => { if (savingAssistantPrompt) event.preventDefault(); });
    $('#assistant-prompt-form').addEventListener('submit', async event => {
      event.preventDefault(); if (savingAssistantPrompt) return;
      savingAssistantPrompt = true; assistantPromptRevision++; $('#confirm-assistant-prompt').disabled = true; $('#close-assistant-prompt').disabled = true;
      try {
        const result = await api('/api/assistant/prompts', 'POST', { title: $('#assistant-prompt-name').value.trim(), prompt: $('#assistant-prompt-text').value.trim() });
        assistantPrompts = result.prompts || []; renderAssistantPrompts();
        closeDialog($('#assistant-prompt-dialog')); toast('Prompt saved. Find it in Saved prompts.');
      } catch (error) { $('#assistant-prompt-error').textContent = error.message; }
      finally { savingAssistantPrompt = false; $('#confirm-assistant-prompt').disabled = false; $('#close-assistant-prompt').disabled = false; }
    });
    $('#assistant-saved-prompts').addEventListener('click', async event => {
      const use = event.target.closest('[data-use-assistant-prompt]');
      if (use) {
        const prompt = assistantPrompts.find(item => item.id === use.dataset.useAssistantPrompt);
        if (prompt) { $('#assistant-message').value = prompt.prompt; $('#assistant-message').focus(); }
        return;
      }
      const remove = event.target.closest('[data-delete-assistant-prompt]'); if (!remove || remove.disabled || savingAssistantPrompt) return;
      savingAssistantPrompt = true; assistantPromptRevision++; remove.disabled = true;
      try {
        const result = await api(`/api/assistant/prompts/${encodeURIComponent(remove.dataset.deleteAssistantPrompt)}`, 'DELETE');
        assistantPrompts = result.prompts || []; renderAssistantPrompts();
      } catch (error) { remove.disabled = false; toast(error.message, true); }
      finally { savingAssistantPrompt = false; }
    });
    $('#assistant-messages').addEventListener('click', async event => {
      const button = event.target.closest('[data-assistant-review]'); if (!button || button.disabled) return;
      const proposal = assistantMessages[Number(button.dataset.assistantReview)]?.proposal;
      if (!proposal) return;
      if (proposal.kind === 'compose') {
        const existing = proposal.postId ? state.posts.find(post => post.id === proposal.postId && editable(post)) : null;
        if (proposal.postId && !existing) return toast('This item can no longer be edited. Ask for a new draft.', true);
        openComposer(existing, proposal.delivery, proposal.placement);
        $('#post-text').value = proposal.caption || '';
        $$('input[name="platform"]').forEach(input => { input.checked = proposal.platforms.includes(input.value); });
        if (proposal.scheduledLocal && proposal.timezone) {
          $('#schedule-timezone').innerHTML = timezoneOptions(proposal.timezone);
          [$('#schedule-date').value, $('#schedule-time').value] = proposal.scheduledLocal.split('T');
        }
        updateComposer();
      } else if (proposal.kind === 'reply') {
        if (state.offline) return toast('Your draft is here in this chat. Go online in Accounts before reviewing and sending the reply.', true);
        const post = state.posts.find(item => item.id === proposal.postId && item.status === 'published');
        if (!post || !hasPostLink(post)) return toast('This post is no longer available for replies. Open its details to check.', true);
        button.disabled = true;
        try {
          showDetails(post.id); await loadEngagement(post.id);
          if (detailsId !== post.id || !$('#details-dialog').open) return;
          const target = engagementSnapshot?.comments?.find(comment => comment.id === proposal.commentId && comment.actionable);
          if (!target) return toast('Sync comments on this post before drafting a new reply.', true);
          replyTarget = target.id;
          $('#comment-label').textContent = `Reply to ${target.author}`;
          $('#comment-text').value = proposal.text;
          $('#cancel-reply').hidden = false;
          $('#comment-text').focus();
          $('#engagement-status').textContent = 'AI draft ready. Review the reply and click Send comment when you are ready.';
        } finally { button.disabled = false; }
      }
    });
    let analyticsData = null, analyticsKey = null, analyticsLoadingKey = null, analyticsRequest = 0, importingAnalytics = false, analyticsError = false, analyticsInitialized = false, startingAnalyticsSync = false, savingAnalyticsAuto = false, analyticsAutoDirty = false;
    $('#analytics-auto-enabled').addEventListener('change', () => { analyticsAutoDirty = true; });
    const indiaParts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const indiaDate = ['year', 'month', 'day'].map(key => indiaParts.find(part => part.type === key).value).join('-');
    $('#analytics-to').value = indiaDate;
    $('#analytics-to').max = indiaDate;
    $('#analytics-from').max = indiaDate;
    const dateBefore = (date, days) => new Date(Date.parse(date) - days * 86_400_000).toISOString().slice(0, 10);
    const updateAnalyticsDates = () => {
      const range = $('#analytics-range').value;
      const start = $('#analytics-from');
      const end = $('#analytics-to');
      if (['7', '30', '90'].includes(range)) start.value = dateBefore(end.value || indiaDate, Number(range) - 1);
      else if (range === 'all' || range === 'recent') start.value = '';
      else if (!start.value) start.value = dateBefore(end.value || indiaDate, 29);
    };
    updateAnalyticsDates();
    const analyticsQuery = () => {
      const query = new URLSearchParams({ range: $('#analytics-range').value, platform: $('#analytics-platform').value, to: $('#analytics-to').value });
      if ($('#analytics-range').value === 'custom') query.set('from', $('#analytics-from').value);
      return query.toString();
    };
    const analyticsSignature = () => JSON.stringify([analyticsQuery(), state.analytics?.revision, state.analytics?.liveRevision]);
    const liveSelection = () => state.features?.liveAnalytics && $('#analytics-range').value !== 'recent' && ($('#analytics-to').value || indiaDate) === indiaDate;
    function renderAnalytics() {
      if (!analyticsInitialized && state.features?.analytics) {
        analyticsInitialized = true;
        if (state.features.liveAnalytics && !state.analytics?.revision && $('#analytics-range').value === '30') {
          $('#analytics-range').value = 'all';
          updateAnalyticsDates();
        }
      }
      const recent = $('#analytics-range').value === 'recent';
      $('#analytics-stats').hidden = recent;
      $('#analytics-scope').hidden = recent;
      $('#analytics-date-field').hidden = recent;
      $('#analytics-import-help').hidden = recent;
      $('#analytics-recent-view').hidden = !recent;
      const currentReport = analyticsKey === analyticsSignature() && analyticsData;
      const syncing = startingAnalyticsSync || state.analytics?.sync?.status === 'running';
      const auto = state.analytics?.autoSync;
      if (!analyticsAutoDirty) $('#analytics-auto-enabled').checked = Boolean(auto?.enabled);
      $('#analytics-auto-enabled').disabled = savingAnalyticsAuto || !state.features?.autoAnalytics;
      $('#save-analytics-auto').disabled = savingAnalyticsAuto || !state.features?.autoAnalytics;
      $('#analytics-auto-status').textContent = !auto?.enabled ? 'Automatic analytics collection is off. It reads published posts saved in Socialboss.'
        : state.offline ? 'Automatic analytics collection is paused while Socialboss is offline.'
        : `${auto.nextAt ? `Next collection: ${formatDate(auto.nextAt, true)}. ` : ''}${auto.status || 'Available metrics from connected posts will update every 20 minutes.'}`;
      const live = !state.offline && liveSelection() && !analyticsError && (!currentReport || ['saved-posts', 'connected-posts'].includes(currentReport.scope));
      const refreshLabel = syncing ? 'Syncing metrics…' : live ? 'Sync live metrics' : 'Refresh report';
      $('#refresh-analytics .button-label').textContent = refreshLabel;
      $('#refresh-analytics').setAttribute('aria-label', refreshLabel);
      $('#refresh-analytics').disabled = Boolean(analyticsLoadingKey) || !state.features?.analytics || syncing;
      $('#import-analytics').disabled = importingAnalytics || !state.features?.analytics;
      $('#export-analytics').href = '/api/analytics/export?' + analyticsQuery();
      $('#template-analytics').href = '/api/analytics/template?' + analyticsQuery();
      $('#export-analytics').hidden = !state.features?.analytics;
      const progress = $('#analytics-sync-status'), sync = state.analytics?.sync;
      progress.hidden = !state.features?.liveAnalytics || !sync;
      if (sync) {
        const platforms = sync.results.map(result => `${result.platform}: ${result.measured}/${result.checked}${result.diagnostics?.sign_in_required ? ` (${result.diagnostics.sign_in_required} need sign-in)` : ''}`).join(' · ');
        const browserLimit = sync.eligible > sync.total ? ` ${sync.eligible - sync.total} posts were skipped because of the sync limit, a missing login, or an active browser task.` : '';
        const warnings = sync.results.map(result => result.diagnostics?.warning).filter(Boolean);
        const detail = [platforms, ...warnings].filter(Boolean).map(value => ' ' + value).join('');
        const message = sync.status === 'running' ? `Reading social platforms${sync.platform ? ` · ${sync.platform}` : ''} · ${sync.checked}/${sync.total} posts checked.`
          : sync.status === 'failed' ? 'Sync stopped before finishing. Previously saved measurements are still available.'
          : sync.measured ? `Sync complete: read metrics for ${sync.measured} of ${sync.checked} posts.${detail}${browserLimit}`
          : `No metrics could be read from ${sync.checked} posts. Check the saved logins or import account reports.${detail}${browserLimit}`;
        progress.innerHTML = `${escape(message)}<span class="activity-times">${activityTime(sync.startedAt, 'Started')}${activityTime(sync.finishedAt, 'Finished')}</span>`;
      }
      if (currentView !== 'analytics') return;
      if (!state.features?.analytics) { $('#analytics-status').textContent = 'Restart Socialboss to enable analytics.'; return; }
      const key = analyticsSignature();
      if (key !== analyticsKey && key !== analyticsLoadingKey) void loadAnalytics();
    }
    async function loadAnalytics() {
      const key = analyticsSignature(), request = ++analyticsRequest;
      analyticsLoadingKey = key;
      $('#refresh-analytics').disabled = true;
      $('#analytics-status').textContent = 'Loading saved social media analytics…';
      try {
        const data = await api('/api/analytics?' + analyticsQuery());
        if (request !== analyticsRequest) return;
        analyticsData = data; analyticsKey = key; analyticsError = false; displayAnalytics(data);
      } catch (error) {
        if (request === analyticsRequest) {
          analyticsKey = key; analyticsError = true;
          $('#analytics-status').textContent = `${error.message}${analyticsData ? ' Previous saved report remains visible.' : ''} Use Refresh report to retry.`;
        }
      } finally {
        if (request === analyticsRequest) { analyticsLoadingKey = null; renderAnalytics(); }
      }
    }
    const analyticsCount = value => value === null || value === undefined ? '—' : Number(value).toLocaleString();
    const analyticsRate = value => value === null || value === undefined ? '—' : value.toLocaleString(undefined, { maximumFractionDigits: 2 }) + '%';
    function displayAnalytics(data) {
      const summary = data.summary;
      const live = ['saved-posts', 'connected-posts'].includes(data.scope);
      const coverage = key => {
        const item = data.coverage[key];
        if (!item.measured) return 'Not measured';
        if (live) {
          const channels = data.channels.filter(channel => channel.metricCoverage?.[key] > 0).map(channel => channel.name);
          return `${item.measured} of ${item.total} posts${item.measured < item.total ? ' · partial total' : ''}${channels.length ? ' · ' + channels.join(', ') : ''}`;
        }
        if (item.total === 1) return 'Recorded account total';
        return `${item.measured} of ${item.total} platforms measured${item.measured < item.total ? ' · partial total' : ''}`;
      };
      const calculatedRate = ['impressions', 'likes', 'comments', 'clicks'].every(key => data.coverage[key]?.measured === data.coverage[key]?.total);
      const engagementFormulas = {
        'interactions-impressions': 'Likes, comments and clicks ÷ impressions',
        'platform-impressions': 'Platform rate, weighted by impressions',
        'likes-comments-views': 'Likes and comments ÷ views'
      };
      const engagementCaption = live && data.engagement
        ? data.engagement.measured
          ? `${engagementFormulas[data.engagement.method] || 'Measured engagement'} · ${data.engagement.measured} of ${data.engagement.total} posts`
          : 'Sync metrics to read engagement data'
        : summary.engagementRate == null ? 'Not enough data to calculate yet' : calculatedRate ? 'Likes, comments and clicks ÷ impressions' : 'Platform-reported rate, weighted by impressions';
      const postReach = live && data.reach;
      const reachCaption = postReach
        ? postReach.measured
          ? `${postReach.measured} of ${postReach.total} posts measured${postReach.kind === 'average-post' ? ' · average per post, not unique people' : ' · unique viewers of this post'}`
          : 'Sync metrics to read post reach'
        : summary.membersReached == null ? live ? 'Post reach not measured' : 'Audience reach not measured' : live || data.platform === 'all' ? coverage('membersReached') + (data.platform === 'all' ? ' · audiences may overlap' : '') : 'Unique audience reported by platform';
      const cards = live && data.platform === 'x' ? [
        ['Post views', summary.views, coverage('views'), 'eye'], ['Likes', summary.likes, coverage('likes'), 'heart'],
        ['Replies', summary.comments, coverage('comments'), 'comment']
      ] : [['Impressions', summary.impressions, coverage('impressions'), 'eye'],
        ['Clicks', summary.clicks, coverage('clicks'), 'cursor'],
        ['Likes', summary.likes, coverage('likes'), 'heart'],
        ['Comments', summary.comments, coverage('comments'), 'comment'],
        ['Engagement rate', analyticsRate(summary.engagementRate), engagementCaption, 'percent'],
        [postReach?.kind === 'average-post' ? 'Average post reach' : 'Members reached', postReach ? postReach.value : summary.membersReached, reachCaption, 'users']];
      $('#analytics-stats').innerHTML = cards.map(([label, value, caption, glyph]) => `<div class="stat-card"><div class="stat-icon">${icon(glyph)}</div><div class="stat-main"><p class="stat-label">${escape(label)}</p><p class="stat-number">${escape(typeof value === 'string' ? value : analyticsCount(value))}</p><p class="stat-caption">${escape(caption)}</p></div></div>`).join('');
      $('#analytics-basis').hidden = data.range === 'recent';
      $('#analytics-basis').textContent = live
        ? 'Saved post totals, not full account totals. Each post shows when it was measured. Sync to refresh recent posts. — means unavailable, not zero.'
        : 'Account reports for your selected dates. — means unavailable, not zero. Audience totals across platforms may include the same people.';
      const period = data.range === 'recent' ? 'Recent updates' : data.from ? `${data.from} to ${data.to}` : `All time, through ${data.to}`;
      const label = data.platform === 'all' ? 'All social media' : data.channels[0].name;
      const measured = data.channels.filter(channel => channel.measuredAt).length;
      $('#analytics-status').textContent = data.range === 'recent'
        ? `${label} · Recent updates · ${data.timezone} · ${(data.recentUpdates || []).length} latest imports`
        : live ? `${label} · ${period} · ${data.trackedPosts ? `${data.measuredPosts} of ${data.trackedPosts} connected posts measured${data.measuredPosts ? '' : ' · Select Sync live metrics'}` : 'No collected posts in this period · Select Sync live metrics'}`
        : `${label} · ${period} · ${data.timezone} · ${measured ? measured + ' platform reports loaded' : 'No metrics imported for these dates'}`;
      $('#analytics-scope').textContent = live
        ? 'Engagement uses only posts with all the numbers needed for the formula shown on its card. Missing counts are never treated as zero. The best-covered formula is selected; views and impressions are kept separate. Average post reach is the mean of measured post audiences, rounded to a whole person; it is not your account’s unique audience. Posts with unknown publish dates appear under All time only.'
        : 'Account performance for the exact selected period. Comments are received comments; members reached is audience reach. Missing metrics appear as —. Socialboss engagement rate = (likes + comments + clicks) ÷ impressions × 100, using complete data for every selected platform.';
      const sources = data.channels.filter(channel => channel.source).map(channel => `${channel.name}: ${channel.source}`);
      if (live) {
        const latest = data.channels.map(channel => channel.measuredAt).filter(Boolean).sort().at(-1);
        if (latest) $('#analytics-status').textContent += ' · Latest measurement: ' + formatDate(latest, true, data.timezone);
        if (state.analytics?.olderPostsPending) $('#analytics-status').textContent += ' · Older posts are being added in upcoming checks';
      } else if (sources.length) $('#analytics-status').textContent += ' · Sources: ' + sources.join('; ');
      const postPanel = $('#analytics-post-panel');
      postPanel.hidden = !live || !data.postDetails?.length;
      if (!postPanel.hidden) $('#analytics-posts').innerHTML = pagedList(data.postDetails, 'analyticsPosts', 8, post => {
        const values = post.platform === 'x' ? [['Post views', post.views], ['Likes', post.likes], ['Replies', post.comments], ['Reposts', post.reposts]] : [['Impressions', post.impressions], ['Views', post.views], ['Clicks', post.clicks],
          ['Likes', post.likes], ['Reactions', post.reactions], ['Comments', post.comments],
          ['Members reached', post.membersReached]].filter(([,value]) => value !== null && value !== undefined);
        return `<article class="analytics-update"><div class="analytics-update-heading"><div class="analytics-update-title">${badge(post.platform)}<a class="text-link" href="${escape(post.postUrl)}" target="_blank" rel="noopener noreferrer">${escape((post.text || 'View post').slice(0, 100))}</a></div><div class="activity-times">${activityTime(post.publishedAt, 'Published', data.timezone)}${activityTime(post.recordedAt, 'Measured', data.timezone)}</div></div><p class="analytics-update-period">${escape(post.source)}</p><div class="analytics-update-metrics">${values.map(([label, value]) => `<span>${escape(label)}: <strong>${escape(analyticsCount(value))}</strong></span>`).join('')}</div></article>`;
      });
      $('#analytics-recent-updates').innerHTML = pagedList(data.recentUpdates || [], 'analyticsUpdates', 6, update => {
        const reportingPeriod = update.from ? `${update.from} to ${update.to}` : `All time, through ${update.to}`;
        const values = [['Impressions', update.impressions], ['Clicks', update.clicks], ['Likes', update.likes],
          ['Comments', update.comments], ['Members reached', update.membersReached]];
        return `<article class="analytics-update"><div class="analytics-update-heading"><div class="analytics-update-title">${badge(update.platform)}<strong>${escape(update.name)} analytics updated</strong></div><time datetime="${escape(update.recordedAt)}">${escape(formatDate(update.recordedAt, true, data.timezone))}</time></div><p class="analytics-update-period">${escape(reportingPeriod)} · Source: ${escape(update.source)}</p><div class="analytics-update-metrics">${values.map(([label, value]) => `<span>${escape(label)}: <strong>${escape(analyticsCount(value))}</strong></span>`).join('')}</div></article>`;
      }) || '<p class="field-hint analytics-recent-empty">No analytics updates yet for this selection. Import a metrics CSV to see your latest reports here.</p>';
    }
    $('#analytics-range').addEventListener('change', () => { updateAnalyticsDates(); analyticsKey = null; renderAnalytics(); });
    $('#analytics-platform').addEventListener('change', () => { analyticsKey = null; renderAnalytics(); });
    $('#analytics-from').addEventListener('change', () => {
      $('#analytics-range').value = 'custom';
      if (!$('#analytics-from').value) $('#analytics-from').value = dateBefore($('#analytics-to').value || indiaDate, 29);
      if ($('#analytics-from').value > $('#analytics-to').value) $('#analytics-to').value = $('#analytics-from').value;
      analyticsKey = null; renderAnalytics();
    });
    $('#analytics-to').addEventListener('change', () => {
      if (!$('#analytics-to').value) $('#analytics-to').value = indiaDate;
      if ($('#analytics-range').value === 'custom' && $('#analytics-from').value > $('#analytics-to').value) $('#analytics-from').value = $('#analytics-to').value;
      updateAnalyticsDates(); analyticsKey = null; renderAnalytics();
    });
    $('#refresh-analytics').addEventListener('click', async () => {
      if ($('#refresh-analytics').textContent !== 'Sync live metrics') { analyticsKey = null; renderAnalytics(); return; }
      startingAnalyticsSync = true; renderAnalytics();
      try {
        await api('/api/analytics/sync', 'POST', Object.fromEntries(new URLSearchParams(analyticsQuery())));
        await refresh();
      } catch (error) { toast(error.message, true); }
      finally { startingAnalyticsSync = false; renderAnalytics(); }
    });
    $('#save-analytics-auto').addEventListener('click', async () => {
      if (savingAnalyticsAuto) return;
      savingAnalyticsAuto = true; renderAnalytics();
      try {
        state.analytics.autoSync = await api('/api/analytics/auto', 'POST', { enabled: $('#analytics-auto-enabled').checked });
        analyticsAutoDirty = false;
        renderAnalytics();
        toast(state.analytics.autoSync.enabled ? 'Automatic post metrics collection is on.' : 'Automatic post metrics collection is off.');
      } catch (error) { toast(error.message, true); }
      finally { savingAnalyticsAuto = false; renderAnalytics(); }
    });
    $('#import-analytics').addEventListener('click', () => $('#analytics-file').click());
    $('#analytics-file').addEventListener('change', async event => {
      const file = event.target.files[0];
      if (!file || importingAnalytics) return;
      importingAnalytics = true; renderAnalytics();
      try {
        if (file.size > 1_000_000) throw new Error('Choose a CSV under 1 MB.');
        const result = await api('/api/analytics/import', 'POST', { csv: await file.text() });
        analyticsKey = null; await refresh();
        toast(`Imported ${result.imported} platform report${result.imported === 1 ? '' : 's'}. Select the matching dates to view them.`);
      } catch (error) { toast(error.message, true); }
      finally { importingAnalytics = false; event.target.value = ''; renderAnalytics(); }
    });
    let startingFeed = false;
    let savingFeedSettings = false;
    let autoScheduleDirty = false;
    const feedHashtagKey = 'socialboss-feed-hashtags';
    let loadedFeedHashtags = false;
    let loadedFeedSettingsVersion;
    $('#feed-hashtags').addEventListener('input', () => {
      loadedFeedHashtags = true;
      try { localStorage.setItem(feedHashtagKey, $('#feed-hashtags').value); } catch { /* Still usable without storage. */ }
    });
    const scheduleControls = ['#feed-auto-enabled', '#feed-auto-count', '#feed-auto-interval', '#feed-auto-daily-limit', '#feed-auto-quiet-enabled', '#feed-auto-quiet-start', '#feed-auto-quiet-end', '#feed-auto-timezone'];
    for (const selector of scheduleControls) {
      $(selector).addEventListener('input', () => { autoScheduleDirty = true; renderFeed(); });
    }
    function renderFeed() {
      const run = state.feedReplies;
      const settingsVersion = state.feedSettings?.updatedAt;
      if (!loadedFeedHashtags || (settingsVersion && settingsVersion !== loadedFeedSettingsVersion)) {
        let saved;
        try { saved = localStorage.getItem(feedHashtagKey); } catch { /* Use the saved run when available. */ }
        $('#feed-hashtags').value = state.feedSettings?.hashtags?.length
          ? state.feedSettings.hashtags.map(tag => '#' + tag).join(', ')
          : saved ?? run?.hashtags?.map(tag => '#' + tag).join(', ') ?? '';
        loadedFeedHashtags = true;
        loadedFeedSettingsVersion = settingsVersion;
        if (state.feedSettings?.tone) $('#feed-tone').value = state.feedSettings.tone;
        $('#feed-profile-context').value = state.feedSettings?.profileContext || '';
        $('#feed-own-handle').value = state.feedSettings?.ownHandle || 'idsspl_official';
        $('#feed-min-likes').value = state.feedSettings?.minPostLikes ?? 100;
        $('#feed-min-comments').value = state.feedSettings?.minPostComments ?? 10;
      }
      const running = run?.status === 'running';
      const schedule = state.feedSettings || {};
      if (!autoScheduleDirty) {
        $('#feed-auto-enabled').checked = Boolean(schedule.autoEnabled);
        $('#feed-auto-count').value = schedule.autoRepliesPerCycle ?? 3;
        $('#feed-auto-interval').value = schedule.autoIntervalMinutes ?? 20;
        $('#feed-auto-daily-limit').value = schedule.autoDailyLimit ?? 30;
        $('#feed-auto-quiet-enabled').checked = Boolean(schedule.autoQuietEnabled);
        $('#feed-auto-quiet-start').value = schedule.autoQuietStart || '22:00';
        $('#feed-auto-quiet-end').value = schedule.autoQuietEnd || '08:00';
        if ($('#feed-auto-timezone').value !== (schedule.autoTimezone || 'Asia/Kolkata')) $('#feed-auto-timezone').innerHTML = timezoneOptions(schedule.autoTimezone || 'Asia/Kolkata');
      }
      $('#feed-daily-count').textContent = `${schedule.autoTodayConfirmed || 0} of ${schedule.autoDailyLimit || 30} automatic replies sent today · ${schedule.autoTimezone || 'Asia/Kolkata'}`;
      const target = schedule.autoRepliesPerCycle || 3;
      const confirmed = Math.max(0, Number(schedule.autoBatchConfirmed) || 0);
      const connected = state.accounts.some(item => item.id === 'instagram' && item.session === 'saved');
      const pauseReason = schedule.autoPauseReason || run?.status;
      const needsReview = schedule.autoPaused && pauseReason !== 'stopped';
      const scheduleState = !schedule.autoEnabled ? 'Off' : schedule.autoPaused ? needsReview ? 'Needs review' : 'Paused' : state.offline ? 'Offline'
        : !connected ? 'Connect Instagram' : running ? run.autoBatch ? 'Replying' : 'Manual run active' : state.worker ? 'Browser busy'
        : ({ daily_limit: 'Daily limit reached', quiet_hours: 'Quiet hours', retry_wait: 'Trying again later' }[schedule.autoBlockedReason] || 'Scheduled');
      $('#feed-schedule-state').textContent = scheduleState;
      $('#feed-schedule-state').className = `badge ${schedule.autoPaused ? 'needs_attention' : schedule.autoEnabled ? 'published' : 'draft'}`;
      $('#feed-cycle-count').textContent = `${confirmed} / ${target}`;
      $('#feed-cycle-progress').max = target;
      $('#feed-cycle-progress').value = Math.min(confirmed, target);
      $('#feed-completed-cycles').textContent = schedule.autoCompletedCycles || 0;
      $('#feed-last-completed').innerHTML = activityTime(schedule.autoLastCompletedAt, '') || 'No completed cycle yet';
      $('#feed-next-run').innerHTML = !schedule.autoEnabled ? 'Not scheduled' : schedule.autoPaused ? needsReview ? 'After review' : 'When resumed'
        : state.offline ? 'When back online' : !connected ? 'After connecting Instagram' : running && run.autoBatch ? 'In progress'
        : schedule.autoNextAt && Date.parse(schedule.autoNextAt) > Date.now() ? activityTime(schedule.autoNextAt, '') : 'When the browser is available';
      const plannedCount = Number($('#feed-auto-count').value) || target;
      const plannedInterval = Number($('#feed-auto-interval').value) || 20;
      $('#feed-schedule-summary').textContent = `Reach ${plannedCount} confirmed ${plannedCount === 1 ? 'reply' : 'replies'}, wait ${plannedInterval} ${plannedInterval === 1 ? 'minute' : 'minutes'}, then repeat while Socialboss is online.`;
      $('#feed-auto-status').textContent = !schedule.autoEnabled ? 'Automatic replies are off.'
        : schedule.autoPaused ? needsReview ? 'A reply needs review. Check Comment history before resuming; previously submitted replies will be skipped.' : 'You stopped this cycle. Resume when ready; successful replies are saved.'
        : state.offline ? 'Paused while Socialboss is offline. Progress is saved.'
        : !connected ? 'Connect Instagram in Accounts. Your schedule and progress are saved.'
        : schedule.autoStatus || 'Only confirmed replies count. Socialboss checks again if no suitable comment is found.';
      $('#feed-schedule-note').textContent = running ? 'Stop the current run before editing this schedule.'
        : autoScheduleDirty ? 'Unsaved changes. Save to apply this schedule.' : 'Keep Socialboss running and Instagram connected.';
      $('#review-feed-schedule').hidden = !needsReview;
      $('#resume-feed-schedule').hidden = !schedule.autoPaused;
      $('#resume-feed-schedule').textContent = needsReview ? 'Resume after review' : 'Resume schedule';
      $('#resume-feed-schedule').disabled = running || startingFeed || savingFeedSettings || Boolean(state.worker) || state.offline || !connected || !$('#feed-auto-enabled').checked;
      $('#feed-run-times').innerHTML = activityTime(run?.startedAt, 'Started') + activityTime(run?.finishedAt, 'Finished');
      const available = !state.offline && state.features?.feedReplies && state.accounts.some(item => item.id === 'instagram' && item.session === 'saved');
      $('#offline-reply-panel').hidden = !state.offline;
      $('#preview-feed').disabled = startingFeed || savingFeedSettings || Boolean(state.worker) || !available;
      $('#start-feed').disabled = startingFeed || savingFeedSettings || Boolean(state.worker) || !available;
      $('#save-feed-settings').disabled = startingFeed || savingFeedSettings || running || !state.features?.feedReplies;
      $('#stop-feed').hidden = !running;
      $('#stop-feed').disabled = Boolean(run?.stopRequested);
      $('#feed-max-posts').disabled = startingFeed || savingFeedSettings || running;
      $('#feed-tone').disabled = startingFeed || savingFeedSettings || running;
      $('#feed-min-likes').disabled = startingFeed || savingFeedSettings || running;
      $('#feed-min-comments').disabled = startingFeed || savingFeedSettings || running;
      $('#feed-hashtags').disabled = startingFeed || savingFeedSettings || running;
      $('#feed-profile-context').disabled = startingFeed || savingFeedSettings || running;
      $('#feed-own-handle').disabled = startingFeed || savingFeedSettings || running;
      $('#feed-auto-enabled').disabled = startingFeed || savingFeedSettings || running;
      $('#feed-auto-count').disabled = startingFeed || savingFeedSettings || running;
      $('#feed-auto-interval').disabled = startingFeed || savingFeedSettings || running;
      scheduleControls.forEach(selector => { $(selector).disabled = startingFeed || savingFeedSettings || running; });
      $('#save-feed-schedule').disabled = startingFeed || savingFeedSettings || running || !state.features?.feedReplies;
      $('#feed-status').textContent = state.offline ? 'Live Instagram browsing and replies are paused in offline mode.'
        : run?.message || (!state.features?.feedReplies ? 'Restart Socialboss to enable feed replies.' : available ? 'Ready. Preview replies or start browsing and replying.' : 'Connect Instagram in Accounts before browsing the feed.');
      const safeInstagramLink = value => {
        try { const url = new URL(value); return url.protocol === 'https:' && ['www.instagram.com', 'instagram.com'].includes(url.hostname) && !url.username && !url.password; } catch { return false; }
      };
      const scanSummary = Number.isInteger(run?.scannedPosts) ? `<p class="field-hint">Posts checked: ${escape(run.scannedPosts)} · Exact hashtag matches: ${escape(run.matchingPosts)} · Matching posts with comments: ${escape(run.commentPosts)}</p>` : '';
      const resultMarkup = scanSummary + (run?.searchNotes || []).map(note => `<p class="field-hint">${escape(note)}</p>`).join('') + pagedList(run?.items || [], 'feed', 5, item => `<article class="comment-card feed-result">
        <div class="engagement-heading"><strong>${escape(item.target?.author || 'No loaded comment')}</strong><span class="badge ${escape(item.status)}">${escape(replyStatusNames[item.status] || item.status)}</span></div>
        <div class="activity-times">${item.confirmedAt ? activityTime(item.confirmedAt, 'Reply confirmed') : item.updatedAt ? activityTime(item.updatedAt, 'Updated') : item.createdAt ? activityTime(item.createdAt, 'Checked') : activityTime(run?.startedAt, 'Run started')}</div>
        ${!state.offline && safeInstagramLink(item.post?.postUrl) ? `<a class="text-link" href="${escape(item.post.postUrl)}" target="_blank" rel="noopener noreferrer">View Instagram post ↗</a>` : ''}
        ${item.post?.text ? `<details class="context-details"><summary>Read post caption</summary><p class="field-hint">${escape(item.post.text)}</p></details>` : ''}
        ${item.matchedHashtags?.length ? `<p class="field-hint">Matching hashtags: ${item.matchedHashtags.map(tag => '#' + escape(tag)).join(', ')}</p>` : ''}
        ${item.visualContext ? `<p class="field-hint">${item.visualContext.imageCount ? item.visualContext.kind === 'video_frame' ? 'Context: caption + video still frame' : 'Context: caption + post image' : 'Context: caption only (image unavailable)'}</p>` : ''}
        ${item.target ? `<p>${escape(item.target.text)}</p>` : ''}
        ${item.text ? `<p class="feed-reply"><strong>Gemma reply:</strong> ${escape(item.text)}</p>` : ''}
        <p class="field-hint">${escape(item.message)}</p></article>`);
      // Keep expanded context open while the unchanged run is polled.
      if ($('#feed-results').dataset.markup !== resultMarkup) {
        $('#feed-results').innerHTML = resultMarkup;
        $('#feed-results').dataset.markup = resultMarkup;
      }
    }
    $('#offline-reply-form').addEventListener('submit', async event => {
      event.preventDefault();
      const button = $('#generate-local-reply');
      const result = $('#offline-reply-result');
      if (button.disabled) return;
      button.disabled = true;
      result.textContent = 'Drafting on this device…';
      try {
        const draft = await api('/api/ai/reply', 'POST', {
          comment: $('#offline-comment').value, caption: $('#offline-caption').value,
          tone: $('#feed-tone').value, profileContext: $('#feed-profile-context').value, goal: 'profile_visits',
        });
        result.textContent = draft.text;
      } catch (error) { result.textContent = error.message; }
      finally { button.disabled = false; }
    });
    async function startFeed(mode) {
      if (startingFeed || savingFeedSettings) return;
      if (!$('#feed-hashtags').value.trim()) { toast('Enter at least one hashtag before browsing.', true); $('#feed-hashtags').focus(); return; }
      startingFeed = true; renderFeed();
      $('#feed-status').textContent = 'Checking Instagram and the local model…';
      try {
        state.feedReplies = await api('/api/feed-replies/start', 'POST', {
          mode, maxPosts: Number($('#feed-max-posts').value), tone: $('#feed-tone').value.trim(), hashtags: $('#feed-hashtags').value,
          profileContext: $('#feed-profile-context').value.trim(), ownHandle: $('#feed-own-handle').value.trim(),
          minPostLikes: Number($('#feed-min-likes').value), minPostComments: Number($('#feed-min-comments').value),
        });
        await refresh();
      } catch (error) { toast(error.message, true); }
      finally { startingFeed = false; renderFeed(); }
    }
    $('#preview-feed').addEventListener('click', () => { void startFeed('preview'); });
    async function saveFeedSettings(resumeAuto = false) {
      if (savingFeedSettings || startingFeed) return;
      if (!$('#feed-schedule-form').reportValidity()) return;
      if (!$('#feed-hashtags').value.trim()) { toast('Enter at least one hashtag before saving.', true); $('#feed-hashtags').focus(); return; }
      savingFeedSettings = true; renderFeed();
      try {
        state.feedSettings = await api('/api/feed-replies/settings', 'POST', {
          hashtags: $('#feed-hashtags').value, tone: $('#feed-tone').value.trim(), profileContext: $('#feed-profile-context').value.trim(), ownHandle: $('#feed-own-handle').value.trim(),
          minPostLikes: Number($('#feed-min-likes').value), minPostComments: Number($('#feed-min-comments').value),
          autoEnabled: $('#feed-auto-enabled').checked,
          autoRepliesPerCycle: Number($('#feed-auto-count').value),
          autoIntervalMinutes: Number($('#feed-auto-interval').value),
          autoDailyLimit: Number($('#feed-auto-daily-limit').value),
          autoQuietEnabled: $('#feed-auto-quiet-enabled').checked,
          autoQuietStart: $('#feed-auto-quiet-start').value,
          autoQuietEnd: $('#feed-auto-quiet-end').value,
          autoTimezone: $('#feed-auto-timezone').value,
          ...(resumeAuto ? { resumeAuto: true } : {}),
        });
        autoScheduleDirty = false;
        renderFeed(); toast(state.feedSettings.autoEnabled ? `Schedule saved: ${state.feedSettings.autoRepliesPerCycle || 3} successful replies, then ${state.feedSettings.autoIntervalMinutes || 20} minutes between cycles.` : 'Feed settings saved. Automatic replies are off.');
      } catch (error) { toast(error.message, true); }
      finally { savingFeedSettings = false; renderFeed(); }
    }
    $('#save-feed-settings').addEventListener('click', () => { void saveFeedSettings(); });
    $('#feed-schedule-form').addEventListener('submit', event => { event.preventDefault(); void saveFeedSettings(); });
    $('#resume-feed-schedule').addEventListener('click', () => { void saveFeedSettings(true); });
    $('#start-feed').addEventListener('click', () => { void startFeed('send'); });
    $('#stop-feed').addEventListener('click', async () => {
      try { state.feedReplies = await api('/api/feed-replies/stop', 'POST', {}); renderFeed(); }
      catch (error) { toast(error.message, true); }
    });
    $('#check-feed-model').addEventListener('click', async () => {
      $('#check-feed-model').disabled = true;
      $('#feed-model-status').textContent = 'Checking Ollama…';
      try { const model = await api('/api/ai/status'); $('#feed-model-status').textContent = `${model.model} is ready on this device.`; }
      catch (error) { $('#feed-model-status').textContent = error.message; }
      finally { $('#check-feed-model').disabled = false; }
    });
    let morningHistoryAttempt = null, checkingMorningHistory = false, checkingHistory = false;
    let commentToDelete = null, deletingComment = false, locatingComment = false;
    const savedInstagram = () => state.accounts.some(account => account.id === 'instagram' && account.session === 'saved');
    const canReviewComment = entry => !entry.deletedAt && ['confirmed', 'pending', 'needs_attention'].includes(entry.status);
    const hasVerifiedComment = entry => /^\d+$/.test(String(entry.reference?.platformCommentId || '')) && /^[A-Za-z0-9_.]+$/.test(entry.reference?.author || '');
    function renderDeleteCommentControls() {
      if (!$('#delete-comment-dialog').open || !commentToDelete) return;
      const entry = state.commentHistory?.entries.find(item => item.id === commentToDelete);
      const verify = $('#locate-history-comment'), confirm = $('#confirm-delete-comment'), status = $('#delete-comment-status');
      const verified = entry && hasVerifiedComment(entry);
      const uncertain = entry && ['pending', 'needs_attention'].includes(entry.deleteStatus);
      const available = entry && canReviewComment(entry) && !uncertain;
      const busy = Boolean(state.worker || deletingComment || locatingComment);
      verify.hidden = !available || verified || !state.features?.locateComment;
      verify.disabled = state.offline || busy || !savedInstagram();
      confirm.disabled = state.offline || !available || !verified || busy || !savedInstagram();
      $('#keep-comment').disabled = deletingComment || locatingComment;
      const message = state.offline ? 'Verifying or deleting Instagram comments needs internet.'
        : deletingComment ? 'Deleting the selected comment…'
        : locatingComment ? 'Looking for this comment on Instagram…'
        : entry?.deletedAt ? 'This comment has already been deleted.'
        : uncertain ? 'A previous deletion could not be confirmed. Open the comment on Instagram to check it.'
        : !savedInstagram() ? 'Reconnect Instagram in Accounts before deleting.'
        : state.worker?.type === 'feed-replies' ? 'Feed replies is running. You can delete this comment after it finishes.'
        : busy ? 'Wait for the current browser task to finish before deleting.'
        : !verified ? state.features?.locateComment ? 'Verify this comment on Instagram before deleting it.'
          : 'Use Check now in Comment history to verify this comment before deleting it.'
        : state.commentHistory?.check?.status === 'running' ? 'Likes and replies are being checked in the background. You can still delete this comment.' : '';
      if (status.textContent !== message) status.textContent = message;
      status.hidden = !message;
    }
    let followupDirty = false, savingFollowups = false;
    function renderCommentHistory() {
      const followups = state.followups;
      $('#followup-panel').hidden = !state.features?.followupReplies;
      if (!followupDirty && !savingFollowups) $('#followup-enabled').checked = followups?.enabled === true;
      $('#save-followups').disabled = savingFollowups;
      $('#resume-followups').hidden = !followups?.paused;
      $('#resume-followups').disabled = savingFollowups || Boolean(followups?.running);
      $('#followup-status').textContent = state.offline ? 'Offline. Follow-up replies are paused.' : followups?.message || 'Off. Turn on to answer new responses.';
      $('#followup-times').innerHTML = activityTime(followups?.lastAt, 'Last check') +
        (followups?.enabled && !followups?.paused ? activityTime(followups.nextAt, 'Next check') : '') +
        (followups?.confirmed ? `<span>${escape(followups.confirmed)} follow-up replies verified</span>` : '');
      const history = state.commentHistory;
      const entries = history?.entries || [], summary = history?.summary || {};
      $('#check-comment-history').disabled = state.offline || !state.features?.commentHistory || Boolean(state.worker) || checkingHistory || history?.check?.status === 'running' || !entries.some(entry => !entry.deletedAt && ['pending', 'confirmed', 'needs_attention'].includes(entry.status));
      $('#comment-history-status').textContent = state.offline ? 'Showing saved history. Instagram checks are paused.'
        : !state.features?.commentHistory ? 'Restart Socialboss to enable comment history.' : history?.check?.message || 'Open the dashboard after 6:00 AM for the daily check, or choose Check now.';
      $('#comment-history-times').innerHTML = activityTime(history?.check?.startedAt, 'Check started') + activityTime(history?.check?.finishedAt, 'Check finished');
      $('#comment-history-changes').textContent = !history?.check || history.check.status === 'running' ? '' : history.check.baseline ? 'First check saved as the baseline for future comparisons.' : `Since the previous check: ${summary.likeChange >= 0 ? '+' : ''}${summary.likeChange || 0} likes; ${summary.newReplies || 0} newly seen replies.`;
      const stats = [['Tracked comments', summary.tracked || 0, 'Sent by Socialboss', 'comment'],
        ['Comment likes', summary.likesKnown || !summary.tracked ? summary.likes || 0 : '—', `${summary.likesKnown || 0} comments with readable counts`, 'heart'],
        ['Replies received', summary.repliesKnown || !summary.tracked ? summary.replies || 0 : '—', summary.repliesPartial ? 'Loaded replies; totals may be partial' : 'Replies on your comments', 'layers']];
      $('#comment-history-stats').innerHTML = stats.map(([label, count, caption, glyph]) => `<div class="stat-card"><div class="stat-icon">${icon(glyph)}</div><div class="stat-main"><p class="stat-label">${label}</p><p class="stat-number">${escape(count)}</p><p class="stat-caption">${escape(caption)}</p></div></div>`).join('');
      const safeCommentLink = entry => {
        const candidate = entry.reference?.commentUrl || entry.post?.postUrl;
        try { const url = new URL(candidate); return url.protocol === 'https:' && ['instagram.com', 'www.instagram.com'].includes(url.hostname) && !url.username && !url.password ? candidate : null; } catch { return null; }
      };
      $('#comment-history-list').innerHTML = pagedList(entries, 'history', 5, entry => {
        const link = state.offline ? null : safeCommentLink(entry), metric = entry.latest;
        const visibilityUnverified = entry.checkStatus && entry.checkStatus !== 'found';
        const heading = entry.deletedAt ? 'Deleted comment' : entry.status === 'confirmed'
          ? visibilityUnverified ? 'Previously sent · visibility not verified' : 'Posted comment'
          : entry.status === 'failed_before_submit' ? 'Not submitted' : 'Submission needs review';
        return `<article class="comment-card history-card"><div class="engagement-heading"><strong>${escape(heading)}</strong>${activityTime(entry.createdAt, 'Recorded')}</div>
          ${entry.parent ? `<p class="field-hint">Reply to ${escape(entry.parent.author)}: ${escape(entry.parent.text)}</p>` : ''}
          ${entry.parent && link ? '<p class="field-hint">On Instagram, find the comment above and expand “View all replies” to see your reply.</p>' : ''}
          ${entry.source === 'follow-up' ? '<span class="badge published">Follow-up reply</span>' : ''}<p class="history-comment-text">${escape(entry.text)}</p>
          <p class="field-hint">${escape((entry.hashtags || []).map(tag => '#' + tag).join(' '))}</p>
          <div class="history-metrics"><span>Likes: <strong>${metric?.likes ?? '—'}</strong></span><span>Replies: <strong>${metric?.replyCount ?? (metric ? `${metric.replies?.length || 0} loaded` : '—')}</strong></span>${entry.lastCheckedAt ? `<span>Checked ${escape(formatDate(entry.lastCheckedAt, true))}</span>` : '<span>Not checked yet</span>'}</div>
          ${entry.checkStatus && entry.checkStatus !== 'found' ? `<p class="field-hint">${escape(entry.checkMessage)}</p>` : ''}
          ${entry.deleteMessage ? `<p class="field-hint">${escape(entry.deleteMessage)}</p>` : ''}<div class="activity-times">${activityTime(entry.deletedAt, 'Deleted')}</div>
          ${(metric?.replies || []).length ? `<details class="history-replies"><summary>View received replies (${metric.replies.length} loaded)</summary>${metric.replies.map(reply => `<div class="comment-card"><strong>${escape(reply.author)}</strong><p>${escape(reply.text)}</p>${reply.time ? `<small>${escape(formatDate(reply.time, true))}</small>` : ''}</div>`).join('')}</details>` : ''}
          ${Object.keys(entry.followups || {}).length ? `<details class="history-replies"><summary>Follow-up activity (${Object.keys(entry.followups).length})</summary>${Object.values(entry.followups).map(reply => `<div class="comment-card"><strong>${escape(reply.target?.author || 'Response')} · ${escape(reply.status === 'confirmed' ? 'Replied' : reply.status === 'needs_attention' || reply.status === 'pending' ? 'Check needed' : reply.status === 'drafting' ? 'Preparing reply' : 'Not sent')}</strong><p>${escape(reply.text || reply.message || '')}</p><div class="activity-times">${activityTime(reply.updatedAt, 'Updated')}</div></div>`).join('')}</details>` : ''}
          <div class="detail-actions">${link ? `<a class="button secondary small" href="${escape(link)}" target="_blank" rel="noopener noreferrer">View on Instagram ↗</a>` : ''}${canReviewComment(entry) ? `<button class="button danger small" type="button" data-delete-history-comment="${escape(entry.id)}" ${state.offline ? 'disabled' : ''}>Delete comment</button>` : ''}</div></article>`;
      }) || '<p class="field-hint">Your Socialboss comments will appear here after you send them. Preview drafts are not added.</p>';
      renderDeleteCommentControls();
    }
    $('#followup-enabled').addEventListener('change', () => { followupDirty = true; });
    async function saveFollowups(resume = false) {
      if (savingFollowups || !state.features?.followupReplies) return;
      savingFollowups = true; renderCommentHistory();
      try {
        await api('/api/comment-history/followups/settings', 'POST', { enabled: resume || $('#followup-enabled').checked, resume });
        followupDirty = false;
        await refresh();
        toast(resume ? 'Follow-up replies resumed. Uncertain attempts stay reserved.' : 'Follow-up reply settings saved.');
      } catch (error) { toast(error.message, true); }
      finally { savingFollowups = false; renderCommentHistory(); }
    }
    $('#followup-form').addEventListener('submit', event => { event.preventDefault(); void saveFollowups(); });
    $('#resume-followups').addEventListener('click', () => { void saveFollowups(true); });
    async function maybeCheckMorningHistory() {
      if (state.offline || !state.features?.commentHistory || document.hidden || checkingMorningHistory || state.worker) return;
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
      if (hour < 6 || morningHistoryAttempt === day) return;
      if (state.commentHistory?.lastAutoDate === day) { morningHistoryAttempt = day; return; }
      if (!state.accounts.some(account => account.id === 'instagram' && account.session === 'saved')) return;
      checkingMorningHistory = true;
      try {
        const result = await api('/api/comment-history/check', 'POST', { automatic: true });
        if (!result.deferred) morningHistoryAttempt = day;
        if (result.started) await refresh();
      } catch { /* Retried on a later visible refresh after reconnect/reload. */ }
      finally { checkingMorningHistory = false; }
    }
    $('#check-comment-history').addEventListener('click', async () => {
      if (checkingHistory) return;
      checkingHistory = true; renderCommentHistory();
      try { await api('/api/comment-history/check', 'POST', { automatic: false }); await refresh(); }
      catch (error) { toast(error.message, true); }
      finally { checkingHistory = false; renderCommentHistory(); }
    });
    document.addEventListener('click', event => {
      const button = event.target.closest('[data-delete-history-comment]');
      if (!button || button.disabled) return;
      const entry = state.commentHistory?.entries.find(item => item.id === button.dataset.deleteHistoryComment);
      if (!entry || !canReviewComment(entry)) return;
      commentToDelete = entry.id;
      $('#delete-comment-text').textContent = entry.text;
      $('#delete-comment-error').textContent = '';
      openDialog($('#delete-comment-dialog'));
      renderDeleteCommentControls();
    });
    $('#keep-comment').addEventListener('click', () => { if (!deletingComment && !locatingComment) closeDialog($('#delete-comment-dialog')); });
    $('#delete-comment-dialog').addEventListener('cancel', event => { if (deletingComment || locatingComment) event.preventDefault(); });
    $('#locate-history-comment').addEventListener('click', async () => {
      if (!commentToDelete || $('#locate-history-comment').disabled || $('#locate-history-comment').hidden) return;
      locatingComment = true; $('#delete-comment-error').textContent = ''; renderDeleteCommentControls();
      try {
        const result = await api(`/api/comment-history/${commentToDelete}/locate`, 'POST', {});
        await refresh();
        if (result.status === 'found') toast('Comment verified. You can now confirm deletion.');
        else $('#delete-comment-error').textContent = result.message;
      } catch (error) { $('#delete-comment-error').textContent = error.message; }
      finally { locatingComment = false; renderDeleteCommentControls(); }
    });
    $('#confirm-delete-comment').addEventListener('click', async () => {
      if (!commentToDelete || $('#confirm-delete-comment').disabled) return;
      deletingComment = true;
      $('#delete-comment-error').textContent = ''; renderDeleteCommentControls();
      try {
        const result = await api(`/api/comment-history/${commentToDelete}/delete`, 'POST', { confirm: true });
        await refresh();
        if (result.status === 'confirmed') { closeDialog($('#delete-comment-dialog')); toast(result.message); }
        else $('#delete-comment-error').textContent = result.message;
      } catch (error) { $('#delete-comment-error').textContent = error.message; }
      finally { deletingComment = false; renderCommentHistory(); }
    });
    function openDialog(dialog) { dialog.showModal(); document.body.classList.add('modal-open'); }
    function closeDialog(dialog) { dialog.close(); if (!document.querySelector('dialog[open]')) document.body.classList.remove('modal-open'); }
    function openClearSession(id) {
      if (!state.features?.clearSession || state.worker || clearingSession) return;
      const account = visibleAccounts().find(item => item.id === id);
      if (!account) return;
      sessionToClear = id;
      $('#clear-session-title').textContent = `Clear ${account.name} session?`;
      $('#clear-session-error').hidden = true;
      $('#confirm-clear-session').textContent = 'Clear saved session';
      openDialog($('#clear-session-dialog'));
      $('#keep-session').focus();
    }
    async function confirmClearSession() {
      if (!sessionToClear || clearingSession) return;
      clearingSession = true;
      $('#clear-session-error').hidden = true;
      $('#confirm-clear-session').textContent = 'Clearing…';
      $$('#clear-session-dialog button').forEach(button => { button.disabled = true; });
      try {
        const result = await api(`/api/accounts/${sessionToClear}/clear-session`, 'POST', { confirm: true });
        state.accounts = state.accounts.map(account => account.id === sessionToClear
          ? { ...account, session: (account.login ?? account.publishing) ? 'missing' : 'coming_soon', hasSavedSession: false, lastSaved: null } : account);
        render();
        closeDialog($('#clear-session-dialog'));
        sessionToClear = null;
        await refresh();
        toast(result.message);
      } catch (error) {
        $('#clear-session-error').textContent = error.message;
        $('#clear-session-error').hidden = false;
      } finally {
        clearingSession = false;
        $('#confirm-clear-session').textContent = 'Clear saved session';
        $$('#clear-session-dialog button').forEach(button => { button.disabled = false; });
      }
    }
    $$('dialog').forEach(dialog => dialog.addEventListener('close', () => { if (!document.querySelector('dialog[open]')) document.body.classList.remove('modal-open'); }));
    function openComposer(post = null, deliveryOverride = null, placement = 'post') {
      if (!state.token) return toast('Start the dashboard server first.', true);
      editing = post;
      requestId = crypto.randomUUID();
      draftMedia = post ? post.media.map(item => ({ ...item, retained: true })) : [];
      $('#post-form').reset();
      $(`input[name="placement"][value="${post?.placement === 'story' ? 'story' : placement}"]`).checked = true;
      $$('#post-form input[name="placement"]').forEach(input => { input.disabled = Boolean(post); });
      $('#composer-title').textContent = post ? `Edit ${post.placement === 'story' ? 'story' : 'post'}` : placement === 'story' ? 'Create a story' : 'Create a post';
      $('#post-text').value = post?.text || '';
      $('#platform-options').innerHTML = Object.entries(socialPlatformNames).map(([id, name]) => `<label class="platform-option" data-platform-option="${id}"><input type="checkbox" name="platform" value="${id}" ${post ? post.platform === id ? 'checked' : 'disabled' : placement === 'story' ? id === 'instagram' || id === 'facebook' ? 'checked' : '' : id === 'linkedin' ? 'checked' : ''} ${post ? 'disabled' : ''}>${badge(id)}<span>${name}</span>${!canPublish(id) ? '<small>SOON</small>' : ''}</label>`).join('');
      $('#platform-hint').textContent = post ? 'Editing this platform’s post. Other platform copies stay separate.' : 'A separate post is created for each selected platform.';
      const date = post?.scheduledAt && Date.parse(post.scheduledAt) > Date.now() ? new Date(post.scheduledAt) : new Date(Date.now() + 60 * 60 * 1000);
      const timezone = post?.timezone || zone;
      $('#schedule-timezone').innerHTML = timezoneOptions(timezone);
      const parts = dateTimeInZone(date, timezone);
      $('#schedule-date').min = dateTimeInZone(new Date(), timezone).date;
      $('#schedule-date').value = parts.date;
      $('#schedule-time').value = parts.time;
      $('#missed-schedule-policy').value = post?.missedSchedulePolicy || 'review';
      const delivery = deliveryOverride || (post?.status === 'cancelled' ? 'draft' : post?.mode) || 'draft';
      if (['draft', 'schedule', 'now'].includes(delivery)) $(`input[name="delivery"][value="${delivery}"]`).checked = true;
      $('#form-error').hidden = true;
      updateComposer();
      openDialog($('#composer-dialog'));
    }
    function updateComposer() {
      const text = $('#post-text').value;
      const story = $('input[name="placement"]:checked').value === 'story';
      const hasVideo = draftMedia.some(item => item.kind === 'video');
      $('#post-text').required = !story && !hasVideo;
      $('#composer-title').textContent = `${editing ? 'Edit' : 'Create a'} ${story ? 'story' : 'post'}`;
      $$('#platform-options [data-platform-option]').forEach(option => {
        const input = option.querySelector('input');
        const unavailable = story && !['instagram', 'facebook'].includes(input.value);
        option.hidden = unavailable;
        if (unavailable) input.checked = false;
      });
      const selected = $$('input[name="platform"]:checked').map(input => input.value);
      const mode = $('input[name="delivery"]:checked').value;
      $('#publish-now-label').textContent = state.offline ? 'Queue for later' : 'Publish now';
      $('#char-count').textContent = text.length.toLocaleString();
      $('#preview-text').hidden = story || (hasVideo && !text);
      $('#preview-text').textContent = text || 'Your next idea starts here…';
      $('#preview-text').classList.toggle('placeholder', !text);
      const primary = selected[0] || 'linkedin';
      $('#preview-platform').textContent = `${platformNames[primary]} · ${story ? 'Story' : primary === 'instagram' ? hasVideo ? 'Reel' : 'Feed post' : 'Public'}`;
      $('#preview-platform-icon').outerHTML = badge(primary).replace('<span ', '<span id="preview-platform-icon" ');
      $('#image-count').textContent = hasVideo ? '1 / 1 video' : `${draftMedia.length} / ${story ? 1 : 10} images`;
      $('#post-text').placeholder = story ? 'Optional note for your records (not shown on the story)' : 'What would you like to share?';
      $('#placement-hint').textContent = story ? 'Choose Facebook, Instagram, or both. Add one image or MP4 video. Text is saved for your records and is not overlaid on the story.' : 'Stories are available for your connected Facebook Page and Instagram account.';
      if (renderedMedia !== draftMedia) {
        $('#media-thumbnails').innerHTML = draftMedia.map((item, index) => `<div class="media-item">${mediaPreview(item)}<button type="button" data-remove-image="${index}" aria-label="${item.kind === 'video' ? 'Remove video' : `Remove image ${index + 1}`}">${icon('close')}</button></div>`).join('');
        $('#preview-images').hidden = !draftMedia.length;
        $('#preview-images').classList.toggle('multiple', draftMedia.length > 1);
        $('#preview-images').innerHTML = draftMedia.slice(0, 4).map(item => mediaPreview(item, { controls: true })).join('');
        renderedMedia = draftMedia;
      }
      $('#schedule-fields').hidden = mode !== 'schedule';
      $('#schedule-date').required = mode === 'schedule';
      $('#schedule-time').required = mode === 'schedule';
      $('#schedule-date').min = dateTimeInZone(new Date(), $('#schedule-timezone').value || zone).date;
      const waiting = selected.filter(id => !canPublish(id)).map(id => platformNames[id]);
      const warnings = [];
      if (waiting.length) warnings.push(`${waiting.join(' and ')} ${waiting.length > 1 ? 'are' : 'is'} available for preparation only. ${mode === 'draft' ? 'Drafts will be saved locally.' : 'These copies will be saved as “Integration pending”.'}`);
      if (selected.includes('x') && canPublish('x')) warnings.push(hasVideo ? 'X captions can be up to 280 characters.' : 'X: up to 280 characters and four PNG/JPEG photos under 5 MB each.');
      if (story) warnings.push('Meta stories publish through the connected Facebook Page in Meta Business Suite. The Instagram account must be linked there.');
      else if (selected.includes('instagram') && canPublish('instagram')) warnings.push(hasVideo ? 'Instagram publishes the video as a Reel. Captions can be up to 2,200 characters.' : 'Instagram: 1–10 PNG/JPEG photos and a caption up to 2,200 characters. Carousels use the first photo’s aspect ratio. Incomplete posts can be saved as drafts.');
      $('#platform-warning').hidden = !warnings.length;
      $('#platform-warning').textContent = warnings.join(' ');
      $('#delivery-hint').textContent = mode !== 'draft' && state.offline ? 'Saved on this device. Publishing waits until you go online.'
        : mode === 'schedule' ? `Time zone: ${$('#schedule-timezone').value.replaceAll('_', ' ')}. ${$('#missed-schedule-policy').value === 'publish' ? 'If this PC is off, publish when it comes back online.' : 'If more than 30 minutes late, pause for your review.'}` : mode === 'now' ? 'Supported platforms enter the publishing queue as soon as you save.' : 'Keep this idea in your library and come back to it later.';
      const liveSelected = selected.filter(canPublish);
      $('#save-label').textContent = mode === 'draft' ? editing ? 'Save changes' : 'Save draft' : !liveSelected.length ? 'Save for integration' : mode === 'schedule' ? `Schedule ${story ? 'story' : 'post'}` : state.offline ? `Queue ${story ? 'story' : 'post'}` : liveSelected.length === 1 ? `Publish on ${platformNames[liveSelected[0]]}` : `Publish ${story ? 'stories' : 'posts'}`;
      $('#save-post').disabled = saving;
      $('#save-hint').textContent = mode === 'draft' ? 'Saved locally. Ready whenever you are.' : state.offline ? 'Publishing is paused in offline mode.' : mode === 'schedule' ? 'Your post will be sent at the selected time while the server is running.' : 'Publishes to your selected connected accounts.';
      const folderDate = mode === 'schedule' ? $('#schedule-date').value || 'YYYY-MM-DD' : localDate();
      $('#folder-preview').textContent = `posts / ${folderDate} / unique-id-${primary}`;
    }
    function addMedia(files) {
      if (saving || !files.length) return;
      const chosen = [...files];
      $('#image-input').value = '';
      const items = chosen.map(file => ({ file, bytes: file.size,
        kind: /\.mp4$/i.test(file.name) ? 'video' : 'image' }));
      if (items.some(({ file, kind }) => kind === 'image' && !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))) {
        return showFormError('Choose an MP4 video or PNG, JPG, or WebP images.');
      }
      const all = [...draftMedia, ...items];
      if ($('input[name="placement"]:checked').value === 'story' && all.length > 1) return showFormError('Choose one image or one MP4 video per story.');
      if (all.some(item => item.kind === 'video')) {
        if (all.length !== 1) return showFormError('Attach one video or up to ten images per post.');
        if (all[0].bytes > 50 * 1024 ** 2) return showFormError('Choose an MP4 video up to 50 MB.');
      } else {
        if (all.length > 10) return showFormError('Choose up to 10 images in total.');
        if (all.some(item => item.bytes > 8 * 1024 ** 2) || all.reduce((sum, item) => sum + item.bytes, 0) > 24 * 1024 ** 2) {
          return showFormError('Use images under 8 MB each, up to 24 MB in total.');
        }
      }
      draftMedia = [...draftMedia, ...items.map(item => ({ ...item, src: URL.createObjectURL(item.file) }))];
      $('#form-error').hidden = true;
      updateComposer();
    }
    function encodeUpload(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve({ name: file.name, data: String(reader.result).split(',')[1] });
        reader.onerror = () => reject(new Error('An attachment could not be read. Choose it again.'));
        reader.readAsDataURL(file);
      });
    }
    function showFormError(message) { $('#form-error').textContent = message; $('#form-error').hidden = false; }
    async function savePost(event) {
      event.preventDefault();
      if (saving) return;
      const platforms = $$('input[name="platform"]:checked').map(input => input.value);
      if (!platforms.length) return showFormError('Select at least one platform.');
      const mode = $('input[name="delivery"]:checked').value;
      const placement = $('input[name="placement"]:checked').value;
      if (placement === 'story' && (platforms.some(id => !['instagram', 'facebook'].includes(id)) || draftMedia.length > 1)) return showFormError('Stories need Facebook or Instagram and one media file.');
      if (placement === 'story' && mode !== 'draft' && !draftMedia.length) return showFormError('Add one image or MP4 video before publishing a story.');
      if (placement !== 'story' && mode !== 'draft' && platforms.includes('instagram') && canPublish('instagram')) {
        if (!draftMedia.length) return showFormError('Instagram needs a photo or video. Add media or save a draft.');
        if ($('#post-text').value.trim().length > 2200) return showFormError('Instagram captions must be within 2,200 characters.');
      }
      let scheduledLocal;
      if (mode === 'schedule') {
        if (!$('#schedule-date').value || !$('#schedule-time').value) return showFormError('Choose a date and time.');
        scheduledLocal = `${$('#schedule-date').value}T${$('#schedule-time').value}`;
      }
      const body = { requestId, platforms, placement, text: $('#post-text').value, mode, scheduledLocal, timezone: $('#schedule-timezone').value || editing?.timezone || zone,
        missedSchedulePolicy: $('#missed-schedule-policy').value,
        retainedMedia: draftMedia.filter(item => item.retained).map(item => item.filename), images: [] };
      saving = true; $('#form-error').hidden = true; updateComposer(); $('#save-label').textContent = 'Saving…';
      $$('.close-composer').forEach(button => { button.disabled = true; });
      try {
        for (const { file, kind } of draftMedia.filter(item => !item.retained)) {
          const upload = await encodeUpload(file);
          if (kind === 'video') body.video = upload;
          else body.images.push(upload);
        }
        await api(editing ? `/api/posts/${editing.id}` : '/api/posts', editing ? 'PATCH' : 'POST', body);
        closeDialog($('#composer-dialog'));
        await refresh();
        location.hash = placement === 'story' ? 'stories' : 'posts';
        $('#post-search').value = ''; $('#platform-filter').value = 'all'; $('#status-filter').value = 'all'; renderPosts();
        toast(mode === 'draft' ? `${editing ? 'Changes' : platforms.length > 1 ? `${platforms.length} separate drafts` : 'Draft'} saved to your library.`
          : state.offline ? 'Post saved. Publishing waits until you go online.'
          : platforms.some(canPublish) ? mode === 'schedule' ? 'Post scheduled. Keep the server running.' : 'Post queued. Watch its status in your library.' : 'Post saved. Publishing will need a future platform integration.');
      } catch (error) { showFormError(error.message); }
      finally { saving = false; $$('.close-composer').forEach(button => { button.disabled = false; }); updateComposer(); }
    }
    let verifyingPublication = false;
    function showDetails(id) {
      const post = state.posts.find(item => item.id === id);
      if (!post) return;
      detailsId = id;
      $('#details-dialog').dataset.offline = String(Boolean(state.offline));
      $('#details-title').textContent = `${platformNames[post.platform]} ${post.placement === 'story' ? 'story' : 'post'}`;
      const safeLink = hasPostLink(post);
      $('#details-content').innerHTML = `${statusBadge(post.status)}<dl class="detail-facts"><dt>Created</dt><dd>${escape(formatDate(post.createdAt, true, post.timezone))}</dd>${post.scheduledAt ? `<dt>Scheduled for</dt><dd>${escape(formatDate(post.scheduledAt, true, post.timezone))} · ${escape(post.timezone)}</dd>` : ''}${post.publishedAt ? `<dt>Published</dt><dd>${escape(formatDate(post.publishedAt, true, post.timezone))}</dd>` : ''}${post.updatedAt && post.updatedAt !== post.createdAt ? `<dt>Last updated</dt><dd>${escape(formatDate(post.updatedAt, true, post.timezone))}</dd>` : ''}<dt>Platform</dt><dd>${escape(platformNames[post.platform])}</dd><dt>Type</dt><dd>${post.placement === 'story' ? 'Story' : 'Post'}</dd></dl>${post.text ? `<p class="detail-caption">${escape(post.text)}</p>` : ''}${post.media.length ? `<div class="detail-images">${post.media.map(item => mediaPreview(item, { controls: true })).join('')}</div>` : ''}${post.error ? `<div class="notice danger">${escape(post.error)}</div>` : ''}${post.status === 'awaiting_integration' ? '<div class="notice">This post is saved. Automated publishing for this platform is not yet available.</div>' : ''}<p class="field-hint">Saved folder</p><code class="detail-path">posts/${escape(post.folder)}/</code><div class="detail-actions">${editable(post) ? `<button class="button primary small" type="button" id="edit-current">Edit ${post.placement === 'story' ? 'story' : 'post'}</button>` : ''}${cancellable(post) ? '<button class="button secondary small" type="button" id="cancel-current">Cancel post</button>' : ''}${!state.offline && safeLink ? `<a class="button primary small" href="${escape(post.postUrl)}" target="_blank" rel="noopener noreferrer">View on ${escape(platformNames[post.platform])} ↗</a>` : ''}<a class="button secondary small" href="/api/posts/${escape(post.id)}/json" download>Download JSON</a><button class="button danger small" type="button" id="delete-current" ${deletable(post) ? '' : 'disabled'}>Delete post</button></div><details><summary>View post JSON</summary><pre>${escape(JSON.stringify({ ...post, media: post.media.map(({ url, ...media }) => media) }, null, 2))}</pre></details>`;
      if (['draft', 'failed', 'cancelled', 'missed'].includes(post.status) && canPublish(post.platform)) {
        const reviewLabel = state.offline ? 'Review &amp; queue' : 'Review &amp; publish';
        $('#details-content .detail-actions').insertAdjacentHTML('afterbegin', `<button class="button primary small" type="button" id="review-publish-current">${reviewLabel}</button>`);
        $('#edit-current').classList.replace('primary', 'secondary');
        if (post.status === 'draft') $('#details-content .detail-actions').insertAdjacentHTML('beforebegin', `<p class="field-hint">Saved as a draft. ${reviewLabel} opens it for checking.</p>`);
      }
      if (!post.error && post.lastFailure?.error) {
        $('#details-content .detail-actions').insertAdjacentHTML('beforebegin', `<p class="field-hint">Previous publishing attempt: ${escape(post.lastFailure.error)}</p>`);
      }
      const canCheckPublication = (post.platform === 'x' && state.features?.verifyXPublication)
        || (post.platform === 'facebook' && state.features?.verifyFacebookPublication);
      if (!state.offline && canCheckPublication && post.status === 'needs_attention') {
        const platform = platformNames[post.platform];
        if (post.publicationCheck?.submissionError && post.publicationCheck.submissionError !== post.error) {
          $('#details-content .detail-actions').insertAdjacentHTML('beforebegin', `<p class="field-hint">Submission result: ${escape(post.publicationCheck.submissionError)}</p>`);
        }
        $('#details-content .detail-actions').insertAdjacentHTML('afterbegin', `<button class="button primary small" type="button" id="verify-${post.platform}-publication" ${verifyingPublication ? 'disabled' : ''}>${verifyingPublication ? `Checking ${platform}…` : `Check ${platform} for post`}</button>${post.platform === 'x' && post.publicationCheck?.status === 'not_found' ? `<button class="button secondary small" type="button" id="prepare-x-retry" ${verifyingPublication ? 'disabled' : ''}>Prepare retry as draft</button>` : ''}`);
      }
      if (safeLink) {
        $('#details-content').insertAdjacentHTML('beforeend', `<section class="engagement-panel" aria-label="Post comments">
          <div class="engagement-heading"><h3>Comments & likes</h3><button type="button" class="button secondary small" id="sync-comments" ${state.offline ? 'disabled' : ''}>Sync comments</button></div>
          <p class="field-hint" id="comments-sync-time">Not synced yet.</p>
          <p role="status" id="engagement-status"></p>
          <button class="button secondary small" type="button" id="like-post" ${state.offline ? 'disabled' : ''}>Like post</button>
          <div id="comments-list"></div>
          <form id="comment-form" ${state.offline ? 'hidden' : ''}><label for="comment-text" id="comment-label">Add a comment</label>
            <textarea id="comment-text" rows="3" maxlength="${post.platform === 'x' ? 280 : 2000}" required placeholder="Write a comment…"></textarea>
            <div class="detail-actions"><button class="button primary small" type="submit">Send comment</button><button class="button secondary small" type="button" id="cancel-reply" hidden>Cancel reply</button></div>
          </form></section>`);
        replyTarget = null;
        engagementSnapshot = null;
        void loadEngagement(id);
      } else if (canRecoverPostLink(post)) {
        $('#details-content').insertAdjacentHTML('beforeend', `<section class="engagement-panel" aria-label="Post comments">
          <div class="engagement-heading"><h3>Comments &amp; likes</h3><button type="button" class="button secondary small" id="recover-post-link" ${state.offline ? 'disabled' : ''}>Recover post link</button></div>
          <p class="field-hint" id="recover-link-status" role="status">${state.offline ? 'Recovering the Instagram post link needs internet.' : 'Socialboss needs the Instagram post link to load comments.'}</p>
        </section>`);
      }
      if (!$('#details-dialog').open) openDialog($('#details-dialog'));
    }

    let postToDelete = null, deletingPost = false, restorePostDetails = false;
    function openDeletePost(id, fromDetails = false) {
      const post = state.posts.find(item => item.id === id);
      if (!post || !deletable(post)) return;
      postToDelete = id;
      restorePostDetails = fromDetails;
      if (fromDetails) closeDialog($('#details-dialog'));
      $('#delete-post-title').textContent = `Delete this ${platformNames[post.platform]} ${post.placement === 'story' ? 'story' : 'post'}?`;
      $('#delete-post-excerpt').textContent = (post.text || 'Video post').slice(0, 180);
      $('#delete-post-message').textContent = post.status === 'published'
        ? 'This permanently removes the saved post and media from Socialboss on this PC. The published post stays on the social platform. Its saved metrics may no longer appear in Socialboss analytics.'
        : post.status === 'needs_attention'
          ? 'This permanently removes the saved post and media from Socialboss on this PC. Publication was uncertain, so check the social platform for a copy.'
          : ['scheduled', 'queued'].includes(post.status)
            ? 'This cancels pending publication and permanently removes the saved post and media from Socialboss on this PC.'
            : 'This permanently removes the saved post and media from Socialboss on this PC. This cannot be undone.';
      $('#delete-post-error').textContent = '';
      openDialog($('#delete-post-dialog'));
    }
    function keepPost() {
      if (deletingPost) return;
      const id = postToDelete, restore = restorePostDetails;
      closeDialog($('#delete-post-dialog'));
      postToDelete = null; restorePostDetails = false;
      if (restore && state.posts.some(post => post.id === id)) showDetails(id);
    }
    $('#keep-post').addEventListener('click', keepPost);
    $('#delete-post-dialog').addEventListener('cancel', event => { event.preventDefault(); keepPost(); });
    $('#confirm-delete-post').addEventListener('click', async () => {
      if (!postToDelete || deletingPost) return;
      const id = postToDelete;
      deletingPost = true;
      $('#keep-post').disabled = true;
      $('#confirm-delete-post').disabled = true;
      $('#delete-post-error').textContent = '';
      try {
        await api(`/api/posts/${id}/delete`, 'POST', { confirm: true });
        closeDialog($('#delete-post-dialog'));
        postToDelete = null; restorePostDetails = false; detailsId = null;
        state.posts = state.posts.filter(post => post.id !== id);
        render();
        await refresh();
        toast('Post deleted from Socialboss.');
      } catch (error) { $('#delete-post-error').textContent = error.message; }
      finally {
        deletingPost = false;
        $('#keep-post').disabled = false;
        $('#confirm-delete-post').disabled = false;
      }
    });

    let replyTarget = null;
    let engagementBusy = false;
    let engagementSnapshot = null;
    function renderEngagement(data) {
      engagementSnapshot = data;
      $('#comments-sync-time').textContent = data.syncedAt ? `Last synced ${formatDate(data.syncedAt, true)}. ${data.note || ''}` : state.offline ? 'No saved comments. Syncing needs internet.' : 'Click Sync comments to load the conversation.';
      $('#like-post').textContent = data.liked ? 'Liked' : 'Like post';
      $('#like-post').disabled = state.offline || engagementBusy || Boolean(data.liked) || data.canLike === false;
      $('#comments-list').innerHTML = (data.comments || []).map(comment => `<article class="comment-card"><strong>${escape(comment.author)}</strong><div class="activity-times">${activityTime(comment.time, 'Posted')}</div><p>${escape(comment.text)}</p><div class="detail-actions"><button class="button secondary small" type="button" data-like-comment="${escape(comment.id)}" ${state.offline || !comment.actionable ? 'disabled' : ''}>Like</button><button class="button secondary small" type="button" data-reply-comment="${escape(comment.id)}" ${state.offline || !comment.actionable ? 'disabled' : ''}>Reply</button></div></article>`).join('') || '<p class="field-hint">No comments in the current snapshot.</p>';
    }
    async function loadEngagement(id) {
      if (!state.features?.engagement) {
        $('#engagement-status').textContent = 'Restart Socialboss to enable comments and likes.';
        return;
      }
      try {
        const data = await api(`/api/posts/${id}/engagement`);
        if (id === detailsId && $('#comments-list')) renderEngagement(data);
      } catch (error) { if (id === detailsId && $('#engagement-status')) $('#engagement-status').textContent = error.message; }
    }
    async function engagementAction(action, commentId = null, text = '') {
      if (state.offline || engagementBusy) return;
      if (!state.features?.engagement) { toast('Restart Socialboss to enable comments and likes.', true); return; }
      const id = detailsId;
      engagementBusy = true;
      $('.engagement-panel').querySelectorAll('button').forEach(button => { button.disabled = true; });
      $('#engagement-status').textContent = action === 'sync' ? 'Syncing from the platform…' : 'Sending…';
      try {
        const result = await api(`/api/posts/${id}/engagement`, 'POST', { action, commentId, text });
        if (id !== detailsId || !$('#engagement-status')) return;
        $('#engagement-status').textContent = result.message;
        if (result.snapshot) renderEngagement(result.snapshot);
        if (result.status === 'confirmed' && ['comment', 'reply'].includes(action)) {
          $('#comment-text').value = ''; replyTarget = null;
          $('#comment-label').textContent = 'Add a comment'; $('#cancel-reply').hidden = true;
        }
      } catch (error) { if (id === detailsId && $('#engagement-status')) $('#engagement-status').textContent = error.message; }
      finally {
        engagementBusy = false;
        if (id === detailsId && $('.engagement-panel')) {
          $('.engagement-panel').querySelectorAll('button').forEach(button => { button.disabled = false; });
          if (engagementSnapshot) renderEngagement(engagementSnapshot);
        }
      }
    }
    document.addEventListener('submit', event => {
      if (event.target.id !== 'comment-form') return;
      event.preventDefault();
      void engagementAction(replyTarget ? 'reply' : 'comment', replyTarget, $('#comment-text').value.trim());
    });

    document.addEventListener('click', async event => {
      const outlookAction = event.target.closest('[data-outlook-connect], [data-outlook-setup], [data-outlook-verify], [data-outlook-cancel], [data-outlook-disconnect]');
      if (outlookAction && !outlookAction.disabled) {
        const account = state.accounts.find(item => item.id === 'outlook');
        if (outlookAction.hasAttribute('data-outlook-setup') || (outlookAction.hasAttribute('data-outlook-connect') && !account?.configured)) {
          $('#outlook-client-id').value = ''; $('#outlook-tenant').value = 'common'; $('#outlook-setup-error').textContent = '';
          return openDialog($('#outlook-setup-dialog'));
        }
        if (outlookAction.hasAttribute('data-outlook-disconnect')) {
          $('#outlook-disconnect-error').textContent = '';
          return openDialog($('#outlook-disconnect-dialog'));
        }
        outlookAction.disabled = true;
        const action = outlookAction.hasAttribute('data-outlook-connect') ? 'connect' : outlookAction.hasAttribute('data-outlook-verify') ? 'verify' : 'cancel';
        try {
          await api(`/api/accounts/outlook/${action}`, 'POST', {});
          toast(action === 'connect' ? 'Microsoft sign-in opened in your browser. Complete sign-in there.' : action === 'verify' ? 'Outlook connection verified.' : 'Microsoft sign-in cancelled.');
          await refresh();
        } catch (error) { toast(error.message, true); outlookAction.disabled = false; }
        return;
      }
      if (event.target.closest('#sync-comments')) return engagementAction('sync');
      if (event.target.closest('#like-post')) return engagementAction('like');
      const commentLike = event.target.closest('[data-like-comment]');
      if (commentLike) return engagementAction('like', commentLike.dataset.likeComment);
      const reply = event.target.closest('[data-reply-comment]');
      if (reply) {
        replyTarget = reply.dataset.replyComment;
        const comment = engagementSnapshot?.comments.find(item => item.id === replyTarget);
        $('#comment-label').textContent = `Reply to ${comment?.author || 'comment'}`;
        $('#cancel-reply').hidden = false; $('#comment-text').focus(); return;
      }
      if (event.target.closest('#cancel-reply')) {
        replyTarget = null; $('#comment-label').textContent = 'Add a comment'; $('#cancel-reply').hidden = true; return;
      }
      const xButton = event.target.closest('[data-x-oauth]');
      if (xButton) {
        const action = xButton.dataset.xOauth;
        if (action !== 'disconnect' && location.origin !== 'https://socialbox.idsspl.com') {
          toast('Open socialbox.idsspl.com in Edge to authorize your live account.');
          return;
        }
        const account = state.accounts.find(item => item.id === 'x');
        if (action === 'setup' || (action === 'begin' && !account?.oauth?.configured)) {
          $('#x-app-error').textContent = '';
          openDialog($('#x-signin-dialog'));
          return;
        }
        if (action === 'disconnect' && !window.confirm('Remove the X authorization saved in Socialboss?')) return;
        xButton.disabled = true;
        try {
          const result = await api('/api/accounts/x/oauth/' + action, 'POST', action === 'disconnect' ? { confirm: true } : {});
          if (action === 'begin') location.assign(result.url);
          else { await refresh(); toast(action === 'verify' ? 'Verified @Idsspl_pvt on X.' : 'X disconnected.'); }
        } catch (error) { await refresh(); toast(error.message, true); }
        finally { if (xButton.isConnected) xButton.disabled = false; }
        return;
      }
      const refreshX = event.target.closest('[data-refresh-x]');
      if (refreshX && !refreshX.disabled) {
        refreshX.disabled = true;
        try {
          if (await refresh()) {
            const account = state.accounts.find(item => item.id === 'x');
            toast(account?.session === 'saved' ? 'X login saved. Account access is checked when you use it.' : 'X login is not ready yet. Finish sign-in in the Socialboss browser window.');
          }
        } finally { if (refreshX.isConnected) refreshX.disabled = false; }
        return;
      }
      if (event.target.closest('[data-import-x]')) {
        $('#x-cookies-error').textContent = '';
        return openDialog($('#import-x-dialog'));
      }
      if (event.target.closest('#plan-post')) return openComposer(null, 'schedule');
      if (event.target.closest('.new-post')) return openComposer();
      if (event.target.closest('.new-story')) return openComposer(null, null, 'story');
      if (event.target.closest('.close-composer') && !saving) return closeDialog($('#composer-dialog'));
      const deletePost = event.target.closest('[data-delete-post], #delete-current');
      if (deletePost && !deletePost.disabled) return openDeletePost(deletePost.dataset.deletePost || detailsId, deletePost.id === 'delete-current');
      const details = event.target.closest('[data-details]');
      if (details) return showDetails(details.dataset.details);
      const remove = event.target.closest('[data-remove-image]');
      if (remove && !saving) {
        const index = Number(remove.dataset.removeImage);
        const item = draftMedia[index];
        if (item?.file) URL.revokeObjectURL(item.src);
        draftMedia = draftMedia.filter((_, position) => position !== index);
        $('#form-error').hidden = true;
        return updateComposer();
      }
      const switchAccount = event.target.closest('[data-connect-fresh]');
      if (switchAccount && !switchAccount.disabled) {
        switchAccount.disabled = true;
        try {
          const platform = switchAccount.dataset.connectFresh;
          await api(`/api/accounts/${platform}/connect-fresh`, 'POST', {});
          toast(platform === 'x'
            ? 'Fresh X sign-in opened. Use @Idsspl_pvt.'
            : 'Fresh LinkedIn sign-in opened. Use the account that manages the IDSSPL Page.');
          await refresh();
        } catch (error) { toast(error.message, true); switchAccount.disabled = false; }
        return;
      }
      const connect = event.target.closest('[data-connect]');
      const clearSession = event.target.closest('[data-clear-session]');
      if (clearSession && !clearSession.disabled) return openClearSession(clearSession.dataset.clearSession);
      if (connect && !connect.disabled) {
        connect.disabled = true;
        try { await api(`/api/accounts/${connect.dataset.connect}/connect`, 'POST', {}); toast('Login browser opened. Complete sign-in there.'); await refresh(); }
        catch (error) { toast(error.message, true); connect.disabled = false; }
      }
      if (event.target.closest('#edit-current')) {
        const post = state.posts.find(item => item.id === detailsId);
        closeDialog($('#details-dialog')); openComposer(post);
      }
      if (event.target.closest('#review-publish-current')) {
        const post = state.posts.find(item => item.id === detailsId);
        closeDialog($('#details-dialog')); openComposer(post, 'now');
      }
      const recoverLink = event.target.closest('#recover-post-link');
      if (recoverLink && !recoverLink.disabled) {
        const id = detailsId;
        recoverLink.disabled = true;
        $('#recover-link-status').textContent = 'Looking for the post on your Instagram profile…';
        try {
          await api(`/api/posts/${id}/recover-link`, 'POST', {});
          await refresh();
          toast('Post link recovered.');
        } catch (error) {
          if (id === detailsId && $('#recover-link-status')) $('#recover-link-status').textContent = error.message;
        } finally { recoverLink.disabled = false; }
      }
      const verifyPost = event.target.closest('#verify-x-publication, #verify-facebook-publication, #prepare-x-retry');
      if (verifyPost && !verifyingPublication) {
        const id = detailsId, preparing = verifyPost.id === 'prepare-x-retry';
        const platform = platformNames[state.posts.find(post => post.id === id).platform];
        if (preparing && !window.confirm('Confirm you checked your X profile and the post is missing. Socialboss will save it as a draft for review.')) return;
        verifyingPublication = true; showDetails(id);
        try {
          const result = await api(`/api/posts/${id}/${preparing ? 'prepare-retry' : 'verify-publication'}`, 'POST', preparing ? { confirm: true } : {});
          await refresh();
          toast(result.status === 'published' ? `Found on ${platform}. The post is now marked Published.`
            : result.status === 'retry_prepared' ? 'Retry prepared as a draft. Review it before publishing.'
            : result.status === 'not_found' ? `No matching post found on ${platform}.` : `Could not verify the post on ${platform}.`, result.status === 'inconclusive');
        } catch (error) { toast(error.message, true); }
        finally { verifyingPublication = false; if (detailsId === id && $('#details-dialog').open) showDetails(id); }
      }
      if (event.target.closest('#cancel-current')) {
        const button = event.target.closest('button'); button.disabled = true;
        try { await api(`/api/posts/${detailsId}/cancel`, 'POST', {}); await refresh(); showDetails(detailsId); toast('Post cancelled. Its files are still in your library.'); }
        catch (error) { toast(error.message, true); button.disabled = false; }
      }
    });
    $('#close-x-signin').addEventListener('click', () => closeDialog($('#x-signin-dialog')));
    $('#x-signin-dialog').addEventListener('close', () => $('#x-app-setup').reset());
    $('#x-app-setup').addEventListener('submit', async event => {
      event.preventDefault();
      const button = event.submitter;
      button.disabled = true;
      try {
        const credentials = { clientId: $('#x-client-id').value.trim(), clientSecret: $('#x-client-secret').value.trim() };
        const result = await api('/api/accounts/x/oauth/begin', 'POST', { credentials });
        $('#x-app-setup').reset();
        location.assign(result.url);
      } catch (error) { $('#x-app-error').textContent = error.message; }
      finally { button.disabled = false; }
    });
    let importingCookies = false;
    let savingOutlookClient = false;
    $('#outlook-setup-form').addEventListener('submit', async event => {
      event.preventDefault();
      if (savingOutlookClient) return;
      savingOutlookClient = true; $('#save-outlook-client').disabled = true;
      try {
        const credentials = { clientId: $('#outlook-client-id').value.trim(), tenant: $('#outlook-tenant').value.trim() || 'common' };
        await api('/api/accounts/outlook/configure', 'POST', { credentials });
        $('#outlook-client-id').value = ''; closeDialog($('#outlook-setup-dialog'));
        toast('Outlook setup saved. Choose Connect account to sign in with Microsoft.'); await refresh();
      } catch (error) { $('#outlook-setup-error').textContent = error.message; }
      finally { savingOutlookClient = false; $('#save-outlook-client').disabled = false; }
    });
    $('#cancel-outlook-setup').addEventListener('click', () => { if (!savingOutlookClient) closeDialog($('#outlook-setup-dialog')); });
    $('#outlook-setup-dialog').addEventListener('cancel', event => { if (savingOutlookClient) event.preventDefault(); });
    $('#outlook-setup-dialog').addEventListener('close', () => { $('#outlook-client-id').value = ''; });
    let disconnectingOutlook = false;
    $('#keep-outlook').addEventListener('click', () => { if (!disconnectingOutlook) closeDialog($('#outlook-disconnect-dialog')); });
    $('#outlook-disconnect-dialog').addEventListener('cancel', event => { if (disconnectingOutlook) event.preventDefault(); });
    $('#confirm-outlook-disconnect').addEventListener('click', async () => {
      if (disconnectingOutlook) return;
      disconnectingOutlook = true; $('#confirm-outlook-disconnect').disabled = true;
      try {
        await api('/api/accounts/outlook/disconnect', 'POST', { confirm: true });
        closeDialog($('#outlook-disconnect-dialog')); toast('Outlook disconnected from this device.'); await refresh();
      } catch (error) { $('#outlook-disconnect-error').textContent = error.message; }
      finally { disconnectingOutlook = false; $('#confirm-outlook-disconnect').disabled = false; }
    });
    const clearCookieInput = () => { $('#x-cookies').value = ''; $('#x-cookies-error').textContent = ''; };
    $('#cancel-x-import').addEventListener('click', () => {
      if (!importingCookies) { clearCookieInput(); closeDialog($('#import-x-dialog')); }
    });
    $('#import-x-dialog').addEventListener('cancel', event => {
      if (importingCookies) event.preventDefault(); else clearCookieInput();
    });
    $('#import-x-dialog').addEventListener('close', clearCookieInput);
    $('#import-x-form').addEventListener('submit', async event => {
      event.preventDefault();
      if (importingCookies) return;
      if (!state.features?.importXCookies) {
        $('#x-cookies-error').textContent = 'Restart Socialboss to enable cookie import.';
        return;
      }
      importingCookies = true;
      $('#save-x-cookies').disabled = true;
      try {
        const result = await api('/api/accounts/x/import-cookies', 'POST', { cookies: $('#x-cookies').value });
        clearCookieInput(); closeDialog($('#import-x-dialog')); toast(result.message); await refresh();
      } catch (error) { $('#x-cookies-error').textContent = error.message; }
      finally { importingCookies = false; $('#save-x-cookies').disabled = false; }
    });
    $('#post-form').addEventListener('submit', savePost);
    $('#composer-dialog').addEventListener('cancel', event => { if (saving) event.preventDefault(); });
    $('#composer-dialog').addEventListener('close', () => {
      if ($('#composer-dialog').open) return;
      for (const item of draftMedia) if (item.file) URL.revokeObjectURL(item.src);
      draftMedia = [];
    });
    $('#post-text').addEventListener('input', updateComposer);
    $('#post-form').addEventListener('change', event => { if (event.target !== $('#image-input')) updateComposer(); });
    $('#image-input').addEventListener('change', event => { addMedia(event.target.files); });
    $('#upload-zone').addEventListener('dragover', event => { event.preventDefault(); $('#upload-zone').classList.add('drag-over'); });
    $('#upload-zone').addEventListener('dragleave', () => $('#upload-zone').classList.remove('drag-over'));
    $('#upload-zone').addEventListener('drop', event => { event.preventDefault(); $('#upload-zone').classList.remove('drag-over'); addMedia(event.dataTransfer.files); });
    for (const selector of ['#post-search', '#platform-filter', '#status-filter']) $(selector).addEventListener('input', () => {
      listPages.posts = 0;
      renderPosts();
    });
    document.addEventListener('click', event => {
      const quick = event.target.closest('[data-quick-status]');
      if (quick) {
        $('#post-search').value = '';
        $('#platform-filter').value = 'all';
        $('#status-filter').value = quick.dataset.quickStatus;
        listPages.posts = 0;
        location.hash = '#posts';
        renderPosts();
        return;
      }
      const button = event.target.closest('[data-list-page]');
      if (!button || button.disabled) return;
      const key = button.dataset.listPage;
      if (!Object.hasOwn(listPages, key)) return;
      const list = button.closest('.panel');
      listPages[key] = Number(button.dataset.pageIndex);
      if (key === 'posts') renderPosts();
      else if (key === 'stories') $('#story-list').innerHTML = pagedList(state.posts.filter(post => post.placement === 'story'), 'stories', 8, postRow);
      else if (key === 'calendar') renderCalendar();
      else if (key === 'recovery') renderRecovery();
      else if (key === 'history') renderCommentHistory();
      else if (key === 'feed') renderFeed();
      else if (analyticsData) displayAnalytics(analyticsData);
      list?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    $('#close-details').addEventListener('click', () => closeDialog($('#details-dialog')));
    $('#storage-button').addEventListener('click', () => openDialog($('#storage-dialog')));
    $('#close-storage').addEventListener('click', () => closeDialog($('#storage-dialog')));
    $('#confirm-clear-session').addEventListener('click', confirmClearSession);
    for (const button of $$('.dismiss-clear-session')) button.addEventListener('click', () => {
      if (!clearingSession) { closeDialog($('#clear-session-dialog')); sessionToClear = null; }
    });
    $('#clear-session-dialog').addEventListener('cancel', event => { if (clearingSession) event.preventDefault(); });
    window.addEventListener('hashchange', async () => {
      if (location.hash.startsWith('#unlock=')) {
        history.replaceState(null, '', location.pathname + location.search);
        await refresh();
      }
      navigate();
    });
    function updateClock() {
      const now = new Date();
      $('#today').textContent = formatDate(now.toISOString(), true);
      $('#today').setAttribute('datetime', now.toISOString());
    }
    updateClock();
    setInterval(updateClock, 30_000);
    if (location.hash.startsWith('#unlock=')) history.replaceState(null, '', location.pathname + location.search);
    if (workerOrigin) {
      setDashboardLocked(true, 'Start Socialboss on this PC, then connect.');
      $('#connect-local-worker').hidden = false;
    }
    navigate();
    await refresh();
    // Refresh only the library and account state; an open composer keeps its inputs.
    setInterval(() => { if (!document.hidden) void refresh(); }, 5000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });

  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => void startDashboard(), { once: true });
  } else {
    void startDashboard();
  }
})();
