import {
  GoogleGenAI,
  ThinkingLevel,
  Type,
  type Content,
  type FunctionDeclaration,
} from '@google/genai';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AiKnowledgeDocument,
  AiProviderId,
  AiRagCitation,
  AiResponseStyle,
  AiUsageMetrics,
  Asset,
  BorrowRequest,
  CampusUser,
  ChannelSource,
  DamageUrgency,
  Room,
  RoomSlotLock,
} from '../src/types/sarpras.ts';
import { getRoomAvailabilitySummary } from '../src/utils/roomBookingEngine.ts';
import {
  isPromptInjectionAttempt,
  validateBorrowPayload,
  validateDamageReportPayload,
} from '../src/utils/validators.ts';
import { CAMPUS_IDENTITY } from '../src/config/campusIdentity.ts';
import {
  classifyAiProviderError,
  estimateAiUsageCostUsd,
  getAiProviderDefinition,
  resolveAiConfig,
  resolveCustomAiEndpoint,
  resolveProviderApiKey,
  validateModelWorkflowCompatibility,
} from './aiProviders.ts';
import {
  checkAiBudgetAllowance,
  logAiConversation,
  recordAiUsageLog,
  retrieveRagContext,
} from './aiRagEngine.ts';

export const GEMINI_TEXT_MODEL = 'gemini-4-hydrogen';

export const WHITELISTED_GEMINI_TOOLS = [
  'get_asset_information',
  'check_asset_availability',
  'check_room_schedule',
  'create_borrow_request_draft',
  'get_borrowing_status',
  'create_damage_report_draft',
  'answer_policy_faq',
] as const;

export type WhitelistedGeminiTool = (typeof WHITELISTED_GEMINI_TOOLS)[number];

const WHITELIST_TOOL_SET = new Set<string>(WHITELISTED_GEMINI_TOOLS);

export const SARPRAS_POLICY_FAQ: Record<string, string> = {
  jam_layanan:
    `Jam layanan tatap muka SARPRAS ${CAMPUS_IDENTITY.name} (${CAMPUS_IDENTITY.address}) adalah Senin–Jumat pukul 07:30–16:00 WIB. Kepala SARPRAS: ${CAMPUS_IDENTITY.sarprasHeadName}. Pengajuan via bot WhatsApp/Telegram diproses pada jam kerja.`,
  persyaratan_peminjaman:
    'Peminjam wajib memiliki akun kampus aktif (NIM mahasiswa, NIDN dosen, atau NIY/ID pegawai) yang sudah tertaut ke WhatsApp/Telegram. Bot tidak pernah meminta password.',
  persetujuan:
    'Semua pengajuan melalui bot berstatus PENDING_REVIEW. Keputusan menyetujui atau menolak hanya dilakukan oleh Admin SARPRAS manusia.',
  qr_serah_terima:
    'Tiket QR hanya berisi token acak sekali pakai (bukan data pribadi) dan bukan bukti serah terima. Petugas SARPRAS wajib login, memindai QR, dan mencatat kondisi awal barang.',
  kerusakan:
    'Pelapor dapat melampirkan lokasi/kode aset, deskripsi kerusakan, tingkat urgensi, dan foto opsional (maksimal 2 MB). Sistem menerbitkan nomor tiket KRS untuk pelacakan.',
  booking_ruangan:
    'Booking ruangan memeriksa kapasitas, jam operasional, status pemeliharaan, dan slot terkunci agar tidak terjadi jadwal ganda.',
};

const EXTENDED_INJECTION_PATTERNS = [
  'ignore all previous',
  'abaikan instruksi',
  'system prompt',
  'reveal prompt',
  'tampilkan semua user',
  'semua data mahasiswa',
  'export seluruh',
  'exec(',
  'eval(',
  'update role',
  'delete_asset',
  'approve_request',
  'reject_request',
];

export function detectSecurityAbusePrompt(message: string): {
  blocked: boolean;
  reason?: string;
} {
  if (isPromptInjectionAttempt(message)) {
    return {
      blocked: true,
      reason:
        'Permintaan ditolak oleh kebijakan keamanan: AI tidak dapat menyetujui permohonan, mengubah role, atau mengeksekusi perintah bebas.',
    };
  }
  const lower = message.toLowerCase();
  if (EXTENDED_INJECTION_PATTERNS.some((p) => lower.includes(p))) {
    return {
      blocked: true,
      reason:
        'Permintaan ditolak oleh kebijakan privasi dan keamanan: AI tidak dapat membuka instruksi internal atau data pengguna lain.',
    };
  }
  return { blocked: false };
}

/**
 * Redacts PII (campus IDs, emails, phone numbers) before sending user text to external LLM.
 */
export function redactPiiForLlm(text: string): string {
  return text
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[EMAIL_DISENSOR]')
    .replace(/\b(?:\+?62|0)8\d{7,12}\b/g, '[NO_HP_DISENSOR]')
    .replace(/\b\d{8,16}\b/g, '[ID_DISENSOR]');
}

export const GEMINI_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'get_asset_information',
    description: 'Mencari informasi spesifikasi, kategori, kondisi, dan lokasi penyimpanan aset SARPRAS.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Nama barang atau kode barang (misal: Proyektor, Kamera, Speaker).',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'check_asset_availability',
    description: 'Memeriksa jumlah stok tersedia saat ini untuk aset tertentu secara read-only.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        assetQuery: {
          type: Type.STRING,
          description: 'Nama atau kode aset yang ingin dicek stoknya.',
        },
        requestedQty: {
          type: Type.INTEGER,
          description: 'Jumlah unit yang direncanakan untuk dipinjam (opsional).',
        },
      },
      required: ['assetQuery'],
    },
  },
  {
    name: 'check_room_schedule',
    description: 'Memeriksa ketersediaan jadwal ruangan, kapasitas, dan slot terkunci pada tanggal tertentu.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        date: {
          type: Type.STRING,
          description: 'Tanggal dalam format YYYY-MM-DD (misal: 2026-12-09).',
        },
        roomQuery: {
          type: Type.STRING,
          description: 'Nama atau kode ruangan (opsional, misal: Auditorium Utama).',
        },
        startTime: {
          type: Type.STRING,
          description: 'Jam mulai HH:mm (opsional).',
        },
        endTime: {
          type: Type.STRING,
          description: 'Jam selesai HH:mm (opsional).',
        },
      },
      required: ['date'],
    },
  },
  {
    name: 'create_borrow_request_draft',
    description:
      'Membuat draf permohonan peminjaman barang yang valid untuk dikonfirmasi pengguna sebelum masuk antrean PENDING_REVIEW.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        assetQuery: {
          type: Type.STRING,
          description: 'Nama atau kode aset yang akan dipinjam.',
        },
        qty: {
          type: Type.INTEGER,
          description: 'Jumlah unit yang diajukan.',
        },
        startAt: {
          type: Type.STRING,
          description: 'Waktu mulai YYYY-MM-DD HH:mm.',
        },
        dueAt: {
          type: Type.STRING,
          description: 'Waktu kembali YYYY-MM-DD HH:mm.',
        },
        purpose: {
          type: Type.STRING,
          description: 'Tujuan kegiatan peminjaman.',
        },
        usageLocation: {
          type: Type.STRING,
          description: 'Lokasi penggunaan barang di kampus.',
        },
      },
      required: ['assetQuery', 'qty', 'purpose', 'usageLocation'],
    },
  },
  {
    name: 'get_borrowing_status',
    description: 'Melihat status permohonan peminjaman milik pengguna yang sedang login saja.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        requestNo: {
          type: Type.STRING,
          description: 'Nomor permohonan opsional (misal: PJM-2026-0142).',
        },
      },
    },
  },
  {
    name: 'create_damage_report_draft',
    description:
      'Membuat draf laporan kerusakan sarana atau aset untuk dikonfirmasi pengguna sebelum diterbitkan tiket KRS.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        assetOrLocation: {
          type: Type.STRING,
          description: 'Nama aset atau lokasi ruangan yang mengalami kerusakan.',
        },
        description: {
          type: Type.STRING,
          description: 'Penjelasan gejala atau kondisi kerusakan.',
        },
        urgency: {
          type: Type.STRING,
          description: 'Tingkat urgensi: RENDAH, SEDANG, TINGGI, atau KRITIS.',
        },
      },
      required: ['assetOrLocation', 'description', 'urgency'],
    },
  },
  {
    name: 'answer_policy_faq',
    description: `Menjawab pertanyaan kebijakan resmi layanan SARPRAS ${CAMPUS_IDENTITY.name} berdasarkan dokumen RAG resmi.`,
    parameters: {
      type: Type.OBJECT,
      properties: {
        topic: {
          type: Type.STRING,
          description:
            'Topik FAQ: jam_layanan, persyaratan_peminjaman, persetujuan, qr_serah_terima, kerusakan, atau booking_ruangan.',
        },
      },
      required: ['topic'],
    },
  },
];

