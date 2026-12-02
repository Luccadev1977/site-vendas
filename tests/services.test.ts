import { describe, it, expect } from 'vitest';
import {
  defaultServices,
  serviceSettingsSchema,
  annualBundle,
  parseBRL,
  validServiceDetails,
} from '../src/lib/services';
describe('Service pricing boundaries', () => {
  it('starts with four independently configurable quote-only prices', () => {
    expect(Object.keys(defaultServices)).toHaveLength(4);
    expect(serviceSettingsSchema.safeParse(defaultServices).success).toBe(true);
    for (const s of Object.values(defaultServices)) expect(s.amount_cents).toBeNull();
  });
  it('parses Brazilian money without accepting partial, negative or ambiguous input', () => {
    expect(parseBRL('299,00')).toBe(29900);
    expect(parseBRL('')).toBeNull();
    for (const v of ['1.299,00', '-1', '0', '299 reais', '10,123'])
      expect(() => parseBRL(v)).toThrow();
  });
  it('normalizes bundles to annual cost without adding monthly and annual rates directly', () => {
    const p = { ...defaultServices.hosting, amount_cents: 1000, domain_cents: 5000, bundle: true };
    expect(annualBundle(p)).toBe(17000);
    expect(annualBundle({ ...p, billing: 'quarter' })).toBe(9000);
    expect(annualBundle({ ...p, domain_cents: null })).toBeNull();
  });
  it('rejects invalid billing periods, cents and request sites', () => {
    expect(
      serviceSettingsSchema.safeParse({
        ...defaultServices,
        maintenance: { ...defaultServices.maintenance, billing: 'year' },
      }).success,
    ).toBe(false);
    const details = {
      website: 'javascript:alert(1)',
      technology: '',
      changes: 'Atualizar as fotos do site.',
      deadline: '20 dias',
      domain: '',
      site_kind: 'existing' as const,
      hosting_needs: '',
      additional: '',
    };
    expect(validServiceDetails('update', details)).toBe(false);
    expect(validServiceDetails('update', { ...details, website: 'https://example.test' })).toBe(
      true,
    );
  });
});
