-- Datos del dock en la nube: notas, tareas, recordatorios, "apps por probar" y respaldo de ajustes.
-- Va después de 0001_dock_messages.sql. Pégalo en Supabase › SQL Editor › Run (se puede repetir).
--
-- Reglas comunes a todas las tablas:
--   · owner: tu usuario (auth.uid()); por RLS cada quien ve y toca solo lo suyo, y anon no ve nada.
--   · id uuid: el dock ya genera sus ids con crypto.randomUUID(), así que puede mandar el suyo.
--   · updated_at: lo pone un trigger en cada cambio; sirve para sincronizar "lo que cambió desde X".
--   · deleted_at: borrado suave, para que un borrado en la PC también llegue a los demás dispositivos.
--     Lo borrado hace más de 30 días se puede limpiar con pg_cron (al final del archivo).

-- ─── updated_at automático ──────────────────────────────────────────────────────────────────────
create or replace function public.dock_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    new.updated_at := now();
    return new;
end;
$$;

-- ─── Notas (notes.store.ts) ─────────────────────────────────────────────────────────────────────
create table if not exists public.notes (
    id          uuid primary key default gen_random_uuid(),
    owner       uuid not null default auth.uid() references auth.users (id) on delete cascade,
    text        text not null default '' check (char_length(text) <= 20000), -- 1.ª línea = título
    pinned      boolean not null default false,
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now(),
    deleted_at  timestamptz
);

-- ─── Tareas (todo.store.ts) ─────────────────────────────────────────────────────────────────────
create table if not exists public.tasks (
    id          uuid primary key default gen_random_uuid(),
    owner       uuid not null default auth.uid() references auth.users (id) on delete cascade,
    title       text not null check (char_length(title) between 1 and 200),
    done        boolean not null default false,
    due_date    date,                                   -- dueDate "YYYY-MM-DD"
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now(),
    deleted_at  timestamptz
);

-- ─── Recordatorios (reminders.store.ts) ─────────────────────────────────────────────────────────
create table if not exists public.reminders (
    id          uuid primary key default gen_random_uuid(),
    owner       uuid not null default auth.uid() references auth.users (id) on delete cascade,
    text        text not null check (char_length(text) between 1 and 200),
    at          timestamptz not null,                   -- cuándo avisa (en los repetidos, la próxima)
    repeat      text not null default 'none' check (repeat in ('none', 'daily', 'weekly')),
    done        boolean not null default false,
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now(),
    deleted_at  timestamptz
);

-- ─── Apps por probar (app-inbox.store.ts; puede reemplazar a ntfy) ──────────────────────────────
create table if not exists public.inbox_apps (
    id          uuid primary key default gen_random_uuid(),
    owner       uuid not null default auth.uid() references auth.users (id) on delete cascade,
    name        text not null check (char_length(name) between 1 and 120),
    note        text not null default '' check (char_length(note) <= 500),
    link        text check (link is null or link ~* '^https?://'), -- como safeLink(): solo http(s)
    status      text not null default 'pending' check (status in ('pending', 'installed', 'dismissed')),
    sent_from   text not null default 'phone' check (sent_from in ('phone', 'dock')),
    created_at  timestamptz not null default now(),        -- receivedAt
    updated_at  timestamptz not null default now(),
    deleted_at  timestamptz
);

-- ─── Respaldo de ajustes (settings, tema, reloj, widgets…): un JSON por usuario ────────────────
create table if not exists public.dock_settings (
    owner       uuid primary key default auth.uid() references auth.users (id) on delete cascade,
    data        jsonb not null default '{}'::jsonb
                check (jsonb_typeof(data) = 'object' and pg_column_size(data) <= 512 * 1024),
    updated_at  timestamptz not null default now()
);

-- ─── Índices, triggers, RLS y tiempo real para todas ────────────────────────────────────────────
do $$
declare
    t text;
begin
    foreach t in array array['notes', 'tasks', 'reminders', 'inbox_apps'] loop
        -- "Lo mío que cambió desde X" (sincronización incremental)
        execute format('create index if not exists %I on public.%I (owner, updated_at)', t || '_sync', t);
    end loop;

    foreach t in array array['notes', 'tasks', 'reminders', 'inbox_apps', 'dock_settings'] loop
        execute format('drop trigger if exists touch_updated_at on public.%I', t);
        execute format(
            'create trigger touch_updated_at before update on public.%I
             for each row execute function public.dock_touch_updated_at()', t);

        execute format('alter table public.%I enable row level security', t);
        execute format('drop policy if exists "dock: solo lo mío" on public.%I', t);
        execute format(
            'create policy "dock: solo lo mío" on public.%I for all to authenticated
             using ((select auth.uid()) = owner) with check ((select auth.uid()) = owner)', t);
        -- Sin políticas para anon: con la anon key sola no se ve nada

        begin
            execute format('alter publication supabase_realtime add table public.%I', t);
        exception when duplicate_object then null;
        end;
    end loop;
end $$;

-- Recordatorios pendientes en orden (el dock los programa al arrancar)
create index if not exists reminders_pending
    on public.reminders (owner, at)
    where not done and deleted_at is null;

-- ─── Limpieza opcional (necesita pg_cron en Database › Extensions) ──────────────────────────────
-- select cron.schedule('dock-data-cleanup', '23 4 * * *', $$
--     delete from public.notes      where deleted_at < now() - interval '30 days';
--     delete from public.tasks      where deleted_at < now() - interval '30 days';
--     delete from public.reminders  where deleted_at < now() - interval '30 days';
--     delete from public.inbox_apps where deleted_at < now() - interval '30 days';
-- $$);