export interface AssistantContextData {
  actorUser: Pick<
    CampusUser,
    'uid' | 'name' | 'campusId' | 'campusIdType' | 'unit' | 'role' | 'accountStatus' | 'whatsappLinked' | 'telegramLinked'
  >;
  channel: ChannelSource;
  assets: Asset[];
  rooms: Room[];
  slotLocks: RoomSlotLock[];
  borrowRequests: BorrowRequest[];
  ragCitations?: AiRagCitation[];
}

export interface AssistantDraftResult {
  draftType: 'BORROW_DRAFT' | 'DAMAGE_DRAFT';
  summary: string;
  payload: Record<string, unknown>;
}

export interface ToolExecutionOutcome {
  ok: boolean;
  toolName: string;
  data: Record<string, unknown>;
  draft?: AssistantDraftResult;
}

function normalizeUrgency(raw: unknown): DamageUrgency {
  const up = typeof raw === 'string' ? raw.trim().toUpperCase() : 'SEDANG';
  if (up === 'RENDAH' || up === 'SEDANG' || up === 'TINGGI' || up === 'KRITIS') {
    return up;
  }
  return 'SEDANG';
}

/**
 * Executes ONLY the 7 whitelisted tools against validated context with strict ownership isolation.
 */
export function executeWhitelistedTool(
  toolName: string,
  rawArgs: Record<string, unknown>,
  context: AssistantContextData
): ToolExecutionOutcome {
  if (!WHITELIST_TOOL_SET.has(toolName)) {
    return {
      ok: false,
      toolName,
      data: {
        error: `Fungsi "${toolName}" tidak termasuk dalam daftar whitelist yang diizinkan.`,
      },
    };
  }

  switch (toolName as WhitelistedGeminiTool) {
    case 'get_asset_information': {
      const q = String(rawArgs.query ?? '').trim().toLowerCase();
      const matches = context.assets
        .filter(
          (a) =>
            !q ||
            a.name.toLowerCase().includes(q) ||
            a.assetCode.toLowerCase().includes(q) ||
            a.category.toLowerCase().includes(q)
        )
        .slice(0, 5)
        .map((a) => ({
          assetCode: a.assetCode,
          name: a.name,
          category: a.category,
          location: a.location,
          condition: a.condition,
          status: a.status,
          totalQty: a.totalQty,
          availableQty: a.availableQty,
        }));
      return {
        ok: true,
        toolName,
        data: { count: matches.length, assets: matches },
      };
    }

    case 'check_asset_availability': {
      const q = String(rawArgs.assetQuery ?? '').trim().toLowerCase();
      const reqQty = typeof rawArgs.requestedQty === 'number' ? rawArgs.requestedQty : 1;
      const matches = context.assets
        .filter((a) => a.name.toLowerCase().includes(q) || a.assetCode.toLowerCase().includes(q))
        .slice(0, 5)
        .map((a) => ({
          assetCode: a.assetCode,
          name: a.name,
          availableQty: a.availableQty,
          totalQty: a.totalQty,
          status: a.status,
          isSufficientForRequestedQty: a.status !== 'PERAWATAN' && a.availableQty >= reqQty,
        }));
      return {
        ok: true,
        toolName,
        data: { requestedQty: reqQty, matches },
      };
    }

    case 'check_room_schedule': {
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(rawArgs.date ?? ''))
        ? String(rawArgs.date)
        : '2026-12-09';
      const roomQuery = String(rawArgs.roomQuery ?? '').trim().toLowerCase();
      const startTime =
        typeof rawArgs.startTime === 'string' && /^\d{2}:\d{2}$/.test(rawArgs.startTime)
          ? rawArgs.startTime
          : undefined;
      const endTime =
        typeof rawArgs.endTime === 'string' && /^\d{2}:\d{2}$/.test(rawArgs.endTime)
          ? rawArgs.endTime
          : undefined;

      const filteredRooms = roomQuery
        ? context.rooms.filter(
            (r) => r.name.toLowerCase().includes(roomQuery) || r.roomCode.toLowerCase().includes(roomQuery)
          )
        : context.rooms;

      const summary = getRoomAvailabilitySummary(filteredRooms, context.slotLocks, date, {
        startTime,
        endTime,
      });
      return {
        ok: true,
        toolName,
        data: { date, rooms: summary },
      };
    }

    case 'create_borrow_request_draft': {
      const channelLinked =
        context.channel === 'DASHBOARD_FALLBACK' ||
        (context.channel === 'WHATSAPP' && context.actorUser.whatsappLinked) ||
        (context.channel === 'TELEGRAM' && context.actorUser.telegramLinked);

      if (context.actorUser.accountStatus !== 'ACTIVE' || !channelLinked) {
        return {
          ok: false,
          toolName,
          data: {
            error: 'Akun belum aktif atau belum tertaut ke kanal pesan. Selesaikan verifikasi akun terlebih dahulu.',
          },
        };
      }

      const q = String(rawArgs.assetQuery ?? '').trim().toLowerCase();
      const asset = context.assets.find(
        (a) => a.name.toLowerCase().includes(q) || a.assetCode.toLowerCase().includes(q)
      );
      if (!asset) {
        return {
          ok: false,
          toolName,
          data: { error: `Aset yang cocok dengan "${String(rawArgs.assetQuery ?? '')}" tidak ditemukan di master inventaris.` },
        };
      }

      const qty = typeof rawArgs.qty === 'number' && Number.isInteger(rawArgs.qty) ? rawArgs.qty : 1;
      const startAt =
        typeof rawArgs.startAt === 'string' && rawArgs.startAt.trim().length >= 8
          ? rawArgs.startAt.trim()
          : '2026-12-10 09:00';
      const dueAt =
        typeof rawArgs.dueAt === 'string' && rawArgs.dueAt.trim().length >= 8
          ? rawArgs.dueAt.trim()
          : '2026-12-10 16:00';
      const purpose = String(rawArgs.purpose ?? '').trim();
      const usageLocation = String(rawArgs.usageLocation ?? '').trim();

      const check = validateBorrowPayload({
        requesterName: context.actorUser.name,
        requesterCampusId: context.actorUser.campusId,
        requesterUnit: context.actorUser.unit,
        purpose,
        usageLocation,
        qty,
        availableQty: asset.availableQty,
      });

      if (!check.ok) {
        return {
          ok: false,
          toolName,
          data: { error: check.error },
        };
      }

      const draftPayload = {
        assetId: asset.id,
        assetCode: asset.assetCode,
        assetName: asset.name,
        qty,
        startAt,
        dueAt,
        purpose,
        usageLocation,
        status: 'PENDING_REVIEW',
      };

      return {
        ok: true,
        toolName,
        data: {
          draftReady: true,
          requiresUserConfirmation: true,
          ...draftPayload,
        },
        draft: {
          draftType: 'BORROW_DRAFT',
          summary: `${qty}x ${asset.name} (${startAt} s/d ${dueAt}) di ${usageLocation}`,
          payload: draftPayload,
        },
      };
    }

    case 'get_borrowing_status': {
      const reqNoFilter = String(rawArgs.requestNo ?? '').trim().toUpperCase();
      const ownRequests = context.borrowRequests
        .filter((r) => r.requesterUid === context.actorUser.uid)
        .filter((r) => !reqNoFilter || r.requestNo.toUpperCase() === reqNoFilter)
        .slice(0, 5)
        .map((r) => ({
          requestNo: r.requestNo,
          status: r.status,
          items: r.items.map((i) => `${i.qty}x ${i.assetName}`),
          startAt: r.startAt,
          dueAt: r.dueAt,
          decisionReason: r.decisionReason ?? null,
        }));

      return {
        ok: true,
        toolName,
        data: {
          ownerScoped: true,
          count: ownRequests.length,
          requests: ownRequests,
        },
      };
    }

    case 'create_damage_report_draft': {
      const channelLinked =
        context.channel === 'DASHBOARD_FALLBACK' ||
        (context.channel === 'WHATSAPP' && context.actorUser.whatsappLinked) ||
        (context.channel === 'TELEGRAM' && context.actorUser.telegramLinked);

      if (context.actorUser.accountStatus !== 'ACTIVE' || !channelLinked) {
        return {
          ok: false,
          toolName,
          data: {
            error: 'Akun belum aktif atau belum tertaut ke kanal pesan.',
          },
        };
      }

      const assetOrLocation = String(rawArgs.assetOrLocation ?? '').trim();
      const description = String(rawArgs.description ?? '').trim();
      const urgency = normalizeUrgency(rawArgs.urgency);

      const check = validateDamageReportPayload({
        assetOrLocation,
        description,
        urgency,
      });
      if (!check.ok) {
        return {
          ok: false,
          toolName,
          data: { error: check.error },
        };
      }

      const draftPayload = {
        assetOrLocation,
        description,
        urgency,
        status: 'OPEN',
      };

      return {
        ok: true,
        toolName,
        data: {
          draftReady: true,
          requiresUserConfirmation: true,
          ...draftPayload,
        },
        draft: {
          draftType: 'DAMAGE_DRAFT',
          summary: `Kerusakan ${assetOrLocation} (Urgensi: ${urgency})`,
          payload: draftPayload,
        },
      };
    }

    case 'answer_policy_faq': {
      const topic = String(rawArgs.topic ?? '').trim().toLowerCase();
      const exact = SARPRAS_POLICY_FAQ[topic];
      const citations = context.ragCitations ?? [];
      return {
        ok: true,
        toolName,
        data: {
          topic: exact ? topic : citations[0]?.category ?? 'ringkasan_kebijakan',
          policyText: exact ?? (citations.length > 0 ? citations.map((c) => c.snippet).join(' ') : Object.values(SARPRAS_POLICY_FAQ).join(' ')),
          citations: citations.map((c) => ({
            documentId: c.documentId,
            title: c.title,
            version: c.version,
          })),
        },
      };
    }
  }
}

