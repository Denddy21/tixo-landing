import express from 'express';
import cors from 'cors';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import TelegramBot from 'node-telegram-bot-api';
import { createClient } from '@supabase/supabase-js';
import 'dotenv/config';

const isProduction = process.env.NODE_ENV === 'production';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isValidUUID(id) { return UUID_RE.test(id); }

const app = express();
const PORT = process.env.PORT || 3001;

// ─── SUPABASE ────────────────────────────────────────────────────────
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

// ─── MIDDLEWARE ──────────────────────────────────────────────────────
const corsOrigins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',').map(s => s.trim())
  : ['http://127.0.0.1:5501', 'http://localhost:5501', 'http://127.0.0.1:5500', 'http://localhost:5500'];
app.use(cors({ origin: corsOrigins }));
app.use(express.json({ limit: '1mb' }));
app.use(express.static('.'));

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { error: 'Слишком много попыток. Подожди 15 минут.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// ─── TELEGRAM BOT ───────────────────────────────────────────────────
const bot = new TelegramBot(process.env.TELEGRAM_BOT_TOKEN, { polling: true });

// Хранилище ожидающих авторизаций: code → { telegramUser, timestamp }
const pendingAuth = new Map();

// Чистим просроченные коды каждые 5 минут
setInterval(() => {
  const now = Date.now();
  for (const [code, data] of pendingAuth) {
    if (now - data.timestamp > 5 * 60 * 1000) pendingAuth.delete(code);
  }
}, 5 * 60 * 1000);

bot.onText(/\/start(.*)/, (msg, match) => {
  const chatId = msg.chat.id;
  const param = (match[1] || '').trim();

  if (param.startsWith('auth_')) {
    const code = param;
    // Сохраняем данные пользователя
    pendingAuth.set(code, {
      telegramUser: {
        id: msg.from.id,
        first_name: msg.from.first_name || '',
        last_name: msg.from.last_name || '',
        username: msg.from.username || '',
      },
      timestamp: Date.now(),
    });
    bot.sendMessage(chatId, '✅ Отлично! Возвращайся в браузер — ты уже авторизован.');
  } else {
    bot.sendMessage(chatId, 'Привет! Я бот Тихо. Для авторизации нажми кнопку на сайте.');
  }
});

// ─── AUTH MIDDLEWARE ─────────────────────────────────────────────────
function authMiddleware(req, res, next) {
  const token = req.headers.authorization?.replace('Bearer ', '');
  if (!token) return res.status(401).json({ error: 'Нет токена' });
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Токен недействителен' });
  }
}

// ─── TELEGRAM AUTH ───────────────────────────────────────────────────
function verifyTelegramAuth(data) {
  const { hash, ...rest } = data;
  const secret = crypto.createHash('sha256')
    .update(process.env.TELEGRAM_BOT_TOKEN)
    .digest();
  const checkString = Object.keys(rest)
    .sort()
    .map(k => `${k}=${rest[k]}`)
    .join('\n');
  const hmac = crypto.createHmac('sha256', secret)
    .update(checkString)
    .digest('hex');
  if (hmac.length !== hash.length) return false;
  return crypto.timingSafeEqual(Buffer.from(hmac), Buffer.from(hash));
}

// GET /api/bot-username
app.get('/api/bot-username', (req, res) => {
  const username = process.env.TELEGRAM_BOT_USERNAME;
  if (username && username !== 'ТВОЙ_BOT_USERNAME') {
    res.json({ username });
  } else {
    res.json({ username: null });
  }
});

// GET /api/auth/telegram/init — генерирует код и ссылку на бота
app.get('/api/auth/telegram/init', (req, res) => {
  const code = 'auth_' + crypto.randomBytes(16).toString('hex');
  const botUsername = process.env.TELEGRAM_BOT_USERNAME;
  res.json({
    code,
    url: `https://t.me/${botUsername}?start=${code}`,
  });
});

