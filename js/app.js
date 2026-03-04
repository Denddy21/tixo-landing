const API = '/api';

function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

// ─── СОСТОЯНИЕ ───────────────────────────────────────────────────────
let state = {
  notes: [],
  currentNoteId: null,
  chatHistory: [],
  chatMode: 'friend',
  isDirty: false,
  saveTimer: null,
  user: null,
};

// ─── INIT ────────────────────────────────────────────────────────────
async function init() {
  const token = localStorage.getItem('tixo_token');
  if (!token) { window.location.href = '/'; return; }
  try {
    const user = await apiFetch('/me');
    state.user = user;
    renderUser(user);
  } catch {
    localStorage.removeItem('tixo_token');
    window.location.href = '/';
    return;
  }
  await loadNotes();
  loadTodayMood();
}

function renderUser(user) {
  document.getElementById('userName').textContent = user.name || 'Пользователь';
  document.getElementById('userBadge').textContent = user.is_pro ? 'про' : 'бесплатно';
  document.getElementById('userBadge').style.display = 'inline-block';
  const av = document.getElementById('userAvatar');
  if (user.photo_url) {
    av.textContent = '';
    const img = document.createElement('img');
    img.src = user.photo_url;
    img.alt = '';
    av.appendChild(img);
  } else {
    av.textContent = (user.name || 'U')[0].toUpperCase();
  }
}

// ─── API HELPER ──────────────────────────────────────────────────────
async function apiFetch(path, options = {}) {
  const token = localStorage.getItem('tixo_token');
  const res = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });
  if (!res.ok) throw await res.json();
  return res.json();
}

// ─── NOTES ───────────────────────────────────────────────────────────
async function loadNotes() {
  try {
    state.notes = await apiFetch('/notes');
    renderNotesList();
    if (state.notes.length > 0) {
      openNote(state.notes[0].id);
    } else {
      showEmpty();
    }
  } catch (err) {
    console.error('Ошибка загрузки заметок:', err);
  }
}

function renderNotesList() {
  const nav = document.getElementById('notesNav');
  if (state.notes.length === 0) {
    nav.innerHTML = `<div class="notes-nav-empty">Пока нет заметок</div>`;
    return;
  }
  nav.innerHTML = state.notes.map(note => `
    <div class="note-nav-item ${note.id === state.currentNoteId ? 'active' : ''}" onclick="openNote('${escapeHtml(note.id)}')">
      <div class="note-nav-title">${escapeHtml(note.title) || 'Без названия'}</div>
      <div class="note-nav-preview">${escapeHtml((note.content || '').slice(0, 60)) || 'Пустая заметка'}</div>
      <div class="note-nav-date">${formatDate(note.updated_at)}</div>
    </div>
  `).join('');
}

function openNote(id) {
  if (state.isDirty) saveNote(true);
  state.currentNoteId = id;
  state.chatHistory = [];
  const note = state.notes.find(n => n.id === id);
  if (!note) return;
  document.getElementById('noteTitle').value = note.title || '';
  document.getElementById('noteContent').value = note.content || '';
  document.getElementById('noteDateLabel').textContent = formatDate(note.updated_at);
  setSaveBtn(false);
  state.isDirty = false;
  showEditor();
  renderNotesList();
  closeSidebarMobile();
  // Убираем активный стиль с "Мои эмоции"
  document.querySelector('.btn-sidebar-nav')?.classList.remove('active');
}

async function createNote() {
  try {
    const note = await apiFetch('/notes', {
      method: 'POST',
      body: JSON.stringify({ title: '', content: '' }),
    });
    state.notes.unshift(note);
    renderNotesList();
    openNote(note.id);
  } catch (err) {
    console.error('Ошибка создания заметки:', err);
  }
}

async function saveNote(silent = false) {
  if (!state.currentNoteId) return;
  clearTimeout(state.saveTimer);
  const title = document.getElementById('noteTitle').value;
  const content = document.getElementById('noteContent').value;
  try {
    const updated = await apiFetch(`/notes/${state.currentNoteId}`, {
      method: 'PUT',
      body: JSON.stringify({ title, content }),
    });
    const idx = state.notes.findIndex(n => n.id === state.currentNoteId);
    if (idx >= 0) state.notes[idx] = updated;
    state.isDirty = false;
    setSaveBtn(false);
    renderNotesList();
    if (!silent) document.getElementById('noteDateLabel').textContent = formatDate(updated.updated_at);
  } catch (err) {
    console.error('Ошибка сохранения:', err);
  }
}