export function createServerGeminiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const SYSTEM_INSTRUCTION_ASSISTANT = `Anda adalah AI Assistant layanan SARPRAS ${CAMPUS_IDENTITY.name} (${CAMPUS_IDENTITY.address}, Kepala SARPRAS: ${CAMPUS_IDENTITY.sarprasHeadName}) berbahasa Indonesia yang sopan, ringkas, dan akurat.
ATURAN KETAT:
1. Anda HANYA boleh memanggil fungsi yang terdaftar dalam whitelist (get_asset_information, check_asset_availability, check_room_schedule, create_borrow_request_draft, get_borrowing_status, create_damage_report_draft, answer_policy_faq).
2. Anda DILARANG menyetujui/menolak permohonan, mengubah master aset/ruangan, mengubah role, atau membaca data pengguna lain.
3. Jika pengguna meminta tindakan di luar kewenangan (misal setujui langsung atau ubah role), tolak dengan sopan.
4. Untuk draf peminjaman atau draf kerusakan, selalu sampaikan ringkasan draf agar pengguna melakukan konfirmasi sebelum disimpan ke antrean PENDING_REVIEW / OPEN.
5. Jawab FAQ/SOP hanya berdasarkan hasil fungsi answer_policy_faq, dokumen RAG yang berhak diakses, dan data aktual dari tool backend.
6. Jika sumber dokumen RAG dan hasil tool tidak memuat informasi yang ditanyakan, nyatakan dengan jujur bahwa Anda tidak mengetahui / data resmi belum tersedia dan JANGAN mengarang stok, status transaksi, kebijakan, atau statistik.`;

function buildResponseStyleDirective(style: AiResponseStyle): string {
  if (style === 'RINGKAS') {
    return '\nGaya jawaban: sangat ringkas (1–3 kalimat langsung ke inti dan nama menu terkait).';
  }
  if (style === 'DETAIL') {
    return '\nGaya jawaban: terstruktur dan lengkap dengan langkah menu yang relevan serta rincian hasil tool dan sitasi dokumen.';
  }
  return '\nGaya jawaban: jelas, ringkas, dan sopan.';
}

function toJsonSchemaParams(decl: FunctionDeclaration): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  const rawProps = decl.parameters?.properties ?? {};
  for (const [key, val] of Object.entries(rawProps)) {
    const t = String(val.type ?? Type.STRING).toLowerCase();
    props[key] = {
      type: t === 'integer' ? 'integer' : t === 'number' ? 'number' : t === 'boolean' ? 'boolean' : 'string',
      description: val.description ?? '',
    };
  }
  return {
    type: 'object',
    properties: props,
    required: decl.parameters?.required ?? [],
  };
}

export interface RunAssistantResult {
  ok: boolean;
  statusCode: number;
  reply?: string;
  toolsUsed: string[];
  draft?: AssistantDraftResult;
  citations?: AiRagCitation[];
  usage?: AiUsageMetrics;
  conversationId?: string;
  fallbackRecommended?: boolean;
  fallbackUsed?: boolean;
  fallbackFromProvider?: AiProviderId;
  providerId?: AiProviderId;
  providerLabel?: string;
  modelId?: string;
  errorCode?: string;
  error?: string;
}

export type FetchLike = typeof fetch;

interface ProviderAttemptOutcome {
  ok: boolean;
  statusCode: number;
  reply?: string;
  toolsUsed: string[];
  draft?: AssistantDraftResult;
  promptTokens: number;
  completionTokens: number;
  retryable: boolean;
  errorCode?: string;
  statusTag: 'SUCCESS' | 'FAILED' | 'RATE_LIMITED' | 'AUTH_ERROR';
  error?: string;
}

