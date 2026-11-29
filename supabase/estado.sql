-- Estado de la app en el servidor (supabase/estado.sql)
-- Ejecútalo UNA vez en Supabase > SQL Editor (es seguro repetirlo). Guarda la semana de descarga, los chequeos diarios y
-- los ajustes (saltos de carga, bloques de variante, fecha base del progreso) para no perderlos al cambiar de móvil.
-- La tabla no es legible desde la app: solo se toca a través de las funciones state_get y state_set, que trabajan
-- siempre con el usuario de la sesión (auth.uid()). Sin este SQL, la app sigue funcionando en local.

create table if not exists public.user_state (
  user_id    uuid not null,
  k          text not null check (char_length(k) <= 40),
  value      jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, k)
);
alter table public.user_state enable row level security;   -- sin políticas: nadie la lee ni escribe directamente

create or replace function public.state_get(k text)
returns table (value jsonb, updated_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'no autenticado'; end if;
  return query select s.value, s.updated_at from public.user_state s where s.user_id = auth.uid() and s.k = state_get.k;
end;
$$;

create or replace function public.state_set(k text, v jsonb)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  t timestamptz := now();
begin
  if auth.uid() is null then raise exception 'no autenticado'; end if;
  if octet_length(v::text) > 200000 then raise exception 'estado demasiado grande'; end if;   -- tope de tamaño
  insert into public.user_state (user_id, k, value, updated_at) values (auth.uid(), state_set.k, v, t)
  on conflict (user_id, k) do update set value = excluded.value, updated_at = excluded.updated_at;
  return t;
end;
$$;

revoke all on function public.state_get(text) from public, anon;
revoke all on function public.state_set(text, jsonb) from public, anon;
grant execute on function public.state_get(text) to authenticated;
grant execute on function public.state_set(text, jsonb) to authenticated;
