-- Avisos que llegan al dock por internet (Supabase). Pégalo en Supabase › SQL Editor › Run.
--
-- El teléfono no habla con la tabla: llama a la Edge Function `dock-send` con un token propio, y
-- ella inserta con la service role. El dock entra con tu usuario (email y contraseña) y, por RLS,
-- solo ve y marca como entregados los avisos de ese usuario.

create table if not exists public.dock_messages (
    id           uuid primary key default gen_random_uuid(),
    owner        uuid not null default auth.uid() references auth.users (id) on delete cascade,
    created_at   timestamptz not null default now(),
    title        text not null default '' check (char_length(title) <= 80),
    message      text not null default '' check (char_length(message) <= 300),
    source       text not null default '' check (char_length(source) <= 40),
    variant      text not null default 'default'
                 check (variant in ('default', 'success', 'info', 'warning', 'danger')),
    delivered_at timestamptz
);

-- Lo pendiente de cada usuario: lo que el dock pide al arrancar o al reconectar
create index if not exists dock_messages_pending
    on public.dock_messages (owner, created_at)
    where delivered_at is null;

alter table public.dock_messages enable row level security;

drop policy if exists "dock: leer los míos" on public.dock_messages;
create policy "dock: leer los míos" on public.dock_messages
    for select to authenticated
    using ((select auth.uid()) = owner);

drop policy if exists "dock: marcar los míos" on public.dock_messages;
create policy "dock: marcar los míos" on public.dock_messages
    for update to authenticated
    using ((select auth.uid()) = owner)
    with check ((select auth.uid()) = owner);

drop policy if exists "dock: escribir los míos" on public.dock_messages;
create policy "dock: escribir los míos" on public.dock_messages
    for insert to authenticated
    with check ((select auth.uid()) = owner);

-- Sin políticas para `anon`: con la anon key sola no se lee ni se escribe nada.

-- El dock solo puede cambiar `delivered_at`, no reescribir el aviso
revoke update on public.dock_messages from authenticated;
grant update (delivered_at) on public.dock_messages to authenticated;

-- Tiempo real: el dock recibe cada INSERT al momento (respeta las políticas de arriba)
do $$
begin
    alter publication supabase_realtime add table public.dock_messages;
exception when duplicate_object then null;
end $$;

-- Limpieza: lo entregado hace más de 30 días se borra (el dock ya lo tiene en su historial).
-- Opcional: necesita la extensión pg_cron (Database › Extensions). Descomenta para activarlo.
-- select cron.schedule('dock-messages-cleanup', '17 4 * * *',
--     $$delete from public.dock_messages where delivered_at < now() - interval '30 days'$$);