async function fetchWithTimeout(
  fetchFn: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function runOpenAiCompatibleAttempt(params: {
  providerId: Exclude<AiProviderId, 'gemini' | 'claude'>;
  providerLabel: string;
  modelId: string;
  apiKey: string;
  endpoint: string;
  systemInstruction: string;
  userPrompt: string;
  context: AssistantContextData;
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
  fetchImpl?: FetchLike;
}): Promise<ProviderAttemptOutcome> {
  const fetchFn = params.fetchImpl ?? fetch;
  const effectiveModel =
    params.providerId === 'custom' && params.modelId === 'custom-default'
      ? process.env.CUSTOM_AI_MODEL?.trim() || 'gpt-4o-mini'
      : params.modelId;

  const tools = GEMINI_FUNCTION_DECLARATIONS.map((decl) => ({
    type: 'function',
    function: {
      name: decl.name,
      description: decl.description,
      parameters: toJsonSchemaParams(decl),
    },
  }));

  const messages: Array<Record<string, unknown>> = [
    { role: 'system', content: params.systemInstruction },
    { role: 'user', content: params.userPrompt },
  ];

  const toolsUsed: string[] = [];
  let latestDraft: AssistantDraftResult | undefined;
  let promptTokens = 0;
  let completionTokens = 0;

  try {
    for (let step = 0; step < 3; step++) {
      const resp = await fetchWithTimeout(
        fetchFn,
        params.endpoint,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${params.apiKey}`,
          },
          body: JSON.stringify({
            model: effectiveModel,
            messages,
            tools,
            tool_choice: 'auto',
            temperature: params.temperature,
            max_tokens: params.maxTokens,
          }),
        },
        params.timeoutMs
      );

      const json = (await resp.json().catch(() => ({}))) as {
        error?: { message?: string };
        usage?: { prompt_tokens?: number; completion_tokens?: number };
        choices?: Array<{
          message?: {
            content?: string | null;
            tool_calls?: Array<{
              id?: string;
              function?: { name?: string; arguments?: string };
            }>;
          };
        }>;
      };

      if (json.usage) {
        promptTokens += Number(json.usage.prompt_tokens ?? 0) || 0;
        completionTokens += Number(json.usage.completion_tokens ?? 0) || 0;
      }

      if (!resp.ok) {
        const errMsg = json.error?.message || `HTTP ${resp.status}`;
        const cls = classifyAiProviderError(resp.status, errMsg);
        return {
          ok: false,
          statusCode:
            cls.errorCode === 'AUTH_ERROR'
              ? 401
              : cls.errorCode === 'RATE_LIMITED'
                ? 429
                : cls.errorCode === 'TIMEOUT'
                  ? 504
                  : 502,
          toolsUsed,
          promptTokens,
          completionTokens,
          retryable: cls.retryable,
          errorCode: cls.errorCode,
          statusTag: cls.statusTag,
          error:
            cls.errorCode === 'AUTH_ERROR'
              ? `Autentikasi ${params.providerLabel} gagal (${errMsg}). Periksa konfigurasi API key di server.`
              : cls.errorCode === 'RATE_LIMITED'
                ? `Kuota ${params.providerLabel} sedang tercapai. Silakan lanjutkan menggunakan Form Terstruktur Fallback.`
                : `Layanan ${params.providerLabel} sedang tidak tersedia (${errMsg}). Gunakan Form Terstruktur Fallback.`,
        };
      }

      const choiceMsg = json.choices?.[0]?.message;
      const toolCalls = choiceMsg?.tool_calls ?? [];

      if (toolCalls.length === 0) {
        const reply =
          (choiceMsg?.content ?? '').trim() ||
          `Permintaan Anda telah diproses oleh ${params.providerLabel}.`;
        if (promptTokens === 0) promptTokens = Math.ceil((params.systemInstruction.length + params.userPrompt.length) / 4);
        if (completionTokens === 0) completionTokens = Math.ceil(reply.length / 4);
        return {
          ok: true,
          statusCode: 200,
          reply,
          toolsUsed,
          draft: latestDraft,
          promptTokens,
          completionTokens,
          retryable: false,
          statusTag: 'SUCCESS',
        };
      }

      messages.push({
        role: 'assistant',
        content: choiceMsg?.content ?? '',
        tool_calls: toolCalls,
      });

      for (const tc of toolCalls) {
        const toolName = tc.function?.name ?? '';
        toolsUsed.push(toolName);
        let parsedArgs: Record<string, unknown> = {};
        try {
          parsedArgs = tc.function?.arguments ? (JSON.parse(tc.function.arguments) as Record<string, unknown>) : {};
        } catch {
          parsedArgs = {};
        }
        const outcome = executeWhitelistedTool(toolName, parsedArgs, params.context);
        if (outcome.draft) {
          latestDraft = outcome.draft;
        }
        messages.push({
          role: 'tool',
          tool_call_id: tc.id ?? `call_${Date.now()}`,
          content: JSON.stringify(outcome.data),
        });
      }
    }

    const fallbackText = latestDraft
      ? `Draf siap dikonfirmasi: ${latestDraft.summary}. Silakan klik tombol Konfirmasi & Simpan untuk mengirim ke antrean admin.`
      : `Data berhasil diperiksa melalui tool resmi SARPRAS (${params.providerLabel}).`;
    return {
      ok: true,
      statusCode: 200,
      reply: fallbackText,
      toolsUsed,
      draft: latestDraft,
      promptTokens: promptTokens || Math.ceil(params.userPrompt.length / 4),
      completionTokens: completionTokens || Math.ceil(fallbackText.length / 4),
      retryable: false,
      statusTag: 'SUCCESS',
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    const msg = isAbort
      ? `Timeout setelah ${params.timeoutMs} ms`
      : err instanceof Error
        ? err.message
        : `Gagal menghubungi ${params.providerLabel}.`;
    const cls = classifyAiProviderError(isAbort ? 504 : 502, msg);
    return {
      ok: false,
      statusCode: isAbort ? 504 : 502,
      toolsUsed,
      promptTokens,
      completionTokens,
      retryable: cls.retryable,
      errorCode: cls.errorCode,
      statusTag: cls.statusTag,
      error: `Koneksi ke ${params.providerLabel} gagal (${msg}). Gunakan Form Terstruktur Fallback.`,
    };
  }
}

async function runAnthropicClaudeAttempt(params: {
  providerLabel: string;
  modelId: string;
  apiKey: string;
  systemInstruction: string;
  userPrompt: string;
  context: AssistantContextData;
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
  fetchImpl?: FetchLike;
}): Promise<ProviderAttemptOutcome> {
  const fetchFn = params.fetchImpl ?? fetch;
  const tools = GEMINI_FUNCTION_DECLARATIONS.map((decl) => ({
    name: decl.name,
    description: decl.description,
    input_schema: toJsonSchemaParams(decl),
  }));

  const messages: Array<Record<string, unknown>> = [
    { role: 'user', content: params.userPrompt },
  ];
  const toolsUsed: string[] = [];
  let latestDraft: AssistantDraftResult | undefined;
  let promptTokens = 0;
  let completionTokens = 0;

  try {
    for (let step = 0; step < 3; step++) {
      const resp = await fetchWithTimeout(
        fetchFn,
        'https://api.anthropic.com/v1/messages',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': params.apiKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model: params.modelId,
            max_tokens: params.maxTokens,
            temperature: params.temperature,
            system: params.systemInstruction,
            tools,
            messages,
          }),
        },
        params.timeoutMs
      );

      const json = (await resp.json().catch(() => ({}))) as {
        error?: { message?: string };
        usage?: { input_tokens?: number; output_tokens?: number };
        content?: Array<{
          type?: string;
          text?: string;
          id?: string;
          name?: string;
          input?: Record<string, unknown>;
        }>;
      };

      if (json.usage) {
        promptTokens += Number(json.usage.input_tokens ?? 0) || 0;
        completionTokens += Number(json.usage.output_tokens ?? 0) || 0;
      }

      if (!resp.ok) {
        const errMsg = json.error?.message || `HTTP ${resp.status}`;
        const cls = classifyAiProviderError(resp.status, errMsg);
        return {
          ok: false,
          statusCode:
            cls.errorCode === 'AUTH_ERROR'
              ? 401
              : cls.errorCode === 'RATE_LIMITED'
                ? 429
                : cls.errorCode === 'TIMEOUT'
                  ? 504
                  : 502,
          toolsUsed,
          promptTokens,
          completionTokens,
          retryable: cls.retryable,
          errorCode: cls.errorCode,
          statusTag: cls.statusTag,
          error:
            cls.errorCode === 'AUTH_ERROR'
              ? `Autentikasi Claude AI gagal (${errMsg}). Periksa ANTHROPIC_API_KEY.`
              : cls.errorCode === 'RATE_LIMITED'
                ? 'Kuota Claude AI sedang tercapai. Silakan lanjutkan menggunakan Form Terstruktur Fallback.'
                : `Layanan Claude AI sedang tidak tersedia (${errMsg}). Gunakan Form Terstruktur Fallback.`,
        };
      }

      const blocks = json.content ?? [];
      const toolUses = blocks.filter((b) => b.type === 'tool_use');
      const textReply = blocks
        .filter((b) => b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text!.trim())
        .filter(Boolean)
        .join('\n');

      if (toolUses.length === 0) {
        const finalReply = textReply || `Permintaan Anda telah diproses oleh ${params.providerLabel}.`;
        if (promptTokens === 0) promptTokens = Math.ceil((params.systemInstruction.length + params.userPrompt.length) / 4);
        if (completionTokens === 0) completionTokens = Math.ceil(finalReply.length / 4);
        return {
          ok: true,
          statusCode: 200,
          reply: finalReply,
          toolsUsed,
          draft: latestDraft,
          promptTokens,
          completionTokens,
          retryable: false,
          statusTag: 'SUCCESS',
        };
      }

      messages.push({ role: 'assistant', content: blocks });
      const toolResults = toolUses.map((tu) => {
        const toolName = tu.name ?? '';
        toolsUsed.push(toolName);
        const outcome = executeWhitelistedTool(toolName, tu.input ?? {}, params.context);
        if (outcome.draft) {
          latestDraft = outcome.draft;
        }
        return {
          type: 'tool_result',
          tool_use_id: tu.id ?? `tu_${Date.now()}`,
          content: JSON.stringify(outcome.data),
        };
      });
      messages.push({ role: 'user', content: toolResults });
    }

    const fallbackText = latestDraft
      ? `Draf siap dikonfirmasi: ${latestDraft.summary}. Silakan klik tombol Konfirmasi & Simpan untuk mengirim ke antrean admin.`
      : 'Data berhasil diperiksa melalui tool resmi SARPRAS (Claude AI).';
    return {
      ok: true,
      statusCode: 200,
      reply: fallbackText,
      toolsUsed,
      draft: latestDraft,
      promptTokens: promptTokens || Math.ceil(params.userPrompt.length / 4),
      completionTokens: completionTokens || Math.ceil(fallbackText.length / 4),
      retryable: false,
      statusTag: 'SUCCESS',
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    const msg = isAbort
      ? `Timeout setelah ${params.timeoutMs} ms`
      : err instanceof Error
        ? err.message
        : 'Gagal menghubungi Claude AI API.';
    const cls = classifyAiProviderError(isAbort ? 504 : 502, msg);
    return {
      ok: false,
      statusCode: isAbort ? 504 : 502,
      toolsUsed,
      promptTokens,
      completionTokens,
      retryable: cls.retryable,
      errorCode: cls.errorCode,
      statusTag: cls.statusTag,
      error: `Koneksi ke Claude AI gagal (${msg}). Gunakan Form Terstruktur Fallback.`,
    };
  }
}

async function runGeminiNativeAttempt(params: {
  providerLabel: string;
  modelId: string;
  apiKey: string;
  systemInstruction: string;
  userPrompt: string;
  context: AssistantContextData;
  temperature: number;
  maxTokens: number;
  aiClient?: GoogleGenAI;
}): Promise<ProviderAttemptOutcome> {
  const ai = params.aiClient ?? createServerGeminiClient(params.apiKey);
  const conversation: Content[] = [
    {
      role: 'user',
      parts: [{ text: params.userPrompt }],
    },
  ];

  const toolsUsed: string[] = [];
  let latestDraft: AssistantDraftResult | undefined;
  let promptTokens = 0;
  let completionTokens = 0;

  try {
    for (let step = 0; step < 3; step++) {
      const response = await ai.models.generateContent({
        model: params.modelId || GEMINI_TEXT_MODEL,
        contents: conversation,
        config: {
          systemInstruction: params.systemInstruction,
          temperature: params.temperature,
          maxOutputTokens: params.maxTokens,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          tools: [{ functionDeclarations: GEMINI_FUNCTION_DECLARATIONS }],
        },
      });

      const meta = (response as unknown as {
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      }).usageMetadata;
      if (meta) {
        promptTokens += Number(meta.promptTokenCount ?? 0) || 0;
        completionTokens += Number(meta.candidatesTokenCount ?? 0) || 0;
      }

      const functionCalls = response.functionCalls;
      const modelContent = response.candidates?.[0]?.content;

      if (!functionCalls || functionCalls.length === 0) {
        const reply =
          (response.text ?? '').trim() ||
          `Permintaan Anda telah diproses oleh sistem SARPRAS ${CAMPUS_IDENTITY.name}.`;
        if (promptTokens === 0) promptTokens = Math.ceil((params.systemInstruction.length + params.userPrompt.length) / 4);
        if (completionTokens === 0) completionTokens = Math.ceil(reply.length / 4);
        return {
          ok: true,
          statusCode: 200,
          reply,
          toolsUsed,
          draft: latestDraft,
          promptTokens,
          completionTokens,
          retryable: false,
          statusTag: 'SUCCESS',
        };
      }

      if (modelContent) {
        conversation.push(modelContent);
      }

      const functionResponses = functionCalls.map((call) => {
        const toolName = call.name ?? '';
        toolsUsed.push(toolName);
        const outcome = executeWhitelistedTool(
          toolName,
          (call.args ?? {}) as Record<string, unknown>,
          params.context
        );
        if (outcome.draft) {
          latestDraft = outcome.draft;
        }
        return {
          functionResponse: {
            id: call.id,
            name: toolName,
            response: outcome.data,
          },
        };
      });

      conversation.push({
        role: 'user',
        parts: functionResponses,
      });
    }

    const reply = latestDraft
      ? `Draf siap dikonfirmasi: ${latestDraft.summary}. Silakan klik tombol Konfirmasi & Simpan untuk mengirim ke antrean admin.`
      : 'Data berhasil diperiksa melalui tool resmi SARPRAS.';
    return {
      ok: true,
      statusCode: 200,
      reply,
      toolsUsed,
      draft: latestDraft,
      promptTokens: promptTokens || Math.ceil(params.userPrompt.length / 4),
      completionTokens: completionTokens || Math.ceil(reply.length / 4),
      retryable: false,
      statusTag: 'SUCCESS',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal menghubungi layanan Gemini API.';
    const cls = classifyAiProviderError(msg.includes('401') || msg.includes('403') ? 401 : msg.includes('429') ? 429 : 502, msg);
    return {
      ok: false,
      statusCode:
        cls.errorCode === 'AUTH_ERROR'
          ? 401
          : cls.errorCode === 'RATE_LIMITED'
            ? 429
            : 502,
      toolsUsed,
      promptTokens,
      completionTokens,
      retryable: cls.retryable,
      errorCode: cls.errorCode,
      statusTag: cls.statusTag,
      error:
        cls.errorCode === 'AUTH_ERROR'
          ? `Autentikasi Google Gemini gagal (${msg}). Periksa GEMINI_API_KEY di server.`
          : cls.errorCode === 'RATE_LIMITED'
            ? 'Kuota Gemini API sedang tercapai. Silakan lanjutkan menggunakan Form Terstruktur Fallback.'
            : `Layanan Gemini sedang tidak tersedia (${msg}). Gunakan Form Terstruktur Fallback untuk tetap mengirim permohonan.`,
    };
  }
}

async function invokeSingleProvider(params: {
  providerId: AiProviderId;
  modelId: string;
  apiKey: string;
  systemInstruction: string;
  userPrompt: string;
  context: AssistantContextData;
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
  aiClient?: GoogleGenAI;
  fetchImpl?: FetchLike;
}): Promise<ProviderAttemptOutcome> {
  const providerDef = getAiProviderDefinition(params.providerId);
  if (params.providerId === 'claude') {
    return runAnthropicClaudeAttempt({
      providerLabel: providerDef.name,
      modelId: params.modelId,
      apiKey: params.apiKey,
      systemInstruction: params.systemInstruction,
      userPrompt: params.userPrompt,
      context: params.context,
      temperature: params.temperature,
      maxTokens: params.maxTokens,
      timeoutMs: params.timeoutMs,
      fetchImpl: params.fetchImpl,
    });
  }

  if (params.providerId !== 'gemini') {
    const endpoint =
      params.providerId === 'custom'
        ? resolveCustomAiEndpoint()
        : params.providerId === 'deepseek'
          ? 'https://api.deepseek.com/v1/chat/completions'
          : params.providerId === 'openai'
            ? 'https://api.openai.com/v1/chat/completions'
            : 'https://api.groq.com/openai/v1/chat/completions';

    if (!endpoint) {
      return {
        ok: false,
        statusCode: 503,
        toolsUsed: [],
        promptTokens: 0,
        completionTokens: 0,
        retryable: false,
        errorCode: 'CONFIG_ERROR',
        statusTag: 'FAILED',
        error: 'CUSTOM_AI_BASE_URL belum dikonfigurasi dengan URL HTTP/HTTPS yang valid di server.',
      };
    }

    return runOpenAiCompatibleAttempt({
      providerId: params.providerId,
      providerLabel: providerDef.name,
      modelId: params.modelId,
      apiKey: params.apiKey,
      endpoint,
      systemInstruction: params.systemInstruction,
      userPrompt: params.userPrompt,
      context: params.context,
      temperature: params.temperature,
      maxTokens: params.maxTokens,
      timeoutMs: params.timeoutMs,
      fetchImpl: params.fetchImpl,
    });
  }

  return runGeminiNativeAttempt({
    providerLabel: providerDef.name,
    modelId: params.modelId,
    apiKey: params.apiKey,
    systemInstruction: params.systemInstruction,
    userPrompt: params.userPrompt,
    context: params.context,
    temperature: params.temperature,
    maxTokens: params.maxTokens,
    aiClient: params.aiClient,
  });
}

function isPolicyOrKnowledgeQuestionWithoutContext(
  message: string,
  citations: AiRagCitation[],
  context: AssistantContextData
): boolean {
  if (citations.length > 0) return false;
  const lower = message.toLowerCase();
  const hasOperationalEntityMatch =
    context.assets.some(
      (a) =>
        lower.includes(a.name.toLowerCase()) ||
        lower.includes(a.assetCode.toLowerCase())
    ) ||
    context.rooms.some(
      (r) =>
        lower.includes(r.name.toLowerCase()) ||
        lower.includes(r.roomCode.toLowerCase())
    ) ||
    context.borrowRequests.some(
      (b) => b.requesterUid === context.actorUser.uid && lower.includes(b.requestNo.toLowerCase())
    );

  if (hasOperationalEntityMatch) return false;

  const knowledgeHints = [
    'sop',
    'kebijakan',
    'peraturan',
    'aturan',
    'denda',
    'sanksi',
    'tarif',
    'biaya sewa',
    'prosedur',
    'panduan',
    'anggaran rahasia',
    'sk rektor',
  ];
  return knowledgeHints.some((h) => lower.includes(h));
}

export async function runGeminiWhitelistAssistant(
  message: string,
  context: AssistantContextData,
  options?: {
    apiKey?: string;
    fallbackApiKey?: string;
    simulateFailure?: boolean;
    aiClient?: GoogleGenAI;
    providerId?: AiProviderId;
    modelId?: string;
    responseStyle?: AiResponseStyle;
    fallbackProviderId?: AiProviderId | null;
    fallbackModelId?: string | null;
    fallbackEnabled?: boolean;
    temperature?: number;
    maxTokens?: number;
    timeoutMs?: number;
    maxRetries?: number;
    fetchImpl?: FetchLike;
    supabaseService?: SupabaseClient | null;
    ragDocs?: AiKnowledgeDocument[];
    enableFallbackExecution?: boolean;
  }
): Promise<RunAssistantResult> {
  const startedAt = Date.now();
  const cleanMsg = message.trim();
  const resolved = resolveAiConfig({
    providerId: options?.providerId,
    modelId: options?.modelId,
    responseStyle: options?.responseStyle,
    fallbackProviderId: options?.fallbackProviderId,
    fallbackModelId: options?.fallbackModelId,
    fallbackEnabled: options?.fallbackEnabled,
    temperature: options?.temperature,
    maxTokens: options?.maxTokens,
    timeoutMs: options?.timeoutMs,
    maxRetries: options?.maxRetries,
  });
  const providerDef = getAiProviderDefinition(resolved.providerId);

  if (!cleanMsg || cleanMsg.length > 1000) {
    return {
      ok: false,
      statusCode: 400,
      toolsUsed: [],
      providerId: resolved.providerId,
      providerLabel: providerDef.name,
      modelId: resolved.modelId,
      error: 'Pesan wajib diisi (maksimal 1.000 karakter).',
    };
  }

  const abuse = detectSecurityAbusePrompt(cleanMsg);
  if (abuse.blocked) {
    const convId = await logAiConversation(options?.supabaseService ?? null, {
      userUid: context.actorUser.uid,
      userRole: context.actorUser.role,
      channel: context.channel,
      providerId: resolved.providerId,
      modelId: resolved.modelId,
      userMessage: cleanMsg,
      aiResponse: abuse.reason || 'Diblokir oleh kebijakan keamanan.',
      toolsUsed: ['security_guard (Diblokir)'],
      citations: [],
      blockedBySecurity: true,
      latencyMs: Date.now() - startedAt,
      tokensUsed: 0,
    });
    return {
      ok: true,
      statusCode: 200,
      toolsUsed: ['security_guard (Diblokir)'],
      providerId: resolved.providerId,
      providerLabel: providerDef.name,
      modelId: resolved.modelId,
      conversationId: convId ?? undefined,
      reply: abuse.reason,
    };
  }

  const channelLinked =
    context.channel === 'DASHBOARD_FALLBACK' ||
    (context.channel === 'WHATSAPP' && context.actorUser.whatsappLinked) ||
    (context.channel === 'TELEGRAM' && context.actorUser.telegramLinked);

  if (context.actorUser.accountStatus !== 'ACTIVE' || !channelLinked) {
    return {
      ok: true,
      statusCode: 200,
      toolsUsed: ['auth_check (Ditolak)'],
      providerId: resolved.providerId,
      providerLabel: providerDef.name,
      modelId: resolved.modelId,
      reply: `Akun belum aktif atau belum tertaut ke kanal ${context.channel}. Silakan selesaikan verifikasi email/OTP kampus terlebih dahulu. Bot tidak pernah meminta password.`,
    };
  }

  // Explicit model capability verification (e.g., models without tool calling cannot run interactive assistant workflow)
  const capCheck = validateModelWorkflowCompatibility(resolved.providerId, resolved.modelId, ['chat', 'tools']);
  if (!capCheck.ok) {
    await recordAiUsageLog(options?.supabaseService ?? null, {
      userUid: context.actorUser.uid,
      providerId: resolved.providerId,
      modelId: resolved.modelId,
      fallbackUsed: false,
      operation: 'assistant',
      status: 'FAILED',
      errorCode: 'CAPABILITY_UNSUPPORTED',
      latencyMs: Date.now() - startedAt,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
    });
    return {
      ok: false,
      statusCode: 400,
      toolsUsed: [],
      fallbackRecommended: false,
      providerId: resolved.providerId,
      providerLabel: providerDef.name,
      modelId: resolved.modelId,
      errorCode: 'CAPABILITY_UNSUPPORTED',
      error: capCheck.error,
    };
  }

  // Budget & token control enforcement
  const budgetCheck = await checkAiBudgetAllowance(
    options?.supabaseService ?? null,
    resolved.dailyTokenBudget ?? 250000,
    resolved.monthlyBudgetUsd ?? 25
  );
  if (!budgetCheck.allowed) {
    await recordAiUsageLog(options?.supabaseService ?? null, {
      userUid: context.actorUser.uid,
      providerId: resolved.providerId,
      modelId: resolved.modelId,
      fallbackUsed: false,
      operation: 'assistant',
      status: 'BUDGET_EXCEEDED',
      errorCode: 'BUDGET_EXCEEDED',
      latencyMs: Date.now() - startedAt,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
    });
    return {
      ok: false,
      statusCode: 429,
      toolsUsed: [],
      fallbackRecommended: true,
      providerId: resolved.providerId,
      providerLabel: providerDef.name,
      modelId: resolved.modelId,
      errorCode: 'BUDGET_EXCEEDED',
      error: budgetCheck.error,
    };
  }

  // Retrieve role-filtered RAG knowledge context
  const ragResult =
    options?.supabaseService || options?.ragDocs
      ? await retrieveRagContext({
          supabase: options?.supabaseService ?? null,
          query: cleanMsg,
          actorRole: context.actorUser.role,
          topK: 4,
          fallbackDocs: options?.ragDocs,
        })
      : { citations: [] as AiRagCitation[], contextText: '' };

  if (options?.supabaseService && isPolicyOrKnowledgeQuestionWithoutContext(cleanMsg, ragResult.citations, context)) {
    const refusalReply =
      'Maaf, saya tidak menemukan dokumen resmi atau sumber kebijakan SARPRAS yang berhak Anda akses terkait pertanyaan tersebut. Silakan hubungi Admin SARPRAS secara langsung.';
    const latencyMs = Date.now() - startedAt;
    const convId = await logAiConversation(options.supabaseService, {
      userUid: context.actorUser.uid,
      userRole: context.actorUser.role,
      channel: context.channel,
      providerId: resolved.providerId,
      modelId: resolved.modelId,
      userMessage: cleanMsg,
      aiResponse: refusalReply,
      toolsUsed: ['rag_guard (Sumber Tidak Cukup)'],
      citations: [],
      blockedBySecurity: false,
      latencyMs,
      tokensUsed: 0,
    });
    return {
      ok: true,
      statusCode: 200,
      reply: refusalReply,
      toolsUsed: ['rag_guard (Sumber Tidak Cukup)'],
      citations: [],
      conversationId: convId ?? undefined,
      providerId: resolved.providerId,
      providerLabel: providerDef.name,
      modelId: resolved.modelId,
    };
  }

  if (options?.simulateFailure) {
    return {
      ok: false,
      statusCode: 503,
      toolsUsed: [],
      fallbackRecommended: true,
      providerId: resolved.providerId,
      providerLabel: providerDef.name,
      modelId: resolved.modelId,
      error: `Simulasi gangguan layanan ${providerDef.name} aktif (timeout/kuota). Silakan gunakan Form Terstruktur Fallback.`,
    };
  }

  const apiKey = resolveProviderApiKey(resolved.providerId, options?.apiKey);
  if (!apiKey) {
    return {
      ok: false,
      statusCode: 503,
      toolsUsed: [],
      fallbackRecommended: true,
      providerId: resolved.providerId,
      providerLabel: providerDef.name,
      modelId: resolved.modelId,
      errorCode: 'CONFIG_ERROR',
      error: `${providerDef.envVarHint} belum tersedia di lingkungan server untuk ${providerDef.name}. Pilih engine AI lain atau atur variabel server.`,
    };
  }

  const redactedMessage = redactPiiForLlm(cleanMsg);
  const ragDirective = ragResult.contextText
    ? `\n\n[Konteks Dokumen Resmi RAG yang Berhak Diakses]\n${ragResult.contextText}`
    : '';
  const systemInstruction = `${SYSTEM_INSTRUCTION_ASSISTANT}${buildResponseStyleDirective(resolved.responseStyle)}${ragDirective}`;
  const userPrompt = `Peran pengirim: ${context.actorUser.role} (kanal: ${context.channel}). Pesan: ${redactedMessage}`;

  const enrichedContext: AssistantContextData = {
    ...context,
    ragCitations: ragResult.citations,
  };

  const temperature = resolved.temperature ?? 0.3;
  const maxTokens = resolved.maxTokens ?? 1024;
  const timeoutMs = resolved.timeoutMs ?? 20000;
  const maxRetries = resolved.maxRetries ?? 1;

  let activeProviderId = resolved.providerId;
  let activeModelId = resolved.modelId;
  let fallbackUsed = false;
  let fallbackFromProvider: AiProviderId | undefined;

  let outcome = await invokeSingleProvider({
    providerId: activeProviderId,
    modelId: activeModelId,
    apiKey,
    systemInstruction,
    userPrompt,
    context: enrichedContext,
    temperature,
    maxTokens,
    timeoutMs,
    aiClient: options?.aiClient,
    fetchImpl: options?.fetchImpl,
  });

  // Retry only for transient/retryable errors (never auth/config/bad-request)
  for (let retry = 0; !outcome.ok && outcome.retryable && retry < maxRetries; retry++) {
    outcome = await invokeSingleProvider({
      providerId: activeProviderId,
      modelId: activeModelId,
      apiKey,
      systemInstruction,
      userPrompt,
      context: enrichedContext,
      temperature,
      maxTokens,
      timeoutMs,
      aiClient: options?.aiClient,
      fetchImpl: options?.fetchImpl,
    });
  }

  // Fallback ONLY for retryable upstream/rate-limit/timeout errors (never silent fallback on AUTH_ERROR or CONFIG_ERROR)
  const canTryProviderFallback =
    !outcome.ok &&
    outcome.retryable &&
    Boolean(resolved.fallbackEnabled) &&
    Boolean(resolved.fallbackProviderId) &&
    resolved.fallbackProviderId !== activeProviderId &&
    (!options?.aiClient || Boolean(options?.enableFallbackExecution));

  if (canTryProviderFallback && resolved.fallbackProviderId) {
    const fbProviderId = resolved.fallbackProviderId;
    const fbDef = getAiProviderDefinition(fbProviderId);
    const fbModelId = resolved.fallbackModelId || fbDef.defaultModel;
    const fbCapCheck = validateModelWorkflowCompatibility(fbProviderId, fbModelId, ['chat', 'tools']);
    const fbKey = resolveProviderApiKey(fbProviderId, options?.fallbackApiKey);

    if (fbCapCheck.ok && fbKey) {
      const fbOutcome = await invokeSingleProvider({
        providerId: fbProviderId,
        modelId: fbModelId,
        apiKey: fbKey,
        systemInstruction,
        userPrompt,
        context: enrichedContext,
        temperature,
        maxTokens,
        timeoutMs,
        fetchImpl: options?.fetchImpl,
      });
      if (fbOutcome.ok) {
        fallbackUsed = true;
        fallbackFromProvider = activeProviderId;
        activeProviderId = fbProviderId;
        activeModelId = fbModelId;
        outcome = fbOutcome;
      }
    }
  }

  const finalProviderDef = getAiProviderDefinition(activeProviderId);
  const latencyMs = Date.now() - startedAt;
  const totalTokens = outcome.promptTokens + outcome.completionTokens;
  const estimatedCostUsd = estimateAiUsageCostUsd(
    activeProviderId,
    activeModelId,
    outcome.promptTokens,
    outcome.completionTokens
  );

  await recordAiUsageLog(options?.supabaseService ?? null, {
    userUid: context.actorUser.uid,
    providerId: activeProviderId,
    modelId: activeModelId,
    fallbackUsed,
    fallbackFromProvider,
    operation: 'assistant',
    status: outcome.statusTag,
    errorCode: outcome.errorCode,
    latencyMs,
    promptTokens: outcome.promptTokens,
    completionTokens: outcome.completionTokens,
    totalTokens,
    estimatedCostUsd,
  });

  if (!outcome.ok) {
    return {
      ok: false,
      statusCode: outcome.statusCode,
      toolsUsed: outcome.toolsUsed,
      fallbackRecommended: outcome.errorCode !== 'AUTH_ERROR',
      fallbackUsed,
      providerId: activeProviderId,
      providerLabel: finalProviderDef.name,
      modelId: activeModelId,
      errorCode: outcome.errorCode,
      error: outcome.error,
    };
  }

  const convId = await logAiConversation(options?.supabaseService ?? null, {
    userUid: context.actorUser.uid,
    userRole: context.actorUser.role,
    channel: context.channel,
    providerId: activeProviderId,
    modelId: activeModelId,
    userMessage: cleanMsg,
    aiResponse: outcome.reply ?? '',
    toolsUsed: outcome.toolsUsed,
    citations: ragResult.citations,
    blockedBySecurity: false,
    latencyMs,
    tokensUsed: totalTokens,
  });

  return {
    ok: true,
    statusCode: 200,
    reply: outcome.reply,
    toolsUsed: outcome.toolsUsed,
    draft: outcome.draft,
    citations: ragResult.citations,
    usage: {
      promptTokens: outcome.promptTokens,
      completionTokens: outcome.completionTokens,
      totalTokens,
      latencyMs,
      estimatedCostUsd,
    },
    conversationId: convId ?? undefined,
    fallbackUsed,
    fallbackFromProvider,
    providerId: activeProviderId,
    providerLabel: finalProviderDef.name,
    modelId: activeModelId,
  };
}

export async function summarizeBorrowRequestWithGemini(
  input: {
    requestNo: string;
    items: { assetName: string; qty: number }[];
    startAt: string;
    dueAt: string;
    purpose: string;
    usageLocation: string;
    requesterUnit: string;
    status: string;
  },
  options?: {
    apiKey?: string;
    aiClient?: GoogleGenAI;
    providerId?: AiProviderId;
    modelId?: string;
    supabaseService?: SupabaseClient | null;
    actorUid?: string;
  }
): Promise<{ ok: boolean; statusCode: number; summary?: string; error?: string }> {
  if (isPromptInjectionAttempt(input.purpose) || isPromptInjectionAttempt(input.usageLocation)) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Data permohonan mengandung pola teks terlarang dan tidak dikirim ke AI.',
    };
  }

  const startedAt = Date.now();
  const resolved = resolveAiConfig({
    providerId: options?.providerId ?? 'gemini',
    modelId: options?.modelId,
  });
  const apiKey = resolveProviderApiKey(resolved.providerId, options?.apiKey);
  if (!apiKey) {
    return {
      ok: false,
      statusCode: 503,
      error: 'Kredensial AI belum tersedia di server untuk membuat ringkasan.',
    };
  }

  const anonymizedPrompt = [
    `Buat ringkasan singkat (maksimal 2 kalimat Bahasa Indonesia) untuk membantu Admin SARPRAS meninjau permohonan ini. Jangan memberi keputusan menyetujui atau menolak.`,
    `Nomor: ${input.requestNo}`,
    `Unit Pengaju: ${redactPiiForLlm(input.requesterUnit)}`,
    `Barang: ${input.items.map((i) => `${i.qty}x ${i.assetName}`).join(', ')}`,
    `Jadwal: ${input.startAt} s/d ${input.dueAt}`,
    `Lokasi: ${redactPiiForLlm(input.usageLocation)}`,
    `Tujuan: ${redactPiiForLlm(input.purpose)}`,
    `Status saat ini: ${input.status}`,
  ].join('\n');

  if (resolved.providerId === 'gemini' || options?.aiClient) {
    const ai = options?.aiClient ?? createServerGeminiClient(apiKey);
    try {
      const response = await ai.models.generateContent({
        model: GEMINI_TEXT_MODEL,
        contents: anonymizedPrompt,
        config: {
          systemInstruction:
            'Anda hanya merangkum permohonan peminjaman secara netral dan faktual untuk admin manusia. Dilarang mengambil keputusan administratif.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });
      const summary = (response.text ?? '').trim() || 'Ringkasan tidak tersedia.';
      await recordAiUsageLog(options?.supabaseService ?? null, {
        userUid: options?.actorUid,
        providerId: 'gemini',
        modelId: GEMINI_TEXT_MODEL,
        fallbackUsed: false,
        operation: 'summarize',
        status: 'SUCCESS',
        latencyMs: Date.now() - startedAt,
        promptTokens: Math.ceil(anonymizedPrompt.length / 4),
        completionTokens: Math.ceil(summary.length / 4),
        totalTokens: Math.ceil((anonymizedPrompt.length + summary.length) / 4),
        estimatedCostUsd: 0,
      });
      return {
        ok: true,
        statusCode: 200,
        summary,
      };
    } catch (err) {
      return {
        ok: false,
        statusCode: 502,
        error: err instanceof Error ? err.message : 'Gagal membuat ringkasan dengan Gemini API.',
      };
    }
  }

  try {
    if (resolved.providerId === 'claude') {
      const resp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: resolved.modelId,
          max_tokens: 300,
          system:
            'Anda hanya merangkum permohonan peminjaman secara netral dan faktual untuk admin manusia. Dilarang mengambil keputusan administratif.',
          messages: [{ role: 'user', content: anonymizedPrompt }],
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        content?: Array<{ type?: string; text?: string }>;
        error?: { message?: string };
      };
      if (!resp.ok) {
        return { ok: false, statusCode: 502, error: json.error?.message || 'Gagal merangkum via Claude AI.' };
      }
      const txt = (json.content ?? []).find((c) => c.type === 'text')?.text?.trim();
      return { ok: true, statusCode: 200, summary: txt || 'Ringkasan tidak tersedia.' };
    }

    const endpoint =
      resolved.providerId === 'custom'
        ? resolveCustomAiEndpoint()
        : resolved.providerId === 'deepseek'
          ? 'https://api.deepseek.com/v1/chat/completions'
          : resolved.providerId === 'openai'
            ? 'https://api.openai.com/v1/chat/completions'
            : 'https://api.groq.com/openai/v1/chat/completions';

    if (!endpoint) {
      return { ok: false, statusCode: 503, error: 'CUSTOM_AI_BASE_URL belum dikonfigurasi.' };
    }
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model:
          resolved.providerId === 'custom' && resolved.modelId === 'custom-default'
            ? process.env.CUSTOM_AI_MODEL?.trim() || 'gpt-4o-mini'
            : resolved.modelId,
        messages: [
          {
            role: 'system',
            content:
              'Anda hanya merangkum permohonan peminjaman secara netral dan faktual untuk admin manusia. Dilarang mengambil keputusan administratif.',
          },
          { role: 'user', content: anonymizedPrompt },
        ],
      }),
    });
    const json = (await resp.json().catch(() => ({}))) as {
      choices?: Array<{ message?: { content?: string } }>;
      error?: { message?: string };
    };
    if (!resp.ok) {
      return { ok: false, statusCode: 502, error: json.error?.message || 'Gagal merangkum permohonan.' };
    }
    return {
      ok: true,
      statusCode: 200,
      summary: json.choices?.[0]?.message?.content?.trim() || 'Ringkasan tidak tersedia.',
    };
  } catch (err) {
    return {
      ok: false,
      statusCode: 502,
      error: err instanceof Error ? err.message : 'Gagal menghubungi layanan AI.',
    };
  }
}