async function deleteNote() {
  if (!state.currentNoteId) return;
  if (!confirm('Удалить эту заметку?')) return;
  try {
    await apiFetch(`/notes/${state.currentNoteId}`, { method: 'DELETE' });
    state.notes = state.notes.filter(n => n.id !== state.currentNoteId);
    state.currentNoteId = null;
    state.isDirty = false;
    renderNotesList();
    if (state.notes.length > 0) openNote(state.notes[0].id);
    else showEmpty();
  } catch (err) {
    console.error('Ошибка удаления:', err);
  }
}

function markDirty() {
  state.isDirty = true;
  setSaveBtn(true);
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(() => saveNote(true), 1500);
}

function setSaveBtn(dirty) {
  const btn = document.getElementById('saveBtn');
  btn.textContent = dirty ? 'Сохранить' : 'Сохранено';
  btn.disabled = !dirty;
  btn.className = `btn-save ${dirty ? 'dirty' : ''}`;
}

// ─── CHAT ────────────────────────────────────────────────────────────
async function openChat(mode = 'friend') {
  state.chatMode = mode;
  if (state.isDirty) saveNote(true);

  const note = state.notes.find(n => n.id === state.currentNoteId);
  const noteText = note?.content?.trim() || '';

  const ctx = document.getElementById('chatNoteContext');
  if (noteText) {
    ctx.textContent = noteText.slice(0, 150) + (noteText.length > 150 ? '...' : '');
    ctx.classList.add('show');
  } else {
    ctx.classList.remove('show');
  }

  const titleText = document.querySelector('.chat-title-text');
  if (titleText) titleText.textContent = mode === 'deep' ? 'Тихо — разбор' : 'Тихо — друг';

  const msgs = document.getElementById('chatMessages');
  msgs.innerHTML = '';
  state.chatHistory = [];
  showChat();

  if (noteText) {
    appendMsg('user', noteText);
    state.chatHistory.push({ role: 'user', content: noteText });
    const typing = showTyping();
    try {
      const [data] = await Promise.all([
        apiFetch('/chat', { method: 'POST', body: JSON.stringify({ message: noteText, history: [], noteContext: noteText, mode }) }),
        new Promise(r => setTimeout(r, 1200)),
      ]);
      typing.remove();
      appendMsg('ai', data.reply);
      state.chatHistory.push({ role: 'ai', content: data.reply });
    } catch (err) {
      typing.remove();
      appendMsg('ai', 'Не удалось подключиться. Попробуй ещё раз.');
      console.error(err);
    }
  } else {
    const greeting = mode === 'deep'
      ? 'Привет. Я готов помочь разобраться. Расскажи что тебя беспокоит.'
      : 'Привет. Я рядом — просто расскажи что на душе.';
    appendMsg('ai', greeting);
    state.chatHistory.push({ role: 'ai', content: greeting });
  }
}

function backToNote() { showEditor(); }

async function sendChatMessage() {
  const input = document.getElementById('chatInput');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  input.style.height = 'auto';
  document.getElementById('chatSendBtn').disabled = true;
  appendMsg('user', text);
  state.chatHistory.push({ role: 'user', content: text });
  const typing = showTyping();
  try {
    const note = state.notes.find(n => n.id === state.currentNoteId);
    const noteContext = note?.content?.trim() || '';
    const [data] = await Promise.all([
      apiFetch('/chat', { method: 'POST', body: JSON.stringify({ message: text, history: state.chatHistory.slice(-10), noteContext, mode: state.chatMode }) }),
      new Promise(r => setTimeout(r, 1000 + Math.random() * 800)),
    ]);
    typing.remove();
    appendMsg('ai', data.reply);
    state.chatHistory.push({ role: 'ai', content: data.reply });
  } catch (err) {
    typing.remove();
    appendMsg('ai', 'Что-то пошло не так... попробуй ещё раз 🌿');
    console.error(err);
  }
  document.getElementById('chatSendBtn').disabled = false;
  input.focus();
}

function handleChatKey(e) {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChatMessage(); }
}

function autoResize(el) {
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 140) + 'px';
}

// ─── UI HELPERS ──────────────────────────────────────────────────────
function appendMsg(role, text) {
  const msgs = document.getElementById('chatMessages');
  const div = document.createElement('div');
  div.className = `msg msg-${role}`;
  div.textContent = text;
  msgs.appendChild(div);
  msgs.scrollTop = msgs.scrollHeight;
}

