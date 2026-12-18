import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { CAMPUS_IDENTITY } from '../src/config/campusIdentity.ts';
import type {
  AiConversationLogEntry,
  AiFeedbackEntry,
  AiKnowledgeDocument,
  AiProviderId,
  AiRagCitation,
  AiUsageLogEntry,
  CampusUser,
  KnowledgeDocumentCategory,
  KnowledgePublicationStatus,
  UserRole,
} from '../src/types/sarpras.ts';

const ALL_CAMPUS_ROLES: UserRole[] = [
  'MAHASISWA',
  'DOSEN',
  'STAF',
  'PETUGAS_SARPRAS',
  'ADMIN_SARPRAS',
  'PIMPINAN',
  'SUPER_ADMIN',
];

const STOPWORDS_ID = new Set([
  'yang',
  'dan',
  'di',
  'ke',
  'dari',
  'untuk',
  'pada',
  'dengan',
  'atau',
  'adalah',
  'ini',
  'itu',
  'akan',
  'oleh',
  'bisa',
  'dapat',
  'jika',
  'agar',
  'tidak',
  'dalam',
  'atas',
  'sebagai',
  'bagi',
  'para',
  'sudah',
  'belum',
  'apakah',
  'bagaimana',
  'kapan',
  'siapa',
  'mana',
  'tolong',
  'mohon',
  'saya',
  'kami',
  'anda',
]);

export interface StoredKnowledgeChunk {
  id: string;
  documentId: string;
  chunkIndex: number;
  chunkText: string;
  keywords: string[];
  embedding: number[];
  metadata: {
    title: string;
    category: KnowledgeDocumentCategory;
    version: number;
    effectiveDate: string;
  };
}

export const BUILTIN_RAG_DOCUMENTS: AiKnowledgeDocument[] = [
  {
    id: 'doc-sop-peminjaman',
    title: 'SOP Peminjaman Aset dan Barang Kampus',
    category: 'SOP',
    content:
      `Peminjaman aset ${CAMPUS_IDENTITY.name} wajib melalui permohonan resmi di aplikasi SARPRAS. Pemohon (mahasiswa, dosen, atau staf) mengisi tanggal, keperluan, lokasi penggunaan, dan daftar barang. Semua pengajuan berstatus PENDING_REVIEW sampai Admin SARPRAS menyetujui. Setelah disetujui, sistem menerbitkan Surat Pengantar PDF dan Tiket QR Digital berisi token acak sekali pakai. Petugas SARPRAS wajib memverifikasi QR dan mencatat kondisi awal serta pengembalian barang.`,
    isActive: true,
    publicationStatus: 'PUBLISHED',
    effectiveDate: '2026-01-01',
    version: 1,
    allowedRoles: [...ALL_CAMPUS_ROLES],
    sourceRef: 'SK-SARPRAS/01/2026',
  },
  {
    id: 'doc-booking-ruangan',
    title: 'Panduan Booking Ruangan & Fasilitas Kampus',
    category: 'PANDUAN_MENU',
    content:
      'Booking ruangan (Auditorium, Ruang Sidang, Kelas) dilakukan melalui menu Booking Ruangan dengan zona waktu Asia/Jakarta (WIB). Sistem memvalidasi jam operasional, kapasitas ruangan, status pemeliharaan, dan penguncian slot waktu atomik agar tidak terjadi jadwal ganda (double-booking).',
    isActive: true,
    publicationStatus: 'PUBLISHED',
    effectiveDate: '2026-01-01',
    version: 1,
    allowedRoles: [...ALL_CAMPUS_ROLES],
    sourceRef: 'PANDUAN-SARPRAS/02/2026',
  },
  {
    id: 'doc-laporan-kerusakan',
    title: 'Prosedur Pelaporan Kerusakan Sarana & Prasarana',
    category: 'SOP',
    content:
      'Pelaporan kerusakan fasilitas atau aset dilakukan melalui menu Laporan Kerusakan. Sertakan lokasi atau kode aset, deskripsi kerusakan, urgensi (KRITIS target 4 jam, TINGGI 24 jam, SEDANG 72 jam, RENDAH 120 jam), dan foto bukti opsional maksimal 2 MB. Penutupan laporan wajib melalui tahap verifikasi sebelum status CLOSED.',
    isActive: true,
    publicationStatus: 'PUBLISHED',
    effectiveDate: '2026-01-01',
    version: 1,
    allowedRoles: [...ALL_CAMPUS_ROLES],
    sourceRef: 'SK-SARPRAS/03/2026',
  },
  {
    id: 'doc-pengadaan-barang',
    title: 'Mekanisme Usulan Pengadaan Barang & Anggaran',
    category: 'KEBIJAKAN',
    content:
      'Usulan pengadaan barang baru memerlukan rincian estimasi biaya (RAB), tahun anggaran, sumber dana, penawaran vendor, dokumen pendukung, dan justifikasi urgensi. Usulan diajukan melalui menu Pengadaan dan memerlukan persetujuan resmi (ACC) dari Pimpinan Kampus atau Admin SARPRAS sebelum direalisasikan menjadi aset inventaris.',
    isActive: true,
    publicationStatus: 'PUBLISHED',
    effectiveDate: '2026-01-01',
    version: 1,
    allowedRoles: ['DOSEN', 'STAF', 'PETUGAS_SARPRAS', 'ADMIN_SARPRAS', 'PIMPINAN', 'SUPER_ADMIN'],
    sourceRef: 'KEB-SARPRAS/04/2026',
  },
  {
    id: 'doc-faq-layanan',
    title: 'FAQ & Informasi Kontak SARPRAS UNIKHAMS',
    category: 'FAQ',
    content:
      `Jam layanan tatap muka SARPRAS ${CAMPUS_IDENTITY.name} (${CAMPUS_IDENTITY.address}) adalah Senin sampai Jumat pukul 07:30–16:00 WIB. Kepala SARPRAS: ${CAMPUS_IDENTITY.sarprasHeadName}. Bot WhatsApp dan Telegram tidak pernah meminta password akun kampus.`,
    isActive: true,
    publicationStatus: 'PUBLISHED',
    effectiveDate: '2026-01-01',
    version: 1,
    allowedRoles: [...ALL_CAMPUS_ROLES],
    sourceRef: 'FAQ-SARPRAS/2026',
  },
];