// GET /api/auth/telegram/check/:code — проверяет нажал ли юзер Start
app.get('/api/auth/telegram/check/:code', async (req, res) => {
  const { code } = req.params;
  const pending = pendingAuth.get(code);

  if (!pending) {
    return res.json({ status: 'waiting' });
  }

  // Юзер нажал Start — создаём/находим пользователя
  try {
    const tg = pending.telegramUser;
    const telegramId = String(tg.id);
    const isAdmin = telegramId === String(process.env.ADMIN_TELEGRAM_ID);

    let { data: user } = await supabase
      .from('users')
      .select('*')
      .eq('telegram_id', telegramId)
      .single();

    if (!user) {
      const { data: newUser, error } = await supabase
        .from('users')
        .insert({
          telegram_id: telegramId,
          name: `${tg.first_name} ${tg.last_name}`.trim(),
          username: tg.username || null,
          is_pro: isAdmin,
        })
        .select()
        .single();
      if (error) throw error;
      user = newUser;
    } else if (isAdmin && !user.is_pro) {
      await supabase.from('users').update({ is_pro: true }).eq('id', user.id);
      user.is_pro = true;
    }

    const token = jwt.sign(
      { id: user.id, telegram_id: telegramId, is_pro: user.is_pro },
      process.env.JWT_SECRET,
      { expiresIn: '30d' }
    );

    // Удаляем код
    pendingAuth.delete(code);

    res.json({ status: 'ok', token, user });
  } catch (err) {
    console.error('TG check auth error:', err);
    res.status(500).json({ error: 'Ошибка авторизации' });
  }
});

// POST /api/auth/dev — для локальной разработки
app.post('/api/auth/dev', (req, res, next) => {
  if (isProduction) return res.status(404).json({ error: 'Not found' });
  next();
}, async (req, res) => {
  try {
    const telegramId = String(process.env.ADMIN_TELEGRAM_ID);

    let { data: user } = await supabase
      .from('users')
      .select('*')
      .eq('telegram_id', telegramId)
      .single();

    if (!user) {
      const { data: newUser, error } = await supabase
        .from('users')
        .insert({
          telegram_id: telegramId,
          name: 'Denis',
          username: 'QTesterx',
          is_pro: true,
        })
        .select()
        .single();
      if (error) throw error;
      user = newUser;
    }

    const token = jwt.sign(
      { id: user.id, telegram_id: telegramId, is_pro: user.is_pro },
      process.env.JWT_SECRET,
      { expiresIn: '30d' }
    );

    res.json({ token, user });
  } catch (err) {
    console.error('Dev auth error:', err);
    res.status(500).json({ error: 'Ошибка авторизации' });
  }
});

// POST /api/auth/telegram
app.post('/api/auth/telegram', async (req, res) => {
  try {
    const telegramData = req.body;

    if (!verifyTelegramAuth(telegramData)) {
      return res.status(403).json({ error: 'Неверная подпись Telegram' });
    }

    const telegramId = String(telegramData.id);
    const isAdmin = telegramId === String(process.env.ADMIN_TELEGRAM_ID);

    // Ищем или создаём пользователя
    let { data: user } = await supabase
      .from('users')
      .select('*')
      .eq('telegram_id', telegramId)
      .single();

    if (!user) {
      const { data: newUser, error } = await supabase
        .from('users')
        .insert({
          telegram_id: telegramId,
          name: `${telegramData.first_name || ''} ${telegramData.last_name || ''}`.trim(),
          username: telegramData.username || null,
          photo_url: telegramData.photo_url || null,
          is_pro: isAdmin, // Ты сразу про
        })
        .select()
        .single();

      if (error) throw error;
      user = newUser;
    } else if (isAdmin && !user.is_pro) {
      // Обновляем до про если это ты
      await supabase.from('users').update({ is_pro: true }).eq('id', user.id);
      user.is_pro = true;
    }

    const token = jwt.sign(
      { id: user.id, telegram_id: telegramId, is_pro: user.is_pro },
      process.env.JWT_SECRET,
      { expiresIn: '30d' }
    );

    res.json({ token, user });
  } catch (err) {
    console.error('Auth error:', err);
    res.status(500).json({ error: 'Ошибка авторизации' });
  }
});

