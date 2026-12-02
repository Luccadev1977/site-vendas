'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  Code2,
  ShieldCheck,
  RefreshCw,
  Globe2,
  Check,
  ArrowUpRight,
  Layers3,
  Clock3,
} from 'lucide-react';
import { useServiceSettings } from './service-config';
import {
  serviceKeys,
  serviceCopy,
  billingLabel,
  annualBundle,
  type ServiceKey,
  type ServicePrice,
} from '@/lib/services';
import { money } from '@/lib/domain';
import { ServiceRequestForm } from './service-request-form';
const icons = { creation: Code2, maintenance: ShieldCheck, update: RefreshCw, hosting: Globe2 };
function Price({ price }: { price: ServicePrice }) {
  return (
    <div className="service-price">
      {price.amount_cents === null ? (
        <strong>Sob consulta</strong>
      ) : (
        <>
          <span>{price.starting ? 'A partir de' : 'Investimento'}</span>
          <strong>{money(price.amount_cents)}</strong>
        </>
      )}
      <small>{billingLabel[price.billing]}</small>
    </div>
  );
}
export function PricingPage() {
  const { settings, ready, loading, error } = useServiceSettings();
  const query = useSearchParams().get('servico');
  const selected = serviceKeys.find((key) => key === query && key !== 'creation') as
    Exclude<ServiceKey, 'creation'> | undefined;
  return (
    <main id="conteudo" className="pricing-stage">
      <section className="pricing-intro wrap">
        <span className="pricing-kicker">
          <span />
          SOLUÇÕES PARA CADA ETAPA
        </span>
        <h1>
          Seu próximo passo.
          <br />
          <span>O investimento certo.</span>
        </h1>
        <p>
          Do primeiro site ao cuidado de todos os dias. Escolha o serviço que faz sentido para o seu
          negócio, com escopo claro e proposta antes de contratar.
        </p>
        <div className="pricing-assurance">
          <span>
            <ShieldCheck size={15} />
            Condições transparentes
          </span>
          <span>
            <Layers3 size={15} />
            Quatro serviços, um estúdio
          </span>
          <span>
            <Clock3 size={15} />
            Atendimento próximo
          </span>
        </div>
      </section>
      <section className="wrap service-cards" aria-label="Serviços e preços" aria-busy={loading}>
        {serviceKeys.map((key, index) => {
          const service = settings[key],
            copy = serviceCopy[key],
            Icon = icons[key],
            total = key === 'hosting' ? annualBundle(service) : null;
          return (
            <article
              key={key}
              className={`service-card ${key === 'creation' ? 'service-card-featured' : ''}`}
              style={{ animationDelay: `${index * 65}ms` }}
              aria-labelledby={`title-${key}`}
            >
              <div className="service-card-top">
                <span className="service-symbol">
                  <Icon size={24} />
                </span>
                <span className="service-index">0{index + 1}</span>
              </div>
              <span className="service-eyebrow">{copy.eyebrow}</span>
              <h2 id={`title-${key}`}>{copy.title}</h2>
              <p className="service-description">{service.description}</p>
              <Price price={service} />
              {key === 'hosting' && (
                <div className="domain-breakdown">
                  <p>
                    <span>Hospedagem · {billingLabel[service.billing]}</span>
                    <strong>
                      {service.amount_cents === null
                        ? 'Sob consulta'
                        : `${money(service.amount_cents)} ${billingLabel[service.billing]}`}
                    </strong>
                  </p>
                  <p>
                    <span>Domínio .com.br · por ano</span>
                    <strong>
                      {service.domain_cents === null
                        ? 'Sob consulta'
                        : `${money(service.domain_cents)} por ano`}
                    </strong>
                  </p>
                  {service.bundle && (
                    <>
                      <p>
                        <span>Total equivalente anual</span>
                        <strong>{total === null ? 'Sob consulta' : money(total)}</strong>
                      </p>
                      <small>
                        Equivalência de 12 meses. A periodicidade de cada cobrança permanece a
                        indicada acima.
                      </small>
                    </>
                  )}
                </div>
              )}
              <ul className="service-features">
                {copy.features.map((feature) => (
                  <li key={feature}>
                    <Check size={16} />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>
              <p className="service-scope">
                {key === 'creation'
                  ? 'Os três modelos Premium possuem proposta própria e podem ter valores superiores aos convencionais.'
                  : key === 'maintenance'
                    ? 'Manutenção preventiva não inclui reformulação completa ou novas funcionalidades fora do plano.'
                    : key === 'update'
                      ? 'Mudanças pontuais têm escopo e orçamento próprios; este serviço é diferente da manutenção mensal.'
                      : 'Domínio e hospedagem são serviços distintos. Disponibilidade, registro e renovação dependem de consulta e contratação.'}
              </p>
              {service.notes && <p className="service-commercial-note">{service.notes}</p>}
              {service.enabled ? (
                <Link
                  className={`button ${key !== 'creation' ? 'button-outline' : ''}`}
                  href={key === 'creation' ? '/modelos' : `/precos/?servico=${key}#solicitacao`}
                >
                  {copy.cta}
                  <ArrowUpRight size={16} />
                </Link>
              ) : (
                <p className="notice">Indisponível no momento</p>
              )}
            </article>
          );
        })}
      </section>
      <div className="wrap pricing-disclaimer">
        {error ? (
          <p role="alert">{error}</p>
        ) : (
          <p>
            Os valores publicados são referências comerciais cadastradas pelo estúdio. Escopo,
            prazo, custos de terceiros e condições finais constam na proposta aprovada. Nenhum
            serviço gera cobrança automática.
          </p>
        )}
      </div>
      {selected && (
        <div className="wrap">
          <ServiceRequestForm
            key={selected}
            service={selected}
            available={ready && settings[selected].enabled}
          />
        </div>
      )}
      <section className="wrap pricing-process">
        <div>
          <span className="eyebrow">CLAREZA DO INÍCIO AO FIM</span>
          <h2>
            Primeiro entendemos.
            <br />
            Depois propomos.
          </h2>
        </div>
        <ol>
          <li>
            <span>01</span>
            <h3>Você conta sua ideia</h3>
            <p>Escolha um modelo ou descreva o serviço necessário.</p>
          </li>
          <li>
            <span>02</span>
            <h3>Alinhamos o escopo</h3>
            <p>Você recebe uma proposta com valor, prazo e condições.</p>
          </li>
          <li>
            <span>03</span>
            <h3>Seguimos juntos</h3>
            <p>Após sua aprovação, acompanhe o pedido, o pagamento e cada etapa pelo painel.</p>
          </li>
        </ol>
      </section>
      <section className="wrap pricing-faq">
        <span className="eyebrow">ANTES DO PRÓXIMO PASSO</span>
        <h2>
          Boas perguntas.
          <br />
          Respostas claras.
        </h2>
        <div>
          {[
            [
              'Por que alguns valores aparecem como “Sob consulta”?',
              'O valor ainda não foi cadastrado ou precisa ser definido após analisar seu escopo. Solicitar um orçamento não confirma uma contratação.',
            ],
            [
              'Manutenção inclui redesenhar todo o site?',
              'Não. O plano mensal cobre as atividades preventivas e correções descritas na proposta. Reformulação, novas páginas ou novas funcionalidades são orçadas como atualização ou novo projeto.',
            ],
            [
              'Os modelos Premium têm o mesmo preço?',
              'Os três modelos Premium podem ter preços superiores aos convencionais. A direção escolhida e as funcionalidades solicitadas são consideradas na proposta.',
            ],
            [
              'Qual a diferença entre domínio e hospedagem?',
              'Domínio é o endereço do site. Hospedagem é a infraestrutura que o mantém disponível. Os valores e as periodicidades são discriminados; não afirmamos disponibilidade de um domínio sem consulta real.',
            ],
            [
              'Como funciona o pagamento?',
              'O pedido é analisado e a proposta aparece no painel. Após a aprovação, os dados Pix são disponibilizados conforme a contratação. Comprovantes aguardam conferência manual; a página de preços não processa pagamentos.',
            ],
            [
              'Posso pedir alterações no meu site atual?',
              'Sim. Escolha Atualização de sites e descreva as mudanças, o endereço do site e o prazo desejado. Você pode anexar referências ou enviá-las depois pelo painel.',
            ],
          ].map(([question, answer]) => (
            <details key={question}>
              <summary>{question}</summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
      </section>
    </main>
  );
}