export function extractPlainTextFromDocument(rawText: string, formatHint?: string): string {
  let text = String(rawText ?? '');
  if (formatHint === 'text/html' || formatHint === 'html') {
    text = text.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ');
  } else if (formatHint === 'application/json' || formatHint === 'json') {
    try {
      const parsed = JSON.parse(text);
      text = typeof parsed === 'string' ? parsed : JSON.stringify(parsed, null, 2);
    } catch {
      // keep raw
    }
  }
  return text
    .replace(/\u0000/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function tokenizeText(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s/-]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOPWORDS_ID.has(t));
}

export function extractChunkKeywords(text: string): string[] {
  const counts = new Map<string, number>();
  for (const tok of tokenizeText(text)) {
    counts.set(tok, (counts.get(tok) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 16)
    .map(([tok]) => tok);
}

function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function computeDeterministicEmbedding(text: string, dims = 64): number[] {
  const vec = new Array<number>(dims).fill(0);
  const tokens = tokenizeText(text);
  if (tokens.length === 0) return vec;

  const features = [...tokens];
  for (let i = 0; i < tokens.length - 1; i++) {
    features.push(`${tokens[i]}_${tokens[i + 1]}`);
  }

  for (const feat of features) {
    const h = fnv1a32(feat);
    const idx = h % dims;
    const sign = (h & 1) === 0 ? 1 : -1;
    vec[idx] += sign;
  }

  let normSq = 0;
  for (const v of vec) normSq += v * v;
  const norm = Math.sqrt(normSq) || 1;
  return vec.map((v) => Number((v / norm).toFixed(5)));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom <= 0) return 0;
  return Math.max(0, dot / denom);
}

export function chunkDocumentText(content: string, maxChars = 420, overlap = 60): string[] {
  const clean = extractPlainTextFromDocument(content);
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < clean.length) {
    let end = Math.min(clean.length, cursor + maxChars);
    if (end < clean.length) {
      const sentenceEnd = clean.lastIndexOf('.', end);
      const spaceEnd = clean.lastIndexOf(' ', end);
      if (sentenceEnd > cursor + Math.floor(maxChars * 0.5)) {
        end = sentenceEnd + 1;
      } else if (spaceEnd > cursor + Math.floor(maxChars * 0.5)) {
        end = spaceEnd;
      }
    }
    const slice = clean.slice(cursor, end).trim();
    if (slice) chunks.push(slice);
    if (end >= clean.length) break;
    cursor = Math.max(end - overlap, cursor + 1);
  }
  return chunks;
}