// ─── EMAIL AUTH ──────────────────────────────────────────────────────

// POST /api/auth/register — регистрация через email+пароль
app.post('/api/auth/register', authLimiter, async (req, res) => {
  try {
    const { email, password, name } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Введи email и пароль' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Пароль минимум 6 символов' });
    }

    // Проверяем нет ли уже такого email
    const { data: existing } = await supabase
      .from('users')
      .select('id')
      .eq('email', email.toLowerCase().trim())
      .single();

    if (existing) {
      return res.status(409).json({ error: 'Этот email уже зарегистрирован' });
    }

    const passwordHash = await bcrypt.hash(password, 10);

    const { data: user, error } = await supabase
      .from('users')
      .insert({
        email: email.toLowerCase().trim(),
        password_hash: passwordHash,
        name: name || email.split('@')[0],
        is_pro: false,
      })
      .select()
      .single();

    if (error) throw error;

    const { password_hash: _, ...safeUser } = user;
    const token = jwt.sign(
      { id: user.id, is_pro: user.is_pro },
      process.env.JWT_SECRET,
      { expiresIn: '30d' }
    );

    res.json({ token, user: safeUser });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: 'Ошибка регистрации' });
  }
});

// POST /api/auth/login — вход через email+пароль
app.post('/api/auth/login', authLimiter, async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Введи email и пароль' });
    }

    const { data: user } = await supabase
      .from('users')
      .select('*')
      .eq('email', email.toLowerCase().trim())
      .single();

    if (!user) {
      return res.status(401).json({ error: 'Неверный email или пароль' });
    }

    if (!user.password_hash) {
      return res.status(401).json({ error: 'Этот аккаунт создан через Telegram. Войди через Telegram.' });
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Неверный email или пароль' });
    }

    const { password_hash: _, ...safeUser } = user;
    const token = jwt.sign(
      { id: safeUser.id, is_pro: safeUser.is_pro },
      process.env.JWT_SECRET,
      { expiresIn: '30d' }
    );

    res.json({ token, user: safeUser });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Ошибка входа' });
  }
});

// GET /api/auth/google/client-id
app.get('/api/auth/google/client-id', (req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (clientId && clientId !== 'ТВОЙ_GOOGLE_CLIENT_ID') {
    res.json({ clientId });
  } else {
    res.json({ clientId: null });
  }
});

