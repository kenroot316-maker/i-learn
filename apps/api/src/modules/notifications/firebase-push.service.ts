import { Injectable, Logger } from '@nestjs/common';
import { createSign } from 'node:crypto';

interface FirebaseServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

type FcmSendResult = 'sent' | 'unregistered' | 'skipped';

/**
 * Minimal FCM HTTP v1 sender. Credentials stay server-side in the encrypted
 * FIREBASE_SERVICE_ACCOUNT_JSON environment variable; no Admin SDK dependency
 * is needed. FID targeting is the current, recommended FCM web registration
 * model (the legacy registration-token field is deprecated).
 */
@Injectable()
export class FirebasePushService {
  private readonly logger = new Logger(FirebasePushService.name);
  private accountCache: FirebaseServiceAccount | null | undefined;
  private accessToken: string | null = null;
  private accessTokenExpiresAt = 0;

  isConfigured(): boolean {
    const account = this.getServiceAccount();
    return !!account && !!(process.env.FIREBASE_PROJECT_ID || account.project_id);
  }

  async sendToFid(fid: string, link: string | null): Promise<FcmSendResult> {
    const account = this.getServiceAccount();
    if (!account) return 'skipped';

    try {
      const projectId = process.env.FIREBASE_PROJECT_ID || account.project_id;
      const token = await this.getAccessToken(account);
      const response = await fetch(
        'https://fcm.googleapis.com/v1/projects/' + encodeURIComponent(projectId) + '/messages:send',
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            message: {
              fid,
              // Never include student, grade, discipline, or payment details in
              // lock-screen text. The signed-in inbox remains the source of detail.
              data: {
                title: 'I-LEARN',
                body: 'You have a new notification. Sign in to view it.',
                link: this.safeLink(link),
              },
            },
          }),
        },
      );

      if (response.ok) return 'sent';

      const errorBody = await response.text().catch(() => '');
      if (response.status === 404 || errorBody.includes('UNREGISTERED')) {
        return 'unregistered';
      }

      this.logger.warn('FCM send returned HTTP ' + response.status + '.');
      return 'skipped';
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown Firebase error';
      this.logger.warn('FCM send failed: ' + message);
      return 'skipped';
    }
  }

  private getServiceAccount(): FirebaseServiceAccount | null {
    if (this.accountCache !== undefined) return this.accountCache;

    const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    if (!raw) {
      this.accountCache = null;
      return null;
    }

    try {
      const parsed = JSON.parse(raw) as Partial<FirebaseServiceAccount>;
      if (
        typeof parsed.project_id !== 'string' ||
        typeof parsed.client_email !== 'string' ||
        typeof parsed.private_key !== 'string'
      ) {
        this.logger.warn('FIREBASE_SERVICE_ACCOUNT_JSON is missing required service-account fields.');
        this.accountCache = null;
        return null;
      }

      this.accountCache = {
        project_id: parsed.project_id,
        client_email: parsed.client_email,
        private_key: parsed.private_key.replace(/\\n/g, '\n'),
        token_uri: parsed.token_uri || 'https://oauth2.googleapis.com/token',
      };
      return this.accountCache;
    } catch {
      this.logger.warn('FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON.');
      this.accountCache = null;
      return null;
    }
  }

  private async getAccessToken(account: FirebaseServiceAccount): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    if (this.accessToken && this.accessTokenExpiresAt > now + 60) {
      return this.accessToken;
    }

    const header = this.base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = this.base64Url(
      JSON.stringify({
        iss: account.client_email,
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: account.token_uri || 'https://oauth2.googleapis.com/token',
        iat: now,
        exp: now + 3600,
      }),
    );
    const unsigned = header + '.' + claims;
    const signer = createSign('RSA-SHA256');
    signer.update(unsigned);
    signer.end();
    const assertion = unsigned + '.' + signer.sign(account.private_key, 'base64url');

    const tokenUri = account.token_uri || 'https://oauth2.googleapis.com/token';
    const response = await fetch(tokenUri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }).toString(),
    });

    const payload = (await response.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!response.ok || !payload.access_token) {
      throw new Error('Google OAuth token exchange failed (HTTP ' + response.status + ').');
    }

    this.accessToken = payload.access_token;
    this.accessTokenExpiresAt = now + Math.max(payload.expires_in ?? 3600, 60);
    return this.accessToken;
  }

  private base64Url(value: string): string {
    return Buffer.from(value, 'utf8').toString('base64url');
  }

  private safeLink(link: string | null): string {
    if (!link || !link.startsWith('/') || link.startsWith('//') || link.includes('\\')) {
      return '/notifications';
    }
    return link;
  }
}
