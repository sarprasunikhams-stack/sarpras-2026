import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AiEngineConfig,
  AiModelCapabilities,
  AiProviderCatalogItem,
  AiProviderId,
  AiResponseStyle,
  AiTestConnectionResult,
} from '../src/types/sarpras.ts';

interface ProviderCatalogDefinition extends Omit<AiProviderCatalogItem, 'configured'> {
  baseUrl?: string;
}

export const AI_PROVIDER_DEFINITIONS: readonly ProviderCatalogDefinition[] = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    vendor: 'Google DeepMind',
    description:
      'Engine bawaan resmi dengan dukungan function calling 7 fungsi whitelist SARPRAS dan penalaran cepat.',
    defaultModel: 'gemini-4-hydrogen',
    models: [
      {
        id: 'gemini-4-hydrogen',
        label: 'Gemini 4 Hydrogen',
        note: 'Rekomendasi utama — cepat, stabil, mendukung tool calling, JSON, vision & embedding.',
        capabilities: {
          chat: true,
          streaming: true,
          tools: true,
          jsonOutput: true,
          vision: true,
          embedding: true,
        },
        costPer1MTokensUsd: { input: 0.15, output: 0.6 },
      },
      {
        id: 'gemini-4-neon',
        label: 'Gemini 4 Neon',
        note: 'Penalaran lebih mendalam untuk pertanyaan operasional kompleks.',
        capabilities: {
          chat: true,
          streaming: true,
          tools: true,
          jsonOutput: true,
          vision: true,
          embedding: false,
        },
        costPer1MTokensUsd: { input: 1.25, output: 5.0 },
      },
      {
        id: 'gemini-3.5-flash-lite',
        label: 'Gemini 3.5 Flash Lite',
        note: 'Ringan dan hemat kuota untuk kueri singkat.',
        capabilities: {
          chat: true,
          streaming: true,
          tools: true,
          jsonOutput: true,
          vision: false,
          embedding: false,
        },
        costPer1MTokensUsd: { input: 0.075, output: 0.3 },
      },
    ],
    envVarHint: 'GEMINI_API_KEY',
    supportsTools: true,
    capabilities: {
      chat: true,
      streaming: true,
      tools: true,
      jsonOutput: true,
      vision: true,
      embedding: true,
    },
  },
  {
    id: 'deepseek',
    name: 'DeepSeek AI',
    vendor: 'DeepSeek',
    description:
      'Model penalaran efisien yang kompatibel dengan function calling tool whitelist SARPRAS.',
    defaultModel: 'deepseek-chat',
    models: [
      {
        id: 'deepseek-chat',
        label: 'DeepSeek V3 (Chat)',
        note: 'Respons percakapan cepat dan mendukung tool calling & JSON output.',
        capabilities: {
          chat: true,
          streaming: true,
          tools: true,
          jsonOutput: true,
          vision: false,
          embedding: false,
        },
        costPer1MTokensUsd: { input: 0.27, output: 1.1 },
      },
      {
        id: 'deepseek-reasoner',
        label: 'DeepSeek R1 (Reasoner)',
        note: 'Analisis logis bertahap — TIDAK mendukung tool calling/JSON mode untuk asisten interaktif.',
        capabilities: {
          chat: true,
          streaming: true,
          tools: false,
          jsonOutput: false,
          vision: false,
          embedding: false,
        },
        costPer1MTokensUsd: { input: 0.55, output: 2.19 },
      },
    ],
    envVarHint: 'DEEPSEEK_API_KEY',
    baseUrl: 'https://api.deepseek.com/v1/chat/completions',
    supportsTools: true,
    capabilities: {
      chat: true,
      streaming: true,
      tools: true,
      jsonOutput: true,
      vision: false,
      embedding: false,
    },
  },
  {
    id: 'claude',
    name: 'Claude AI',
    vendor: 'Anthropic',
    description:
      'Asisten bahasa yang teliti dalam mengikuti aturan SOP kampus dan format Bahasa Indonesia formal.',
    defaultModel: 'claude-3-7-sonnet-latest',
    models: [
      {
        id: 'claude-3-7-sonnet-latest',
        label: 'Claude 3.7 Sonnet',
        note: 'Kualitas penulisan dan kepatuhan instruksi tinggi (tools & vision aktif).',
        capabilities: {
          chat: true,
          streaming: true,
          tools: true,
          jsonOutput: true,
          vision: true,
          embedding: false,
        },
        costPer1MTokensUsd: { input: 3.0, output: 15.0 },
      },
      {
        id: 'claude-3-5-haiku-latest',
        label: 'Claude 3.5 Haiku',
        note: 'Latensi rendah untuk interaksi bot WhatsApp dan Telegram.',
        capabilities: {
          chat: true,
          streaming: true,
          tools: true,
          jsonOutput: true,
          vision: true,
          embedding: false,
        },
        costPer1MTokensUsd: { input: 0.8, output: 4.0 },
      },
    ],
    envVarHint: 'ANTHROPIC_API_KEY',
    baseUrl: 'https://api.anthropic.com/v1/messages',
    supportsTools: true,
    capabilities: {
      chat: true,
      streaming: true,
      tools: true,
      jsonOutput: true,
      vision: true,
      embedding: false,
    },
  },
  {
    id: 'openai',
    name: 'ChatGPT (OpenAI)',
    vendor: 'OpenAI',
    description:
      'Keluarga model GPT dan o-series untuk percakapan layanan pengguna dan ringkasan administrasi.',
    defaultModel: 'gpt-4o-mini',
    models: [
      {
        id: 'gpt-4o-mini',
        label: 'GPT-4o Mini',
        note: 'Cepat dan ekonomis untuk percakapan operasional harian.',
        capabilities: {
          chat: true,
          streaming: true,
          tools: true,
          jsonOutput: true,
          vision: true,
          embedding: false,
        },
        costPer1MTokensUsd: { input: 0.15, output: 0.6 },
      },
      {
        id: 'gpt-4o',
        label: 'GPT-4o',
        note: 'Kemampuan pemahaman konteks, vision, dan ringkasan tingkat lanjut.',
        capabilities: {
          chat: true,
          streaming: true,
          tools: true,
          jsonOutput: true,
          vision: true,
          embedding: false,
        },
        costPer1MTokensUsd: { input: 2.5, output: 10.0 },
      },
      {
        id: 'o3-mini',
        label: 'o3-mini',
        note: 'Penalaran terstruktur untuk analisis data dan laporan (tanpa vision).',
        capabilities: {
          chat: true,
          streaming: true,
          tools: true,
          jsonOutput: true,
          vision: false,
          embedding: false,
        },
        costPer1MTokensUsd: { input: 1.1, output: 4.4 },
      },
    ],
    envVarHint: 'OPENAI_API_KEY',
    baseUrl: 'https://api.openai.com/v1/chat/completions',
    supportsTools: true,
    capabilities: {
      chat: true,
      streaming: true,
      tools: true,
      jsonOutput: true,
      vision: true,
      embedding: true,
    },
  },
  {
    id: 'groq',
    name: 'Groq (Llama & Mixtral)',
    vendor: 'Groq Cloud',
    description:
      'Inferensi berkecepatan sangat tinggi untuk model open-weights dengan antarmuka tool whitelist.',
    defaultModel: 'llama-3.3-70b-versatile',
    models: [
      {
        id: 'llama-3.3-70b-versatile',
        label: 'Llama 3.3 70B Versatile',
        note: 'Respons instan dengan dukungan tool calling.',
        capabilities: {
          chat: true,
          streaming: true,
          tools: true,
          jsonOutput: true,
          vision: false,
          embedding: false,
        },
        costPer1MTokensUsd: { input: 0.59, output: 0.79 },
      },
      {
        id: 'mixtral-8x7b-32768',
        label: 'Mixtral 8x7B',
        note: 'Ringan untuk percakapan dasar — tool calling & JSON tidak dijamin stabil.',
        capabilities: {
          chat: true,
          streaming: true,
          tools: false,
          jsonOutput: false,
          vision: false,
          embedding: false,
        },
        costPer1MTokensUsd: { input: 0.24, output: 0.24 },
      },
    ],
    envVarHint: 'GROQ_API_KEY',
    baseUrl: 'https://api.groq.com/openai/v1/chat/completions',
    supportsTools: true,
    capabilities: {
      chat: true,
      streaming: true,
      tools: true,
      jsonOutput: true,
      vision: false,
      embedding: false,
    },
  },
  {
    id: 'qwen',
    name: 'Qwen AI (Alibaba)',
    vendor: 'Alibaba Cloud',
    description:
      'Model bahasa besar Qwen dengan kemampuan penalaran multibahasa, instruksi kompleks, dan tool calling.',
    defaultModel: 'qwen-max',
    models: [
      {
        id: 'qwen-max',
        label: 'Qwen Max (Terbaru)',
        note: 'Model flagship berperforma tinggi untuk penalaran tingkat lanjut dan tugas operasional kompleks.',
        capabilities: {
          chat: true,
          streaming: true,
          tools: true,
          jsonOutput: true,
          vision: false,
          embedding: false,
        },
        costPer1MTokensUsd: { input: 1.6, output: 6.4 },
      },
      {
        id: 'qwen-2.5-72b-instruct',
        label: 'Qwen 2.5 72B Instruct',
        note: 'Model open-weights sangat kuat untuk Bahasa Indonesia dan format terstruktur.',
        capabilities: {
          chat: true,
          streaming: true,
          tools: true,
          jsonOutput: true,
          vision: false,
          embedding: false,
        },
        costPer1MTokensUsd: { input: 0.35, output: 0.35 },
      },
      {
        id: 'qwen-2.5-32b-instruct',
        label: 'Qwen 2.5 32B Instruct',
        note: 'Cepat dan efisien untuk interaksi bot WhatsApp dan Telegram.',
        capabilities: {
          chat: true,
          streaming: true,
          tools: true,
          jsonOutput: true,
          vision: false,
          embedding: false,
        },
        costPer1MTokensUsd: { input: 0.2, output: 0.2 },
      },
    ],
    envVarHint: 'QWEN_API_KEY',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions',
    supportsTools: true,
    capabilities: {
      chat: true,
      streaming: true,
      tools: true,
      jsonOutput: true,
      vision: false,
      embedding: false,
    },
  },
  {
    id: 'custom',
    name: 'Custom Engine (OpenAI-Compatible)',
    vendor: 'Server Kampus / Kustom',
    description:
      'Endpoint OpenAI-compatible kustom (misal vLLM, Ollama, OpenRouter, atau proxy internal kampus) yang dikonfigurasi di server.',
    defaultModel: 'qwen-2.5-72b-instruct',
    models: [
      {
        id: 'qwen-2.5-72b-instruct',
        label: 'Qwen 2.5 72B Instruct',
        note: 'Model multilingual kuat untuk Bahasa Indonesia.',
        capabilities: {
          chat: true,
          streaming: true,
          tools: true,
          jsonOutput: true,
          vision: false,
          embedding: false,
        },
        costPer1MTokensUsd: { input: 0.4, output: 0.4 },
      },
      {
        id: 'mistral-large-latest',
        label: 'Mistral Large',
        note: 'Alternatif kompatibel standar Chat Completions.',
        capabilities: {
          chat: true,
          streaming: true,
          tools: true,
          jsonOutput: true,
          vision: false,
          embedding: false,
        },
        costPer1MTokensUsd: { input: 2.0, output: 6.0 },
      },
      {
        id: 'custom-default',
        label: 'Ikuti CUSTOM_AI_MODEL Server',
        note: 'Menggunakan nilai variabel CUSTOM_AI_MODEL pada server.',
        capabilities: {
          chat: true,
          streaming: false,
          tools: true,
          jsonOutput: false,
          vision: false,
          embedding: false,
        },
        costPer1MTokensUsd: { input: 0, output: 0 },
      },
    ],
    envVarHint: 'CUSTOM_AI_BASE_URL & CUSTOM_AI_API_KEY',
    supportsTools: true,
    capabilities: {
      chat: true,
      streaming: true,
      tools: true,
      jsonOutput: true,
      vision: false,
      embedding: true,
    },
  },
] as const;