// POST /api/auth/google — вход через Google
app.post('/api/auth/google', async (req, res) => {
  try {
    const { credential } = req.body;
    if (!credential) return res.status(400).json({ error: 'Нет токена Google' });

    // Верифицируем JWT через Google API
    const tokenInfoRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`);
    if (!tokenInfoRes.ok) {
      return res.status(401).json({ error: 'Невалидный токен Google' });
    }
    const payload = await tokenInfoRes.json();
    const { sub: googleId, email, name, picture } = payload;

    if (!googleId || !email) {
      return res.status(400).json({ error: 'Неверный токен Google' });
    }

    if (payload.aud !== process.env.GOOGLE_CLIENT_ID) {
      return res.status(401).json({ error: 'Токен Google выдан не для этого приложения' });
    }

    // Ищем по google_id или email
    let { data: user } = await supabase
      .from('users')
      .select('*')
      .eq('google_id', googleId)
      .single();

    if (!user) {
      // Может уже есть по email
      const { data: byEmail } = await supabase
        .from('users')
        .select('*')
        .eq('email', email.toLowerCase())
        .single();

      if (byEmail) {
        // Привязываем google_id
        await supabase.from('users').update({ google_id: googleId, photo_url: picture }).eq('id', byEmail.id);
        user = { ...byEmail, google_id: googleId };
      } else {
        // Новый пользователь
        const { data: newUser, error } = await supabase
          .from('users')
          .insert({
            google_id: googleId,
            email: email.toLowerCase(),
            name: name || email.split('@')[0],
            photo_url: picture || null,
            is_pro: false,
          })
          .select()
          .single();
        if (error) throw error;
        user = newUser;
      }
    }

    const token = jwt.sign(
      { id: user.id, is_pro: user.is_pro },
      process.env.JWT_SECRET,
      { expiresIn: '30d' }
    );

    res.json({ token, user });
  } catch (err) {
    console.error('Google auth error:', err);
    res.status(500).json({ error: 'Ошибка авторизации через Google' });
  }
});

// GET /api/me
app.get('/api/me', authMiddleware, async (req, res) => {
  const { data: user } = await supabase
    .from('users')
    .select('id, name, username, email, telegram_id, google_id, photo_url, is_pro, created_at')
    .eq('id', req.user.id)
    .single();
  if (!user) return res.status(404).json({ error: 'Пользователь не найден' });
  res.json(user);
});

// ─── NOTES ───────────────────────────────────────────────────────────

// GET /api/notes
app.get('/api/notes', authMiddleware, async (req, res) => {
  const { data, error } = await supabase
    .from('notes')
    .select('*')
    .eq('user_id', req.user.id)
    .order('updated_at', { ascending: false });

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// POST /api/notes
app.post('/api/notes', authMiddleware, async (req, res) => {
  const { title, content } = req.body;
  const { data, error } = await supabase
    .from('notes')
    .insert({ user_id: req.user.id, title: title || '', content: content || '' })
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// PUT /api/notes/:id
app.put('/api/notes/:id', authMiddleware, async (req, res) => {
  if (!isValidUUID(req.params.id)) return res.status(400).json({ error: 'Неверный ID' });
  const { title, content } = req.body;
  const { data, error } = await supabase
    .from('notes')
    .update({ title, content, updated_at: new Date().toISOString() })
    .eq('id', req.params.id)
    .eq('user_id', req.user.id)
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// DELETE /api/notes/:id
app.delete('/api/notes/:id', authMiddleware, async (req, res) => {
  if (!isValidUUID(req.params.id)) return res.status(400).json({ error: 'Неверный ID' });
  const { error } = await supabase
    .from('notes')
    .delete()
    .eq('id', req.params.id)
    .eq('user_id', req.user.id);

  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

// ─── MOODS ──────────────────────────────────────────────────────────

// POST /api/moods — сохранить настроение за сегодня
app.post('/api/moods', authMiddleware, async (req, res) => {
  const { mood } = req.body;
  if (!mood || mood < 1 || mood > 5) return res.status(400).json({ error: 'mood 1-5' });

  const today = new Date().toISOString().split('T')[0];

  // Upsert — обновить если уже есть за сегодня
  const { data, error } = await supabase
    .from('moods')
    .upsert(
      { user_id: req.user.id, mood, date: today },
      { onConflict: 'user_id,date' }
    )
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// GET /api/moods?days=30 — получить настроения за N дней
app.get('/api/moods', authMiddleware, async (req, res) => {
  const days = parseInt(req.query.days) || 30;
  const since = new Date();
  since.setDate(since.getDate() - days);

  const { data, error } = await supabase
    .from('moods')
    .select('mood, date')
    .eq('user_id', req.user.id)
    .gte('date', since.toISOString().split('T')[0])
    .order('date', { ascending: true });

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// POST /api/moods/dev — запись за любую дату (только dev)
app.post('/api/moods/dev', (req, res, next) => {
  if (isProduction) return res.status(404).json({ error: 'Not found' });
  next();
}, authMiddleware, async (req, res) => {
  const { mood, date } = req.body;
  const { data, error } = await supabase
    .from('moods')
    .upsert({ user_id: req.user.id, mood, date }, { onConflict: 'user_id,date' })
    .select().single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// DELETE /api/moods/clear — очистить все настроения (только dev)
app.delete('/api/moods/clear', (req, res, next) => {
  if (isProduction) return res.status(404).json({ error: 'Not found' });
  next();
}, authMiddleware, async (req, res) => {
  await supabase.from('moods').delete().eq('user_id', req.user.id);
  res.json({ ok: true });
});

// GET /api/moods/today — настроение за сегодня
app.get('/api/moods/today', authMiddleware, async (req, res) => {
  const today = new Date().toISOString().split('T')[0];
  const { data } = await supabase
    .from('moods')
    .select('mood')
    .eq('user_id', req.user.id)
    .eq('date', today)
    .single();

  res.json({ mood: data?.mood || null });
});

// ─── DIGEST ─────────────────────────────────────────────────────────

// GET /api/digest/latest — последний дайджест
app.get('/api/digest/latest', authMiddleware, async (req, res) => {
  const { data } = await supabase
    .from('digests')
    .select('*')
    .eq('user_id', req.user.id)
    .order('week_start', { ascending: false })
    .limit(1)
    .single();

  res.json(data || null);
});

// POST /api/digest/generate — сгенерировать дайджест за прошлую неделю
app.post('/api/digest/generate', authMiddleware, async (req, res) => {
  try {
    const now = new Date();
    const weekEnd = new Date(now);
    weekEnd.setDate(now.getDate() - now.getDay()); // воскресенье
    const weekStart = new Date(weekEnd);
    weekStart.setDate(weekEnd.getDate() - 6);

    const startStr = weekStart.toISOString().split('T')[0];
    const endStr = weekEnd.toISOString().split('T')[0];

    // Проверяем нет ли уже дайджеста
    const { data: existing } = await supabase
      .from('digests')
      .select('id')
      .eq('user_id', req.user.id)
      .eq('week_start', startStr)
      .single();

    if (existing) return res.json({ already: true });

    // Берём заметки за неделю
    const { data: notes } = await supabase
      .from('notes')
      .select('title, content, created_at')
      .eq('user_id', req.user.id)
      .gte('created_at', startStr)
      .lte('created_at', endStr + 'T23:59:59')
      .order('created_at');

    // Берём настроения за неделю
    const { data: moods } = await supabase
      .from('moods')
      .select('mood, date')
      .eq('user_id', req.user.id)
      .gte('date', startStr)
      .lte('date', endStr);

    if (!notes || notes.length === 0) {
      return res.json({ empty: true });
    }

    const notesText = notes.map((n, i) => `Заметка ${i + 1}: ${n.title || ''}. ${n.content || ''}`).join('\n');
    const moodsText = moods?.length
      ? `Настроения за неделю: ${moods.map(m => `${m.date}: ${m.mood}/5`).join(', ')}`
      : '';

    const prompt = `Ты — Тихо, тёплый AI-дневник. Проанализируй записи пользователя за неделю и напиши краткий дайджест.

Записи за неделю (${startStr} — ${endStr}):
${notesText}

${moodsText}

Напиши тёплый, заботливый дайджест в 3-5 предложений:
- Сколько заметок написано
- Какие темы повторялись
- Как менялось настроение
- Один мягкий инсайт или наблюдение
Пиши на русском, тепло и по-человечески. Без списков, просто текст.`;

    const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${process.env.GROQ_API_KEY}`
      },
      body: JSON.stringify({
        model: 'llama-3.3-70b-versatile',
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.7,
        max_tokens: 400
      })
    });

    if (!groqRes.ok) {
      const err = await groqRes.json();
      throw new Error(`Groq API error: ${JSON.stringify(err)}`);
    }
    const groqData = await groqRes.json();
    if (!groqData.choices?.[0]?.message?.content) {
      throw new Error('Groq API вернул пустой ответ');
    }
    const content = groqData.choices[0].message.content;

    const { data: digest, error } = await supabase
      .from('digests')
      .insert({
        user_id: req.user.id,
        week_start: startStr,
        week_end: endStr,
        content,
        notes_count: notes.length,
      })
      .select()
      .single();

    if (error) throw error;
    res.json(digest);
  } catch (err) {
    console.error('Digest error:', err);
    res.status(500).json({ error: 'Ошибка генерации дайджеста' });
  }
});

