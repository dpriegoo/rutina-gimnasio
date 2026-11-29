-- RIR real por serie (supabase/rir.sql)
-- Ejecútalo UNA vez en Supabase > SQL Editor (es seguro repetirlo). Añade la columna sets.rir: repeticiones que te
-- quedaban al acabar la serie (0 = fallo técnico; 3 = tres o más). Es opcional: sin ella la app guarda el RIR solo en
-- el dispositivo y lo detecta sola al descargar tus series.

alter table public.sets
  add column if not exists rir smallint check (rir between 0 and 10);