const VALID_PROVIDER_IDS = new Set<string>(AI_PROVIDER_DEFINITIONS.map((p) => p.id));

let serverActiveAiConfig: AiEngineConfig = {
  providerId: 'gemini',
  modelId: 'gemini-4-hydrogen',
  responseStyle: 'STANDAR',
  fallbackProviderId: 'deepseek',
  fallbackModelId: 'deepseek-chat',
  fallbackEnabled: true,
  temperature: 0.3,
  maxTokens: 1024,
  timeoutMs: 20000,
  maxRetries: 1,
  dailyTokenBudget: 250000,
  monthlyBudgetUsd: 25,
};

export function isValidAiProviderId(val: unknown): val is AiProviderId {
  return typeof val === 'string' && VALID_PROVIDER_IDS.has(val);
}

export function isValidAiResponseStyle(val: unknown): val is AiResponseStyle {
  return val === 'RINGKAS' || val === 'STANDAR' || val === 'DETAIL';
}

export function isValidModelIdString(val: unknown): val is string {
  return typeof val === 'string' && /^[a-zA-Z0-9._:/-]{2,80}$/.test(val.trim());
}

export function isAiProviderConfigured(
  providerId: AiProviderId,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const clean = (v?: string) => Boolean(v && v.trim() && !v.trim().startsWith('MY_'));
  switch (providerId) {
    case 'gemini':
      return clean(env.GEMINI_API_KEY);
    case 'deepseek':
      return clean(env.DEEPSEEK_API_KEY);
    case 'claude':
      return clean(env.ANTHROPIC_API_KEY);
    case 'openai':
      return clean(env.OPENAI_API_KEY);
    case 'groq':
      return clean(env.GROQ_API_KEY);
    case 'qwen':
      return clean(env.QWEN_API_KEY);
    case 'custom':
      return clean(env.CUSTOM_AI_BASE_URL) && clean(env.CUSTOM_AI_API_KEY);
  }
}

