-- Loopback development and isolated tests only. Supabase manages its own auth schema.
create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique
);
create schema if not exists potato_local;
create table if not exists potato_local.inbox (
  challenge_hash text primary key,
  code char(6) not null,
  expires_at timestamptz not null
);
create table if not exists potato_local.sessions (
  token_hash text primary key,
  account_id uuid not null references auth.users(id),
  expires_at timestamptz not null
);
