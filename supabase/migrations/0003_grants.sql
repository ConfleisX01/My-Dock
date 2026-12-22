-- Permisos de las tablas del dock para la API de Supabase. Va después de 0001 y 0002; pégalo en
-- Supabase › SQL Editor › Run (se puede repetir).
--
-- Los proyectos nuevos de Supabase ya no dan acceso a la API a las tablas que creas: sin esto,
-- todo responde «permission denied for table …» (42501), aunque la sesión y RLS estén bien.
-- RLS sigue decidiendo qué filas ve cada usuario; esto solo abre la puerta de cada tabla.

grant usage on schema public to authenticated, service_role;

-- Avisos: el dock los lee, envía la prueba y solo puede cambiar delivered_at
revoke all on public.dock_messages from anon, authenticated;
grant select, insert on public.dock_messages to authenticated;
grant update (delivered_at) on public.dock_messages to authenticated;
-- La Edge Function dock-send inserta con la service role
grant all on public.dock_messages to service_role;

-- Datos sincronizados y respaldo de ajustes: cada usuario lo suyo (por RLS)
revoke all on public.notes, public.tasks, public.reminders, public.inbox_apps, public.dock_settings from anon;
grant select, insert, update, delete
    on public.notes, public.tasks, public.reminders, public.inbox_apps, public.dock_settings
    to authenticated;
grant all on public.notes, public.tasks, public.reminders, public.inbox_apps, public.dock_settings to service_role;

-- La función del trigger de updated_at
grant execute on function public.dock_touch_updated_at() to authenticated, service_role;
