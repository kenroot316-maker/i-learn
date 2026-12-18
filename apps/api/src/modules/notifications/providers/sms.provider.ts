import { randomUUID } from 'node:crypto';

/**
 * SMS provider port (Track A, item #11 H2). One method, one honest result:
 * adapters never throw for a delivery failure — they REPORT it — so the batch
 * loop can keep sending the rest of the class while one number fails.
 *
 * PORT SCOPE (named, item #11): two of legacy's four adapters live here —
 * Semaphore (the PH standard) and the console fallback (the honest default
 * that lets the whole compose → audience → log workflow run before the school
 * funds an SMS wallet). The other two are deliberately deferred to the H4
 * provider decision:
 *   - the own-Android-gateway queue-mode adapter rides WITH its poll/ack
 *     device loop — activating queue-mode without the device would wedge
 *     every SMS row QUEUED forever;
 *   - both land unchanged when the owner picks the gateway option.
 */
export interface SmsSendResult {
  ok: boolean;
  providerMessageId?: string;
  error?: string;
}

export interface SmsProvider {
  readonly name: string;
  send(to: string, body: string): Promise<SmsSendResult>;
}

/**
 * Semaphore (semaphore.co) — the PH dev standard (~₱0.56/SMS ex-VAT).
 * Active when SEMAPHORE_API_KEY is set (or SMS_DRIVER=semaphore); sender name
 * from SEMAPHORE_SENDER (must be registered with Semaphore, default "AASS").
 *
 * The v4 messages endpoint returns an ARRAY of objects that may carry
 * {message_id} on success or {error} on per-recipient failure — both shapes
 * are tolerated, and a non-2xx response or a network exception is a failure,
 * never a throw into the caller.
 */
export class SemaphoreSmsProvider implements SmsProvider {
  readonly name = 'semaphore';

  constructor(
    private readonly apiKey: string,
    private readonly sender: string,
  ) {}

  async send(to: string, body: string): Promise<SmsSendResult> {
    try {
      const response = await fetch('https://api.semaphore.co/api/v4/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          apikey: this.apiKey,
          number: to,
          message: body,
          sendername: this.sender,
        }),
      });
      if (!response.ok) {
        return { ok: false, error: `Semaphore HTTP ${response.status}` };
      }
      // Array (per-recipient results) — tolerate an object shape too.
      const payload: unknown = await response.json();
      const first = Array.isArray(payload) ? payload[0] : payload;
      if (first && typeof first === 'object') {
        const row = first as { message_id?: unknown; error?: unknown; status?: unknown };
        if (typeof row.error === 'string' && row.error) {
          return { ok: false, error: row.error };
        }
        if (typeof row.message_id === 'string' && row.message_id) {
          return { ok: true, providerMessageId: row.message_id };
        }
        // 2xx without an error but also without an id — accept as sent; the
        // message history lives on Semaphore's side regardless.
        return { ok: true };
      }
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Semaphore request failed',
      };
    }
  }
}

/**
 * Console fallback — active whenever SEMAPHORE_API_KEY is absent. The whole
 * outreach workflow (compose → audience → log) must be runnable before the
 * school funds an SMS wallet: messages are logged, marked SENT, and visibly
 * attributed to the "console" provider so nobody mistakes them for delivered
 * texts. The compose screen renders the honest
 * "console mode — messages logged, not delivered" banner from this.
 */
export class ConsoleSmsProvider implements SmsProvider {
  readonly name = 'console';

  async send(to: string, body: string): Promise<SmsSendResult> {
    const providerMessageId = `console-${randomUUID()}`;
    // Structured single line so a log drain can grep SMS traffic.
    console.log(`[sms:console] to=${to} id=${providerMessageId} body=${JSON.stringify(body)}`);
    return { ok: true, providerMessageId };
  }
}

/**
 * The active SMS adapter, resolved per call so tests can flip env freely.
 * An explicit SMS_DRIVER (case-insensitive: 'semaphore' | 'console') wins;
 * otherwise auto-detect: Semaphore when SEMAPHORE_API_KEY is set, else
 * console (the honest default — and today, the only shipped default).
 */
export function getSmsProvider(): SmsProvider {
  const driver = process.env.SMS_DRIVER?.trim().toLowerCase();
  if (driver === 'semaphore') {
    return new SemaphoreSmsProvider(
      process.env.SEMAPHORE_API_KEY?.trim() || '',
      process.env.SEMAPHORE_SENDER?.trim() || 'AASS',
    );
  }
  if (driver === 'console') {
    return new ConsoleSmsProvider();
  }
  const apiKey = process.env.SEMAPHORE_API_KEY?.trim();
  if (apiKey) {
    return new SemaphoreSmsProvider(apiKey, process.env.SEMAPHORE_SENDER?.trim() || 'AASS');
  }
  return new ConsoleSmsProvider();
}
