const $ = id => document.getElementById(id);
const ID_RE = /^sampl1x-[a-z0-9]{8}$/;
const rnd = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), b => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');

let db;
try { db = JSON.parse(localStorage.getItem('sampl1x')); } catch (e) {}
db = db || { id: 'sampl1x-' + rnd(), nick: 'Без имени', ava: '', contacts: {}, groups: {}, chats: {} };
function save() {
  try { localStorage.setItem('sampl1x', JSON.stringify(db)); }
  catch (e) { alert('Память браузера заполнена: очисти старые чаты'); }
}
save();

let view = { name: 'list' };
let online = false;
const conns = {};

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}
const btn = (text, onclick, cls = '') => el('button', { textContent: text, onclick, className: cls });
const cleanAva = a => typeof a === 'string' && a.startsWith('data:image/') && a.length < 60000 ? a : '';
const cleanNick = n => String(n || 'Без имени').slice(0, 30);
const nameOf = id => id === db.id ? db.nick : (db.contacts[id]?.nick || id.slice(8));
const avatar = (src, name) => src
  ? el('img', { className: 'ava', src })
  : el('div', { className: 'ava', textContent: (name[0] || '?').toUpperCase() });

// ---------- сеть ----------
const peer = new Peer(db.id);
peer.on('open', () => { online = true; render(); Object.keys(db.contacts).forEach(connect); });
peer.on('disconnected', () => { online = false; render(); setTimeout(() => !peer.destroyed && peer.reconnect(), 3000); });
peer.on('error', e => {
  if (e.type === 'unavailable-id') alert('Мессенджер уже открыт в другой вкладке');
});
peer.on('connection', setup);
peer.on('call', incoming);
setInterval(() => online && Object.keys(db.contacts).forEach(connect), 15000);

function connect(id) {
  if (!online || conns[id]) return;
  setup(peer.connect(id, { reliable: true }));
}

function setup(c) {
  if (!ID_RE.test(c.peer)) return c.close();
  if (!conns[c.peer]) conns[c.peer] = c;
  const drop = () => { if (conns[c.peer] === c) { delete conns[c.peer]; render(); } };
  c.on('open', () => {
    conns[c.peer] = c;
    c.send({ t: 'profile', nick: db.nick, ava: db.ava });
    Object.values(db.groups).filter(g => g.members.includes(c.peer)).forEach(g => c.send({ t: 'group', g }));
    flush(c.peer);
    render();
  });
  c.on('data', d => receive(c.peer, d));
  c.on('close', drop);
  c.on('error', drop);
  setTimeout(() => { if (!c.open) drop(); }, 10000);
}

function send(id, data) {
  if (conns[id]?.open) { conns[id].send(data); return true; }
  connect(id);
  return false;
}

function receive(from, d) {
  if (!d || typeof d !== 'object') return;
  if (d.t === 'profile') {
    db.contacts[from] = { nick: cleanNick(d.nick), ava: cleanAva(d.ava) };
  } else if (d.t === 'group') {
    const g = d.g;
    if (!g || !/^g-[a-z0-9]{8}$/.test(g.id) || !Array.isArray(g.members)) return;
    const members = g.members.filter(m => ID_RE.test(m)).slice(0, 8);
    if (!members.includes(from) || !members.includes(db.id)) return;
    const old = db.groups[g.id];
    if (old && !old.members.includes(from)) return;
    db.groups[g.id] = { id: g.id, name: cleanNick(g.name), members };
    members.filter(m => m !== db.id && !db.contacts[m]).forEach(m => {
      db.contacts[m] = { nick: m.slice(8), ava: '' };
      connect(m);
    });
  } else if (d.t === 'msg') {
    const key = d.gid || from;
    if (d.gid && !db.groups[d.gid]?.members.includes(from)) return;
    (db.chats[key] ||= []).push({ from, text: String(d.text).slice(0, 4000), time: Date.now() });
    navigator.vibrate?.(100);
  } else if (d.t === 'hangup') {
    removePeer(from);
    return;
  }
  save();
  render();
}