export function buildKnowledgeChunksForDocument(doc: AiKnowledgeDocument): StoredKnowledgeChunk[] {
  const parts = chunkDocumentText(doc.content);
  return parts.map((chunkText, chunkIndex) => ({
    id: `${doc.id}_chk_${chunkIndex}`,
    documentId: doc.id,
    chunkIndex,
    chunkText,
    keywords: extractChunkKeywords(chunkText),
    embedding: computeDeterministicEmbedding(`${doc.title} ${doc.category} ${chunkText}`),
    metadata: {
      title: doc.title,
      category: doc.category,
      version: doc.version,
      effectiveDate: doc.effectiveDate,
    },
  }));
}

export function sanitizePromptPreviewForLog(text: string): string {
  return text
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[EMAIL_DISENSOR]')
    .replace(/\b(?:\+?62|0)8\d{7,12}\b/g, '[NO_HP_DISENSOR]')
    .replace(/\b\d{8,16}\b/g, '[ID_DISENSOR]')
    .replace(/\b(?:sk|AIza|xoxb|ghp|eyJ)[A-Za-z0-9_.-]{8,}\b/g, '[SECRET_DISENSOR]')
    .slice(0, 500);
}

function mapDbKnowledgeDocRow(row: Record<string, unknown>): AiKnowledgeDocument {
  const rawStatus = String(row.publication_status || 'PUBLISHED').toUpperCase();
  const publicationStatus: KnowledgePublicationStatus =
    rawStatus === 'DRAFT' || rawStatus === 'ARCHIVED' ? rawStatus : 'PUBLISHED';
  const rawCat = String(row.category || 'SOP').toUpperCase();
  const category: KnowledgeDocumentCategory =
    rawCat === 'PANDUAN_MENU' || rawCat === 'KEBIJAKAN' || rawCat === 'FAQ' ? rawCat : 'SOP';
  const allowedRoles = Array.isArray(row.allowed_roles)
    ? (row.allowed_roles.map(String) as UserRole[])
    : [...ALL_CAMPUS_ROLES];

  return {
    id: String(row.id || ''),
    title: String(row.title || ''),
    category,
    content: String(row.content || ''),
    isActive: row.is_active !== false,
    publicationStatus,
    effectiveDate: String(row.effective_date || '2026-01-01'),
    version: Math.max(1, Number(row.version ?? 1) || 1),
    allowedRoles,
    ownerUid: typeof row.owner_uid === 'string' ? row.owner_uid : undefined,
    sourceRef: typeof row.source_ref === 'string' ? row.source_ref : undefined,
    createdAt: typeof row.created_at === 'string' ? row.created_at : undefined,
    updatedAt: typeof row.updated_at === 'string' ? row.updated_at : undefined,
  };
}

export async function listKnowledgeDocuments(
  supabase: SupabaseClient | null,
  actorRole: UserRole,
  options?: { includeUnpublishedForAdmin?: boolean; fallbackDocs?: AiKnowledgeDocument[] }
): Promise<AiKnowledgeDocument[]> {
  let docs: AiKnowledgeDocument[] = [];
  if (supabase) {
    try {
      const res = await supabase.from('ai_knowledge_documents').select('*');
      if (!res.error && Array.isArray(res.data) && res.data.length > 0) {
        docs = (res.data as Record<string, unknown>[]).map(mapDbKnowledgeDocRow);
      }
    } catch {
      // fall through
    }
  }
  if (docs.length === 0) {
    docs = options?.fallbackDocs ?? BUILTIN_RAG_DOCUMENTS;
  }

  const isAdmin = actorRole === 'ADMIN_SARPRAS' || actorRole === 'SUPER_ADMIN';
  if (isAdmin && options?.includeUnpublishedForAdmin) {
    return docs;
  }

  return docs.filter(
    (d) =>
      d.isActive &&
      d.publicationStatus === 'PUBLISHED' &&
      (d.allowedRoles.length === 0 || d.allowedRoles.includes(actorRole))
  );
}

