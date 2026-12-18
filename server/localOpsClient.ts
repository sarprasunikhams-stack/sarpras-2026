import fs from 'fs';
import path from 'path';
import type { SupabaseClient } from '@supabase/supabase-js';

const DEFAULT_LOCAL_OPS_DB_PATH = path.resolve(process.cwd(), 'server', 'data', 'local-ops-db.json');

const DEFAULT_CONFLICT_KEYS: Record<string, string> = {
  users: 'uid',
  auth_campus_credentials: 'uid',
  auth_password_reset_tokens: 'token_id',
  qr_tickets: 'ticket_id',
  borrow_transactions: 'request_id',
  borrow_request_items: 'id',
  asset_movements: 'id',
  stock_opnames: 'id',
  qr_verification_logs: 'id',
  backup_exports: 'id',
  channel_links: 'id',
  channel_otp_challenges: 'id',
  channel_unlinked_attempts: 'id',
  webhook_processed_events: 'event_key',
  rate_limit_buckets: 'rate_key',
  outbound_notifications: 'id',
  notification_outbox: 'id',
  ai_provider_configs: 'id',
  ai_usage_logs: 'id',
  ai_knowledge_documents: 'id',
  ai_knowledge_chunks: 'id',
  ai_conversation_logs: 'id',
  ai_feedback: 'id',
};

const EMPTY_TABLES: Record<string, Record<string, any>[]> = {
  users: [],
  auth_campus_credentials: [],
  auth_password_reset_tokens: [],
  assets: [],
  asset_items: [],
  asset_movements: [],
  stock_opnames: [],
  rooms: [],
  room_slots_locks: [],
  borrow_requests: [],
  borrow_request_items: [],
  borrow_transactions: [],
  qr_tickets: [],
  qr_verification_logs: [],
  room_bookings: [],
  damage_reports: [],
  procurement_requests: [],
  audit_logs: [],
  backup_exports: [],
  settings: [],
  channel_links: [],
  channel_otp_challenges: [],
  channel_unlinked_attempts: [],
  webhook_processed_events: [],
  rate_limit_buckets: [],
  outbound_notifications: [],
  notification_outbox: [],
  ai_provider_configs: [],
  ai_usage_logs: [],
  ai_knowledge_documents: [],
  ai_knowledge_chunks: [],
  ai_conversation_logs: [],
  ai_feedback: [],
};

function cloneRow<T>(row: T): T {
  return JSON.parse(JSON.stringify(row)) as T;
}