function flush(id) {
  for (const [key, list] of Object.entries(db.chats)) {
    for (const m of list) {
      if (!m.wait?.includes(id)) continue;
      conns[id].send({ t: 'msg', text: m.text, gid: db.groups[key] ? key : null });
      m.wait = m.wait.filter(x => x !== id);
    }
  }
  save();
}

// ---------- экраны ----------
const others = key => db.groups[key] ? db.groups[key].members.filter(m => m !== db.id) : [key];

function render() {
  if (view.name === 'profile' || view.name === 'newgroup') return;
  if (view.name === 'chat') return renderChat();
  $('head').replaceChildren(
    el('b', { textContent: 'Sampl1x ' + (online ? '🟢' : '🔴') }),
    btn('Профиль', showProfile), btn('+ Группа', showNewGroup));
  const rows = [];
  const row = (key, name, ava, sub) => {
    const r = el('div', { className: 'row', onclick: () => openChat(key) },
      avatar(ava, name), el('div', {}, el('div', { textContent: name }), el('small', { textContent: sub })));
    rows.push(r);
  };
  Object.values(db.groups).forEach(g => row(g.id, '👥 ' + g.name, '', g.members.length + ' участ.'));
  Object.entries(db.contacts).forEach(([id, c]) => row(id, c.nick, c.ava, conns[id]?.open ? 'в сети' : 'не в сети'));
  if (!rows.length) rows.push(el('p', { textContent: 'Пока никого нет. Добавь друга по его коду.' }));
  $('main').replaceChildren(...rows);
  $('foot').replaceChildren(btn('➕ Добавить друга', () => {
    let code = (prompt('Код друга (8 символов):') || '').trim().toLowerCase();
    if (!code) return;
    if (!code.startsWith('sampl1x-')) code = 'sampl1x-' + code;
    if (!ID_RE.test(code) || code === db.id) return alert('Неверный код');
    db.contacts[code] ||= { nick: code.slice(8), ava: '' };
    save(); connect(code); render();
  }));
}

function openChat(key) {
  view = { name: 'chat', key };
  const input = el('input', { placeholder: 'Сообщение', maxLength: 4000 });
  const submit = () => {
    const text = input.value.trim();
    if (!text) return;
    const gid = db.groups[key] ? key : null;
    const wait = others(key).filter(id => !send(id, { t: 'msg', text, gid }));
    (db.chats[key] ||= []).push({ from: db.id, text, time: Date.now(), wait });
    input.value = '';
    save(); renderChat();
  };
  input.onkeydown = e => e.key === 'Enter' && submit();
  $('foot').replaceChildren(input, btn('➤', submit));
  renderChat();
}

function goList() { view = { name: 'list' }; render(); }

function renderChat() {
  const key = view.key;
  const g = db.groups[key];
  $('head').replaceChildren(btn('←', goList),
    el('b', { textContent: g ? g.name : nameOf(key) }),
    btn('📞', () => startCall(key, false)), btn('🎥', () => startCall(key, true)),
    btn('🗑', () => {
      if (!confirm('Удалить чат?')) return;
      delete db.chats[key]; delete db.contacts[key]; delete db.groups[key];
      save(); goList();
    }));
  $('main').replaceChildren(...(db.chats[key] || []).map(m => {
    const time = new Date(m.time).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
    const who = g && m.from !== db.id ? nameOf(m.from) + ' · ' : '';
    return el('div', { className: 'msg' + (m.from === db.id ? ' me' : '') },
      m.text, el('small', { textContent: who + time + (m.wait?.length ? ' · ждёт отправки' : '') }));
  }));
  $('main').scrollTop = $('main').scrollHeight;
}