export async function upsertKnowledgeDocument(
  supabase: SupabaseClient | null,
  actor: CampusUser,
  input: {
    id?: string;
    title: string;
    category: KnowledgeDocumentCategory;
    content: string;
    publicationStatus?: KnowledgePublicationStatus;
    effectiveDate?: string;
    version?: number;
    allowedRoles?: UserRole[];
    sourceRef?: string;
    formatHint?: string;
    isActive?: boolean;
  }
): Promise<{ ok: boolean; statusCode: number; document?: AiKnowledgeDocument; chunkCount?: number; error?: string }> {
  if (!['ADMIN_SARPRAS', 'SUPER_ADMIN'].includes(actor.role)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin yang boleh mengelola dokumen RAG.',
    };
  }

  const title = input.title.trim();
  const extractedContent = extractPlainTextFromDocument(input.content, input.formatHint);
  if (title.length < 3 || title.length > 200) {
    return { ok: false, statusCode: 400, error: 'Judul dokumen wajib 3–200 karakter.' };
  }
  if (extractedContent.length < 15) {
    return { ok: false, statusCode: 400, error: 'Isi dokumen minimal 15 karakter.' };
  }

  const publicationStatus: KnowledgePublicationStatus =
    input.publicationStatus === 'DRAFT' || input.publicationStatus === 'ARCHIVED'
      ? input.publicationStatus
      : 'PUBLISHED';
  const effectiveDate =
    input.effectiveDate && /^\d{4}-\d{2}-\d{2}$/.test(input.effectiveDate)
      ? input.effectiveDate
      : '2026-01-01';
  const allowedRoles =
    Array.isArray(input.allowedRoles) && input.allowedRoles.length > 0
      ? input.allowedRoles
      : [...ALL_CAMPUS_ROLES];

  const docId =
    input.id && /^[a-zA-Z0-9_-]{3,80}$/.test(input.id.trim())
      ? input.id.trim()
      : `doc_${crypto.randomBytes(6).toString('hex')}`;

  let nextVersion = typeof input.version === 'number' && input.version >= 1 ? Math.floor(input.version) : 1;
  if (supabase && input.id && !input.version) {
    try {
      const existing = await supabase
        .from('ai_knowledge_documents')
        .select('version')
        .eq('id', docId)
        .maybeSingle();
      if (existing.data && typeof (existing.data as Record<string, unknown>).version === 'number') {
        nextVersion = Number((existing.data as Record<string, unknown>).version) + 1;
      }
    } catch {
      // ignore
    }
  }

  const doc: AiKnowledgeDocument = {
    id: docId,
    title,
    category: input.category,
    content: extractedContent,
    isActive: input.isActive !== false && publicationStatus === 'PUBLISHED',
    publicationStatus,
    effectiveDate,
    version: nextVersion,
    allowedRoles,
    ownerUid: actor.uid,
    sourceRef: input.sourceRef?.trim() || undefined,
    updatedAt: new Date().toISOString(),
  };

  const chunks = buildKnowledgeChunksForDocument(doc);

  if (supabase) {
    const upsertRes = await supabase.from('ai_knowledge_documents').upsert(
      {
        id: doc.id,
        title: doc.title,
        category: doc.category,
        content: doc.content,
        is_active: doc.isActive,
        publication_status: doc.publicationStatus,
        effective_date: doc.effectiveDate,
        version: doc.version,
        allowed_roles: doc.allowedRoles,
        owner_uid: doc.ownerUid ?? null,
        source_ref: doc.sourceRef ?? null,
        updated_at: doc.updatedAt,
      },
      { onConflict: 'id' }
    );
    if (upsertRes.error) {
      return { ok: false, statusCode: 500, error: upsertRes.error.message };
    }

    await supabase.from('ai_knowledge_chunks').delete().eq('document_id', doc.id);
    if (chunks.length > 0) {
      const chunkInsert = await supabase.from('ai_knowledge_chunks').insert(
        chunks.map((c) => ({
          id: c.id,
          document_id: c.documentId,
          chunk_index: c.chunkIndex,
          chunk_text: c.chunkText,
          keywords: c.keywords,
          metadata: c.metadata,
          embedding: c.embedding,
        }))
      );
      if (chunkInsert.error) {
        return { ok: false, statusCode: 500, error: chunkInsert.error.message };
      }
    }
  }

  return {
    ok: true,
    statusCode: 201,
    document: doc,
    chunkCount: chunks.length,
  };
}