export function getAiProviderDefinition(providerId: AiProviderId): ProviderCatalogDefinition {
  return (
    AI_PROVIDER_DEFINITIONS.find((p) => p.id === providerId) ?? AI_PROVIDER_DEFINITIONS[0]
  );
}

export function getModelCapabilities(
  providerId: AiProviderId,
  modelId?: string
): AiModelCapabilities {
  const def = getAiProviderDefinition(providerId);
  const foundModel = modelId ? def.models.find((m) => m.id === modelId.trim()) : undefined;
  if (foundModel?.capabilities) return { ...foundModel.capabilities };
  if (def.capabilities) return { ...def.capabilities };
  return {
    chat: true,
    streaming: false,
    tools: def.supportsTools,
    jsonOutput: false,
    vision: false,
    embedding: false,
  };
}

export function validateModelWorkflowCompatibility(
  providerId: AiProviderId,
  modelId: string,
  requiredCapabilities: Array<keyof AiModelCapabilities>
): { ok: boolean; missing: Array<keyof AiModelCapabilities>; error?: string } {
  const caps = getModelCapabilities(providerId, modelId);
  const missing = requiredCapabilities.filter((cap) => !caps[cap]);
  if (missing.length === 0) return { ok: true, missing: [] };
  return {
    ok: false,
    missing,
    error: `Model "${modelId}" pada provider ${providerId} tidak mendukung kapabilitas wajib: ${missing.join(', ')}. Pilih model yang mendukung fitur tersebut.`,
  };
}

