-- Independent of the pending order_lifecycle migration. No existing order is deleted.
alter table public.site_settings add column services jsonb not null default '{"creation":{"enabled":true,"amount_cents":null,"domain_cents":null,"billing":"project","starting":true,"bundle":false,"description":"Desenvolvemos seu site do zero, com design profissional, responsividade e funcionalidades adaptadas às necessidades do seu negócio.","notes":""},"maintenance":{"enabled":true,"amount_cents":null,"domain_cents":null,"billing":"month","starting":true,"bundle":false,"description":"Mantenha seu site funcionando com segurança, estabilidade e acompanhamento contínuo.","notes":""},"update":{"enabled":true,"amount_cents":null,"domain_cents":null,"billing":"request","starting":true,"bundle":false,"description":"Precisa mudar informações, imagens, páginas ou funcionalidades? Atualizamos seu site de acordo com suas necessidades.","notes":""},"hosting":{"enabled":true,"amount_cents":null,"domain_cents":null,"billing":"month","starting":true,"bundle":false,"description":"Tenha seu site disponível na internet com um domínio profissional e uma solução de hospedagem adequada ao seu projeto.","notes":""}}';
alter table public.projects add column service_key text not null default 'creation' check(service_key in ('creation','maintenance','update','hosting')),
  add column service_details jsonb not null default '{}' check(jsonb_typeof(service_details)='object' and octet_length(service_details::text)<16000),
  alter column template_id drop not null;
alter table public.projects add constraint service_template_presence check((service_key='creation' and template_id is not null) or (service_key<>'creation' and template_id is null));
create index projects_service on public.projects(service_key,created_at desc);

create function private.enforce_service_enabled() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' then
    if exists(select 1 from public.projects where id=new.id) then return new; end if;
  elsif old.status<>'draft' or new.brief is null then return new;
  end if;
  if not exists(select 1 from public.site_settings where singleton and services->new.service_key->'enabled'='true'::jsonb) then raise exception 'Operação indisponível: serviço desativado.'; end if;
  return new;
end; $$;
revoke all on function private.enforce_service_enabled() from public,anon,authenticated;
create trigger enforce_service_enabled before insert or update of brief on public.projects for each row execute function private.enforce_service_enabled();

create function private.configure_services(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare k text; s jsonb; v jsonb; counter integer;
begin
  if auth.uid() is null or not private.is_admin() then raise exception 'Acesso exclusivo do administrador.' using errcode='42501'; end if;
  if not exists(select 1 from auth.users where id=auth.uid() and email_confirmed_at is not null) then raise exception 'Confirme seu e-mail.' using errcode='42501'; end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text)>18000 or not(payload ?& array['creation','maintenance','update','hosting']) or (select count(*) from jsonb_object_keys(payload))<>4 then raise exception 'Dados dos quatro serviços inválidos.'; end if;
  foreach k in array array['creation','maintenance','update','hosting'] loop
    s:=payload->k;
    if jsonb_typeof(s) is distinct from 'object' or not(s ?& array['enabled','amount_cents','domain_cents','billing','starting','bundle','description','notes']) or (select count(*) from jsonb_object_keys(s))<>8 then raise exception 'Dados do serviço inválidos.'; end if;
    if jsonb_typeof(s->'enabled') is distinct from 'boolean' or jsonb_typeof(s->'starting') is distinct from 'boolean' or jsonb_typeof(s->'bundle') is distinct from 'boolean' or jsonb_typeof(s->'description') is distinct from 'string' or length(trim(s->>'description')) not between 10 and 1000 or jsonb_typeof(s->'notes') is distinct from 'string' or length(s->>'notes')>2000 then raise exception 'Dados comerciais inválidos.'; end if;
    foreach v in array array[s->'amount_cents',s->'domain_cents'] loop
      if v is distinct from 'null'::jsonb and (jsonb_typeof(v) is distinct from 'number' or v::text !~ '^[0-9]+$' or (v::text)::numeric not between 100 and 100000000) then raise exception 'Valor deve ser um inteiro em centavos dentro dos limites.'; end if;
    end loop;
    if (k='creation' and s->>'billing' is distinct from 'project') or (k='maintenance' and s->>'billing' is distinct from 'month') or (k='update' and s->>'billing' is distinct from 'request') or (k='hosting' and coalesce(s->>'billing','') not in ('month','quarter','year')) then raise exception 'Dados da periodicidade inválidos.'; end if;
    if k<>'hosting' and (s->'domain_cents' is distinct from 'null'::jsonb or s->'bundle' is distinct from 'false'::jsonb) then raise exception 'Dados de domínio exclusivos da hospedagem.'; end if;
  end loop;
  insert into private.rate_limits(user_id,bucket,count) values(auth.uid(),date_trunc('minute',now()),1) on conflict(user_id,bucket) do update set count=private.rate_limits.count+1 returning count into counter;
  if counter>60 then raise exception 'Limite de ações atingido.'; end if;
  update public.site_settings set services=payload,updated_at=now() where singleton;
  if not found then raise exception 'Configure os dados públicos do site.'; end if;
  insert into public.audit_log(actor_id,action,detail) values(auth.uid(),'service_pricing',jsonb_build_object('services',jsonb_build_array('creation','maintenance','update','hosting')));
  return '{}'::jsonb;
