import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { categories, defaultConfig, templates } from '../src/lib/catalog';
import { randomUUID } from 'node:crypto';
import { isOrderAction } from '../src/lib/order-lifecycle';
import { defaultServices } from '../src/lib/services';

let db: PGlite;
let administratorsAfterMigrations: number;
const owner = '20000000-0000-4000-8000-000000000001',
  other = '20000000-0000-4000-8000-000000000002',
  admin = '20000000-0000-4000-8000-000000000003',
  unverified = '20000000-0000-4000-8000-000000000004';
const cfg = defaultConfig(templates[0]);
const brief = {
  name: 'Cliente de Teste',
  company: 'Empresa Teste',
  email: 'cliente@example.test',
  phone: '+55 11 99999-1234',
  purpose: 'Apresentar os serviços da minha empresa.',
  deadline: '30 dias',
  budget: '',
  domain: '',
  hosting: 'Preciso de orientação',
  additional: '',
  consent: true,
};
async function as(uid: string | null, role = 'authenticated') {
  await db.exec(`reset role; set role ${role};`);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [uid || '']);
}
async function cmd(action: string, payload: unknown) {
  if (action === 'service_prices' || action === 'request_service') {
    const fn = action === 'service_prices' ? 'configure_services' : 'request_service';
    return (
      await db.query<{ result: Record<string, unknown> }>(
        `select public.${fn}($1::jsonb) as result`,
        [JSON.stringify(payload)],
      )
    ).rows[0].result;
  }
  if (action === 'register_file') {
    // This test helper represents the trusted Edge boundary after byte validation.
    const current = await db.query<{ id: string }>('select auth.uid()::text as id');
    const actor = current.rows[0].id;
    await as(null, 'service_role');
    try {
      const r = await db.query<{ result: Record<string, unknown> }>(
        'select public.finalize_file($1,$2::jsonb) as result',
        [actor, JSON.stringify(payload)],
      );
      return r.rows[0].result;
    } finally {
      await as(actor);
    }
  }
  const r = await db.query<{ result: Record<string, unknown> }>(
    action === 'service_prices'
      ? 'select public.configure_services($2::jsonb) as result'
      : action === 'request_service'
        ? 'select public.request_service($2::jsonb) as result'
        : isOrderAction(action)
          ? 'select public.manage_order($1,$2::jsonb) as result'
          : 'select public.command($1,$2::jsonb) as result',
    [action, JSON.stringify(payload)],
  );
  return r.rows[0].result;
}
async function draft(uid = owner) {
  await as(uid);
  const id = randomUUID();
  await cmd('save_draft', { id, template_id: templates[0].id, config: cfg });
  return id;
}
async function submitted() {
  const id = await draft();
  await cmd('submit', { id, brief });
  return id;
}
async function proposed() {
  const id = await submitted();
  await as(admin);
  await cmd('send_quote', {
    id,
    amount: 350000,
    deadline: '20 dias úteis',
    scope: 'Site completo com as seções aprovadas.',
    terms: 'Pagamento integral via Pix.',
    notes: '',
  });
  return id;
}
async function approved() {
  const id = await proposed();
  await as(owner);
  await cmd('approve_quote', { id });
  return id;
}
async function rows(table: string) {
  return (await db.query<Record<string, unknown>>(`select * from public.${table}`)).rows;
}
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema storage;
    create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}',email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid; $$;
    grant usage on schema auth,storage to anon,authenticated,service_role;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text,metadata jsonb);
    alter table storage.objects enable row level security;
    grant select,insert,delete on storage.objects to authenticated;`);
  await db.exec(await readFile('supabase/migrations/20261119172527_core_platform.sql', 'utf8'));
  await db.exec(await readFile('supabase/migrations/20261119172528_initial_catalog.sql', 'utf8'));
  await db.exec(await readFile('supabase/migrations/20261119175055_managed_content.sql', 'utf8'));
  await db.exec(await readFile('supabase/migrations/20261120145745_showroom_catalog.sql', 'utf8'));
  await db.exec(await readFile('supabase/migrations/20261121171055_static_orders.sql', 'utf8'));
  // Services must work on the five-migration production schema, independently of lifecycle.
  await db.exec(await readFile('supabase/migrations/20261202172259_service_pricing.sql', 'utf8'));
  await db.exec(await readFile('supabase/migrations/20261125133506_order_lifecycle.sql', 'utf8'));
  administratorsAfterMigrations = (
    await db.query<{ count: number }>('select count(*)::int as count from private.administrator')
  ).rows[0].count;
  for (const [id, email, verified] of [
    [owner, 'owner@example.test', true],
    [other, 'other@example.test', true],
    [admin, 'admin@example.test', true],
    [unverified, 'unverified@example.test', false],
  ] as const) {
    await db.query(
      'insert into auth.users(id,email,email_confirmed_at) values($1,$2,case when $3 then now() else null end)',
      [id, email, verified],
    );
  }
  await db.query('insert into private.administrator(user_id) values($1)', [admin]);
}, 30000);
beforeEach(async () => {
  await db.exec(
    'reset role; truncate public.projects cascade; truncate private.settings,private.rate_limits; truncate storage.objects;',
  );
  await db.query('update public.site_settings set services=$1::jsonb', [
    JSON.stringify(defaultServices),
  ]);
  await as(owner);
});
afterAll(async () => {
  await db?.close();
});

describe('Transactional project workflow — real PostgreSQL SQL', () => {
  it('publishes independent configured prices but reserves writes for the confirmed administrator', async () => {
    await expect(cmd('service_prices', defaultServices)).rejects.toThrow(/administrador/);
    await as(admin);
    const prices = structuredClone(defaultServices);
    prices.maintenance.amount_cents = 29900;
    prices.hosting.domain_cents = 10000;
    await cmd('service_prices', prices);
    await as(null, 'anon');
    const publicConfig = (
      await db.query<{ services: typeof defaultServices }>(
        'select services from public.site_settings',
      )
    ).rows[0].services;
    expect(publicConfig.maintenance.amount_cents).toBe(29900);
    expect(publicConfig.creation.amount_cents).toBeNull();
    expect(publicConfig.hosting.domain_cents).toBe(10000);
    await expect(db.exec("update public.site_settings set services='{}'")).rejects.toThrow(
      /permission denied/,
    );
    await as(admin);
    await expect(
      cmd('service_prices', {
        ...prices,
        maintenance: { ...prices.maintenance, amount_cents: -1 },
      }),
    ).rejects.toThrow(/Valor/);
  });
  it.each(['maintenance', 'update', 'hosting'])(
    'submits %s into the original quote/Pix workflow and isolates its details',
    async (service_key) => {
      const id = randomUUID(),
        details = {
          website: 'https://example.test',
          technology: 'Não informada',
          changes: 'Atualizar conteúdo e revisar o funcionamento.',
          deadline: '30 dias',
          domain: 'empresa.example.com.br',
          site_kind: 'existing',
          hosting_needs: 'Hospedagem para meu site institucional.',
          additional: '',
        };
      const request = { id, service_key, details, brief };
      const result = await cmd('request_service', request);
      expect(result.number).toMatch(/^NX-/);
      await cmd('request_service', request);
      expect(await rows('projects')).toHaveLength(1);
      const original = (await rows('projects'))[0];
      expect(original.template_id).toBeNull();
      expect(original.service_details).toEqual(details);
      expect(original.service_key).toBe(service_key);
      await as(other);
      expect(await rows('projects')).toHaveLength(0);
      await expect(cmd('request_service', request)).rejects.toThrow(/Acesso/);
      await as(admin);
      expect((await rows('projects'))[0].service_key).toBe(service_key);
      await cmd('send_quote', {
        id,
        amount: 350000,
        deadline: '30 dias',
        scope: 'Serviço conforme a solicitação do cliente.',
        terms: 'Pix após aprovação.',
        notes: '',
      });
      await as(owner);
      await cmd('approve_quote', { id });
      expect((await rows('payments'))[0].status).toBe('pending');
    },
  );
  it('rejects unconfirmed, inactive and malformed service requests without leaving partial rows', async () => {
    const request = {
      id: randomUUID(),
      service_key: 'update',
      brief,
      details: {
        website: 'https://example.test',
        technology: '',
        changes: 'Alterações solicitadas para meu site.',
        deadline: '30 dias',
        domain: '',
        site_kind: 'existing',
        hosting_needs: '',
        additional: '',
      },
    };
    await as(unverified);
    await expect(cmd('request_service', request)).rejects.toThrow(/Confirme/);
    await as(owner);
    await expect(
      cmd('request_service', {
        ...request,
        details: { ...request.details, website: 'javascript:alert(1)' },
      }),
    ).rejects.toThrow(/Dados/);
    await expect(
      cmd('request_service', { ...request, brief: { ...brief, consent: false } }),
    ).rejects.toThrow(/Dados/);
    expect(await rows('projects')).toHaveLength(0);
    await as(admin);
    const prices = structuredClone(defaultServices);
    prices.update.enabled = false;
    prices.creation.enabled = false;
    await cmd('service_prices', prices);
    await as(owner);
    await expect(cmd('request_service', request)).rejects.toThrow(/desativado/);
    await expect(draft()).rejects.toThrow(/desativado/);
    expect(await rows('projects')).toHaveLength(0);
  });
  it('archives, trashes and restores without changing commercial status or original content', async () => {
    const id = await submitted();
    const before = (await rows('projects'))[0];
    await as(admin);
    await cmd('archive_order', { id });
    await cmd('archive_order', { id });
    const archived = (await rows('projects'))[0];
    expect(archived.archived_at).toBeTruthy();
    for (const key of [
      'status',
      'config',
      'brief',
      'template_snapshot',
      'created_at',
      'updated_at',
    ])
      expect(archived[key]).toEqual(before[key]);
    expect((await rows('audit_log')).filter((a) => a.action === 'archive_order')).toHaveLength(1);
    await cmd('trash_order', { id });
    expect((await rows('projects'))[0].deleted_at).toBeTruthy();
    await expect(cmd('archive_order', { id })).rejects.toThrow(/restaure/);
    await cmd('restore_order', { id });
    const restored = (await rows('projects'))[0];
    expect(restored.archived_at).toBeNull();
    expect(restored.deleted_at).toBeNull();
    expect(restored.status).toBe(before.status);
    await as(owner);
    expect(await rows('projects')).toHaveLength(1);
    await as(other);
    expect(await rows('projects')).toHaveLength(0);
  });
  it('restricts lifecycle RPCs and direct lifecycle updates to the authorized boundary', async () => {
    const id = await submitted();
    for (const uid of [owner, other, unverified]) {
      await as(uid);
      for (const action of ['archive_order', 'trash_order', 'restore_order', 'purge_order'])
        await expect(cmd(action, { id, confirmation: 'anything' })).rejects.toThrow(
          /administrador/,
        );
      await expect(
        db.query('update public.projects set deleted_at=now() where id=$1', [id]),
      ).rejects.toThrow(/permission denied/);
    }
    await as(null, 'anon');
    await expect(cmd('archive_order', { id })).rejects.toThrow(/permission denied/);
    await db.exec('reset role');
    await db.query('update auth.users set email_confirmed_at=null where id=$1', [admin]);
    try {
      await as(admin);
      await expect(cmd('archive_order', { id })).rejects.toThrow(/Confirme/);
    } finally {
      await db.exec('reset role');
      await db.query('update auth.users set email_confirmed_at=now() where id=$1', [admin]);
    }
  });
  it('requires trash and typed confirmation, then preserves audit, notifications and outbox on eligible purge', async () => {
    const id = await submitted();
    await cmd('cancel', { id });
    await as(admin);
    const number = (await rows('projects'))[0].number;
    await expect(cmd('purge_order', { id, confirmation: number })).rejects.toThrow(/lixeira/);
    await cmd('trash_order', { id });
    await expect(cmd('purge_order', { id, confirmation: 'wrong' })).rejects.toThrow(/confirmação/);
    const originalHistory = await rows('status_history');
    await db.exec('reset role');
    const before = await db.query<{ notifications: number; outbox: number }>(
      'select (select count(*)::int from public.notifications) as notifications,(select count(*)::int from private.email_outbox) as outbox',
    );
    await as(admin);
    await cmd('purge_order', { id, confirmation: number });
    expect(await rows('projects')).toHaveLength(0);
    expect(await rows('customizations')).toHaveLength(0);
    const audit = await rows('audit_log');
    expect(
      audit.some(
        (a) =>
          a.action === 'purge_order' &&
          (a.detail as { order_number: string }).order_number === number,
      ),
    ).toBe(true);
    const disposal = audit.find((a) => a.action === 'purge_order')!.detail as {
      timeline: { id: string; note: string; actor_id: string }[];
    };
    expect(
      disposal.timeline.map((h) => ({ id: h.id, note: h.note, actor_id: h.actor_id })),
    ).toEqual(originalHistory.map((h) => ({ id: h.id, note: h.note, actor_id: h.actor_id })));
    await db.exec('reset role');
    const after = await db.query<{ notifications: number; outbox: number }>(
      'select (select count(*)::int from public.notifications) as notifications,(select count(*)::int from private.email_outbox) as outbox',
    );
    expect(after.rows).toEqual(before.rows);
  });
  it('blocks future cascading relationships before deleting any retained data', async () => {
    const id = await submitted();
    await cmd('cancel', { id });
    await as(admin);
    await cmd('trash_order', { id });
    const number = (await rows('projects'))[0].number;
    await db.exec(
      'reset role; create table public.retention_fixture(project_id uuid references public.projects(id) on delete cascade)',
    );
    try {
      await db.query('insert into public.retention_fixture values($1)', [id]);
      await as(admin);
      await expect(cmd('purge_order', { id, confirmation: number })).rejects.toThrow(
        /novos relacionamentos/,
      );
      expect(await rows('projects')).toHaveLength(1);
      await db.exec('reset role');
      expect((await db.query('select * from public.retention_fixture')).rows).toHaveLength(1);
    } finally {
      await db.exec('reset role; drop table public.retention_fixture');
    }
  });
  it('preserves quotes and payment records when permanent deletion is requested', async () => {
    const id = await approved();
    await db.exec('reset role'); // Local fixture: a closed order with existing financial history.
    await db.query("update public.projects set status='cancelled' where id=$1", [id]);
    await as(admin);
    await cmd('trash_order', { id });
    const number = (await rows('projects'))[0].number;
    await expect(cmd('purge_order', { id, confirmation: number })).rejects.toThrow(/financeiros/);
    expect(await rows('payments')).toHaveLength(1);
    expect(await rows('quotes')).toHaveLength(1);
    await cmd('restore_order', { id });
    expect((await rows('projects'))[0].status).toBe('cancelled');
  });
  it.each([false, true])(
    'preserves Storage objects and registered files (registered=%s)',
    async (registered) => {
      const id = await submitted(),
        path = `${id}/${owner}/${randomUUID()}.png`;
      await db.query(
        "insert into storage.objects(bucket_id,name,metadata) values('project-files',$1,$2)",
        [path, JSON.stringify({ size: 20, mimetype: 'image/png' })],
      );
      if (registered)
        await cmd('register_file', {
          id,
          path,
          name: 'arquivo.png',
          size: 20,
          mime: 'image/png',
          purpose: 'message',
        });
      await cmd('cancel', { id });
      await as(admin);
      await cmd('trash_order', { id });
      const number = (await rows('projects'))[0].number;
      await expect(cmd('purge_order', { id, confirmation: number })).rejects.toThrow(
        /arquivos ou comprovantes/,
      );
      expect((await db.query('select * from storage.objects')).rows).toHaveLength(1);
      expect(await rows('files')).toHaveLength(registered ? 1 : 0);
    },
  );
  it('preserves communication and refuses permanent deletion of ongoing orders', async () => {
    const id = await submitted();
    await cmd('message', { id, body: 'Informação operacional importante.' });
    await as(admin);
    await cmd('trash_order', { id });
    const number = (await rows('projects'))[0].number;
    await expect(cmd('purge_order', { id, confirmation: number })).rejects.toThrow(/encerre/);
    await as(owner);
    await cmd('cancel', { id });
    await as(admin);
    await expect(cmd('purge_order', { id, confirmation: number })).rejects.toThrow(/mensagens/);
    expect(await rows('messages')).toHaveLength(1);
  });
  it('blocks client attestation of uploaded files and direct privileged bypasses', async () => {
    await expect(db.query("select public.command('register_file','{}')")).rejects.toThrow(
      /Edge Function/,
    );
    await expect(
      db.query("select private.execute_command('read_notifications','{}')"),
    ).rejects.toThrow(/permission denied/);
    await expect(db.query("select public.finalize_file($1,'{}')", [owner])).rejects.toThrow(
      /permission denied/,
    );
    await expect(db.query("select private.finalize_file($1,'{}')", [owner])).rejects.toThrow(
      /permission denied/,
    );
    await as(null, 'anon');
    await expect(db.query("select public.finalize_file($1,'{}')", [owner])).rejects.toThrow(
      /permission denied/,
    );
  });
  it('exposes only public WhatsApp settings and reserves changes for the confirmed administrator', async () => {
    const value = {
      phone: '5511999990000',
      message: 'Olá! Tenho interesse no modelo {modelo}.',
      enabled: true,
    };
    await expect(cmd('whatsapp', value)).rejects.toThrow(/administrador/);
    await expect(db.query('update public.site_settings set enabled=false')).rejects.toThrow(
      /permission denied/,
    );
    await as(admin);
    await cmd('whatsapp', value);
    await as(null, 'anon');
    const settings = await rows('site_settings');
    expect(settings[0]).toMatchObject(value);
    expect(settings[0]).not.toHaveProperty('pix');
    await expect(db.query('select * from private.settings')).rejects.toThrow(/permission denied/);
    await as(admin);
    await cmd('whatsapp', { ...value, enabled: false });
    expect((await rows('site_settings'))[0].enabled).toBe(false);
    await expect(cmd('whatsapp', { ...value, phone: '123' })).rejects.toThrow(/check constraint/);
  });
  it('persists Pix key type and rejects invalid types', async () => {
    await as(admin);
    await cmd('settings', {
      key: 'pix@example.test',
      key_type: 'email',
      beneficiary: 'Nexo Teste',
      bank: 'Banco Teste',
      instructions: 'Conferir beneficiário.',
    });
    const result = await db.query<{ pix: { key_type: string } }>('select public.get_pix() as pix');
    expect(result.rows[0].pix.key_type).toBe('email');
    await expect(
      cmd('settings', {
        key: 'x',
        key_type: 'invalid',
        beneficiary: 'Nexo Teste',
        bank: 'Banco Teste',
        instructions: '',
      }),
    ).rejects.toThrow(/Pix/);
  });
  it('enforces configurable Premium pricing through authenticated RPC and blocks non-admin changes', async () => {
    const standard = templates.find((t) => t.content.tier === 'conventional')!,
      premium = templates.find((t) => t.content.tier === 'premium')!;
    await db.exec('begin');
    try {
      await as(admin);
      await cmd('template', {
        ...standard,
        content: { ...standard.content, basePriceCents: '200000' },
      });
      await expect(
        cmd('template', { ...premium, content: { ...premium.content, basePriceCents: '100000' } }),
      ).rejects.toThrow('Premium');
    } finally {
      await db.exec('rollback');
    }
    await db.exec('begin');
    try {
      await as(admin);
      await cmd('template', {
        ...standard,
        content: { ...standard.content, basePriceCents: '200000' },
      });
      await cmd('template', {
        ...premium,
        content: { ...premium.content, basePriceCents: '300000' },
      });
      const saved = (await rows('templates')).find((t) => t.id === premium.id)!;
      expect((saved.content as Record<string, string>).basePriceCents).toBe('300000');
      await expect(
        cmd('template', {
          ...standard,
          content: { ...standard.content, basePriceCents: '400000' },
        }),
      ).rejects.toThrow('convencional');
    } finally {
      await db.exec('rollback');
    }
    await as(owner);
    await expect(cmd('template', premium)).rejects.toThrow('administrador');
  });
  it('retains all 42 original template IDs for historical project snapshots', async () => {
    await as(admin);
    const all = await rows('templates');
    expect(all.filter((t) => String(t.id).startsWith('10000000-'))).toHaveLength(42);
    expect(all.filter((t) => t.active)).toHaveLength(42);
  });
  it('publishes 13 categories and 42 active models while retaining archived sources', async () => {
    await as(null, 'anon');
    expect((await rows('categories')).length).toBe(13);
    expect((await rows('templates')).length).toBe(42);
    expect(categories).toHaveLength(13);
  });
  it('saves a complete draft and submits exactly once with a unique request number', async () => {
    const id = await draft();
    const a = await cmd('submit', { id, brief }),
      b = await cmd('submit', { id, brief });
    expect(a.number).toMatch(/^NX-/);
    expect(a).toEqual(b);
    expect(await rows('projects')).toHaveLength(1);
    expect(await rows('status_history')).toHaveLength(1);
    const p = (await rows('projects'))[0];
    expect(p.config).toEqual(cfg);
    expect(p.brief).toEqual(brief);
  });
  it('makes the full request and customization visible to admin', async () => {
    await submitted();
    await as(admin);
    expect(await rows('projects')).toHaveLength(1);
    expect((await rows('customizations'))[0].config).toEqual(cfg);
    expect(await rows('notifications')).toHaveLength(1);
  });
  it('sends a proposal, approves it and releases Pix only after approval', async () => {
    const id = await proposed();
    await cmd('settings', {
      key: 'pix@example.test',
      beneficiary: 'Nexo Teste',
      bank: 'Banco Teste',
      instructions: 'Confira os dados.',
    });
    await as(owner);
    await expect(db.query('select public.get_pix($1)', [id])).rejects.toThrow(/aprovação/);
    await cmd('approve_quote', { id });
    const result = await db.query<{ pix: { key: string } }>('select public.get_pix($1) as pix', [
      id,
    ]);
    expect(result.rows[0].pix.key).toBe('pix@example.test');
    expect((await rows('payments'))[0].status).toBe('pending');
  });
  it('never confirms payment from a receipt and only admin can confirm the real payment', async () => {
    const id = await approved(),
      path = `${id}/${owner}/${randomUUID()}.pdf`;
    await db.query(
      "insert into storage.objects(bucket_id,name,metadata) values('project-files',$1,$2)",
      [path, JSON.stringify({ size: 100, mimetype: 'application/pdf' })],
    );
    await cmd('register_file', {
      id,
      path,
      name: 'comprovante.pdf',
      size: 100,
      mime: 'application/pdf',
      purpose: 'receipt',
    });
    expect((await rows('payments'))[0].status).toBe('review');
    expect((await rows('projects'))[0].status).toBe('payment_review');
    await expect(cmd('confirm_payment', { id })).rejects.toThrow(/administrador/);
    await as(admin);
    await cmd('confirm_payment', { id });
    expect((await rows('payments'))[0].status).toBe('confirmed');
    expect((await rows('payments'))[0].confirmed_at).toBeTruthy();
    expect((await rows('projects'))[0].status).toBe('development');
  });
  it('records development, review, completion and delivery in order', async () => {
    const id = await approved();
    await as(admin);
    await cmd('confirm_payment', { id });
    for (const status of ['revision', 'completed', 'delivered'])
      await cmd('set_status', { id, status, note: 'Atualização testada.' });
    await as(owner);
    expect((await rows('projects'))[0].status).toBe('delivered');
    expect((await rows('status_history')).length).toBe(7);
  });
  it('supports asking for information, private messages and read receipts', async () => {
    const id = await submitted();
    await as(admin);
    await cmd('set_status', { id, status: 'needs_information', note: 'Qual o seu domínio?' });
    await cmd('message', { id, body: 'Pode informar seu domínio?' });
    await as(owner);
    await cmd('message', { id, body: 'Ainda preciso registrar.' });
    await cmd('read_messages', { id });
    expect(await rows('messages')).toHaveLength(2);
    expect(await rows('project_reads')).toHaveLength(1);
  });
  it('declines a quote and lets the admin send a revised proposal', async () => {
    const id = await proposed();
    await as(owner);
    await cmd('decline_quote', { id });
    expect((await rows('projects'))[0].status).toBe('analysis');
    expect(await rows('payments')).toHaveLength(0);
    await as(admin);
    await cmd('send_quote', {
      id,
      amount: 250000,
      deadline: '25 dias',
      scope: 'Proposta ajustada conforme a conversa.',
      terms: 'Pix integral',
      notes: '',
    });
    expect(await rows('quotes')).toHaveLength(2);
  });
  it('allows manual rejection and records the reason', async () => {
    const id = await submitted();
    await as(admin);
    await cmd('set_status', { id, status: 'rejected', note: 'Escopo fora da especialidade.' });
    await as(owner);
    expect((await rows('projects'))[0].status).toBe('rejected');
    expect(
      (await rows('status_history')).some((h) => h.note === 'Escopo fora da especialidade.'),
    ).toBe(true);
  });
  it('cancels before approval and closes an outstanding proposal', async () => {
    const id = await proposed();
    await as(owner);
    await cmd('cancel', { id });
    expect((await rows('quotes'))[0].status).toBe('declined');
    await expect(cmd('approve_quote', { id })).rejects.toThrow();
  });
});
describe('Isolation and hostile direct API use', () => {
  it('creates the admin RPC without promoting any user and authorizes only the designated account', async () => {
    expect(administratorsAfterMigrations).toBe(0);
    for (const uid of [owner, other, unverified, admin]) {
      await as(uid);
      const result = await db.query<{ allowed: boolean }>('select public.is_admin() as allowed');
      expect(result.rows[0].allowed).toBe(uid === admin);
    }
    await as(null, 'anon');
    await expect(db.query('select public.is_admin()')).rejects.toThrow(/permission denied/);
  });
  it('prevents a second administrator and hides every private table from browser roles', async () => {
    await db.exec('reset role');
    await expect(
      db.query('insert into private.administrator(user_id) values($1)', [owner]),
    ).rejects.toThrow(/unique constraint/);
    await expect(
      db.query('insert into private.administrator(singleton,user_id) values(false,$1)', [owner]),
    ).rejects.toThrow(/check constraint/);
    for (const uid of [owner, admin]) {
      await as(uid);
      for (const table of ['administrator', 'settings', 'rate_limits', 'email_outbox']) {
        await expect(db.query(`select * from private.${table}`)).rejects.toThrow(
          /permission denied/,
        );
      }
    }
  });
  it('enables RLS on all application tables and keeps privileged functions outside public', async () => {
    await db.exec('reset role');
    const tables = await db.query<{ name: string; protected: boolean }>(`
      select n.nspname||'.'||c.relname as name, c.relrowsecurity as protected
      from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname in ('public','private') and c.relkind in ('r','p')
    `);
    expect(tables.rows).toHaveLength(21);
    expect(tables.rows.filter((table) => !table.protected)).toEqual([]);
    const privileged = await db.query(`
      select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.prosecdef
    `);
    expect(privileged.rows).toEqual([]);
  });
  it('keeps the selected model snapshot and existing draft after the catalog changes', async () => {
    const custom = {
      ...templates[0],
      id: randomUUID(),
      slug: `qa-${randomUUID()}`,
      name: 'Modelo histórico QA',
    };
    await as(admin);
    await cmd('template', custom);
    await as(owner);
    const id = randomUUID();
    await cmd('save_draft', { id, template_id: custom.id, config: cfg });
    await as(admin);
    await cmd('template', { ...custom, active: false, style: 'premium', name: 'Modelo alterado' });
    await as(owner);
    await cmd('save_draft', {
      id,
      template_id: custom.id,
      config: { ...cfg, company: 'Rascunho preservado' },
    });
    const p = (await rows('projects'))[0];
    expect((p.template_snapshot as { name: string; style: string }).name).toBe(
      'Modelo histórico QA',
    );
    expect((p.template_snapshot as { style: string }).style).toBe('minimalista');
    expect((p.template_snapshot as { category_name: string }).category_name).toBe('Advocacia');
    await expect(
      cmd('save_draft', { id: randomUUID(), template_id: custom.id, config: cfg }),
    ).rejects.toThrow(/Modelo indisponível/);
  });
  it('hides all project data from a second client', async () => {
    const id = await approved();
    await as(owner);
    await cmd('message', { id, body: 'Uma mensagem privada.' });
    await cmd('read_messages', { id });
    const path = `${id}/${owner}/${randomUUID()}.png`;
    await db.query(
      "insert into storage.objects(bucket_id,name,metadata) values('project-files',$1,$2)",
      [path, JSON.stringify({ size: 20, mimetype: 'image/png' })],
    );
    await cmd('register_file', {
      id,
      path,
      name: 'anexo.png',
      size: 20,
      mime: 'image/png',
      purpose: 'message',
    });
    const privateProjectTables = [
      'projects',
      'quotes',
      'payments',
      'messages',
      'files',
      'status_history',
      'customizations',
      'notifications',
      'project_reads',
      'audit_log',
    ];
    // Each protected table must contain data so empty fixtures cannot mask an RLS failure.
    await db.exec('reset role');
    for (const table of privateProjectTables) expect((await rows(table)).length).toBeGreaterThan(0);
    await as(other);
    for (const table of privateProjectTables) expect(await rows(table)).toHaveLength(0);
    expect((await rows('profiles')).map((profile) => profile.id)).toEqual([other]);
    expect((await rows('clients')).map((client) => client.id)).toEqual([other]);
    expect((await db.query('select * from storage.objects')).rows).toHaveLength(0);
    await expect(cmd('message', { id, body: 'Tentativa de acesso' })).rejects.toThrow(/Acesso/);
    await expect(db.query('select public.get_pix($1)', [id])).rejects.toThrow(/Acesso/);
  });
  it('blocks direct table updates and financial inserts, including for admin', async () => {
    const id = await submitted();
    await expect(
      db.query("update public.projects set status='delivered' where id=$1", [id]),
    ).rejects.toThrow(/permission denied/);
    await expect(
      db.exec(
        "insert into public.payments(project_id,quote_id,amount,status) values(gen_random_uuid(),gen_random_uuid(),1,'confirmed')",
      ),
    ).rejects.toThrow(/permission denied/);
    await as(admin);
    await expect(
      db.query('update public.projects set client_id=$1 where id=$2', [other, id]),
    ).rejects.toThrow(/permission denied/);
  });
  it('does not allow a client to change Pix or issue proposals or admin status', async () => {
    const id = await submitted();
    await expect(
      cmd('settings', { key: 'attacker', beneficiary: 'x', bank: 'x', instructions: '' }),
    ).rejects.toThrow(/administrador/);
    await expect(cmd('send_quote', { id, amount: 100 })).rejects.toThrow(/administrador/);
    await expect(cmd('set_status', { id, status: 'delivered' })).rejects.toThrow(/administrador/);
  });
  it('never grants admin privileges from user-editable metadata', async () => {
    await db.exec('reset role');
    await db.query(
      'update auth.users set raw_user_meta_data=\'{"role":"admin","is_admin":true}\' where id=$1',
      [owner],
    );
    await as(owner);
    const r = await db.query<{ admin: boolean }>('select public.is_admin() as admin');
    expect(r.rows[0].admin).toBe(false);
    await expect(
      db.query('insert into private.administrator(user_id) values($1)', [owner]),
    ).rejects.toThrow(/permission denied/);
  });
  it('rejects access without auth and unconfirmed emails', async () => {
    await as(null, 'anon');
    expect(await rows('templates')).toHaveLength(42);
    await expect(cmd('save_draft', {})).rejects.toThrow(/permission denied/);
    await as(unverified);
    await expect(
      cmd('save_draft', { id: randomUUID(), template_id: templates[0].id, config: cfg }),
    ).rejects.toThrow(/Confirme/);
  });
  it('prevents ownership takeover by guessing a draft UUID', async () => {
    const id = await draft();
    await as(other);
    await expect(
      cmd('save_draft', {
        id,
        template_id: templates[0].id,
        config: { ...cfg, company: 'Invasor' },
      }),
    ).rejects.toThrow(/Projeto/);
    await as(owner);
    expect((await rows('projects'))[0].name).toBe(cfg.company);
  });
  it('locks submitted customizations and prevents a client from editing the brief', async () => {
    const id = await submitted();
    await expect(
      cmd('save_draft', { id, template_id: templates[0].id, config: cfg }),
    ).rejects.toThrow(/Projeto/);
    const result = await cmd('submit', { id, brief: { ...brief, name: 'Alterado' } });
    expect(result.number).toBeTruthy();
    expect((await rows('projects'))[0].brief).toEqual(brief);
  });
  it('blocks malicious preview URLs and malformed configuration even through RPC', async () => {
    const id = randomUUID();
    for (const config of [
      { ...cfg, heroImage: 'javascript:alert(1)' },
      { ...cfg, sections: null },
      { ...cfg, features: {} },
      { ...cfg, primary: null },
      { ...cfg, radius: -1 },
    ])
      await expect(cmd('save_draft', { id, template_id: templates[0].id, config })).rejects.toThrow(
        /Dados/,
      );
  });
  it('blocks state skipping and duplicate quote approvals', async () => {
    const id = await submitted();
    await as(admin);
    await expect(cmd('set_status', { id, status: 'delivered' })).rejects.toThrow(/Transição/);
    await expect(cmd('confirm_payment', { id })).rejects.toThrow(/Pagamento/);
    const another = await proposed();
    await as(owner);
    await cmd('approve_quote', { id: another });
    await expect(cmd('approve_quote', { id: another })).rejects.toThrow(/Proposta/);
    expect(await rows('payments')).toHaveLength(1);
  });
  it('rejects forged receipts that do not exist in private Storage', async () => {
    const id = await approved();
    await expect(
      cmd('register_file', {
        id,
        path: `${id}/${owner}/missing.pdf`,
        name: 'fake.pdf',
        mime: 'application/pdf',
        size: 100,
        purpose: 'receipt',
      }),
    ).rejects.toThrow(/Arquivo/);
    expect((await rows('payments'))[0].status).toBe('pending');
  });
  it('enforces Storage ownership and project membership', async () => {
    const id = await draft();
    await as(other);
    await expect(
      db.query(
        "insert into storage.objects(bucket_id,name,metadata) values('project-files',$1,'{}')",
        [`${id}/${other}/x.pdf`],
      ),
    ).rejects.toThrow(/row-level security/);
    await as(owner);
    await expect(
      db.query(
        "insert into storage.objects(bucket_id,name,metadata) values('project-files',$1,'{}')",
        [`${id}/${other}/x.pdf`],
      ),
    ).rejects.toThrow(/row-level security/);
  });
  it('validates privacy consent and keeps no request after a failed submission', async () => {
    const id = await draft();
    await expect(cmd('submit', { id, brief: { ...brief, consent: false } })).rejects.toThrow(
      /Dados/,
    );
    expect((await rows('projects'))[0].status).toBe('draft');
    expect(await rows('notifications')).toHaveLength(0);
  });
  it('keeps unpaid proposals out of confirmed revenue', async () => {
    await approved();
    const result = await db.query<{ total: number }>(
      "select coalesce(sum(amount),0)::int as total from public.payments where status='confirmed'",
    );
    expect(result.rows[0].total).toBe(0);
  });
  it('limits accepted commands persistently, not in server memory', async () => {
    await db.exec('reset role');
    await db.query(
      "insert into private.rate_limits(user_id,bucket,count) values($1,date_trunc('minute',now()),60)",
      [owner],
    );
    await as(owner);
    await expect(cmd('read_notifications', {})).rejects.toThrow(/Limite/);
  });
  it('restricts email worker RPCs to the service role', async () => {
    await expect(db.query('select public.claim_emails()')).rejects.toThrow(/permission denied/);
    await submitted();
    await as(null, 'service_role');
    const result = await db.query<{ items: unknown[] }>('select public.claim_emails() as items');
    expect(result.rows[0].items).toHaveLength(2);
  });
  it('protects public portfolio management and requires publication authorization', async () => {
    const payload = {
      id: randomUUID(),
      title: 'Projeto entregue',
      description: 'Um projeto real autorizado pelo cliente.',
      image: '/images/architecture.svg',
      url: 'https://example.test',
      active: true,
      authorized: true,
    };
    await expect(
      db.query('select public.save_portfolio($1)', [JSON.stringify(payload)]),
    ).rejects.toThrow(/administrador/);
    await as(admin);
    await expect(
      db.query('select public.save_portfolio($1)', [
        JSON.stringify({ ...payload, authorized: false }),
      ]),
    ).rejects.toThrow(/autorização/);
    await db.query('select public.save_portfolio($1)', [JSON.stringify(payload)]);
    await as(null, 'anon');
    expect(await rows('portfolio')).toHaveLength(1);
  });
  it('lets only the project participants download private storage and protects registered files from deletion', async () => {
    const id = await draft(),
      path = `${id}/${owner}/${randomUUID()}.png`;
    await db.query(
      "insert into storage.objects(bucket_id,name,metadata) values('project-files',$1,$2)",
      [path, JSON.stringify({ size: 20, mimetype: 'image/png' })],
    );
    expect((await db.query('select * from storage.objects')).rows).toHaveLength(1);
    await cmd('register_file', {
      id,
      path,
      name: 'logo.png',
      size: 20,
      mime: 'image/png',
      purpose: 'asset',
    });
    await db.query('delete from storage.objects where name=$1', [path]);
    expect((await db.query('select * from storage.objects')).rows).toHaveLength(1);
    await as(other);
    expect((await db.query('select * from storage.objects')).rows).toHaveLength(0);
    await as(admin);
    expect((await db.query('select * from storage.objects')).rows).toHaveLength(1);
  });
});