export function estimateAiUsageCostUsd(
  providerId: AiProviderId,
  modelId: string,
  promptTokens: number,
  completionTokens: number
): number {
  const def = getAiProviderDefinition(providerId);
  const model = def.models.find((m) => m.id === modelId) ?? def.models[0];
  const rates = model?.costPer1MTokensUsd ?? { input: 0, output: 0 };
  const cost =
    (Math.max(0, promptTokens) / 1_000_000) * rates.input +
    (Math.max(0, completionTokens) / 1_000_000) * rates.output;
  return Number(cost.toFixed(6));
}

export function classifyAiProviderError(
  statusCode: number,
  message: string
): {
  retryable: boolean;
  errorCode: 'AUTH_ERROR' | 'CONFIG_ERROR' | 'RATE_LIMITED' | 'TIMEOUT' | 'UPSTREAM_UNAVAILABLE' | 'BAD_REQUEST' | 'CAPABILITY_UNSUPPORTED';
  statusTag: 'AUTH_ERROR' | 'RATE_LIMITED' | 'FAILED';
} {
  const lower = message.toLowerCase();
  if (
    statusCode === 401 ||
    statusCode === 403 ||
    lower.includes('invalid api key') ||
    lower.includes('unauthorized') ||
    lower.includes('authentication') ||
    lower.includes('api_key_invalid') ||
    lower.includes('permission denied')
  ) {
    return { retryable: false, errorCode: 'AUTH_ERROR', statusTag: 'AUTH_ERROR' };
  }
  if (
    lower.includes('belum tersedia') ||
    lower.includes('belum dikonfigurasi') ||
    lower.includes('custom_ai_base_url')
  ) {
    return { retryable: false, errorCode: 'CONFIG_ERROR', statusTag: 'FAILED' };
  }
  if (statusCode === 400 && (lower.includes('model') || lower.includes('invalid'))) {
    return { retryable: false, errorCode: 'BAD_REQUEST', statusTag: 'FAILED' };
  }
  if (statusCode === 429 || lower.includes('rate') || lower.includes('quota') || lower.includes('resource_exhausted')) {
    return { retryable: true, errorCode: 'RATE_LIMITED', statusTag: 'RATE_LIMITED' };
  }
  if (statusCode === 408 || statusCode === 504 || lower.includes('timeout') || lower.includes('aborted')) {
    return { retryable: true, errorCode: 'TIMEOUT', statusTag: 'FAILED' };
  }
  if (statusCode >= 500 || lower.includes('fetch') || lower.includes('network') || lower.includes('econn')) {
    return { retryable: true, errorCode: 'UPSTREAM_UNAVAILABLE', statusTag: 'FAILED' };
  }
  return { retryable: false, errorCode: 'BAD_REQUEST', statusTag: 'FAILED' };
}