function showProfile() {
  view = { name: 'profile' };
  let ava = db.ava;
  const nick = el('input', { value: db.nick, maxLength: 30 });
  const preview = el('div', {}, avatar(ava, db.nick));
  const file = el('input', { type: 'file', accept: 'image/*' });
  file.onchange = () => {
    if (!file.files[0]) return;
    const img = new Image();
    img.onload = () => {
      const c = el('canvas', { width: 128, height: 128 });
      const s = Math.min(img.width, img.height);
      c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 128, 128);
      ava = c.toDataURL('image/jpeg', 0.8);
      preview.replaceChildren(avatar(ava, nick.value));
      URL.revokeObjectURL(img.src);
    };
    img.src = URL.createObjectURL(file.files[0]);
  };
  $('head').replaceChildren(btn('←', goList), el('b', { textContent: 'Профиль' }));
  $('main').replaceChildren(el('div', { className: 'stack' },
    preview, el('label', { textContent: 'Аватарка' }), file,
    el('label', { textContent: 'Ник' }), nick,
    el('p', { textContent: 'Твой код: ' + db.id.slice(8) }),
    btn('Скопировать код', () => navigator.clipboard.writeText(db.id.slice(8))),
    btn('Сохранить', () => {
      db.nick = cleanNick(nick.value.trim()); db.ava = cleanAva(ava);
      save();
      Object.keys(conns).forEach(id => send(id, { t: 'profile', nick: db.nick, ava: db.ava }));
      goList();
    }, 'green')));
  $('foot').replaceChildren();
}

function showNewGroup() {
  view = { name: 'newgroup' };
  const name = el('input', { placeholder: 'Название группы', maxLength: 30 });
  const boxes = Object.keys(db.contacts).map(id => el('input', { type: 'checkbox', value: id, style: 'width:auto' }));
  $('head').replaceChildren(btn('←', goList), el('b', { textContent: 'Новая группа' }));
  $('main').replaceChildren(el('div', { className: 'stack' }, name,
    ...boxes.map(b => el('label', { className: 'row' }, b, nameOf(b.value))),
    btn('Создать', () => {
      const ids = boxes.filter(b => b.checked).map(b => b.value);
      if (!name.value.trim() || !ids.length || ids.length > 7) return alert('Введи название и выбери от 1 до 7 друзей');
      const g = { id: 'g-' + rnd(), name: name.value.trim(), members: [db.id, ...ids] };
      db.groups[g.id] = g; save();
      ids.forEach(id => send(id, { t: 'group', g }));
      goList();
    }, 'green')));
  $('foot').replaceChildren();
}

// ---------- звонки ----------
let call = null; // { key, video, stream, active: {id: MediaConnection}, pending: {id: MediaConnection} }

function newCall(key, video) {
  return { key, video, stream: null, screen: null, accepted: false, active: {}, pending: {} };
}

async function getMedia(video) {
  try { return await navigator.mediaDevices.getUserMedia({ audio: true, video }); }
  catch (e) { alert('Разреши доступ к микрофону и камере в настройках браузера'); return null; }
}

async function startCall(key, video) {
  if (call) return;
  const targets = others(key).filter(id => conns[id]?.open);
  if (!targets.length) return alert('Никого нет в сети. Мессенджер должен быть открыт у обоих.');
  const mine = call = newCall(key, video);
  mine.accepted = true;
  showCall('Звоним…');
  const stream = await getMedia(video);
  if (call !== mine) return stream?.getTracks().forEach(t => t.stop());
  if (!stream) return endCall();
  mine.stream = stream;
  addVideo('me', stream, true);
  targets.forEach(dial);
}

function dial(id) {
  const gid = db.groups[call.key] ? call.key : null;
  watch(peer.call(id, call.stream, { metadata: { gid, video: call.video } }));
}

function watch(mc) {
  call.active[mc.peer] = mc;
  mc.on('stream', s => { $('status').textContent = 'Разговор'; addVideo(mc.peer, s, false); });
  mc.on('close', () => removePeer(mc.peer));
  mc.on('error', () => removePeer(mc.peer));
}

