import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let cachedClient: SupabaseClient | null = null;
let serverHydratedConfig: { url: string; key: string } | null = null;
let serverHydrationPromise: Promise<boolean> | null = null;

function getStoredConfig() {
  try {
    if (typeof localStorage === 'undefined') return { url: null, key: null };
    const url = localStorage.getItem('SARPRAS_SUPABASE_URL');
    const key = localStorage.getItem('SARPRAS_SUPABASE_KEY');
    return { url: url?.trim() || null, key: key?.trim() || null };
  } catch {
    return { url: null, key: null };
  }
}

function getEnvConfig() {
  const envUrl = ((import.meta as any).env?.VITE_SUPABASE_URL || '').trim();
  const envKey = ((import.meta as any).env?.VITE_SUPABASE_ANON_KEY || '').trim();
  return {
    url: envUrl || serverHydratedConfig?.url || '',
    key: envKey || serverHydratedConfig?.key || '',
  };
}

export function getSupabaseClient(): SupabaseClient {
  if (cachedClient) return cachedClient;

  const stored = getStoredConfig();
  const envCfg = getEnvConfig();
  const supabaseUrl = stored.url || envCfg.url || 'https://placeholder.supabase.co';
  const supabaseAnonKey = stored.key || envCfg.key || 'placeholder-anon-key';

  cachedClient = createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
    },
  });
  return cachedClient;
}

export function setSupabaseConfig(url: string, key: string) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('SARPRAS_SUPABASE_URL', url.trim());
      localStorage.setItem('SARPRAS_SUPABASE_KEY', key.trim());
    }
    cachedClient = null;
  } catch (e) {
    console.error('Failed to save Supabase config:', e);
  }
}

export function getSupabaseStatus(): {
  configured: boolean;
  url: string;
  source: 'BROWSER_STORAGE' | 'ENVIRONMENT' | 'UNCONFIGURED';
} {
  const stored = getStoredConfig();
  if (
    stored.url &&
    stored.key &&
    !stored.url.includes('placeholder') &&
    !stored.key.includes('placeholder')
  ) {
    return { configured: true, url: stored.url, source: 'BROWSER_STORAGE' };
  }

  const envCfg = getEnvConfig();
  if (
    envCfg.url &&
    envCfg.key &&
    !envCfg.url.includes('placeholder') &&
    !envCfg.key.includes('placeholder')
  ) {
    return { configured: true, url: envCfg.url, source: 'ENVIRONMENT' };
  }

  return { configured: false, url: 'Belum diatur', source: 'UNCONFIGURED' };
}

export async function hydrateSupabaseConfigFromServer(): Promise<boolean> {
  const current = getSupabaseStatus();
  if (current.configured) return true;
  if (typeof fetch === 'undefined') return false;

  if (!serverHydrationPromise) {
    serverHydrationPromise = (async () => {
      try {
        const res = await fetch('/api/supabase/client-config');
        if (!res.ok) return false;
        const body = (await res.json()) as {
          configured?: boolean;
          url?: string;
          anonKey?: string;
        };
        if (body.configured && body.url && body.anonKey) {
          serverHydratedConfig = { url: body.url.trim(), key: body.anonKey.trim() };
          cachedClient = null;
          return true;
        }
        return false;
      } catch {
        return false;
      } finally {
        serverHydrationPromise = null;
      }
    })();
  }

  return serverHydrationPromise;
}

export const supabase = new Proxy({} as SupabaseClient, {
  get(_target, prop) {
    const client = getSupabaseClient();
    const val = (client as any)[prop];
    return typeof val === 'function' ? val.bind(client) : val;
  },
});