export function createLocalOpsSupabaseClient(options?: {
  persistToDisk?: boolean;
  dbFilePath?: string;
}): SupabaseClient {
  const persistToDisk = Boolean(options?.persistToDisk);
  const dbFilePath = options?.dbFilePath
    ? path.resolve(options.dbFilePath)
    : DEFAULT_LOCAL_OPS_DB_PATH;

  const tables: Record<string, Record<string, any>[]> = {};
  for (const [k, v] of Object.entries(EMPTY_TABLES)) {
    tables[k] = cloneRow(v);
  }

  if (persistToDisk && fs.existsSync(dbFilePath)) {
    try {
      const raw = fs.readFileSync(dbFilePath, 'utf8');
      const parsed = JSON.parse(raw) as { tables?: Record<string, Record<string, any>[]> };
      if (parsed?.tables && typeof parsed.tables === 'object') {
        for (const [tableName, rows] of Object.entries(parsed.tables)) {
          if (Array.isArray(rows)) {
            tables[tableName] = rows;
          }
        }
      }
    } catch {
      // ignore corrupted cache and start clean
    }
  }

  const flushToDisk = () => {
    if (!persistToDisk) return;
    try {
      const dir = path.dirname(dbFilePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${dbFilePath}.tmp.${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify({ schemaVersion: 1, tables }, null, 2), 'utf8');
      fs.renameSync(tmp, dbFilePath);
    } catch {
      // non-fatal local disk cache flush error
    }
  };

  const getRows = (table: string) => {
    if (!tables[table]) tables[table] = [];
    return tables[table];
  };

  const createQueryBuilder = (table: string) => {
    const filters: Array<{ type: 'eq' | 'neq' | 'in' | 'ilike' | 'lt'; col: string; val: any }> = [];
    const orFilters: Array<{ col: string; type: string; val: any }> = [];
    let op: 'select' | 'insert' | 'upsert' | 'update' | 'delete' = 'select';
    let payload: any = null;
    let onConflictCol = DEFAULT_CONFLICT_KEYS[table] ?? 'id';
    let orderBy: { col: string; ascending: boolean } | null = null;
    let limitCount: number | null = null;
    let singleMode: 'none' | 'maybeSingle' | 'single' = 'none';

    const matches = (row: Record<string, any>) => {
      const standardPass = filters.every((f) => {
        const left = row[f.col];
        if (f.type === 'eq') return left === f.val;
        if (f.type === 'neq') return left !== f.val;
        if (f.type === 'in') return Array.isArray(f.val) && f.val.includes(left);
        if (f.type === 'ilike') {
          return String(left ?? '').toLowerCase() === String(f.val ?? '').toLowerCase();
        }
        if (f.type === 'lt') {
          return String(left ?? '') < String(f.val ?? '');
        }
        return true;
      });
      if (!standardPass) return false;
      if (orFilters.length > 0) {
        return orFilters.some((f) => {
          const left = row[f.col];
          if (f.type === 'eq') return left === f.val;
          return false;
        });
      }
      return true;
    };

    const execute = async (): Promise<{ data: any; error: null | { message: string } }> => {
      const rows = getRows(table);

      if (op === 'insert') {
        const incoming = Array.isArray(payload) ? payload : [payload];
        const inserted = incoming.map((item) => {
          const copy = cloneRow(item);
          if (!copy.created_at) copy.created_at = new Date().toISOString();
          return copy;
        });
        rows.push(...inserted);
        flushToDisk();
        if (singleMode === 'maybeSingle' || singleMode === 'single') {
          return { data: inserted[0] ? cloneRow(inserted[0]) : null, error: null };
        }
        return { data: inserted.map(cloneRow), error: null };
      }

      if (op === 'upsert') {
        const incoming = Array.isArray(payload) ? payload : [payload];
        const conflictCols = onConflictCol.split(',').map((s) => s.trim());
        const upserted: Record<string, any>[] = [];
        for (const item of incoming) {
          const copy = cloneRow(item);
          const idx = rows.findIndex((existing) =>
            conflictCols.every((c) => existing[c] !== undefined && existing[c] === copy[c])
          );
          if (idx >= 0) {
            rows[idx] = { ...rows[idx], ...copy };
            upserted.push(rows[idx]);
          } else {
            if (!copy.created_at) copy.created_at = new Date().toISOString();
            rows.push(copy);
            upserted.push(copy);
          }
        }
        flushToDisk();
        return { data: upserted.map(cloneRow), error: null };
      }

      if (op === 'update') {
        const updated: Record<string, any>[] = [];
        for (const r of rows) {
          if (matches(r)) {
            Object.assign(r, cloneRow(payload));
            updated.push(r);
          }
        }
        flushToDisk();
        if (singleMode === 'maybeSingle' || singleMode === 'single') {
          return { data: updated[0] ? cloneRow(updated[0]) : null, error: null };
        }
        return { data: updated.map(cloneRow), error: null };
      }

      if (op === 'delete') {
        const kept: Record<string, any>[] = [];
        const deleted: Record<string, any>[] = [];
        for (const r of rows) {
          if (matches(r)) deleted.push(r);
          else kept.push(r);
        }
        tables[table] = kept;
        flushToDisk();
        return { data: deleted.map(cloneRow), error: null };
      }

      let result = rows.filter(matches).map(cloneRow);
      if (orderBy) {
        const { col, ascending } = orderBy;
        result.sort((a, b) => {
          const av = String(a[col] ?? '');
          const bv = String(b[col] ?? '');
          if (av < bv) return ascending ? -1 : 1;
          if (av > bv) return ascending ? 1 : -1;
          return 0;
        });
      }
      if (limitCount !== null) {
        result = result.slice(0, limitCount);
      }
      if (singleMode === 'maybeSingle') {
        return { data: result[0] ?? null, error: null };
      }
      if (singleMode === 'single') {
        return result[0]
          ? { data: result[0], error: null }
          : { data: null, error: { message: 'Row not found' } };
      }
      return { data: result, error: null };
    };

    const builder: any = {
      select: () => {
        if (op !== 'insert' && op !== 'upsert' && op !== 'update' && op !== 'delete') {
          op = 'select';
        }
        return builder;
      },
      insert: (val: any) => {
        op = 'insert';
        payload = val;
        return builder;
      },
      upsert: (val: any, opts?: { onConflict?: string }) => {
        op = 'upsert';
        payload = val;
        if (opts?.onConflict) onConflictCol = opts.onConflict;
        return builder;
      },
      update: (patch: Record<string, any>) => {
        op = 'update';
        payload = patch;
        return builder;
      },
      delete: () => {
        op = 'delete';
        return builder;
      },
      eq: (col: string, val: any) => {
        filters.push({ type: 'eq', col, val });
        return builder;
      },
      neq: (col: string, val: any) => {
        filters.push({ type: 'neq', col, val });
        return builder;
      },
      in: (col: string, val: any[]) => {
        filters.push({ type: 'in', col, val });
        return builder;
      },
      ilike: (col: string, val: any) => {
        filters.push({ type: 'ilike', col, val });
        return builder;
      },
      lt: (col: string, val: any) => {
        filters.push({ type: 'lt', col, val });
        return builder;
      },
      or: (clause: string) => {
        const parts = clause.split(',').map((s) => s.trim());
        for (const p of parts) {
          const sub = p.split('.');
          if (sub.length === 3 && sub[1] === 'eq') {
            orFilters.push({ col: sub[0], type: 'eq', val: sub[2] });
          }
        }
        return builder;
      },
      order: (col: string, opts?: { ascending?: boolean }) => {
        orderBy = { col, ascending: opts?.ascending !== false };
        return builder;
      },
      limit: (n: number) => {
        limitCount = n;
        return builder;
      },
      maybeSingle: () => {
        singleMode = 'maybeSingle';
        return execute();
      },
      single: () => {
        singleMode = 'single';
        return execute();
      },
      then: (resolve: (val: any) => any, reject?: (err: any) => any) =>
        execute().then(resolve, reject),
    };

    return builder;
  };

  return {
    from: (table: string) => createQueryBuilder(table),
    auth: {
      admin: {
        signOut: async () => ({ error: null }),
      },
    },
    storage: {
      from: (bucket: string) => ({
        upload: async (filePath: string) => ({
          data: { path: `${bucket}/${filePath}` },
          error: null,
        }),
        createSignedUrl: async (filePath: string) => ({
          data: { signedUrl: '' },
          error: null,
        }),
        list: async () => ({ data: [], error: null }),
      }),
    },
  } as unknown as SupabaseClient;
}
