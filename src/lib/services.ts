import { z } from 'zod';
export const serviceKeys = ['creation', 'maintenance', 'update', 'hosting'] as const;
export type ServiceKey = (typeof serviceKeys)[number];
export const serviceCopy = {
  creation: {
    title: 'Criação de sites',
    eyebrow: 'DO PRIMEIRO TRAÇO AO LANÇAMENTO',
    description:
      'Desenvolvemos seu site do zero, com design profissional, responsividade e funcionalidades adaptadas às necessidades do seu negócio.',
    features: [
      'Design personalizado',
      'Site responsivo',
      'Configuração inicial',
      'Funcionalidades contratadas',
      'Otimização básica de SEO',
      'Entrega conforme orçamento',
    ],
    cta: 'Solicitar meu site',
  },
  maintenance: {
    title: 'Manutenção de sites',
    eyebrow: 'CUIDADO QUE CONTINUA',
    description:
      'Mantenha seu site funcionando com segurança, estabilidade e acompanhamento contínuo.',
    features: [
      'Verificações periódicas',
      'Manutenção preventiva',
      'Correções incluídas no plano',
      'Atualizações técnicas necessárias',
      'Monitoramento básico',
      'Acompanhamento do funcionamento',
    ],
    cta: 'Contratar manutenção',
  },
  update: {
    title: 'Atualização de sites',
    eyebrow: 'SEU SITE, NO PRÓXIMO CAPÍTULO',
    description:
      'Precisa mudar informações, imagens, páginas ou funcionalidades? Atualizamos seu site de acordo com suas necessidades.',
    features: [
      'Troca de imagens e textos',
      'Inclusão de informações e seções',
      'Alterações de design',
      'Novas páginas',
      'Novas funcionalidades',
      'Melhorias conforme sua solicitação',
    ],
    cta: 'Solicitar atualização',
  },
  hosting: {
    title: 'Hospedagem e domínio .com.br',
    eyebrow: 'UM ENDEREÇO PARA SUA MARCA',
    description:
      'Tenha seu site disponível na internet com um domínio profissional e uma solução de hospedagem adequada ao seu projeto.',
    features: [
      'Orientação para registro .com.br',
      'Configuração de DNS',
      'Configuração da hospedagem',
      'Conexão entre domínio e site',
      'HTTPS quando suportado',
      'Renovação conforme contratação',
    ],
    cta: 'Consultar hospedagem',
  },
};
const cents = z.number().int().min(100).max(100000000).nullable();
export const servicePriceSchema = z
  .object({
    enabled: z.boolean(),
    amount_cents: cents,
    domain_cents: cents,
    billing: z.enum(['project', 'month', 'quarter', 'year', 'request']),
    starting: z.boolean(),
    bundle: z.boolean(),
    description: z.string().trim().min(10).max(1000),
    notes: z.string().max(2000),
  })
  .strict();
export const serviceSettingsSchema = z
  .object({
    creation: servicePriceSchema,
    maintenance: servicePriceSchema,
    update: servicePriceSchema,
    hosting: servicePriceSchema,
  })
  .strict()
  .superRefine((all, ctx) => {
    for (const key of serviceKeys) {
      const s = all[key];
      const expected = { creation: 'project', maintenance: 'month', update: 'request' };
      if (
        key === 'hosting'
          ? !['month', 'quarter', 'year'].includes(s.billing)
          : s.billing !== expected[key]
      )
        ctx.addIssue({
          code: 'custom',
          path: [key, 'billing'],
          message: 'Periodicidade incompatível com o serviço.',
        });
      if (key !== 'hosting' && (s.domain_cents !== null || s.bundle))
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: 'Domínio e pacote pertencem à hospedagem.',
        });
    }
  });
export type ServiceSettings = z.infer<typeof serviceSettingsSchema>;
export type ServicePrice = z.infer<typeof servicePriceSchema>;
export const defaultServices: ServiceSettings = Object.fromEntries(
  serviceKeys.map((key) => [
    key,
    {
      enabled: true,
      amount_cents: null,
      domain_cents: null,
      billing: { creation: 'project', maintenance: 'month', update: 'request', hosting: 'month' }[
        key
      ],
      starting: true,
      bundle: false,
      description: serviceCopy[key].description,
      notes: '',
    },
  ]),
) as ServiceSettings;
export const billingLabel = {
  project: 'por projeto',
  month: 'por mês',
  quarter: 'por trimestre',
  year: 'por ano',
  request: 'por solicitação',
};
export function serviceLabel(key?: string) {
  return serviceCopy[serviceKeys.find((k) => k === key) || 'creation'].title;
}
export function annualBundle(price: ServicePrice) {
  if (!price.bundle || price.amount_cents === null || price.domain_cents === null) return null;
  return (
    price.domain_cents +
    price.amount_cents *
      ({ month: 12, quarter: 4, year: 1 }[price.billing as 'month' | 'quarter' | 'year'] || 0)
  );
}
export function parseBRL(value: string): number | null {
  if (!value.trim()) return null;
  if (!/^\d{1,7}(?:[.,]\d{1,2})?$/.test(value.trim()))
    throw new Error('Informe o valor sem separador de milhar, como 299,00.');
  const n = Math.round(Number(value.replace(',', '.')) * 100);
  if (n < 100 || n > 100000000)
    throw new Error('Informe um valor entre R$ 1,00 e R$ 1.000.000,00.');
  return n;
}
export const serviceDetailsSchema = z
  .object({
    website: z.string().max(500),
    technology: z.string().max(200),
    changes: z.string().max(4000),
    deadline: z.string().min(1).max(200),
    domain: z.string().max(220),
    site_kind: z.enum(['new', 'existing']),
    hosting_needs: z.string().max(4000),
    additional: z.string().max(4000),
  })
  .strict();
export function validServiceDetails(key: string, details: z.infer<typeof serviceDetailsSchema>) {
  if (
    ['maintenance', 'update'].includes(key) &&
    (!/^https?:\/\/[^\s<>]+$/i.test(details.website) || details.changes.trim().length < 10)
  )
    return false;
  if (
    key === 'hosting' &&
    (details.hosting_needs.trim().length < 10 ||
      (details.domain !== '' && !/^[a-z0-9][a-z0-9.-]*\.com\.br$/i.test(details.domain)))
  )
    return false;
  return true;
}