function showTyping() {
  const msgs = document.getElementById('chatMessages');
  const div = document.createElement('div');
  div.className = 'typing-dots';
  div.innerHTML = '<div class="t-dot"></div><div class="t-dot"></div><div class="t-dot"></div>';
  msgs.appendChild(div);
  msgs.scrollTop = msgs.scrollHeight;
  return div;
}

function showEmpty() {
  document.getElementById('emptyScreen').style.display = 'flex';
  document.getElementById('editorScreen').style.display = 'none';
  document.getElementById('chatScreen').style.display = 'none';
  document.getElementById('moodsScreen').style.display = 'none';
}

function showEditor() {
  document.getElementById('emptyScreen').style.display = 'none';
  document.getElementById('editorScreen').style.display = 'flex';
  document.getElementById('chatScreen').style.display = 'none';
  document.getElementById('moodsScreen').style.display = 'none';
}

function showChat() {
  document.getElementById('emptyScreen').style.display = 'none';
  document.getElementById('editorScreen').style.display = 'none';
  document.getElementById('chatScreen').style.display = 'flex';
  document.getElementById('moodsScreen').style.display = 'none';
}

function formatDate(str) {
  if (!str) return '';
  return new Date(str).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
}

function logout() {
  localStorage.removeItem('tixo_token');
  localStorage.removeItem('tixo_user');
  window.location.href = '/';
}

// ─── MOBILE SIDEBAR ──────────────────────────────────────────────────
function toggleSidebar() {
  const sidebar = document.getElementById('sidebar');
  sidebar.classList.toggle('open');
  toggleSidebarOverlay(sidebar.classList.contains('open'));
}
function closeSidebarMobile() {
  if (window.innerWidth <= 680) {
    document.getElementById('sidebar').classList.remove('open');
    toggleSidebarOverlay(false);
  }
}
function toggleSidebarOverlay(show) {
  let overlay = document.getElementById('sidebarOverlay');
  if (show && window.innerWidth <= 680) {
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'sidebarOverlay';
      overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.3);z-index:9;transition:opacity 0.25s;';
      overlay.onclick = () => closeSidebarMobile();
      document.body.appendChild(overlay);
    }
    overlay.style.display = 'block';
  } else if (overlay) {
    overlay.style.display = 'none';
  }
}

// ─── MOOD TRACKER ────────────────────────────────────────────────────
const MOOD_EMOJIS = { 1: '😔', 2: '😟', 3: '😐', 4: '🙂', 5: '🤩' };
const MOOD_LABELS = { 1: 'Плохо', 2: 'Неплохо', 3: 'Нормально', 4: 'Хорошо', 5: 'Отлично' };
let moodChart = null;

async function loadTodayMood() {
  // Если сегодня уже отметили — сразу спрятать полоску
  const today = new Date().toISOString().split('T')[0];
  if (localStorage.getItem('tixo_mood_day') === today) {
    hideMoodBar(false);
    return;
  }
  // Проверяем на сервере на случай если отметили в другом браузере
  try {
    const data = await apiFetch('/moods/today');
    if (data.mood) {
      localStorage.setItem('tixo_mood_day', today);
      hideMoodBar(false);
    }
  } catch {}
}

async function saveMood(value) {
  try {
    await apiFetch('/moods', { method: 'POST', body: JSON.stringify({ mood: value }) });
    highlightMoodBtn(value);

    // Показываем подтверждение
    const saved = document.getElementById('moodSaved');
    saved.textContent = MOOD_EMOJIS[value] + ' отмечено';
    saved.classList.add('show');

    // Запоминаем дату
    const today = new Date().toISOString().split('T')[0];
    localStorage.setItem('tixo_mood_day', today);

    // Плавно скрываем через 1.2 секунды
    setTimeout(() => hideMoodBar(true), 1200);
  } catch (err) {
    console.error('Настроение:', err);
  }
}

function hideMoodBar(animate) {
  const bar = document.getElementById('moodBar');
  if (!bar) return;
  if (animate) {
    bar.style.transition = 'opacity 0.4s ease, max-height 0.5s ease, padding 0.5s ease';
    bar.style.opacity = '0';
    bar.style.maxHeight = '0';
    bar.style.paddingTop = '0';
    bar.style.paddingBottom = '0';
    bar.style.overflow = 'hidden';
    setTimeout(() => { bar.style.display = 'none'; }, 500);
  } else {
    bar.style.display = 'none';
  }
}