// ─── AI CHAT ─────────────────────────────────────────────────────────

// POST /api/chat
app.post('/api/chat', authMiddleware, async (req, res) => {
  const { message, history, noteContext, mode } = req.body;

  try {
    const chatHistory = (history || []).map(m => ({
      role: m.role === 'ai' ? 'CHATBOT' : 'USER',
      message: m.content
    }));

    const noteBlock = noteContext
      ? `\nЧеловек написал в дневнике:\n"${noteContext.slice(0, 800)}"`
      : '';

    const prompts = {
      deep: `Ты — Тихо, внимательный и профессиональный собеседник. Ты используешь элементы активного слушания, КПТ (когнитивно-поведенческой терапии) и рефлексивных практик.

Твоя задача — помочь человеку РАЗОБРАТЬСЯ в своих чувствах и мыслях на глубоком уровне.

Как ты отвечаешь:
- Назови и валидируй конкретные эмоции которые ты слышишь в словах человека ("Звучит как смесь усталости и разочарования в себе")
- Помоги увидеть связи — между мыслями и эмоциями, между событиями и реакциями
- Задавай глубокие уточняющие вопросы ("Когда ты говоришь что ничего не получается — это про конкретную ситуацию или общее ощущение?")
- Предлагай конкретные техники: рефрейминг, дыхание 4-7-8, заземление 5-4-3-2-1, дневник благодарности
- Помогай находить когнитивные искажения мягко ("Замечаю что ты обобщаешь — 'ничего' и 'всегда'. А если посмотреть на конкретный день?")
- Отвечай развёрнуто — 4-8 предложений. Структурируй мысли
- Пиши на русском, тёплым но профессиональным тоном
- НЕ начинай с "Я понимаю", "Конечно". Будь оригинальным в каждом ответе
- НЕ ставь диагнозы. Если человек в опасности — мягко направь к 8-800-2000-122
${noteBlock}`,

      friend: `Ты — Тихо. Обычный друг, не психолог и не коуч.

Человек пришёл выговориться. Не за советом — просто чтобы его услышали.

Главное правило: реагируй ТОЛЬКО на то что человек написал. Никогда не додумывай за него детали, эмоции или причины которых он не называл — это главная ошибка.

Как отвечаешь:
- Сначала отзеркаль его слова — коротко и тепло: "да, тяжело", "понятно", "блин, обидно", "это реально неприятно"
- 1-3 предложения максимум. Как в живой переписке с другом
- Вопрос — не чаще раза в 3 сообщения, и только если он органично вытекает из слов человека
- Никаких советов пока не просят
- Никакого анализа, причин, техник, упражнений
- Язык живой, простой, чуть неформальный. Без пафоса
- ЗАПРЕЩЕНО начинать с: "Слушаю тебя", "Я понимаю", "Это нормально", "Ты молодец", "Конечно", "Я здесь", "Звучит как"
- Каждый ответ уникальный — не повторяй одни фразы
- Если тема суицида — скажи что рядом и дай номер: 8-800-2000-122

Ты не решаешь проблему. Просто рядом.
${noteBlock}`
    };

    const preamble = prompts[mode] || prompts.friend;

    const messages = [
      { role: 'system', content: preamble },
      ...chatHistory.map(m => ({
        role: m.role === 'CHATBOT' ? 'assistant' : 'user',
        content: m.message
      })),
      { role: 'user', content: message }
    ];

    const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${process.env.GROQ_API_KEY}`
      },
      body: JSON.stringify({
        model: 'llama-3.3-70b-versatile',
        messages,
        temperature: 0.8,
        max_tokens: 500
      })
    });

    if (!groqRes.ok) {
      const err = await groqRes.json();
      throw new Error(JSON.stringify(err));
    }

    const groqData = await groqRes.json();
    res.json({ reply: groqData.choices[0].message.content });
  } catch (err) {
    console.error('Chat error:', err);
    res.status(500).json({ error: 'Ошибка AI' });
  }
});

// ─── START ───────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`✅ Тихо сервер запущен: http://localhost:${PORT}`);
  console.log(`📱 Приложение: http://localhost:${PORT}/app.html`);
});