export function getAiProvidersCatalog(
  env: NodeJS.ProcessEnv = process.env
): AiProviderCatalogItem[] {
  return AI_PROVIDER_DEFINITIONS.map(({ baseUrl: _baseUrl, ...def }) => ({
    ...def,
    configured: isAiProviderConfigured(def.id, env),
  }));
}

export function getActiveAiConfig(): AiEngineConfig {
  return { ...serverActiveAiConfig };
}

export function resolveAiConfig(input?: {
  providerId?: unknown;
  modelId?: unknown;
  responseStyle?: unknown;
  fallbackProviderId?: unknown;
  fallbackModelId?: unknown;
  fallbackEnabled?: unknown;
  temperature?: unknown;
  maxTokens?: unknown;
  timeoutMs?: unknown;
  maxRetries?: unknown;
  dailyTokenBudget?: unknown;
  monthlyBudgetUsd?: unknown;
}): AiEngineConfig {
  const current = getActiveAiConfig();
  const providerId: AiProviderId = isValidAiProviderId(input?.providerId)
    ? input!.providerId
    : current.providerId;
  const def = getAiProviderDefinition(providerId);

  let modelId = def.defaultModel;
  if (isValidModelIdString(input?.modelId)) {
    modelId = input!.modelId.trim();
  } else if (providerId === current.providerId && isValidModelIdString(current.modelId)) {
    modelId = current.modelId;
  }

  const responseStyle: AiResponseStyle = isValidAiResponseStyle(input?.responseStyle)
    ? input!.responseStyle
    : current.responseStyle;

  const fallbackProviderId =
    input?.fallbackProviderId === null
      ? null
      : isValidAiProviderId(input?.fallbackProviderId)
        ? input!.fallbackProviderId
        : current.fallbackProviderId ?? null;

  const fallbackDef = fallbackProviderId ? getAiProviderDefinition(fallbackProviderId) : null;
  const fallbackModelId =
    input?.fallbackModelId === null
      ? null
      : isValidModelIdString(input?.fallbackModelId)
        ? input!.fallbackModelId.trim()
        : fallbackProviderId === current.fallbackProviderId && isValidModelIdString(current.fallbackModelId)
          ? current.fallbackModelId
          : fallbackDef?.defaultModel ?? null;

  const fallbackEnabled =
    typeof input?.fallbackEnabled === 'boolean'
      ? input.fallbackEnabled
      : current.fallbackEnabled ?? true;

  const temperature =
    typeof input?.temperature === 'number' && Number.isFinite(input.temperature)
      ? Math.min(1, Math.max(0, Number(input.temperature.toFixed(2))))
      : current.temperature ?? 0.3;

  const maxTokens =
    typeof input?.maxTokens === 'number' && Number.isInteger(input.maxTokens)
      ? Math.min(8192, Math.max(128, input.maxTokens))
      : current.maxTokens ?? 1024;

  const timeoutMs =
    typeof input?.timeoutMs === 'number' && Number.isInteger(input.timeoutMs)
      ? Math.min(60000, Math.max(2000, input.timeoutMs))
      : current.timeoutMs ?? 20000;

  const maxRetries =
    typeof input?.maxRetries === 'number' && Number.isInteger(input.maxRetries)
      ? Math.min(3, Math.max(0, input.maxRetries))
      : current.maxRetries ?? 1;

  const dailyTokenBudget =
    typeof input?.dailyTokenBudget === 'number' && Number.isInteger(input.dailyTokenBudget)
      ? Math.max(1000, input.dailyTokenBudget)
      : current.dailyTokenBudget ?? 250000;

  const monthlyBudgetUsd =
    typeof input?.monthlyBudgetUsd === 'number' && Number.isFinite(input.monthlyBudgetUsd)
      ? Math.max(0, Number(input.monthlyBudgetUsd.toFixed(2)))
      : current.monthlyBudgetUsd ?? 25;

  return {
    providerId,
    modelId,
    responseStyle,
    fallbackProviderId,
    fallbackModelId,
    fallbackEnabled,
    temperature,
    maxTokens,
    timeoutMs,
    maxRetries,
    dailyTokenBudget,
    monthlyBudgetUsd,
  };
}

