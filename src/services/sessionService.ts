/********************************************************************************
* Copyright (c) 2025 Harman International
*
* <p>Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
* <p>http://www.apache.org/licenses/LICENSE-2.0  
*
* <p> Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*
* <p>SPDX-License-Identifier: Apache-2.0
********************************************************************************/
import { SessionsResponse } from '@/types';
import { API_CONFIG, OAUTH_CONFIG } from '@config/app.config';

/** Shape of a single token entry returned by the backend. */
interface RawToken {
  id: string;
  deviceInfo?: string;
  accessTokenIssuedAt: string;
  accessTokenExpiresAt: string;
  isCurrentSession?: boolean;
  ipAddress?: string;
  browser?: string;
  os?: string;
  location?: string;
  userAgent?: string;
}

/** Shape of the raw API response from the tokens endpoints. */
interface RawTokensResponse {
  status?: string;
  data?: {
    tokens?: RawToken[];
    totalTokens?: number;
  };
}

/**
 * Service for managing user active sessions.
 *
 * Calls the configured auth server directly. Only Authorization + Content-Type
 * headers are sent — no user-id / X-Correlation-ID that the auth server rejects.
 *
 * The session path prefix comes from the tenant selected at login, with
 * REACT_APP_SESSION_API_PREFIX as a deployment fallback.
 *
 * Endpoints (per backend curl spec):
 * - GET  {prefix}/self/tokens/active
 * - POST {prefix}/self/tokens/invalidate
 * - POST {prefix}/admin/tokens/active
 * - POST {prefix}/admin/tokens/invalidate
 */
export class SessionService {
  /**
   * Returns the stored access token from sessionStorage (same key as ApiClient).
   * @returns {string | null} The stored access token or null
   */
  private static getToken(): string | null {
    // NOSONAR - sessionStorage required for OAuth2 token storage (industry standard)
    return sessionStorage.getItem(OAUTH_CONFIG.TOKEN_STORAGE_KEY);
  }

  /**
   * Returns the shared tenant prefix used by session and OAuth2 requests.
   * @returns {string} The session API prefix
   */
  private static getPrefix(): string {
    return API_CONFIG.SESSION_API_PREFIX;
  }

  /**
   * Shared fetch helper.
   * Always calls the auth server directly using REACT_APP_UIDAM_AUTH_SERVER_URL.
   * CORS is handled by the auth server (Access-Control-Allow-Origin is configured).
   * Only sends Authorization + Content-Type.
   * @param {string} path - Path relative to auth server (e.g. /sdp/self/tokens/active)
   * @param {RequestInit} options - Fetch options
   * @returns {Promise<T>} Parsed JSON response
   */
  private static async request<T>(path: string, options: RequestInit = {}): Promise<T> {
    const token = this.getToken();
    const url = `${API_CONFIG.AUTH_SERVER_URL}${path}`;
    console.log('Session API request:', options.method ?? 'GET', url);

    const response = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.headers ?? {}),
      },
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('Session API error:', response.status, errorText);

      // Token has been revoked server-side (e.g. an admin terminated this session).
      // Clear all local credentials immediately and force a re-login so the
      // browser reflects the revocation without waiting for the next full page load.
      if (response.status === 401) {
        sessionStorage.removeItem(OAUTH_CONFIG.TOKEN_STORAGE_KEY);
        sessionStorage.removeItem(OAUTH_CONFIG.REFRESH_TOKEN_STORAGE_KEY);
        sessionStorage.removeItem('uidam_token_expires_at');
        sessionStorage.removeItem('uidam_user_profile');
        window.location.href = '/login';
      }

      throw new Error(`Session API error ${response.status}: ${errorText}`);
    }

    // 204 No Content — return empty object
    if (response.status === 204) {
      return {} as T;
    }

    return response.json() as Promise<T>;
  }

  /**
   * Maps the raw API response shape { status, data: { tokens, totalTokens } }
   * to the internal SessionsResponse shape { sessions, totalCount }.
   * @param {RawTokensResponse} raw - Raw API response
   * @returns {SessionsResponse} Mapped sessions response
   */
  private static mapTokensResponse(raw: RawTokensResponse): SessionsResponse {
    const tokens: RawToken[] = raw?.data?.tokens ?? [];
    return {
      sessions: tokens.map((t: RawToken) => ({
        sessionId: t.id,
        deviceInfo: t.deviceInfo ?? '',
        loginTime: t.accessTokenIssuedAt,
        lastActivity: t.accessTokenExpiresAt,
        isCurrent: t.isCurrentSession ?? false,
        ipAddress: t.ipAddress,
        browser: t.browser,
        os: t.os,
        location: t.location,
        userAgent: t.userAgent,
      })),
      totalCount: raw?.data?.totalTokens ?? 0,
    };
  }

  /**
   * Get all active sessions for the current user.
   * @returns {Promise<SessionsResponse>} List of active sessions
   */
  static async getActiveSessions(): Promise<SessionsResponse> {
    const path = `${this.getPrefix()}/self/tokens/active`;
    const raw = await this.request<RawTokensResponse>(path, { method: 'GET' });
    return SessionService.mapTokensResponse(raw);
  }

  /**
   * Terminate specific sessions for the current user.
   * @param {string[]} tokenIds - Array of token IDs to invalidate
   * @returns {Promise<void>} Promise that resolves when sessions are terminated
   */
  static async terminateSessions(tokenIds: string[]): Promise<void> {
    const path = `${this.getPrefix()}/self/tokens/invalidate`;
    await this.request<void>(path, { method: 'POST', body: JSON.stringify({ tokenIds }) });
  }

  /**
   * Get active sessions for a specific user (Admin only).
   * @param {string} username - Username to get sessions for
   * @returns {Promise<SessionsResponse>} List of active sessions for the user
   */
  static async getAdminActiveSessions(username: string): Promise<SessionsResponse> {
    const path = `${this.getPrefix()}/admin/tokens/active`;
    const raw = await this.request<RawTokensResponse>(path, { method: 'POST', body: JSON.stringify({ username }) });
    return SessionService.mapTokensResponse(raw);
  }

  /**
   * Terminate sessions for a specific user (Admin only).
   * @param {string} username - Username whose sessions to terminate
   * @param {string[]} tokenIds - Array of token IDs to invalidate
   * @returns {Promise<void>} Promise that resolves when sessions are terminated
   */
  static async terminateAdminSessions(username: string, tokenIds: string[]): Promise<void> {
    const path = `${this.getPrefix()}/admin/tokens/invalidate`;
    await this.request<void>(path, { method: 'POST', body: JSON.stringify({ username, tokenIds }) });
  }
}
