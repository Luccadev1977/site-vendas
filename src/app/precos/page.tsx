import { Suspense } from 'react';
import { PricingPage } from '@/components/pricing-page';
import './pricing.css';
export const metadata = {
  title: 'Preços e serviços',
  description:
    'Criação, manutenção, atualização de sites e hospedagem com domínio .com.br. Consulte condições e solicite uma proposta.',
};
export default function Page() {
  return (
    <Suspense
      fallback={<main className="wrap dashboard">Preparando os serviços do estúdio...</main>}
    >
      <PricingPage />
    </Suspense>
  );
}
