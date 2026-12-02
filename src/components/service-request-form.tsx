'use client';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { command, upload } from '@/lib/api-client';
import { commandSchema } from '@/lib/validation';
import { projectHref } from '@/lib/browser-platform';
import { browserSupabase } from '@/lib/supabase/browser';
import { serviceCopy, type ServiceKey } from '@/lib/services';
import { Field } from './form-ui';
export function ServiceRequestForm({
  service,
  available,
}: {
  service: Exclude<ServiceKey, 'creation'>;
  available: boolean;
}) {
  const [pending, setPending] = useState(false),
    [error, setError] = useState(''),
    [receipt, setReceipt] = useState<{ id: string; number: string } | null>(null),
    [login, setLogin] = useState(false);
  const busy = useRef(false),
    requestId = useRef('');
  return (
    <section
      className="panel service-request"
      id="solicitacao"
      aria-labelledby="service-form-title"
    >
      <span className="eyebrow">VAMOS ENTENDER SEU PROJETO</span>
      <h2 id="service-form-title">{serviceCopy[service].cta}</h2>
      <p>
        Descreva sua necessidade. Analisamos o escopo e enviamos uma proposta antes de qualquer
        pagamento.
      </p>
      {!available && (
        <p className="notice">
          As solicitações deste serviço aguardam a conclusão da configuração comercial. Nenhum
          pedido foi enviado. A criação de sites já está disponível no catálogo.
        </p>
      )}
      {receipt ? (
        <>
          <p role="status" className="notice success">
            Solicitação {receipt.number} recebida. Acompanhe a análise pelo seu painel.
          </p>
          {error && (
            <p role="alert" className="notice error">
              {error}
            </p>
          )}
          <Link className="button" href={projectHref(receipt.id)}>
            Acompanhar solicitação
          </Link>
        </>
      ) : (
        <form
          className="form-stack"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!available || busy.current) return;
            const fd = new FormData(e.currentTarget);
            busy.current = true;
            setPending(true);
            setError('');
            setLogin(false);
            try {
              const { data } = await browserSupabase().auth.getUser();
              if (!data.user) {
                setLogin(true);
                throw new Error('Entre na sua conta confirmada para enviar sua solicitação.');
              }
              const get = (key: string) => String(fd.get(key) || '').trim();
              if (!requestId.current) requestId.current = crypto.randomUUID();
              const details = {
                website: get('website'),
                technology: get('technology'),
                changes: get('changes'),
                deadline: get('deadline'),
                domain: get('domain').toLowerCase(),
                site_kind: get('site_kind') || 'existing',
                hosting_needs: get('hosting_needs'),
                additional: get('additional'),
              };
              const input = commandSchema.safeParse({
                action: 'request_service',
                payload: {
                  id: requestId.current,
                  service_key: service,
                  details,
                  brief: {
                    name: get('name'),
                    company: get('company'),
                    email: get('email'),
                    phone: get('phone'),
                    purpose: service === 'hosting' ? details.hosting_needs : details.changes,
                    deadline: details.deadline,
                    budget: '',
                    domain: details.domain,
                    hosting: service === 'hosting' ? 'Solicitação de hospedagem' : 'Site existente',
                    additional: details.additional,
                    consent: fd.has('consent'),
                  },
                },
              });
              if (!input.success) throw new Error(input.error.issues[0].message);
              const files = fd
                .getAll('attachments')
                .filter((f): f is File => f instanceof File && f.size > 0);
              if (
                files.length > 5 ||
                files.some(
                  (f) =>
                    f.size > 4194304 ||
                    !['image/png', 'image/jpeg', 'image/webp', 'application/pdf'].includes(f.type),
                )
              )
                throw new Error('Envie até 5 arquivos PNG, JPEG, WebP ou PDF, com até 4 MB cada.');
              const result = (await command(input.data)) as { id: string; number: string };
              setReceipt(result);
              for (const file of files) {
                try {
                  await upload(result.id, file, 'attachment');
                } catch {
                  setError(
                    'O pedido foi recebido, mas um anexo não pôde ser validado. Abra o painel para reenviar os arquivos; não é necessário criar outro pedido.',
                  );
                  break;
                }
              }
            } catch (err) {
              setError((err as Error).message);
            } finally {
              busy.current = false;
              setPending(false);
            }
          }}
        >
          <div className="service-form-grid">
            <Field label="Nome completo">
              <input name="name" autoComplete="name" minLength={3} maxLength={200} required />
            </Field>
            <Field label="Empresa / nome do projeto">
              <input name="company" autoComplete="organization" maxLength={200} required />
            </Field>
            <Field label="E-mail de contato">
              <input name="email" type="email" autoComplete="email" maxLength={320} required />
            </Field>
            <Field label="WhatsApp de contato">
              <input
                name="phone"
                type="tel"
                autoComplete="tel"
                minLength={10}
                maxLength={25}
                required
              />
            </Field>
          </div>
          {service !== 'hosting' ? (
            <>
              <Field label="Endereço do site existente">
                <input
                  name="website"
                  type="url"
                  placeholder="https://seusite.com.br"
                  maxLength={500}
                  required
                />
              </Field>
              <Field label="Tecnologia utilizada, se conhecida">
                <input name="technology" maxLength={200} placeholder="Opcional" />
              </Field>
              <Field
                label={
                  service === 'maintenance'
                    ? 'Problemas encontrados e necessidades de manutenção'
                    : 'Alterações desejadas'
                }
              >
                <textarea name="changes" minLength={10} maxLength={4000} required />
              </Field>
            </>
          ) : (
            <>
              <Field label="Domínio .com.br desejado (opcional)">
                <input name="domain" maxLength={220} placeholder="suaempresa.com.br" />
                <small>
                  A disponibilidade e o custo de registro/renovação dependem de consulta e
                  contratação.
                </small>
              </Field>
              <Field label="Situação do site">
                <select name="site_kind">
                  <option value="new">Site novo</option>
                  <option value="existing">Site existente</option>
                </select>
              </Field>
              <Field label="Endereço do site, se já existir">
                <input type="url" name="website" maxLength={500} />
              </Field>
              <Field label="Necessidades de hospedagem">
                <textarea name="hosting_needs" minLength={10} maxLength={4000} required />
              </Field>
            </>
          )}
          <Field label="Prazo desejado">
            <input
              name="deadline"
              maxLength={200}
              placeholder="Ex.: sem urgência ou uma data desejada"
              required
            />
          </Field>
          <Field label="Informações adicionais">
            <textarea name="additional" maxLength={4000} />
            <small>Não envie senhas, tokens ou credenciais de acesso.</small>
          </Field>
          {service === 'update' && (
            <Field label="Anexos (opcional)">
              <input
                name="attachments"
                type="file"
                multiple
                accept="image/png,image/jpeg,image/webp,application/pdf"
              />
              <small>
                Até 5 arquivos, 4 MB cada. Os anexos dependem do serviço de validação de arquivos; o
                envio do pedido é independente.
              </small>
            </Field>
          )}
          <label className="checkbox-field">
            <input type="checkbox" name="consent" required />
            Autorizo o tratamento dos dados para analisar esta solicitação, conforme a{' '}
            <Link href="/privacidade">Política de Privacidade</Link>.
          </label>
          {error && (
            <p className="notice error" role="alert">
              {error}
            </p>
          )}
          {login && (
            <Link
              className="button button-outline"
              href={`/conta/?next=${encodeURIComponent(`/precos/?servico=${service}`)}`}
            >
              Entrar na minha conta
            </Link>
          )}
          <button className="button" disabled={pending || !available}>
            {pending ? 'Enviando solicitação...' : 'Enviar solicitação para análise'}
          </button>
        </form>
      )}
    </section>
  );
}
