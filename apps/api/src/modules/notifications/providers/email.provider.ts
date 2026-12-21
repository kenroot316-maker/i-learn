import { randomUUID } from 'node:crypto';

/**
 * Email provider port (Track A, item #11 H2) — the same honest-result shape
 * as the SMS adapter (sms.provider.ts): a delivery failure is REPORTED, never
 * thrown, so one bad address cannot stop the rest of the batch.
 *
 * PORT SCOPE (named, item #11): Brevo (plain HTTP, no dependency) + the
 * console fallback ship here. Legacy's SMTP adapter is deliberately deferred:
 * it needs the nodemailer dependency and a socket budget the serverless
 * runtime must be tuned for — it lands unchanged when the owner picks the
 * SMTP option (the EmailProvider interface below is its contract).
 */
export interface EmailSendResult {
  ok: boolean;
  providerMessageId?: string;
  error?: string;
}

export interface EmailProvider {
  readonly name: string;
  send(to: string, subject: string, body: string): Promise<EmailSendResult>;
}

/**
 * Brevo (brevo.com) — 300 free emails/day, plain HTTP API, no SMTP socket
 * (serverless-friendly). Active when BREVO_API_KEY is set (or
 * EMAIL_DRIVER=brevo); sender identity from BREVO_SENDER_EMAIL (required by
 * Brevo to match a verified sender) and BREVO_SENDER_NAME (display name,
 * default "AASS").
 */
export class BrevoEmailProvider implements EmailProvider {
  readonly name = 'brevo';

  constructor(
    private readonly apiKey: string,
    private readonly senderEmail: string,
    private readonly senderName: string,
  ) {}

  async send(to: string, subject: string, body: string): Promise<EmailSendResult> {
    try {
      const response = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': this.apiKey,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          sender: { name: this.senderName, email: this.senderEmail },
          to: [{ email: to }],
          subject,
          textContent: body,
        }),
      });
      if (!response.ok) {
        return { ok: false, error: `Brevo HTTP ${response.status}` };
      }
      const payload = (await response.json().catch(() => null)) as { messageId?: unknown } | null;
      const messageId = payload && typeof payload.messageId === 'string' ? payload.messageId : undefined;
      return messageId ? { ok: true, providerMessageId: messageId } : { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Brevo request failed',
      };
    }
  }
}

/**
 * Console fallback — active whenever BREVO_API_KEY is absent, mirroring
 * ConsoleSmsProvider: the workflow runs end to end and every send is an
 * attributed, structured log line instead of a real delivery.
 */
export class ConsoleEmailProvider implements EmailProvider {
  readonly name = 'console';

  async send(to: string, subject: string, body: string): Promise<EmailSendResult> {
    const providerMessageId = `console-${randomUUID()}`;
    console.log(
      `[email:console] to=${to} id=${providerMessageId} subject=${JSON.stringify(subject)} body=${JSON.stringify(body)}`,
    );
    return { ok: true, providerMessageId };
  }
}

/**
 * The active email adapter, resolved per call so tests can flip env freely.
 * An explicit EMAIL_DRIVER (case-insensitive: 'brevo' | 'console') wins;
 * otherwise auto-detect: Brevo when BREVO_API_KEY is set, else console (the
 * honest default).
 */
export function getEmailProvider(): EmailProvider {
  const driver = process.env.EMAIL_DRIVER?.trim().toLowerCase();
  if (driver === 'brevo') {
    return new BrevoEmailProvider(
      process.env.BREVO_API_KEY?.trim() || '',
      process.env.BREVO_SENDER_EMAIL?.trim() || 'no-reply@aass.local',
      process.env.BREVO_SENDER_NAME?.trim() || 'AASS',
    );
  }
  if (driver === 'console') {
    return new ConsoleEmailProvider();
  }
  const apiKey = process.env.BREVO_API_KEY?.trim();
  if (apiKey) {
    const senderEmail = process.env.BREVO_SENDER_EMAIL?.trim() || 'no-reply@aass.local';
    const senderName = process.env.BREVO_SENDER_NAME?.trim() || 'AASS';
    return new BrevoEmailProvider(apiKey, senderEmail, senderName);
  }
  return new ConsoleEmailProvider();
}
