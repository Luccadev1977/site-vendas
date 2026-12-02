'use client';
import { useEffect, useState } from 'react';
import { browserSupabase } from '@/lib/supabase/browser';
import { browserConfigured } from '@/lib/browser-platform';
import { defaultServices, serviceSettingsSchema, type ServiceSettings } from '@/lib/services';
export function useServiceSettings(live = true) {
  const [state, setState] = useState<{
    settings: ServiceSettings;
    ready: boolean;
    loading: boolean;
    error: string;
  }>({ settings: defaultServices, ready: false, loading: true, error: '' });
  useEffect(() => {
    let active = true;
    async function load() {
      if (!browserConfigured()) {
        if (active)
          setState({ settings: defaultServices, ready: false, loading: false, error: '' });
        return;
      }
      try {
        const { data, error } = await browserSupabase()
          .from('site_settings')
          .select('*')
          .eq('singleton', true)
          .maybeSingle();
        if (error) throw error;
        const parsed = serviceSettingsSchema.safeParse(data?.services);
        if (active)
          setState({
            settings: parsed.success ? parsed.data : defaultServices,
            ready: parsed.success,
            loading: false,
            error: '',
          });
      } catch {
        if (active)
          setState({
            settings: defaultServices,
            ready: false,
            loading: false,
            error:
              'Não foi possível atualizar as condições comerciais. Consulte a equipe antes de contratar.',
          });
      }
    }
    const refresh = () => {
      if (document.visibilityState === 'visible') void load();
    };
    void load();
    window.addEventListener('nexo-refresh', refresh);
    const timer = live ? window.setInterval(refresh, 20000) : null;
    if (live) window.addEventListener('focus', refresh);
    return () => {
      active = false;
      if (timer) window.clearInterval(timer);
      window.removeEventListener('nexo-refresh', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [live]);
  return state;
}
