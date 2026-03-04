-- Выполни это в Supabase → SQL Editor

-- Таблица пользователей
create table if not exists users (
  id uuid default gen_random_uuid() primary key,
  telegram_id text unique,
  email text unique,
  password_hash text,
  name text,
  username text,
  photo_url text,
  is_pro boolean default false,
  created_at timestamptz default now()
);

-- Если таблица уже существует — выполни эти ALTER:
ALTER TABLE users ADD COLUMN IF NOT EXISTS email text unique;
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_id text unique;
ALTER TABLE users ALTER COLUMN telegram_id DROP NOT NULL;

-- Таблица заметок
create table if not exists notes (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references users(id) on delete cascade,
  title text default '',
  content text default '',
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- Таблица настроений
create table if not exists moods (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references users(id) on delete cascade,
  mood smallint not null check (mood between 1 and 5),
  date date default current_date,
  created_at timestamptz default now(),
  unique(user_id, date)
);

create index if not exists moods_user_date_idx on moods(user_id, date desc);

-- Таблица AI-дайджестов
create table if not exists digests (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references users(id) on delete cascade,
  week_start date not null,
  week_end date not null,
  content text not null,
  notes_count int default 0,
  created_at timestamptz default now(),
  unique(user_id, week_start)
);

-- Индексы для скорости
create index if not exists notes_user_id_idx on notes(user_id);
create index if not exists notes_updated_at_idx on notes(updated_at desc);