export function setActiveAiConfig(input: {
  providerId: unknown;
  modelId?: unknown;
  responseStyle?: unknown;
  fallbackProviderId?: unknown;
  fallbackModelId?: unknown;
  fallbackEnabled?: unknown;
  temperature?: unknown;
  maxTokens?: unknown;
  timeoutMs?: unknown;
  maxRetries?: unknown;
  dailyTokenBudget?: unknown;
  monthlyBudgetUsd?: unknown;
}): { ok: boolean; statusCode: number; config?: AiEngineConfig; error?: string } {
  if (!isValidAiProviderId(input.providerId)) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Provider AI tidak dikenal. Pilih gemini, deepseek, claude, openai, groq, atau custom.',
    };
  }
  const def = getAiProviderDefinition(input.providerId);
  let nextModel = def.defaultModel;
  if (input.modelId !== undefined && input.modelId !== '') {
    if (!isValidModelIdString(input.modelId)) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Format ID model AI tidak valid.',
      };
    }
    nextModel = input.modelId.trim();
  }

  if (input.fallbackProviderId !== undefined && input.fallbackProviderId !== null && input.fallbackProviderId !== '') {
    if (!isValidAiProviderId(input.fallbackProviderId)) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Provider cadangan (fallback) tidak valid.',
      };
    }
  }
  if (input.fallbackModelId !== undefined && input.fallbackModelId !== null && input.fallbackModelId !== '') {
    if (!isValidModelIdString(input.fallbackModelId)) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Format ID model cadangan tidak valid.',
      };
    }
  }

  const resolved = resolveAiConfig({
    providerId: input.providerId,
    modelId: nextModel,
    responseStyle: input.responseStyle,
    fallbackProviderId: input.fallbackProviderId === '' ? null : input.fallbackProviderId,
    fallbackModelId: input.fallbackModelId === '' ? null : input.fallbackModelId,
    fallbackEnabled: input.fallbackEnabled,
    temperature: input.temperature,
    maxTokens: input.maxTokens,
    timeoutMs: input.timeoutMs,
    maxRetries: input.maxRetries,
    dailyTokenBudget: input.dailyTokenBudget,
    monthlyBudgetUsd: input.monthlyBudgetUsd,
  });

  serverActiveAiConfig = resolved;

  return {
    ok: true,
    statusCode: 200,
    config: { ...serverActiveAiConfig },
  };
}

export async function hydrateAiConfigFromSupabase(
  supabase: SupabaseClient | null
): Promise<AiEngineConfig> {
  if (!supabase) return getActiveAiConfig();
  try {
    const res = await supabase
      .from('ai_provider_configs')
      .select('*')
      .eq('id', 'default')
      .maybeSingle();
    if (!res.error && res.data) {
      const row = res.data as Record<string, unknown>;
      const resolved = resolveAiConfig({
        providerId: row.primary_provider,
        modelId: row.primary_model,
        responseStyle: row.response_style,
        fallbackProviderId: row.fallback_provider ?? null,
        fallbackModelId: row.fallback_model ?? null,
        fallbackEnabled: typeof row.fallback_enabled === 'boolean' ? row.fallback_enabled : true,
        temperature: typeof row.temperature === 'number' ? row.temperature : Number(row.temperature ?? 0.3),
        maxTokens: typeof row.max_tokens === 'number' ? row.max_tokens : Number(row.max_tokens ?? 1024),
        timeoutMs: typeof row.timeout_ms === 'number' ? row.timeout_ms : Number(row.timeout_ms ?? 20000),
        maxRetries: typeof row.max_retries === 'number' ? row.max_retries : Number(row.max_retries ?? 1),
        dailyTokenBudget:
          typeof row.daily_token_budget === 'number'
            ? row.daily_token_budget
            : Number(row.daily_token_budget ?? 250000),
        monthlyBudgetUsd:
          typeof row.monthly_budget_usd === 'number'
            ? row.monthly_budget_usd
            : Number(row.monthly_budget_usd ?? 25),
      });
      serverActiveAiConfig = resolved;
    }
  } catch {
    // non-fatal if table does not exist in legacy test mock
  }
  return getActiveAiConfig();
}