export async function retrieveRagContext(params: {
  supabase: SupabaseClient | null;
  query: string;
  actorRole: UserRole;
  topK?: number;
  minScore?: number;
  fallbackDocs?: AiKnowledgeDocument[];
}): Promise<{ citations: AiRagCitation[]; contextText: string }> {
  const query = params.query.trim();
  const topK = Math.max(1, Math.min(8, params.topK ?? 4));
  const minScore = params.minScore ?? 0.16;

  const queryTokens = tokenizeText(query);
  if (queryTokens.length === 0) {
    return { citations: [], contextText: '' };
  }
  const queryVec = computeDeterministicEmbedding(query);

  // Strictly retrieve ONLY PUBLISHED, active, and role-authorized documents
  const accessibleDocs = await listKnowledgeDocuments(params.supabase, params.actorRole, {
    includeUnpublishedForAdmin: false,
    fallbackDocs: params.fallbackDocs,
  });

  if (accessibleDocs.length === 0) {
    return { citations: [], contextText: '' };
  }

  const docById = new Map(accessibleDocs.map((d) => [d.id, d]));
  let chunks: StoredKnowledgeChunk[] = [];

  if (params.supabase) {
    try {
      const res = await params.supabase.from('ai_knowledge_chunks').select('*');
      if (!res.error && Array.isArray(res.data) && res.data.length > 0) {
        for (const row of res.data as Record<string, unknown>[]) {
          const docId = String(row.document_id || '');
          const parent = docById.get(docId);
          if (!parent) continue;
          const chunkText = String(row.chunk_text || '');
          const emb = Array.isArray(row.embedding)
            ? (row.embedding as unknown[]).map(Number).filter(Number.isFinite)
            : computeDeterministicEmbedding(`${parent.title} ${parent.category} ${chunkText}`);
          chunks.push({
            id: String(row.id || ''),
            documentId: docId,
            chunkIndex: Number(row.chunk_index ?? 0),
            chunkText,
            keywords: Array.isArray(row.keywords) ? row.keywords.map(String) : extractChunkKeywords(chunkText),
            embedding: emb,
            metadata: {
              title: parent.title,
              category: parent.category,
              version: parent.version,
              effectiveDate: parent.effectiveDate,
            },
          });
        }
      }
    } catch {
      // fall through
    }
  }

  // Build chunks on the fly for docs whose chunks haven't been materialized yet
  const docsWithChunks = new Set(chunks.map((c) => c.documentId));
  for (const doc of accessibleDocs) {
    if (!docsWithChunks.has(doc.id)) {
      chunks.push(...buildKnowledgeChunksForDocument(doc));
    }
  }

  const scored: Array<{ chunk: StoredKnowledgeChunk; doc: AiKnowledgeDocument; score: number }> = [];
  for (const chunk of chunks) {
    const doc = docById.get(chunk.documentId);
    if (!doc) continue;

    const chunkTokenSet = new Set([
      ...tokenizeText(chunk.chunkText),
      ...tokenizeText(doc.title),
      ...chunk.keywords.map((k) => k.toLowerCase()),
    ]);
    let hits = 0;
    for (const qt of queryTokens) {
      if (chunkTokenSet.has(qt)) hits++;
      else {
        for (const ct of chunkTokenSet) {
          if (ct.includes(qt) || qt.includes(ct)) {
            hits += 0.5;
            break;
          }
        }
      }
    }
    const lexicalScore = hits / Math.max(1, Math.min(queryTokens.length, 5));
    const semanticScore = cosineSimilarity(queryVec, chunk.embedding);
    const hybridScore = Number((0.6 * lexicalScore + 0.4 * semanticScore).toFixed(4));

    if (hybridScore >= minScore && hits > 0) {
      scored.push({ chunk, doc, score: hybridScore });
    }
  }

  scored.sort((a, b) => b.score - a.score);

  const citations: AiRagCitation[] = [];
  const seenDocIds = new Set<string>();
  for (const item of scored) {
    if (seenDocIds.has(item.doc.id)) continue;
    seenDocIds.add(item.doc.id);
    citations.push({
      documentId: item.doc.id,
      title: item.doc.title,
      category: item.doc.category,
      version: item.doc.version,
      effectiveDate: item.doc.effectiveDate,
      snippet: item.chunk.chunkText.slice(0, 260),
      score: item.score,
    });
    if (citations.length >= topK) break;
  }

  const contextText = citations
    .map(
      (c, i) =>
        `[Sumber ${i + 1}: ${c.title} (v${c.version}, ${c.category}, berlaku ${c.effectiveDate})]\n${c.snippet}`
    )
    .join('\n\n');

  return { citations, contextText };
}

