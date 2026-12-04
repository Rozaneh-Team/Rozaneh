/* Optional OBS relay: credentials are per-session and are never persisted. */
(function () {
  'use strict';
  const {h,t,ico,api,toast,errMsg,card,pageHead,state,reload} = window.Rozaneh;
  let credentials = null;
  const statusLabel = status => t('live.state_' + status);
  const names = ['Telegram', 'Rubika', 'Instagram', 'TikTok', 'Custom'];
  function destinationRow(index) {
    return '<div class="live-destination"><div class="form-grid">' +
      '<label><span>' + h(t('live.platform')) + ' ' + (index + 1) + '</span><select name="platform' + index + '">' +
      names.map(n => '<option value="' + h(n) + '">' + h(n) + '</option>').join('') + '</select></label>' +
      '<label><span>' + h(t('live.server')) + '</span><input name="server' + index + '" dir="ltr" type="text" autocomplete="off" placeholder="rtmps://…"></label>' +
      '<label class="span2"><span>' + h(t('live.key')) + '</span><input name="key' + index + '" dir="ltr" type="password" autocomplete="off"></label>' +
      '</div></div>';
  }
  async function renderLive(view) {
    const status = await api('/api/live/status');
    if (!status.running) credentials = null;
    let body;
    if (!status.enabled) {
      body = '<p>' + h(t('live.disabled')) + '</p><p class="tiny mute">' + h(t('live.enable_help')) + '</p>';
    } else if (!status.running) {
      body = '<p class="tiny mute">' + h(t('live.instructions')) + '</p>' +
        '<form data-form="live-start" id="liveStart">' + [0,1,2].map(destinationRow).join('') +
        '<button class="btn primary" type="submit">' + ico('play') + '<span>' + h(t('live.prepare')) + '</span></button></form>';
    } else {
      const creds = credentials ?
        '<p>' + h(t('live.copy_instruction')) + '</p>' +
        '<label><span>' + h(t('live.obs_server')) + '</span><input dir="ltr" readonly value="' + h(credentials.server) + '"></label>' +
        '<label><span>' + h(t('live.obs_key')) + '</span><input id="liveObsKey" dir="ltr" readonly type="password" value="' + h(credentials.key) + '"></label>' +
        '<div class="inline"><button type="button" class="btn ghost" data-act="live.copyServer">' + h(t('live.copy_server')) + '</button>' +
        '<button type="button" class="btn ghost" data-act="live.copyKey">' + h(t('live.copy_key')) + '</button>' +
        '<button type="button" class="btn ghost" data-act="live.toggleKey">' + h(t('live.show_key')) + '</button></div>' :
        '<p class="banner">' + h(t('live.key_lost')) + '</p>';
      const destinations = (status.destinations || []).map(d => '<div class="kv"><b>' + h(d.name) + '</b><span>' + h(statusLabel(d.status)) + '</span></div>').join('');
      body = creds + '<div class="sep-row"></div><p><b>' + h(t('live.input')) + ':</b> ' + h(statusLabel(status.input)) + '</p>' +
        destinations + '<p class="tiny mute">' + h(t('live.status_hint')) + '</p><div class="inline">' +
        '<button class="btn ghost" data-act="live.refresh">' + ico('refresh') + '<span>' + h(t('live.refresh')) + '</span></button>' +
        '<button class="btn danger" data-act="live.stop">' + h(t('live.stop')) + '</button></div>';
    }
    view.innerHTML = pageHead(t('live.title'), t('live.subtitle')) +
      '<div class="banner warn">' + h(t('live.security')) + '</div>' +
      card(t('live.title'), 'video', body);
  }
  window.Rozaneh.registerPage('live', renderLive);
  window.Rozaneh.forms['live-start'] = async form => {
    const rows=[];
    for (let i=0;i<3;i++) {
      const server=form.elements['server'+i].value.trim();
      const key=form.elements['key'+i].value.trim();
      if (!server && !key) continue;
      if (!server || !key) { toast(t('live.both_required'),'err'); return; }
      rows.push({name:form.elements['platform'+i].value,server,key});
    }
    if (!rows.length) { toast(t('live.both_required'),'err'); return; }
    const button=form.querySelector('button[type="submit"]'); button.disabled=true;
    try {
      credentials = await api('/api/live/start',{method:'POST',body:{destinations:rows}});
      form.reset(); await reload();
    } catch (e) { toast(errMsg(e),'err'); button.disabled=false; }
  };
  async function copy(value) {
    try {
      if (navigator.clipboard) await navigator.clipboard.writeText(value);
      else { const el=document.createElement('textarea'); el.value=value; document.body.appendChild(el); el.select(); const ok=document.execCommand('copy'); el.remove(); if (!ok) throw Error('copy'); }
      toast(t('live.copied'),'ok');
    } catch (_) { toast(t('live.copy_failed'),'err'); }
  }
  Object.assign(window.Rozaneh.actions, {
    'live.refresh': () => reload(),
    'live.stop': async () => { await api('/api/live/stop',{method:'POST',body:{}}); credentials=null; await reload(); },
    'live.copyServer': () => credentials && copy(credentials.server),
    'live.copyKey': () => credentials && copy(credentials.key),
    'live.toggleKey': () => { const el=document.getElementById('liveObsKey'); if(el) el.type = el.type === 'password' ? 'text' : 'password'; },
  });
})();