function incoming(mc) {
  if (!db.contacts[mc.peer]) return mc.close();
  const gid = mc.metadata?.gid;
  if (gid && !db.groups[gid]?.members.includes(mc.peer)) return mc.close();
  const key = gid || mc.peer;
  if (call && call.key !== key) { send(mc.peer, { t: 'hangup' }); return; }
  if (call?.stream) { mc.answer(call.stream); watch(mc); return; }
  if (call) { call.pending[mc.peer] = mc; return; }
  call = newCall(key, !!mc.metadata?.video);
  call.pending[mc.peer] = mc;
  navigator.vibrate?.([500, 300, 500, 300, 500]);
  showCall('Звонит ' + nameOf(mc.peer) + (gid ? ' (' + db.groups[gid].name + ')' : ''), true);
}

async function accept() {
  const mine = call;
  mine.accepted = true;
  showCall('Соединяем…');
  const stream = await getMedia(mine.video);
  if (call !== mine) return stream?.getTracks().forEach(t => t.stop());
  if (!stream) return endCall();
  mine.stream = stream;
  addVideo('me', stream, true);
  Object.values(mine.pending).forEach(mc => { mc.answer(stream); watch(mc); });
  mine.pending = {};
  if (db.groups[mine.key]) others(mine.key).filter(id => !mine.active[id] && conns[id]?.open).forEach(dial);
}

function showCall(text, ringing) {
  $('call').style.display = 'flex';
  $('status').textContent = text;
  if (ringing) return $('controls').replaceChildren(btn('Принять', accept, 'green'), btn('Отклонить', endCall, 'red'));
  const list = [btn('🎤 Микрофон', e => toggle('audio', e.target))];
  if (call.video) list.push(btn('📷 Камера', e => toggle('video', e.target)));
  if (call.video && navigator.mediaDevices.getDisplayMedia) list.push(btn('🖥 Экран', shareScreen));
  list.push(btn('Завершить', endCall, 'red'));
  $('controls').replaceChildren(...list);
}

function toggle(kind, button) {
  call?.stream?.getTracks().filter(t => t.kind === kind).forEach(t => {
    t.enabled = !t.enabled;
    button.className = t.enabled ? '' : 'red';
  });
}

async function shareScreen() {
  const mine = call;
  try {
    const screen = await navigator.mediaDevices.getDisplayMedia({ video: true });
    if (call !== mine) return screen.getTracks().forEach(t => t.stop());
    mine.screen = screen;
    const swap = track => Object.values(mine.active).forEach(mc =>
      mc.peerConnection.getSenders().find(s => s.track?.kind === 'video')?.replaceTrack(track));
    const track = screen.getVideoTracks()[0];
    swap(track);
    track.onended = () => swap(mine.stream.getVideoTracks()[0]);
  } catch (e) { alert('Демонстрация экрана на этом устройстве не работает'); }
}

function addVideo(id, stream, muted) {
  let v = $('v-' + id);
  if (!v) { v = el('video', { id: 'v-' + id, autoplay: true, playsInline: true }); $('videos').append(v); }
  v.muted = muted;
  if (!call.video) v.style.height = '60px';
  v.srcObject = stream;
}

function removePeer(id) {
  if (!call) return;
  if (!call.active[id] && !call.pending[id]) return;
  const mc = call.active[id] || call.pending[id];
  delete call.active[id]; delete call.pending[id];
  mc.close();
  $('v-' + id)?.remove();
  if (!Object.keys(call.active).length && !Object.keys(call.pending).length) endCall();
}

function endCall() {
  const c = call;
  if (!c) return;
  call = null;
  const all = { ...c.active, ...c.pending };
  Object.keys(all).forEach(id => { send(id, { t: 'hangup' }); all[id].close(); });
  [c.stream, c.screen].forEach(s => s?.getTracks().forEach(t => t.stop()));
  $('videos').replaceChildren();
  $('call').style.display = 'none';
}

render();