export async function checkAiBudgetAllowance(
  supabase: SupabaseClient | null,
  dailyTokenBudget: number,
  monthlyBudgetUsd: number
): Promise<{
  allowed: boolean;
  dailyTokensUsed: number;
  monthlyCostUsd: number;
  error?: string;
}> {
  if (!supabase) {
    return { allowed: true, dailyTokensUsed: 0, monthlyCostUsd: 0 };
  }
  try {
    const now = new Date();
    const todayPrefix = now.toISOString().slice(0, 10);
    const monthPrefix = now.toISOString().slice(0, 7);
    const res = await supabase.from('ai_usage_logs').select('*').limit(1000);
    if (res.error || !Array.isArray(res.data)) {
      return { allowed: true, dailyTokensUsed: 0, monthlyCostUsd: 0 };
    }
    let dailyTokensUsed = 0;
    let monthlyCostUsd = 0;
    for (const row of res.data as Record<string, unknown>[]) {
      const createdAt = String(row.created_at || '');
      if (createdAt.startsWith(todayPrefix)) {
        dailyTokensUsed += Number(row.total_tokens ?? 0) || 0;
      }
      if (createdAt.startsWith(monthPrefix)) {
        monthlyCostUsd += Number(row.estimated_cost_usd ?? 0) || 0;
      }
    }
    if (dailyTokensUsed >= dailyTokenBudget) {
      return {
        allowed: false,
        dailyTokensUsed,
        monthlyCostUsd,
        error: `Batas kuota token harian AI (${dailyTokenBudget.toLocaleString('id-ID')} token) telah tercapai.`,
      };
    }
    if (monthlyBudgetUsd > 0 && monthlyCostUsd >= monthlyBudgetUsd) {
      return {
        allowed: false,
        dailyTokensUsed,
        monthlyCostUsd,
        error: `Batas anggaran bulanan AI ($${monthlyBudgetUsd.toFixed(2)}) telah tercapai.`,
      };
    }
    return { allowed: true, dailyTokensUsed, monthlyCostUsd };
  } catch {
    return { allowed: true, dailyTokensUsed: 0, monthlyCostUsd: 0 };
  }
}

export async function recordAiUsageLog(
  supabase: SupabaseClient | null,
  entry: Omit<AiUsageLogEntry, 'id' | 'createdAt'>
): Promise<void> {
  if (!supabase) return;
  try {
    await supabase.from('ai_usage_logs').insert({
      id: `aiu_${crypto.randomBytes(6).toString('hex')}`,
      user_uid: entry.userUid ?? null,
      provider_id: entry.providerId,
      model_id: entry.modelId,
      fallback_used: entry.fallbackUsed,
      fallback_from_provider: entry.fallbackFromProvider ?? null,
      operation: entry.operation,
      status: entry.status,
      error_code: entry.errorCode ?? null,
      latency_ms: Math.max(0, Math.round(entry.latencyMs)),
      prompt_tokens: Math.max(0, Math.round(entry.promptTokens)),
      completion_tokens: Math.max(0, Math.round(entry.completionTokens)),
      total_tokens: Math.max(0, Math.round(entry.totalTokens)),
      estimated_cost_usd: Number(entry.estimatedCostUsd.toFixed(6)),
      created_at: new Date().toISOString(),
    });
  } catch {
    // non-fatal on minimal mocks
  }
}

export async function logAiConversation(
  supabase: SupabaseClient | null,
  params: {
    userUid: string;
    userRole: UserRole;
    channel: string;
    providerId?: AiProviderId;
    modelId?: string;
    userMessage: string;
    aiResponse: string;
    toolsUsed: string[];
    citations: AiRagCitation[];
    blockedBySecurity: boolean;
    latencyMs: number;
    tokensUsed: number;
    retentionDays?: number;
  }
): Promise<string | null> {
  if (!supabase) return null;
  const conversationId = `conv_${crypto.randomBytes(8).toString('hex')}`;
  const retentionDays = Math.max(7, Math.min(365, params.retentionDays ?? 90));
  const retentionExpiresAt = new Date(Date.now() + retentionDays * 86_400_000).toISOString();

  try {
    const res = await supabase.from('ai_conversation_logs').insert({
      id: conversationId,
      user_uid: params.userUid,
      user_role: params.userRole,
      channel: params.channel,
      provider_id: params.providerId ?? null,
      model_id: params.modelId ?? null,
      user_message: sanitizePromptPreviewForLog(params.userMessage),
      ai_response: params.aiResponse.slice(0, 4000),
      tools_used: params.toolsUsed,
      citations: params.citations,
      blocked_by_security: params.blockedBySecurity,
      latency_ms: Math.max(0, Math.round(params.latencyMs)),
      tokens_used: Math.max(0, Math.round(params.tokensUsed)),
      created_at: new Date().toISOString(),
      retention_expires_at: retentionExpiresAt,
    });
    if (res.error) return null;
    return conversationId;
  } catch {
    return null;
  }
}