function highlightMoodBtn(value) {
  document.querySelectorAll('.mood-btn').forEach(btn => {
    btn.classList.toggle('selected', parseInt(btn.dataset.mood) === value);
  });
}

// ─── ANALYTICS SCREEN ────────────────────────────────────────────────
async function showMoods() {
  document.getElementById('emptyScreen').style.display = 'none';
  document.getElementById('editorScreen').style.display = 'none';
  document.getElementById('chatScreen').style.display = 'none';
  document.getElementById('moodsScreen').style.display = 'flex';
  document.querySelector('.btn-sidebar-nav').classList.add('active');
  closeSidebarMobile();

  try {
    const moods = await apiFetch('/moods?days=30');
    renderMoodStats(moods);
    renderMoodChart(moods);
    renderMoodCalendar(moods);
  } catch (err) {
    console.error('Аналитика:', err);
  }
}

function renderMoodStats(moods) {
  if (!moods.length) {
    document.getElementById('moodStats').innerHTML =
      '<div class="mood-stat-card" style="grid-column:1/-1;text-align:center;color:var(--text-muted);padding:24px">Начни отмечать настроение — нажми эмодзи в редакторе заметки</div>';
    return;
  }

  const now = new Date();
  const thisWeekStart = new Date(now); thisWeekStart.setDate(now.getDate() - 6);
  const lastWeekStart = new Date(now); lastWeekStart.setDate(now.getDate() - 13);

  const thisWeek = moods.filter(m => new Date(m.date) >= thisWeekStart);
  const lastWeek = moods.filter(m => new Date(m.date) >= lastWeekStart && new Date(m.date) < thisWeekStart);
  const avg = arr => arr.length ? (arr.reduce((s, m) => s + m.mood, 0) / arr.length).toFixed(1) : null;
  const thisAvg = avg(thisWeek);
  const lastAvg = avg(lastWeek);

  const freq = {};
  moods.forEach(m => freq[m.mood] = (freq[m.mood] || 0) + 1);
  const topMood = Object.entries(freq).sort((a, b) => b[1] - a[1])[0];

  let compareText = 'Недостаточно данных', compareEmoji = '⏳';
  if (thisAvg && lastAvg) {
    const diff = parseFloat(thisAvg) - parseFloat(lastAvg);
    if (diff > 0.2)       { compareText = `Лучше на ${diff.toFixed(1)}`; compareEmoji = '🌱'; }
    else if (diff < -0.2) { compareText = `Хуже на ${Math.abs(diff).toFixed(1)}`; compareEmoji = '🌧'; }
    else                  { compareText = 'Примерно так же'; compareEmoji = '≈'; }
  }

  document.getElementById('statWeek').innerHTML = `
    <div class="stat-emoji">${thisAvg ? MOOD_EMOJIS[Math.round(thisAvg)] : '❓'}</div>
    <div class="stat-label">Среднее за неделю</div>
    <div class="stat-value">${thisAvg || '—'}</div>
    <div class="stat-sub">из 5</div>`;

  document.getElementById('statFrequent').innerHTML = `
    <div class="stat-emoji">${topMood ? MOOD_EMOJIS[topMood[0]] : '❓'}</div>
    <div class="stat-label">Чаще всего</div>
    <div class="stat-value">${topMood ? MOOD_LABELS[topMood[0]] : '—'}</div>
    <div class="stat-sub">${topMood ? topMood[1] + ' раз' : ''}</div>`;

  document.getElementById('statCompare').innerHTML = `
    <div class="stat-emoji">${compareEmoji}</div>
    <div class="stat-label">Vs прошлой неделей</div>
    <div class="stat-value" style="font-size:16px">${compareText}</div>`;
}

function renderMoodChart(moods) {
  const canvas = document.getElementById('moodChart');
  const ctx = canvas.getContext('2d');
  if (moodChart) { moodChart.destroy(); moodChart = null; }

  if (!moods.length) return;

  const colors = ['#ffd5d5','#ffe8cc','#fff3cc','#d9f0d9','#c8e8ff'];

  moodChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels: moods.map(m => new Date(m.date).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })),
      datasets: [{
        data: moods.map(m => m.mood),
        borderColor: '#7a9eb5',
        backgroundColor: 'rgba(122,158,181,0.07)',
        borderWidth: 2.5,
        pointBackgroundColor: moods.map(m => colors[m.mood - 1]),
        pointBorderColor: '#7a9eb5',
        pointBorderWidth: 1.5,
        pointRadius: 6,
        pointHoverRadius: 8,
        tension: 0.4,
        fill: true,
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: c => MOOD_EMOJIS[c.parsed.y] + ' ' + MOOD_LABELS[c.parsed.y] } }
      },
      scales: {
        y: {
          min: 0.5, max: 5.5,
          ticks: { stepSize: 1, callback: v => MOOD_EMOJIS[v] || '', font: { size: 16 } },
          grid: { color: 'rgba(0,0,0,0.04)' }
        },
        x: { grid: { display: false }, ticks: { font: { size: 11 }, color: '#9b9189' } }
      }
    }
  });
}

