-- ===================================================================
--  VOLVER ATRAS 04-codigos-pedido.sql
--
--  1. Publicar antes el sitio con CODIGOS_SERVIDOR_ACTIVOS en false.
--  2. Correr este archivo: deja las dos puertas como en 03-pedidos.sql.
--  No borra pedidos, columnas ni codigos: los descuentos ya guardados quedan.
--  No toca _registrar_pedido, asi que el feteado (05) sigue igual.
-- ===================================================================

begin;
set local lock_timeout = '3s';

drop function if exists public.registrar_pedido(uuid, text, text, jsonb, text);  -- revisado: se reemplaza en esta misma transaccion
drop function if exists public.registrar_pedido_verificado(text, uuid, text, text, jsonb, text);  -- revisado: se reemplaza en esta misma transaccion

create or replace function public.registrar_pedido(p_ref uuid, p_cliente text, p_nota text, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_headers json;
begin
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    v_headers := null;
  end;
  return public._registrar_pedido(
    coalesce(nullif(btrim(v_headers->>'cf-connecting-ip'), ''),
             nullif(btrim(split_part(coalesce(v_headers->>'x-forwarded-for', ''), ',', 1)), '')),
    p_ref, p_cliente, p_nota, p_items);
end;
$$;

revoke all on function public.registrar_pedido(uuid, text, text, jsonb) from public, authenticated;
grant execute on function public.registrar_pedido(uuid, text, text, jsonb) to anon;  -- revisado: es la puerta publica del sitio

create or replace function public.registrar_pedido_verificado(p_ip text, p_ref uuid, p_cliente text, p_nota text, p_items jsonb)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select public._registrar_pedido(p_ip, p_ref, p_cliente, p_nota, p_items);
$$;

revoke all on function public.registrar_pedido_verificado(text, uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.registrar_pedido_verificado(text, uuid, text, text, jsonb) to service_role;

commit;

notify pgrst, 'reload schema';