end; $$;
revoke all on function private.configure_services(jsonb) from public,anon;
grant execute on function private.configure_services(jsonb) to authenticated;
create function public.configure_services(payload jsonb) returns jsonb language sql security invoker set search_path='' as $$select private.configure_services(payload);$$;
revoke all on function public.configure_services(jsonb) from public,anon;
grant execute on function public.configure_services(jsonb) to authenticated;

create function private.request_service(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare pid uuid; key text; d jsonb; b jsonb; s jsonb; p public.projects; result jsonb; k text;
begin
  if auth.uid() is null then raise exception 'Acesso não autorizado.' using errcode='42501'; end if;
  if not exists(select 1 from auth.users where id=auth.uid() and email_confirmed_at is not null) then raise exception 'Confirme seu e-mail.' using errcode='42501'; end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text)>40000 then raise exception 'Dados da solicitação inválidos.'; end if;
  pid:=(payload->>'id')::uuid; key:=payload->>'service_key'; d:=payload->'details'; b:=payload->'brief';
  if pid is null or key is null or key not in ('maintenance','update','hosting') or jsonb_typeof(d) is distinct from 'object' or octet_length(d::text)>=16000 then raise exception 'Dados do serviço inválidos.'; end if;
  if (select count(*) from jsonb_object_keys(d))<>8 then raise exception 'Dados do formulário inválidos.'; end if;
  foreach k in array array['website','technology','changes','deadline','domain','site_kind','hosting_needs','additional'] loop
    if jsonb_typeof(d->k) is distinct from 'string' or length(d->>k)>4000 then raise exception 'Dados do formulário inválidos.'; end if;
  end loop;
  if length(d->>'website')>500 or length(d->>'technology')>200 or length(d->>'deadline') not between 1 and 200 or length(d->>'domain')>220 or d->>'site_kind' not in ('new','existing') then raise exception 'Dados do formulário inválidos.'; end if;
  if key in ('maintenance','update') and (d->>'website' !~* '^https?://[^[:space:]<>]+$' or length(trim(d->>'changes'))<10) then raise exception 'Dados do site e das alterações são obrigatórios.'; end if;
  if key='hosting' and (length(trim(d->>'hosting_needs'))<10 or (d->>'domain'<>'' and d->>'domain' !~* '^[a-z0-9][a-z0-9.-]*\.com\.br$')) then raise exception 'Dados da hospedagem ou domínio inválidos.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(pid::text,0));
  select * into p from public.projects where id=pid for update;
  if p.id is not null then
    if p.client_id<>auth.uid() or p.service_key<>key then raise exception 'Acesso à solicitação não autorizado.' using errcode='42501'; end if;
    return jsonb_build_object('id',p.id,'number',p.number);
  end if;
  select services->key into s from public.site_settings where singleton;
  if s is null or s->'enabled' is distinct from 'true'::jsonb then raise exception 'Operação indisponível: serviço desativado.'; end if;
  -- The service snapshot records advertised terms; it never creates a quote or payment.
  insert into public.projects(id,client_id,template_id,template_snapshot,name,config,service_key,service_details)
    values(pid,auth.uid(),null,jsonb_build_object('name',case key when 'maintenance' then 'Manutenção de sites' when 'update' then 'Atualização de sites' else 'Hospedagem e domínio .com.br' end,'service_key',key,'commercial',s),left(b->>'company',200)||' · '||case key when 'maintenance' then 'Manutenção' when 'update' then 'Atualização' else 'Hospedagem' end,'{}',key,d);
  result:=private.execute_command('submit',jsonb_build_object('id',pid,'brief',b));
  insert into public.audit_log(actor_id,action,project_id,detail) values(auth.uid(),'service_request',pid,jsonb_build_object('service_key',key));
  return result;
end; $$;
revoke all on function private.request_service(jsonb) from public,anon;
grant execute on function private.request_service(jsonb) to authenticated;
create function public.request_service(payload jsonb) returns jsonb language sql security invoker set search_path='' as $$select private.request_service(payload);$$;
revoke all on function public.request_service(jsonb) from public,anon;
grant execute on function public.request_service(jsonb) to authenticated;
