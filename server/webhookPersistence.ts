import type { SupabaseClient } from '@supabase/supabase-js';
import { mapDbUserRowToCampusUser } from './supabaseAuth.ts';
import type {
  ChannelLinkRecord,
  OtpChallengeRecord,
  OutboundNotificationRecord,
  OutboundQueueJob,
  UnlinkedChannelAttempt,
  WebhookRuntimeState,
} from './webhookEngine.ts';

const WEBHOOK_HASH_SALT_SETTING_ID = 'webhook_channel_hash_salt';

export async function hydrateWebhookStateFromSupabase(
  supabaseService: SupabaseClient,
  state: WebhookRuntimeState
): Promise<{
  ok: boolean;
  linksCount: number;
  otpCount: number;
  notificationsCount: number;
  outboxCount: number;
  error?: string;
}> {
  try {
    const [
      saltRes,
      usersRes,
      linksRes,
      otpRes,
      unlinkedRes,
      eventsRes,
      rateRes,
      notifRes,
      outboxRes,
    ] = await Promise.all([
      supabaseService
        .from('settings')
        .select('*')
        .eq('id', WEBHOOK_HASH_SALT_SETTING_ID)
        .maybeSingle(),
      supabaseService.from('users').select('*'),
      supabaseService.from('channel_links').select('*'),
      supabaseService.from('channel_otp_challenges').select('*'),
      supabaseService.from('channel_unlinked_attempts').select('*'),
      supabaseService.from('webhook_processed_events').select('*').limit(5000),
      supabaseService.from('rate_limit_buckets').select('*'),
      supabaseService
        .from('outbound_notifications')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200),
      supabaseService
        .from('notification_outbox')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(500),
    ]);

    if (usersRes.error) {
      return {
        ok: false,
        linksCount: 0,
        otpCount: 0,
        notificationsCount: 0,
        outboxCount: 0,
        error: usersRes.error.message,
      };
    }

    const saltRow = saltRes.data as { data?: { hashSalt?: string }; value?: string } | null;
    const persistedSalt =
      typeof saltRow?.data?.hashSalt === 'string' && saltRow.data.hashSalt.length >= 16
        ? saltRow.data.hashSalt
        : typeof saltRow?.value === 'string' && saltRow.value.length >= 16
          ? saltRow.value
          : null;
    if (persistedSalt && !process.env.CHANNEL_HASH_SALT) {
      state.hashSalt = persistedSalt;
    }

    if (Array.isArray(usersRes.data)) {
      for (const row of usersRes.data as Record<string, unknown>[]) {
        const mapped = mapDbUserRowToCampusUser(row);
        if (mapped.uid) state.usersByUid.set(mapped.uid, mapped);
      }
    }

    if (Array.isArray(linksRes.data)) {
      for (const row of linksRes.data as Record<string, unknown>[]) {
        const ch = row.channel === 'WHATSAPP' ? 'WHATSAPP' : row.channel === 'TELEGRAM' ? 'TELEGRAM' : null;
        if (!ch || typeof row.external_id_hash !== 'string' || typeof row.uid !== 'string') continue;
        const rec: ChannelLinkRecord = {
          channel: ch,
          externalIdHash: row.external_id_hash,
          externalIdEnc:
            typeof row.external_id_enc === 'string' ? row.external_id_enc : undefined,
          maskedSender: String(row.masked_sender || '****'),
          uid: row.uid,
          linkedAt: String(row.linked_at || ''),
          isActive: typeof row.is_active === 'boolean' ? row.is_active : true,
          verifiedByUid:
            typeof row.verified_by_uid === 'string' ? row.verified_by_uid : undefined,
          revokedAt: typeof row.revoked_at === 'string' ? row.revoked_at : undefined,
        };
        state.channelLinks.set(`${ch}:${rec.externalIdHash}`, rec);
      }
    }

    if (Array.isArray(otpRes.data)) {
      for (const row of otpRes.data as Record<string, unknown>[]) {
        const ch = row.channel === 'WHATSAPP' ? 'WHATSAPP' : row.channel === 'TELEGRAM' ? 'TELEGRAM' : null;
        if (!ch || typeof row.id !== 'string' || typeof row.otp_hash !== 'string') continue;
        const rec: OtpChallengeRecord = {
          id: row.id,
          uid: String(row.uid || ''),
          campusId: String(row.campus_id || ''),
          email: String(row.email || ''),
          channel: ch,
          otpHash: row.otp_hash,
          otpSalt: typeof row.otp_salt === 'string' ? row.otp_salt : '',
          attemptCount: typeof row.attempt_count === 'number' ? row.attempt_count : 0,
          maxAttempts: typeof row.max_attempts === 'number' ? row.max_attempts : 5,
          expiresAtMs: Number(row.expires_at_ms || 0),
          usedAtMs: typeof row.used_at_ms === 'number' ? row.used_at_ms : undefined,
          invalidatedAtMs:
            typeof row.invalidated_at_ms === 'number' ? row.invalidated_at_ms : undefined,
        };
        state.otpChallenges.set(rec.id, rec);
      }
    }

    if (Array.isArray(unlinkedRes.data)) {
      for (const row of unlinkedRes.data as Record<string, unknown>[]) {
        const ch = row.channel === 'WHATSAPP' ? 'WHATSAPP' : row.channel === 'TELEGRAM' ? 'TELEGRAM' : null;
        if (!ch || typeof row.external_id_hash !== 'string') continue;
        const rec: UnlinkedChannelAttempt = {
          id: String(row.id || ''),
          channel: ch,
          externalIdHash: row.external_id_hash,
          maskedSender: String(row.masked_sender || '****'),
          requestedCampusId:
            typeof row.requested_campus_id === 'string' ? row.requested_campus_id : undefined,
          requestedName: typeof row.requested_name === 'string' ? row.requested_name : undefined,
          lastMessagePreview: String(row.last_message_preview || ''),
          lastSeenAt: String(row.last_seen_at || ''),
        };
        state.unlinkedAttempts.set(`${ch}:${rec.externalIdHash}`, rec);
      }
    }

    if (Array.isArray(eventsRes.data)) {
      for (const row of eventsRes.data as Record<string, unknown>[]) {
        if (typeof row.event_key === 'string') {
          const processedAtMs = Number(row.processed_at_ms || Date.now());
          state.processedEventIds.set(row.event_key, processedAtMs);
          state.processedEventMeta.set(row.event_key, {
            eventKey: row.event_key,
            channel:
              row.channel === 'WHATSAPP' || row.channel === 'TELEGRAM' || row.channel === 'OUTBOX'
                ? row.channel
                : undefined,
            processedAtMs,
            eventTimestampMs:
              typeof row.event_timestamp_ms === 'number' ? row.event_timestamp_ms : undefined,
          });
        }
      }
    }

    if (Array.isArray(rateRes.data)) {
      for (const row of rateRes.data as Record<string, unknown>[]) {
        if (typeof row.rate_key === 'string' && Array.isArray(row.timestamps_ms)) {
          state.senderRateLimits.set(
            row.rate_key,
            row.timestamps_ms.map((v) => Number(v)).filter((n) => Number.isFinite(n))
          );
        }
      }
    }

    if (Array.isArray(notifRes.data) && notifRes.data.length > 0) {
      const hydratedNotifs: OutboundNotificationRecord[] = [];
      for (const row of notifRes.data as Record<string, unknown>[]) {
        const ch = row.channel === 'WHATSAPP' ? 'WHATSAPP' : 'TELEGRAM';
        hydratedNotifs.push({
          id: String(row.id || ''),
          outboxId: typeof row.outbox_id === 'string' ? row.outbox_id : undefined,
          channel: ch,
          recipientUid: String(row.recipient_uid || ''),
          maskedRecipient: String(row.masked_recipient || '****'),
          eventType: (String(row.event_type || 'BOT_REPLY') as OutboundNotificationRecord['eventType']),
          summary: String(row.summary || ''),
          delivered: Boolean(row.delivered),
          deliveryReason: String(row.delivery_reason || ''),
          status:
            typeof row.status === 'string'
              ? (row.status as OutboundNotificationRecord['status'])
              : undefined,
          attemptCount: typeof row.attempt_count === 'number' ? row.attempt_count : undefined,
          correlationId: typeof row.correlation_id === 'string' ? row.correlation_id : undefined,
          createdAt: String(row.created_at || ''),
        });
      }
      state.outboundNotifications.splice(0, state.outboundNotifications.length, ...hydratedNotifs);
    }

    if (!outboxRes.error && Array.isArray(outboxRes.data)) {
      for (const row of outboxRes.data as Record<string, unknown>[]) {
        if (typeof row.id !== 'string') continue;
        const ch = row.channel === 'WHATSAPP' ? 'WHATSAPP' : 'TELEGRAM';
        const nextRetryParsed =
          typeof row.next_retry_at === 'string' ? Date.parse(row.next_retry_at) : Date.now();
        const job: OutboundQueueJob = {
          id: row.id,
          idempotencyKey:
            typeof row.idempotency_key === 'string' ? row.idempotency_key : undefined,
          channel: ch,
          recipientUid: String(row.recipient_uid || ''),
          maskedRecipient: String(row.masked_recipient || '****'),
          eventType: String(row.event_type || 'BORROW_DECISION') as OutboundNotificationRecord['eventType'],
          payloadText: String(row.payload_text || ''),
          qrTicketId: typeof row.qr_ticket_id === 'string' ? row.qr_ticket_id : undefined,
          status: (String(row.status || 'QUEUED') as OutboundQueueJob['status']),
          attemptCount: typeof row.attempt_count === 'number' ? row.attempt_count : 0,
          maxAttempts: typeof row.max_attempts === 'number' ? row.max_attempts : 4,
          nextRetryAtMs: Number.isFinite(nextRetryParsed) ? nextRetryParsed : Date.now(),
          lockedAtMs:
            typeof row.locked_at === 'string' && Number.isFinite(Date.parse(row.locked_at))
              ? Date.parse(row.locked_at)
              : undefined,
          lastError: typeof row.last_error === 'string' ? row.last_error : undefined,
          correlationId:
            typeof row.correlation_id === 'string' ? row.correlation_id : undefined,
          createdAt: String(row.created_at || new Date().toISOString()),
          updatedAt: String(row.updated_at || new Date().toISOString()),
          deliveredAt: typeof row.delivered_at === 'string' ? row.delivered_at : undefined,
        };
        state.notificationOutbox.set(job.id, job);
      }
    }

    return {
      ok: true,
      linksCount: state.channelLinks.size,
      otpCount: state.otpChallenges.size,
      notificationsCount: state.outboundNotifications.length,
      outboxCount: state.notificationOutbox.size,
    };
  } catch (err) {
    return {
      ok: false,
      linksCount: 0,
      otpCount: 0,
      notificationsCount: 0,
      outboxCount: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function persistWebhookStateToSupabase(
  supabaseService: SupabaseClient,
  state: WebhookRuntimeState
): Promise<{ ok: boolean; error?: string }> {
  try {
    if (!process.env.CHANNEL_HASH_SALT && state.hashSalt) {
      try {
        await supabaseService.from('settings').upsert(
          {
            id: WEBHOOK_HASH_SALT_SETTING_ID,
            data: { hashSalt: state.hashSalt },
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'id' }
        );
      } catch {
        // non-fatal if settings table unavailable
      }
    }

    const linkRows = Array.from(state.channelLinks.entries()).map(([key, rec]) => ({
      id: key,
      channel: rec.channel,
      external_id_hash: rec.externalIdHash,
      external_id_enc: rec.externalIdEnc ?? null,
      masked_sender: rec.maskedSender,
      uid: rec.uid,
      linked_at: rec.linkedAt,
      is_active: rec.isActive !== false,
      verified_by_uid: rec.verifiedByUid ?? rec.uid,
      revoked_at: rec.revokedAt ?? null,
    }));
    if (linkRows.length > 0) {
      await supabaseService.from('channel_links').upsert(linkRows, { onConflict: 'id' });
      const linkedUsers = Array.from(new Set(linkRows.map((l) => l.uid)))
        .map((uid) => state.usersByUid.get(uid))
        .filter((u): u is NonNullable<typeof u> => Boolean(u));
      for (const u of linkedUsers) {
        await supabaseService
          .from('users')
          .update({
            whatsapp_linked: Boolean(u.whatsappLinked),
            telegram_linked: Boolean(u.telegramLinked),
            updated_at: new Date().toISOString(),
          })
          .eq('uid', u.uid);
      }
    }

    const otpRows = Array.from(state.otpChallenges.values()).map((ch) => ({
      id: ch.id,
      uid: ch.uid,
      campus_id: ch.campusId,
      email: ch.email,
      channel: ch.channel,
      otp_hash: ch.otpHash,
      otp_salt: ch.otpSalt,
      attempt_count: ch.attemptCount,
      max_attempts: ch.maxAttempts,
      expires_at_ms: ch.expiresAtMs,
      used_at_ms: ch.usedAtMs ?? null,
      invalidated_at_ms: ch.invalidatedAtMs ?? null,
    }));
    if (otpRows.length > 0) {
      await supabaseService.from('channel_otp_challenges').upsert(otpRows, { onConflict: 'id' });
    }

    const unlinkedRows = Array.from(state.unlinkedAttempts.values()).map((att) => ({
      id: att.id,
      channel: att.channel,
      external_id_hash: att.externalIdHash,
      masked_sender: att.maskedSender,
      requested_campus_id: att.requestedCampusId ?? null,
      requested_name: att.requestedName ?? null,
      last_message_preview: att.lastMessagePreview,
      last_seen_at: att.lastSeenAt,
    }));
    if (unlinkedRows.length > 0) {
      await supabaseService.from('channel_unlinked_attempts').upsert(unlinkedRows, { onConflict: 'id' });
    }

    const eventRows = Array.from(state.processedEventIds.entries())
      .slice(-200)
      .map(([eventKey, processedAtMs]) => {
        const meta = state.processedEventMeta.get(eventKey);
        return {
          event_key: eventKey,
          channel: meta?.channel ?? null,
          processed_at_ms: processedAtMs,
          event_timestamp_ms: meta?.eventTimestampMs ?? null,
          expires_at: new Date(meta?.expiresAtMs ?? processedAtMs + 7 * 24 * 60 * 60 * 1000).toISOString(),
        };
      });
    if (eventRows.length > 0) {
      await supabaseService
        .from('webhook_processed_events')
        .upsert(eventRows, { onConflict: 'event_key' });
    }

    const rateRows = Array.from(state.senderRateLimits.entries())
      .slice(-200)
      .map(([rateKey, timestampsMs]) => ({
        rate_key: rateKey,
        timestamps_ms: timestampsMs,
        blocked_until_ms: 0,
        updated_at: new Date().toISOString(),
      }));
    if (rateRows.length > 0) {
      await supabaseService.from('rate_limit_buckets').upsert(rateRows, { onConflict: 'rate_key' });
    }

    const outboxRows = Array.from(state.notificationOutbox.values()).map((job) => ({
      id: job.id,
      idempotency_key: job.idempotencyKey ?? null,
      channel: job.channel,
      recipient_uid: job.recipientUid,
      masked_recipient: job.maskedRecipient,
      event_type: job.eventType,
      payload_text: job.payloadText,
      qr_ticket_id: job.qrTicketId ?? null,
      status: job.status,
      attempt_count: job.attemptCount,
      max_attempts: job.maxAttempts,
      next_retry_at: new Date(job.nextRetryAtMs).toISOString(),
      locked_at: job.lockedAtMs ? new Date(job.lockedAtMs).toISOString() : null,
      last_error: job.lastError ?? null,
      correlation_id: job.correlationId ?? null,
      created_at: job.createdAt,
      updated_at: job.updatedAt,
      delivered_at: job.deliveredAt ?? null,
    }));
    if (outboxRows.length > 0) {
      try {
        await supabaseService.from('notification_outbox').upsert(outboxRows, { onConflict: 'id' });
      } catch {
        // non-fatal if table absent in legacy test mocks
      }
    }

    const notifRows = state.outboundNotifications.slice(0, 50).map((n) => ({
      id: n.id,
      outbox_id: n.outboxId ?? null,
      channel: n.channel,
      recipient_uid: n.recipientUid,
      masked_recipient: n.maskedRecipient,
      event_type: n.eventType,
      summary: n.summary,
      delivered: n.delivered,
      delivery_reason: n.deliveryReason,
      status: n.status ?? (n.delivered ? 'SENT' : 'FAILED'),
      attempt_count: n.attemptCount ?? 1,
      correlation_id: n.correlationId ?? null,
      created_at: n.createdAt,
    }));
    if (notifRows.length > 0) {
      await supabaseService.from('outbound_notifications').upsert(notifRows, { onConflict: 'id' });
    }

    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function isChannelLinkedForUidInSupabase(
  supabaseService: SupabaseClient,
  uid: string,
  channel: 'WHATSAPP' | 'TELEGRAM'
): Promise<{
  linked: boolean;
  maskedSender?: string;
  externalIdEnc?: string;
  externalIdHash?: string;
}> {
  try {
    const res = await supabaseService
      .from('channel_links')
      .select('masked_sender, external_id_enc, external_id_hash, is_active')
      .eq('uid', uid)
      .eq('channel', channel)
      .limit(1)
      .maybeSingle();
    const data = res.data as {
      masked_sender?: string;
      external_id_enc?: string;
      external_id_hash?: string;
      is_active?: boolean;
    } | null;
    if (data && data.is_active !== false) {
      return {
        linked: true,
        maskedSender: data.masked_sender,
        externalIdEnc: data.external_id_enc,
        externalIdHash: data.external_id_hash,
      };
    }
    return { linked: false };
  } catch {
    return { linked: false };
  }
}

export async function isWebhookEventProcessedInSupabase(
  supabaseService: SupabaseClient,
  eventKey: string
): Promise<boolean> {
  try {
    const res = await supabaseService
      .from('webhook_processed_events')
      .select('event_key')
      .eq('event_key', eventKey)
      .limit(1)
      .maybeSingle();
    return Boolean(res.data);
  } catch {
    return false;
  }
}
