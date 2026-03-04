// ─── AUTH MODAL ─────────────────────────────────────────────────────

const API_URL = '/api';

// Если уже залогинен — показываем "Мой дневник" + "Выход"
function checkAuth() {
  const token = localStorage.getItem('tixo_token');
  if (token) {
    const navCta = document.querySelector('.nav-cta');
    if (navCta) {
      navCta.textContent = 'Мой дневник';
      navCta.onclick = (e) => { e.preventDefault(); window.location.href = 'app.html'; };
    }
    const navLogin = document.querySelector('.nav-login');
    if (navLogin) {
      navLogin.textContent = 'Выход';
      navLogin.onclick = (e) => {
        e.preventDefault();
        localStorage.removeItem('tixo_token');
        localStorage.removeItem('tixo_user');
        window.location.reload();
      };
    }
  }
}

function openAuth() {
  event?.preventDefault();
  // Если залогинен — сразу в дневник
  if (localStorage.getItem('tixo_token')) {
    window.location.href = 'app.html';
    return;
  }
  document.getElementById('authOverlay').classList.add('open');
  document.body.style.overflow = 'hidden';
}

function closeAuth(e) {
  if (e && e.target !== e.currentTarget) return;
  document.getElementById('authOverlay').classList.remove('open');
  document.body.style.overflow = '';
}

let tgPollInterval = null;

async function authViaTelegram() {
  const btn = document.querySelector('.btn-telegram');
  btn.disabled = true;
  btn.textContent = 'Подключаюсь...';

  try {
    // Получаем код и ссылку на бота
    const res = await fetch(`${API_URL}/auth/telegram/init`);
    const { code, url } = await res.json();

    // Открываем бота в новой вкладке
    window.open(url, '_blank');

    btn.textContent = 'Жду подтверждение в Telegram...';

    // Опрашиваем сервер каждые 2 секунды
    tgPollInterval = setInterval(async () => {
      try {
        const checkRes = await fetch(`${API_URL}/auth/telegram/check/${code}`);
        const data = await checkRes.json();

        if (data.status === 'ok') {
          clearInterval(tgPollInterval);
          localStorage.setItem('tixo_token', data.token);
          localStorage.setItem('tixo_user', JSON.stringify(data.user));
          window.location.href = 'app.html';
        }
      } catch { /* ждём дальше */ }
    }, 2000);

    // Таймаут 5 минут
    setTimeout(() => {
      if (tgPollInterval) {
        clearInterval(tgPollInterval);
        btn.disabled = false;
        btn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M11.944 0A12 12 0 1 0 24 12.056A12.014 12.014 0 0 0 11.944 0Zm5.654 7.672L15.3 18.451c-.137.595-.502.743-.988.467l-2.775-2.045l-1.34 1.29c-.148.148-.273.273-.56.273l.2-2.82l5.13-4.637c.223-.196-.049-.306-.346-.11L8.3 14.593l-2.727-.849c-.593-.186-.604-.593.124-.878l10.66-4.11c.493-.184.927.12.765.878h-.023Z"/></svg> Продолжить через Telegram';
      }
    }, 5 * 60 * 1000);

  } catch {
    alert('Сервер не отвечает. Открой через http://127.0.0.1:3001');
    btn.disabled = false;
    btn.textContent = 'Продолжить через Telegram';
  }
}

// ─── GOOGLE AUTH ────────────────────────────────────────────────────
let googleReady = false;

async function initGoogle() {
  try {
    const res = await fetch(`${API_URL}/auth/google/client-id`);
    const { clientId } = await res.json();
    if (!clientId) {
      document.getElementById('btnGoogle').style.display = 'none';
      return;
    }

    // Загружаем Google Identity Services
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.onload = () => {
      google.accounts.id.initialize({
        client_id: clientId,
        callback: handleGoogleResponse,
      });
      googleReady = true;
    };
    document.head.appendChild(script);
  } catch {
    document.getElementById('btnGoogle').style.display = 'none';
  }
}

function authViaGoogle() {
  if (!googleReady) {
    alert('Google ещё загружается, попробуй через секунду');
    return;
  }
  google.accounts.id.prompt();
}