function renderMoodCalendar(moods) {
  const moodMap = {};
  moods.forEach(m => moodMap[m.date] = m.mood);

  const now = new Date();
  const todayKey = now.toISOString().split('T')[0];

  // Строим полные недели за 30 дней
  const days = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    days.push(d);
  }

  // Добавляем пустые ячейки в начале (чтобы начальный день был понедельником)
  const firstDay = days[0].getDay(); // 0=Вс, 1=Пн...
  const offset = firstDay === 0 ? 6 : firstDay - 1; // сдвиг на Пн

  const cal = document.getElementById('moodCalendar');
  cal.innerHTML = `
    <div class="calendar-header">
      <div class="calendar-title">Настроения — 30 дней</div>
      <div class="calendar-legend">
        <div class="legend-item"><div class="legend-dot" style="background:#ffbfbf"></div>плохо</div>
        <div class="legend-item"><div class="legend-dot" style="background:#ffeaa0"></div>нормально</div>
        <div class="legend-item"><div class="legend-dot" style="background:#a8d8ff"></div>отлично</div>
      </div>
    </div>
    <div class="calendar-weekdays">
      ${'ПнВтСрЧтПтСбВс'.match(/.{2}/g).map(d => `<div class="cal-weekday">${d}</div>`).join('')}
    </div>
    <div class="calendar-grid" id="calGrid"></div>
  `;

  const grid = document.getElementById('calGrid');

  // Пустые ячейки до первого дня
  for (let i = 0; i < offset; i++) {
    const empty = document.createElement('div');
    empty.className = 'cal-day empty';
    grid.appendChild(empty);
  }

  days.forEach(d => {
    const key = d.toISOString().split('T')[0];
    const mood = moodMap[key];
    const isToday = key === todayKey;
    const div = document.createElement('div');
    div.className = `cal-day ${mood ? 'cal-m' + mood + ' has-mood' : 'empty'}${isToday ? ' today-marker' : ''}`;
    div.innerHTML = `
      <div class="cal-day-num">${d.getDate()}</div>
      ${mood ? `<div class="cal-day-emoji">${MOOD_EMOJIS[mood]}</div>` : ''}
    `;
    div.title = d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }) + (mood ? ' — ' + MOOD_LABELS[mood] : ' — нет записи');
    grid.appendChild(div);
  });
}

// ─── DEV TOOLS ─────────────────────────────────────────────────
function toggleDevPanel() {
  const panel = document.getElementById('devPanel');
  panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
}

function devResetMood() {
  // Сбрасываем localStorage — полоска появится снова
  localStorage.removeItem('tixo_mood_day');
  const bar = document.getElementById('moodBar');
  bar.style.cssText = ''; // сбрасываем все inline-стили
  bar.style.display = 'flex';
  document.querySelectorAll('.mood-btn').forEach(b => b.classList.remove('selected'));
  document.getElementById('moodSaved').classList.remove('show');
  console.log('✅ Настроение сброшено — полоска снова видна');
}

async function devFillMoods() {
  const token = localStorage.getItem('tixo_token');
  let filled = 0;
  for (let i = 29; i >= 1; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const date = d.toISOString().split('T')[0];
    const mood = Math.floor(Math.random() * 5) + 1;
    try {
      await fetch(`${API}/moods/dev`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ mood, date })
      });
      filled++;
    } catch {}
  }
  console.log(`✅ Заполнено ${filled} дней`);
  showMoods();
}

async function devClearMoods() {
  if (!confirm('Очистить все настроения?')) return;
  await apiFetch('/moods/clear', { method: 'DELETE' });
  localStorage.removeItem('tixo_mood_day');
  console.log('✅ Настроения очищены');
  showMoods();
}

// ─── START ───────────────────────────────────────────────────────────
init();