function mapDbConversationRow(row: Record<string, unknown>): AiConversationLogEntry {
  return {
    id: String(row.id || ''),
    userUid: String(row.user_uid || ''),
    userRole: String(row.user_role || 'MAHASISWA') as UserRole,
    channel: String(row.channel || 'WEB'),
    providerId: typeof row.provider_id === 'string' ? (row.provider_id as AiProviderId) : undefined,
    modelId: typeof row.model_id === 'string' ? row.model_id : undefined,
    userMessage: String(row.user_message || ''),
    aiResponse: String(row.ai_response || ''),
    toolsUsed: Array.isArray(row.tools_used) ? row.tools_used.map(String) : [],
    citations: Array.isArray(row.citations) ? (row.citations as AiRagCitation[]) : [],
    blockedBySecurity: Boolean(row.blocked_by_security),
    latencyMs: Number(row.latency_ms ?? 0),
    tokensUsed: Number(row.tokens_used ?? 0),
    createdAt: String(row.created_at || ''),
    retentionExpiresAt:
      typeof row.retention_expires_at === 'string' ? row.retention_expires_at : undefined,
  };
}

export async function listUserAiConversations(
  supabase: SupabaseClient | null,
  actor: CampusUser,
  limit = 50
): Promise<{ ok: boolean; statusCode: number; conversations: AiConversationLogEntry[]; error?: string }> {
  if (!supabase) return { ok: true, statusCode: 200, conversations: [] };
  try {
    let query = supabase
      .from('ai_conversation_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(Math.min(200, Math.max(1, limit)));

    if (actor.role !== 'SUPER_ADMIN') {
      query = query.eq('user_uid', actor.uid);
    }
    const res = await query;
    if (res.error) return { ok: false, statusCode: 500, conversations: [], error: res.error.message };
    const rows = Array.isArray(res.data)
      ? (res.data as Record<string, unknown>[]).map(mapDbConversationRow)
      : [];
    return { ok: true, statusCode: 200, conversations: rows };
  } catch (err) {
    return {
      ok: false,
      statusCode: 500,
      conversations: [],
      error: err instanceof Error ? err.message : 'Gagal memuat riwayat percakapan AI.',
    };
  }
}

export async function deleteUserAiConversation(
  supabase: SupabaseClient | null,
  actor: CampusUser,
  conversationId: string
): Promise<{ ok: boolean; statusCode: number; error?: string }> {
  if (!supabase) return { ok: false, statusCode: 503, error: 'Database Supabase belum tersedia.' };
  const existing = await supabase
    .from('ai_conversation_logs')
    .select('*')
    .eq('id', conversationId)
    .maybeSingle();
  if (!existing.data) {
    return { ok: false, statusCode: 404, error: 'Riwayat percakapan tidak ditemukan.' };
  }
  const ownerUid = String((existing.data as Record<string, unknown>).user_uid || '');
  if (ownerUid !== actor.uid && actor.role !== 'SUPER_ADMIN') {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: tidak boleh menghapus percakapan milik pengguna lain.' };
  }
  const del = await supabase.from('ai_conversation_logs').delete().eq('id', conversationId);
  if (del.error) return { ok: false, statusCode: 500, error: del.error.message };
  return { ok: true, statusCode: 200 };
}

export async function submitAiFeedback(
  supabase: SupabaseClient | null,
  actor: CampusUser,
  input: { conversationId: string; rating: number; feedbackText?: string }
): Promise<{ ok: boolean; statusCode: number; feedback?: AiFeedbackEntry; error?: string }> {
  if (!supabase) return { ok: false, statusCode: 503, error: 'Database Supabase belum tersedia.' };
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) {
    return { ok: false, statusCode: 400, error: 'Rating feedback wajib bilangan bulat 1 sampai 5.' };
  }
  const convRes = await supabase
    .from('ai_conversation_logs')
    .select('*')
    .eq('id', input.conversationId)
    .maybeSingle();
  if (!convRes.data) {
    return { ok: false, statusCode: 404, error: 'Percakapan AI tidak ditemukan.' };
  }
  const ownerUid = String((convRes.data as Record<string, unknown>).user_uid || '');
  if (ownerUid !== actor.uid) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Akses ditolak: hanya pemilik percakapan yang dapat memberi feedback.',
    };
  }

  const fb: AiFeedbackEntry = {
    id: `aifb_${crypto.randomBytes(6).toString('hex')}`,
    conversationId: input.conversationId,
    userUid: actor.uid,
    rating: input.rating,
    feedbackText: input.feedbackText ? sanitizePromptPreviewForLog(input.feedbackText) : undefined,
    createdAt: new Date().toISOString(),
  };

  const ins = await supabase.from('ai_feedback').insert({
    id: fb.id,
    conversation_id: fb.conversationId,
    user_uid: fb.userUid,
    rating: fb.rating,
    feedback_text: fb.feedbackText ?? null,
    created_at: fb.createdAt,
  });
  if (ins.error) return { ok: false, statusCode: 500, error: ins.error.message };

  return { ok: true, statusCode: 201, feedback: fb };
}