async function handleGoogleResponse(response) {
  try {
    const res = await fetch(`${API_URL}/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: response.credential }),
    });
    const data = await res.json();

    if (data.token) {
      localStorage.setItem('tixo_token', data.token);
      localStorage.setItem('tixo_user', JSON.stringify(data.user));
      window.location.href = 'app.html';
    } else {
      alert('Ошибка: ' + (data.error || 'неизвестная'));
    }
  } catch {
    alert('Ошибка подключения к серверу');
  }
}

initGoogle();

// Закрытие по Escape
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeAuth();
});

checkAuth();

// ─── DEMO CHAT (умные заготовленные ответы) ──────────────────────────
// Реальный AI подключается на бэкенде — для лендинга используем
// контекстные ответы которые выглядят живыми

const demoHistory = [];

const responses = {
  greetings: [
    "Привет. Рада что ты здесь. Как ты сейчас?",
    "Привет. Я слушаю — что у тебя на душе?",
  ],
  anxiety: [
    "Тревога — это тяжело. Расскажи мне больше, что именно тебя беспокоит?",
    "Звучит непросто. Эта тревога появилась недавно или она давно с тобой?",
    "Я слышу тебя. Иногда просто выговориться уже помогает. Что сейчас происходит?",
  ],
  tired: [
    "Усталость копится незаметно, а потом накрывает. Ты давно так себя чувствуешь?",
    "Похоже, ты очень устал. Один тяжёлый день не делает тебя слабым — он просто был тяжёлым.",
    "Отдых — это не слабость. Когда ты последний раз по-настоящему отдыхал?",
  ],
  sad: [
    "Грусть — это нормально. Ты не обязан быть в порядке каждый день.",
    "Я здесь. Расскажи мне что случилось, если хочешь.",
    "Иногда не нужно ничего делать — просто побыть с этим чувством. Я рядом.",
  ],
  lonely: [
    "Одиночество бывает очень громким внутри. Ты не один прямо сейчас.",
    "Сложно когда не с кем поговорить. Хорошо что ты написал — я здесь.",
    "Я слушаю. Тебе не нужно справляться с этим в тишине.",
  ],
  work: [
    "Работа отнимает много сил. Ты сейчас перегружен или что-то конкретное давит?",
    "Звучит как выгорание. Когда последний раз ты делал что-то только для себя?",
    "Иногда мы так много требуем от себя... Ты строг к себе?",
  ],
  default: [
    "Расскажи мне больше — я хочу понять.",
    "Как ты с этим справляешься?",
    "Это звучит непросто. Ты давно так себя чувствуешь?",
    "Я слышу тебя. Что для тебя сейчас самое тяжёлое в этом?",
    "Спасибо что доверяешь мне это. Что ещё происходит?",
  ]
};

function getSmartReply(text) {
  const t = text.toLowerCase();
  
  if (/привет|здравствуй|добрый|хай|hi/.test(t)) {
    return random(responses.greetings);
  }
  if (/тревог|страшно|боюсь|паника|нервн|беспоко/.test(t)) {
    return random(responses.anxiety);
  }
  if (/устал|нет сил|выгор|сил нет|измотан/.test(t)) {
    return random(responses.tired);
  }
  if (/грустн|плохо|плачу|плакал|тоскл|печаль/.test(t)) {
    return random(responses.sad);
  }
  if (/один|одинок|некому|не с кем|никого/.test(t)) {
    return random(responses.lonely);
  }
  if (/работ|начальник|коллег|уволь|карьер/.test(t)) {
    return random(responses.work);
  }
  return random(responses.default);
}

function random(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

// ─── ОТПРАВКА ────────────────────────────────────────────────────────
async function sendDemo() {
  const input = document.getElementById('demoInput');
  const text = input.value.trim();
  if (!text) return;

  input.value = '';
  document.getElementById('demoSend').disabled = true;

  appendDemoMsg('user', text);
  demoHistory.push(text);

  const typing = showTyping();

  // Небольшая задержка для реалистичности
  await new Promise(r => setTimeout(r, 900 + Math.random() * 600));

  typing.remove();
  const reply = getSmartReply(text);
  appendDemoMsg('ai', reply);

  document.getElementById('demoSend').disabled = false;
  input.focus();
}

function appendDemoMsg(role, text) {
  const msgs = document.getElementById('demoMessages');
  const wrap = document.createElement('div');
  wrap.className = `d-msg ${role === 'user' ? 'user' : 'ai'}`;

  const av = document.createElement('div');
  av.className = `d-avatar ${role === 'user' ? 'user-av' : 'ai-av'}`;
  av.textContent = role === 'user' ? 'Я' : 'Т';

  const bubble = document.createElement('div');
  bubble.className = 'd-bubble';
  bubble.textContent = text;

  wrap.appendChild(av);
  wrap.appendChild(bubble);
  msgs.appendChild(wrap);
  msgs.scrollTop = msgs.scrollHeight;
}

function showTyping() {
  const msgs = document.getElementById('demoMessages');
  const div = document.createElement('div');
  div.className = 'typing-indicator';
  div.innerHTML = '<div class="t-dot"></div><div class="t-dot"></div><div class="t-dot"></div>';
  msgs.appendChild(div);
  msgs.scrollTop = msgs.scrollHeight;
  return div;
}

// Enter для отправки
document.getElementById('demoInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') sendDemo();
});

// ─── SCROLL REVEAL ────────────────────────────────────────────────────
const observer = new IntersectionObserver(entries => {
  entries.forEach(e => {
    if (e.isIntersecting) {
      e.target.classList.add('visible');
      observer.unobserve(e.target);
    }
  });
}, { threshold: 0.1 });

document.querySelectorAll('.step, .feature-card, .dialog-card, .why-card, .plan').forEach(el => {
  el.classList.add('reveal');
  observer.observe(el);
});

// ─── SMOOTH NAV ───────────────────────────────────────────────────────
document.querySelectorAll('a[href^="#"]').forEach(a => {
  a.addEventListener('click', e => {
    const target = document.querySelector(a.getAttribute('href'));
    if (target) {
      e.preventDefault();
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
});
