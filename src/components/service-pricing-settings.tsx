'use client';
import { useRef, useState } from 'react';
import { command } from '@/lib/api-client';
import {
  serviceKeys,
  serviceCopy,
  parseBRL,
  billingLabel,
  type ServiceSettings,
} from '@/lib/services';
import { useServiceSettings } from './service-config';
import { Field } from './form-ui';
function PricingEditor({ initial }: { initial: ServiceSettings }) {
  const [pending, setPending] = useState(false),
    [error, setError] = useState(''),
    [success, setSuccess] = useState('');
  const busy = useRef(false);
  return (
    <form
      className="form-stack"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy.current) return;
        busy.current = true;
        setPending(true);
        setError('');
        setSuccess('');
        try {
          const form = new FormData(e.currentTarget),
            payload = structuredClone(initial);
          for (const key of serviceKeys) {
            payload[key] = {
              ...payload[key],
              enabled: form.has(`${key}.enabled`),
              starting: form.has(`${key}.starting`),
              amount_cents: parseBRL(String(form.get(`${key}.amount`) || '')),
              domain_cents:
                key === 'hosting' ? parseBRL(String(form.get(`${key}.domain`) || '')) : null,
              bundle: key === 'hosting' && form.has('hosting.bundle'),
              billing: (key === 'hosting'
                ? String(form.get('hosting.billing'))
                : initial[key].billing) as ServiceSettings[typeof key]['billing'],
              description: String(form.get(`${key}.description`) || ''),
              notes: String(form.get(`${key}.notes`) || ''),
            };
          }
          await command({ action: 'service_prices', payload });
          setSuccess(
            'Preços salvos. A página pública consulta as novas condições automaticamente.',
          );
        } catch (err) {
          setError((err as Error).message);
        } finally {
          busy.current = false;
          setPending(false);
        }
      }}
    >
      <div className="service-editor-grid">
        {serviceKeys.map((key) => {
          const price = initial[key];
          return (
            <fieldset key={key} disabled={pending} className="service-editor">
              <legend>{serviceCopy[key].title}</legend>
              <label className="checkbox-field">
                <input name={`${key}.enabled`} type="checkbox" defaultChecked={price.enabled} />
                Serviço ativo
              </label>
              <Field
                label={key === 'hosting' ? 'Preço da hospedagem (R$)' : 'Valor do serviço (R$)'}
              >
                <input
                  name={`${key}.amount`}
                  inputMode="decimal"
                  placeholder="Sob consulta"
                  defaultValue={
                    price.amount_cents === null
                      ? ''
                      : (price.amount_cents / 100).toFixed(2).replace('.', ',')
                  }
                />
                <small>Deixe vazio para mostrar “Sob consulta”. Exemplo de formato: 299,00.</small>
              </Field>
              {key === 'hosting' ? (
                <>
                  <Field label="Preço do domínio .com.br por ano (R$)">
                    <input
                      name="hosting.domain"
                      inputMode="decimal"
                      placeholder="Sob consulta"
                      defaultValue={
                        price.domain_cents === null
                          ? ''
                          : (price.domain_cents / 100).toFixed(2).replace('.', ',')
                      }
                    />
                  </Field>
                  <Field label="Periodicidade da hospedagem">
                    <select name="hosting.billing" defaultValue={price.billing}>
                      <option value="month">Mensal</option>
                      <option value="quarter">Trimestral</option>
                      <option value="year">Anual</option>
                    </select>
                  </Field>
                  <label className="checkbox-field">
                    <input name="hosting.bundle" type="checkbox" defaultChecked={price.bundle} />
                    Exibir pacote com total equivalente anual
                  </label>
                </>
              ) : (
                <p className="studio-help">Cobrança {billingLabel[price.billing]}.</p>
              )}
              <label className="checkbox-field">
                <input name={`${key}.starting`} type="checkbox" defaultChecked={price.starting} />
                Exibir “A partir de” quando houver valor
              </label>
              <Field label="Descrição pública">
                <textarea
                  name={`${key}.description`}
                  defaultValue={price.description}
                  minLength={10}
                  maxLength={1000}
                  required
                />
              </Field>
              <Field label="Observações comerciais públicas">
                <textarea name={`${key}.notes`} defaultValue={price.notes} maxLength={2000} />
              </Field>
            </fieldset>
          );
        })}
      </div>
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {success && (
        <p className="notice success" role="status">
          {success}
        </p>
      )}
      <button className="button" disabled={pending}>
        {pending ? 'Salvando preços...' : 'Salvar preços dos serviços'}
      </button>
    </form>
  );
}
export function ServicePricingSettings() {
  const state = useServiceSettings(false);
  return (
    <section className="panel" id="precos">
      <span className="eyebrow">CONFIGURAÇÕES · PREÇOS</span>
      <h2>Preços dos serviços</h2>
      <p className="service-settings-note">
        Valores em centavos são formatados em reais. Nenhum preço gera cobrança automática ou
        substitui a proposta aprovada. Os valores individuais dos modelos Premium continuam no
        Catálogo.
      </p>
      {state.error && (
        <p className="notice error" role="alert">
          {state.error}
        </p>
      )}
      {state.loading ? (
        <p role="status">Carregando condições...</p>
      ) : state.ready ? (
        <PricingEditor key={JSON.stringify(state.settings)} initial={state.settings} />
      ) : (
        <p className="notice">
          O gerenciamento de preços aguarda aprovação e aplicação da migration de serviços. Os dados
          atuais não serão alterados.
        </p>
      )}
    </section>
  );
}
