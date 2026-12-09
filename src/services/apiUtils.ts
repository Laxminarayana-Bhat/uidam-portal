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
import { handleTokenRefresh, shouldRefreshToken } from '../utils/tokenManager';

/**
 * Shared utilities for API services
 * Provides common functionality for handling API requests and responses
 */

/**
 * Helper method to handle API response errors
 * @param response - The fetch Response object
 * @param context - Optional context string for error logging (e.g., 'Account', 'User')
 * @returns Parsed JSON response
 * @throws Error if response is not ok
 */
export async function handleApiResponse<T>(response: Response, context: string = 'API'): Promise<T> {
  if (!response.ok) {
    const errorText = await response.text();
    console.error(`${context} error:`, response.status, response.statusText, errorText);
    
    // Try to parse error as JSON, fallback to text
    let errorMessage = `HTTP error! status: ${response.status}`;
    try {
      const errorData = JSON.parse(errorText);
      errorMessage = errorData.message || errorData.error || errorData.details || errorMessage;
    } catch {
      // If not valid JSON, use the text response or default message
      errorMessage = errorText || errorMessage;
    }
    
    throw new Error(errorMessage);
  }

  return response.json();
}

/**
 * Get common headers for API requests
 * Automatically includes Authorization header if token is present in sessionStorage
 * @returns Headers object ready for fetch requests
 */
export function getApiHeaders(): HeadersInit {
  // Get token from sessionStorage (set by auth.service.ts after successful login)
  const token = sessionStorage.getItem('uidam_admin_token');
  
  // Generate correlation ID for request tracking
  const correlationId = crypto.randomUUID();
  
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    'X-Correlation-ID': correlationId,
  };

  // Add authorization header if token is available
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;

    // Decode JWT and extract user_id to send as 'user-id' header.
    // The backend uses this header to identify the caller — without it the
    // endpoint returns "User not found for userId: null".
    try {
      const parts = token.split('.');
      if (parts.length === 3) {
        const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
        const userId: string | undefined = payload.user_id ?? payload.userId ?? payload.sub;
        if (userId) {
          headers['user-id'] = userId;
        }
      }
    } catch {
      // Non-fatal: proceed without the header
    }
  }

  return headers;
}

/**
 * Generic wrapper for fetch requests with consistent error handling
 * @param url - The URL to fetch
 * @param options - Fetch options (method, body, etc.)
 * @param context - Context for error logging (e.g., 'create account', 'update user')
 * @returns Promise with success/error structure
 */
export async function makeFetchRequest<T>(
  url: string,
  options: RequestInit,
  context: string
): Promise<{ success: boolean; data?: T; error?: string }> {
  try {
    const headers = {
      ...getApiHeaders(),
      ...options.headers,
    };
    const correlationId = (headers as Record<string, string>)['X-Correlation-ID'];
    
    console.log('Fetch Request:', {
      url,
      method: options.method || 'GET',
      context,
      correlationId
    });

    const response = await fetch(url, {
      ...options,
      headers,
    });

    if (!response.ok) {
      const errorText = await response.text();
      const correlationId = (headers as Record<string, string>)['X-Correlation-ID'];
      console.error(`${context} error:`, {
        status: response.status,
        statusText: response.statusText,
        correlationId,
        error: errorText
      });
      
      return {
        success: false,
        error: `Failed to ${context}: ${response.statusText}`
      };
    }

    // Try to parse as JSON, fallback to text
    let data: T;
    const contentType = response.headers.get('content-type');
    if (contentType?.includes('application/json')) {
      data = await response.json();
    } else {
      data = (await response.text()) as unknown as T;
    }

    console.log(`${context} success:`, {
      correlationId,
      hasData: !!data
    });

    return {
      success: true,
      data: data
    };
  } catch (err) {
    const correlationId = crypto.randomUUID();
    console.error(`Error ${context}:`, {
      correlationId,
      error: err
    });
    return {
      success: false,
      error: err instanceof Error ? err.message : `Failed to ${context}`
    };
  }
}

/**
 * Fetch wrapper with automatic token refresh
 * Automatically refreshes expired tokens before making requests
 * Retries requests with new token if 401 response is received
 * @param url - The URL to fetch
 * @param options - Fetch options
 * @returns Promise with Response object
 */
export async function fetchWithTokenRefresh(
  url: string,
  options: RequestInit = {}
): Promise<Response> {
  // Check if token needs refresh before making the request
  if (shouldRefreshToken()) {
    console.log('Token expired, refreshing before request...');
    const newToken = await handleTokenRefresh();
    if (!newToken) {
      throw new Error('Authentication required - token refresh failed');
    }
  }

  // Merge headers with authorization
  const headers = {
    ...getApiHeaders(),
    ...options.headers,
  };

  // Make the initial request
  let response = await fetch(url, {
    ...options,
    headers,
  });

  // If 401, try refreshing token once and retry
  if (response.status === 401) {
    console.log('Received 401, attempting token refresh...');
    const newToken = await handleTokenRefresh();
    
    if (newToken) {
      // Retry request with new token
      const retryHeaders = {
        ...getApiHeaders(),
        ...options.headers,
      };
      
      response = await fetch(url, {
        ...options,
        headers: retryHeaders,
      });
    } else {
      throw new Error('Authentication failed - please log in again');
    }
  }

  return response;
}

/**
 * Safely parse a JSON string, converting large numeric "id" values to strings.
 * JavaScript's JSON.parse silently corrupts integers beyond Number.MAX_SAFE_INTEGER
 * (~16 digits). Backend IDs can be 30+ digits, so they must be treated as strings.
 * This function pre-processes the raw text to quote any bare numeric id values
 * (16+ digits) before handing off to JSON.parse.
 * @param text - Raw JSON response text
 * @returns Parsed object with large numeric id values preserved as strings
 */
export function parseJsonSafe<T>(text: string): T {
  // Match `"id": <number with 16+ digits>` and wrap the number in quotes.
  // This covers both object fields and array elements.
  const safeText = text.replace(/"id"\s*:\s*(\d{16,})/g, '"id": "$1"');
  return JSON.parse(safeText) as T;
}

/**
 * Decode JWT token payload
 * @param token - JWT token string
 * @returns Decoded token payload or null if invalid
 */
export function decodeJwtToken(token: string): Record<string, unknown> | null {
  try {
    // NOSONAR - atob() required for JWT token decoding (standard practice)
    const payload = JSON.parse(atob(token.split('.')[1]));
    return payload;
  } catch (error) {
    console.error('Failed to decode JWT token:', error);
    return null;
  }
}

/**
 * Extract tenant ID from stored JWT token
 * @returns Tenant ID from token or null if not available
 */
export function getTenantIdFromToken(): string | null {
  try {
    const token = sessionStorage.getItem('uidam_admin_token');
    if (!token) return null;
    
    const payload = decodeJwtToken(token);
    return (payload?.tenantId as string) || (payload?.tenant_id as string) || null;
  } catch (error) {
    console.error('Failed to extract tenant ID from token:', error);
    return null;
  }
}