export async function getAiUsageSummary(
  supabase: SupabaseClient | null,
  actor: CampusUser
): Promise<{
  ok: boolean;
  statusCode: number;
  summary: {
    totalCalls: number;
    successCalls: number;
    fallbackCalls: number;
    totalTokens: number;
    estimatedCostUsd: number;
    avgLatencyMs: number;
    recentLogs: AiUsageLogEntry[];
  };
  error?: string;
}> {
  if (!supabase) {
    return {
      ok: true,
      statusCode: 200,
      summary: {
        totalCalls: 0,
        successCalls: 0,
        fallbackCalls: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
        avgLatencyMs: 0,
        recentLogs: [],
      },
    };
  }

  const isPrivileged = ['ADMIN_SARPRAS', 'PIMPINAN', 'SUPER_ADMIN'].includes(actor.role);
  let query = supabase
    .from('ai_usage_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100);
  if (!isPrivileged) {
    query = query.eq('user_uid', actor.uid);
  }
  const res = await query;
  if (res.error) {
    return {
      ok: false,
      statusCode: 500,
      summary: {
        totalCalls: 0,
        successCalls: 0,
        fallbackCalls: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
        avgLatencyMs: 0,
        recentLogs: [],
      },
      error: res.error.message,
    };
  }

  const rows = Array.isArray(res.data) ? (res.data as Record<string, unknown>[]) : [];
  const logs: AiUsageLogEntry[] = rows.map((r) => ({
    id: String(r.id || ''),
    userUid: typeof r.user_uid === 'string' ? r.user_uid : undefined,
    providerId: String(r.provider_id || 'gemini') as AiProviderId,
    modelId: String(r.model_id || ''),
    fallbackUsed: Boolean(r.fallback_used),
    fallbackFromProvider:
      typeof r.fallback_from_provider === 'string' ? r.fallback_from_provider : undefined,
    operation: String(r.operation || 'assistant') as AiUsageLogEntry['operation'],
    status: String(r.status || 'SUCCESS') as AiUsageLogEntry['status'],
    errorCode: typeof r.error_code === 'string' ? r.error_code : undefined,
    latencyMs: Number(r.latency_ms ?? 0),
    promptTokens: Number(r.prompt_tokens ?? 0),
    completionTokens: Number(r.completion_tokens ?? 0),
    totalTokens: Number(r.total_tokens ?? 0),
    estimatedCostUsd: Number(r.estimated_cost_usd ?? 0),
    createdAt: String(r.created_at || ''),
  }));

  const totalCalls = logs.length;
  const successCalls = logs.filter((l) => l.status === 'SUCCESS').length;
  const fallbackCalls = logs.filter((l) => l.fallbackUsed).length;
  const totalTokens = logs.reduce((sum, l) => sum + l.totalTokens, 0);
  const estimatedCostUsd = Number(
    logs.reduce((sum, l) => sum + l.estimatedCostUsd, 0).toFixed(6)
  );
  const avgLatencyMs =
    totalCalls > 0
      ? Math.round(logs.reduce((sum, l) => sum + l.latencyMs, 0) / totalCalls)
      : 0;

  return {
    ok: true,
    statusCode: 200,
    summary: {
      totalCalls,
      successCalls,
      fallbackCalls,
      totalTokens,
      estimatedCostUsd,
      avgLatencyMs,
      recentLogs: logs.slice(0, 25),
    },
  };
}
