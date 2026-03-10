export interface OAuthRefreshRequest {
  tokenEndpoint: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  scopes?: string[];
}

export interface OAuthRefreshResponse {
  accessToken: string;
  refreshToken?: string;
  expiresIn: number;
}

export class OAuthClient {
  async refresh(input: OAuthRefreshRequest): Promise<OAuthRefreshResponse> {
    const form = new URLSearchParams();
    form.set('grant_type', 'refresh_token');
    form.set('refresh_token', input.refreshToken);
    form.set('client_id', input.clientId);
    form.set('client_secret', input.clientSecret);
    if (input.scopes && input.scopes.length > 0) {
      form.set('scope', input.scopes.join(' '));
    }
    const response = await fetch(input.tokenEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    if (!response.ok) {
      throw new Error(`oauth_refresh_failed:${response.status}`);
    }
    const json = (await response.json()) as Record<string, unknown>;
    const accessToken = typeof json.access_token === 'string' ? json.access_token : null;
    const expiresIn = typeof json.expires_in === 'number' ? json.expires_in : 3600;
    const refreshToken = typeof json.refresh_token === 'string' ? json.refresh_token : undefined;
    if (!accessToken) throw new Error('oauth_refresh_missing_access_token');
    return { accessToken, refreshToken, expiresIn };
  }
}

