import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface ServerSupabaseConfig {
  url: string;
  anonKey: string;
  serviceRoleKey: string;
  jwtSecret: string;
  clientConfigured: boolean;
  serviceRoleConfigured: boolean;
  serverConfigured: boolean;
}

function isValidConfigVal(v: string): boolean {
  return Boolean(v && !v.includes('placeholder') && !v.startsWith('MY_'));
}

export function getServerSupabaseConfig(): ServerSupabaseConfig {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const jwtSecret = (process.env.SUPABASE_JWT_SECRET || '').trim();

  const clientConfigured = isValidConfigVal(url) && isValidConfigVal(anonKey);
  const serviceRoleConfigured = isValidConfigVal(url) && isValidConfigVal(serviceRoleKey);

  return {
    url,
    anonKey,
    serviceRoleKey,
    jwtSecret,
    clientConfigured,
    serviceRoleConfigured,
    serverConfigured: serviceRoleConfigured || clientConfigured,
  };
}

export function isServiceRoleConfigured(): boolean {
  return getServerSupabaseConfig().serviceRoleConfigured;
}

export function getPublicSupabaseConfigFromEnv(): {
  configured: boolean;
  serverConfigured: boolean;
  url: string;
  anonKey: string;
} {
  const cfg = getServerSupabaseConfig();
  return {
    configured: cfg.clientConfigured,
    serverConfigured: cfg.serverConfigured,
    url: cfg.clientConfigured ? cfg.url : '',
    anonKey: cfg.clientConfigured ? cfg.anonKey : '',
  };
}

/**
 * Client Supabase berlingkup publik/anon (tunduk penuh pada RLS).
 * Tidak pernah memakai service_role key.
 */
export function createSupabasePublicClient(): SupabaseClient | null {
  const cfg = getServerSupabaseConfig();
  if (!cfg.clientConfigured) return null;
  return createClient(cfg.url, cfg.anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

/**
 * Client Supabase berlingkup pengguna (anon key + JWT pengguna pada Authorization header).
 * Seluruh query/storage lewat client ini dievaluasi PostgreSQL sesuai RLS user tersebut.
 */
export function createSupabaseUserClient(accessToken: string): SupabaseClient | null {
  const cfg = getServerSupabaseConfig();
  const token = String(accessToken || '').trim();
  if (!cfg.clientConfigured || !token) return null;
  return createClient(cfg.url, cfg.anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  });
}

/**
 * Client Supabase berkewenangan server-side penuh (service_role).
 * WAJIB memiliki SUPABASE_SERVICE_ROLE_KEY; tidak pernah fallback ke anon key.
 */
export function createSupabaseServiceClient(): SupabaseClient | null {
  const cfg = getServerSupabaseConfig();
  if (!cfg.serviceRoleConfigured) return null;
  return createClient(cfg.url, cfg.serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

/**
 * Alias ketat untuk endpoint administratif server.
 * Melempar error jika SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi (mencegah fallback anon key).
 */
export function createSupabaseAdminClient(): SupabaseClient {
  const client = createSupabaseServiceClient();
  if (!client) {
    throw new Error(
      'SUPABASE_SERVICE_ROLE_KEY wajib dikonfigurasi di server untuk operasi administratif (fallback anon key dinonaktifkan).'
    );
  }
  return client;
}