export async function persistAiConfigToSupabase(
  supabase: SupabaseClient | null,
  config: AiEngineConfig,
  updatedByUid?: string
): Promise<void> {
  if (!supabase) return;
  try {
    await supabase.from('ai_provider_configs').upsert(
      {
        id: 'default',
        primary_provider: config.providerId,
        primary_model: config.modelId,
        fallback_provider: config.fallbackProviderId ?? null,
        fallback_model: config.fallbackModelId ?? null,
        fallback_enabled: config.fallbackEnabled ?? true,
        response_style: config.responseStyle,
        temperature: config.temperature ?? 0.3,
        max_tokens: config.maxTokens ?? 1024,
        timeout_ms: config.timeoutMs ?? 20000,
        max_retries: config.maxRetries ?? 1,
        daily_token_budget: config.dailyTokenBudget ?? 250000,
        monthly_budget_usd: config.monthlyBudgetUsd ?? 25,
        secret_env_refs: {
          gemini: 'GEMINI_API_KEY',
          deepseek: 'DEEPSEEK_API_KEY',
          claude: 'ANTHROPIC_API_KEY',
          openai: 'OPENAI_API_KEY',
          groq: 'GROQ_API_KEY',
          qwen: 'QWEN_API_KEY',
          custom: 'CUSTOM_AI_API_KEY',
        },
        updated_by_uid: updatedByUid ?? null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );
  } catch {
    // non-fatal on minimal mocks without ai_provider_configs
  }
}

export function resolveProviderApiKey(
  providerId: AiProviderId,
  overrideKey?: string,
  env: NodeJS.ProcessEnv = process.env
): string | undefined {
  if (overrideKey !== undefined) {
    const trimmed = overrideKey.trim();
    return trimmed && !trimmed.startsWith('MY_') ? trimmed : undefined;
  }
  const raw =
    providerId === 'gemini'
      ? env.GEMINI_API_KEY
      : providerId === 'deepseek'
        ? env.DEEPSEEK_API_KEY
        : providerId === 'claude'
          ? env.ANTHROPIC_API_KEY
          : providerId === 'openai'
            ? env.OPENAI_API_KEY
            : providerId === 'groq'
              ? env.GROQ_API_KEY
              : providerId === 'qwen'
                ? env.QWEN_API_KEY
                : env.CUSTOM_AI_API_KEY;

  if (!raw || !raw.trim() || raw.trim().startsWith('MY_')) return undefined;
  return raw.trim();
}

export function resolveCustomAiEndpoint(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const base = env.CUSTOM_AI_BASE_URL?.trim();
  if (!base || !/^https?:\/\//i.test(base)) return undefined;
  const clean = base.replace(/\/+$/, '');
  return clean.endsWith('/chat/completions') ? clean : `${clean}/chat/completions`;
}

export async function testAiProviderConnection(params: {
  providerId: AiProviderId;
  modelId?: string;
  apiKey?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<AiTestConnectionResult> {
  const def = getAiProviderDefinition(params.providerId);
  const modelId = isValidModelIdString(params.modelId) ? params.modelId.trim() : def.defaultModel;
  const capabilities = getModelCapabilities(params.providerId, modelId);
  const apiKey = resolveProviderApiKey(params.providerId, params.apiKey);
  const timeoutMs = Math.min(20000, Math.max(2000, params.timeoutMs ?? 8000));
  const startedAt = Date.now();

  if (!apiKey) {
    return {
      ok: false,
      statusCode: 503,
      providerId: params.providerId,
      modelId,
      latencyMs: Date.now() - startedAt,
      configured: false,
      capabilities,
      errorCode: 'CONFIG_ERROR',
      message: `${def.envVarHint} belum diatur di environment server.`,
    };
  }

  const fetchFn = params.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (params.providerId === 'gemini') {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const resp = await fetchFn(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: 'Balas tepat satu kata: OK' }] }],
          generationConfig: { maxOutputTokens: 8, temperature: 0 },
        }),
        signal: controller.signal,
      });
      const latencyMs = Date.now() - startedAt;
      const json = (await resp.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!resp.ok) {
        const errMsg = json.error?.message || `HTTP ${resp.status}`;
        const cls = classifyAiProviderError(resp.status, errMsg);
        return {
          ok: false,
          statusCode: resp.status === 401 || resp.status === 403 ? 401 : resp.status,
          providerId: 'gemini',
          modelId,
          latencyMs,
          configured: true,
          capabilities,
          errorCode: cls.errorCode,
          message: `Uji koneksi ${def.name} gagal: ${errMsg}`,
        };
      }
      return {
        ok: true,
        statusCode: 200,
        providerId: 'gemini',
        modelId,
        latencyMs,
        configured: true,
        capabilities,
        message: `Koneksi nyata ke ${def.name} (${modelId}) berhasil dalam ${latencyMs} ms.`,
      };
    }

    if (params.providerId === 'claude') {
      const resp = await fetchFn('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: modelId,
          max_tokens: 16,
          messages: [{ role: 'user', content: 'Balas tepat satu kata: OK' }],
        }),
        signal: controller.signal,
      });
      const latencyMs = Date.now() - startedAt;
      const json = (await resp.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!resp.ok) {
        const errMsg = json.error?.message || `HTTP ${resp.status}`;
        const cls = classifyAiProviderError(resp.status, errMsg);
        return {
          ok: false,
          statusCode: resp.status === 401 || resp.status === 403 ? 401 : resp.status,
          providerId: 'claude',
          modelId,
          latencyMs,
          configured: true,
          capabilities,
          errorCode: cls.errorCode,
          message: `Uji koneksi Claude AI gagal: ${errMsg}`,
        };
      }
      return {
        ok: true,
        statusCode: 200,
        providerId: 'claude',
        modelId,
        latencyMs,
        configured: true,
        capabilities,
        message: `Koneksi nyata ke ${def.name} (${modelId}) berhasil dalam ${latencyMs} ms.`,
      };
    }

    const endpoint =
      params.providerId === 'custom'
        ? resolveCustomAiEndpoint()
        : params.providerId === 'deepseek'
          ? 'https://api.deepseek.com/v1/chat/completions'
          : params.providerId === 'openai'
            ? 'https://api.openai.com/v1/chat/completions'
            : params.providerId === 'groq'
              ? 'https://api.groq.com/openai/v1/chat/completions'
              : params.providerId === 'qwen'
                ? 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions'
                : undefined;

    if (!endpoint) {
      return {
        ok: false,
        statusCode: 503,
        providerId: params.providerId,
        modelId,
        latencyMs: Date.now() - startedAt,
        configured: false,
        capabilities,
        errorCode: 'CONFIG_ERROR',
        message: 'CUSTOM_AI_BASE_URL belum dikonfigurasi dengan URL HTTP/HTTPS yang valid.',
      };
    }

    const effectiveModel =
      params.providerId === 'custom' && modelId === 'custom-default'
        ? process.env.CUSTOM_AI_MODEL?.trim() || 'gpt-4o-mini'
        : modelId;

    const resp = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: effectiveModel,
        max_tokens: 16,
        messages: [{ role: 'user', content: 'Balas tepat satu kata: OK' }],
      }),
      signal: controller.signal,
    });
    const latencyMs = Date.now() - startedAt;
    const json = (await resp.json().catch(() => ({}))) as { error?: { message?: string } };
    if (!resp.ok) {
      const errMsg = json.error?.message || `HTTP ${resp.status}`;
      const cls = classifyAiProviderError(resp.status, errMsg);
      return {
        ok: false,
        statusCode: resp.status === 401 || resp.status === 403 ? 401 : resp.status,
        providerId: params.providerId,
        modelId: effectiveModel,
        latencyMs,
        configured: true,
        capabilities,
        errorCode: cls.errorCode,
        message: `Uji koneksi ${def.name} gagal: ${errMsg}`,
      };
    }
    return {
      ok: true,
      statusCode: 200,
      providerId: params.providerId,
      modelId: effectiveModel,
      latencyMs,
      configured: true,
      capabilities,
      message: `Koneksi nyata ke ${def.name} (${effectiveModel}) berhasil dalam ${latencyMs} ms.`,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const rawMsg = err instanceof Error ? err.message : 'Koneksi ke provider AI gagal.';
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      statusCode: isAbort ? 504 : 502,
      providerId: params.providerId,
      modelId,
      latencyMs,
      configured: true,
      capabilities,
      errorCode: isAbort ? 'TIMEOUT' : 'UPSTREAM_UNAVAILABLE',
      message: isAbort
        ? `Uji koneksi ${def.name} melebihi batas waktu (${timeoutMs} ms).`
        : `Uji koneksi ${def.name} gagal: ${rawMsg}`,
    };
  } finally {
    clearTimeout(timer);
  }
}
