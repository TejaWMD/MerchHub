// src/utils/ssoAuth.js
// Single Sign-On (SSO) session handler for WMD MerchHub.
// Enforces West Malayan Hub Portal-only access and redirects unauthorized or
// standalone visitors straight to MainApp's Restricted Access page.

export const SSO_SESSION_STORAGE_KEY = 'wmd_merchhub_sso_session';
export const SUPERADMIN_EMAIL = 'wmgteja@gmail.com';
const TOKEN_MAX_AGE_MS = 10 * 60 * 1000; // 10 minutes

export const DEFAULT_MAIN_PORTAL_URL =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
    ? 'http://localhost:5173/'
    : 'https://tejawmd.github.io/MainApp/';

/**
 * Returns true only when this page is embedded inside an iframe (West Malayan Hub shell).
 * Direct/standalone visits to https://tejawmd.github.io/MerchHub/ return false.
 */
export function isEmbeddedInPortal() {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

/**
 * Checks if the SSO payload belongs to Superadmin (Teja).
 */
export function isSuperadminSession(payload) {
  if (!payload || typeof payload !== 'object') return false;
  const email = String(payload.email || '').trim().toLowerCase();
  const role = String(payload.role || '').trim().toLowerCase();
  const roleLabel = String(payload.role_label || '').trim().toLowerCase();
  return (
    email === SUPERADMIN_EMAIL &&
    (payload.is_superadmin === true ||
      role === 'superadmin' ||
      role === 'admin' ||
      roleLabel === 'superadmin')
  );
}

/**
 * Verifies that the SSO payload is authorized to enter MerchHub.
 * Allows Superadmin plus any valid MainApp user granted MerchHub access (SMs, Analysts, Managers, Admins).
 */
export function isAuthorizedMerchHubSession(payload) {
  if (!payload || typeof payload !== 'object') return false;
  const email = String(payload.email || '').trim().toLowerCase();
  if (!email) return false;
  if (isSuperadminSession(payload)) return true;

  const apps = Array.isArray(payload.accessible_apps)
    ? payload.accessible_apps.map((a) => String(a || '').toLowerCase())
    : [];
  const role = String(payload.role || '').trim().toLowerCase();
  const roleLabel = String(payload.role_label || '').trim().toLowerCase();

  return (
    apps.includes('merchhub') ||
    role === 'sm' ||
    role === 'merchandiser' ||
    roleLabel === 'sm' ||
    roleLabel.includes('merchandiser')
  );
}

/**
 * Resolves effective MerchHub role & page permissions from SSO payload + merchhub_users table.
 * Rule: Sales Merchandisers (SM) ONLY see the SOH Entry page. Analysis is reserved for Superadmin
 * and explicitly authorized analyst/admin users.
 */
export function resolveMerchPermissions(ssoSession, merchUserRow) {
  const email = String(ssoSession?.email || '').trim().toLowerCase();
  if (isSuperadminSession(ssoSession) || merchUserRow?.merch_role === 'superadmin') {
    return {
      merchRole: 'superadmin',
      roleDisplay: 'Superadmin',
      canViewAnalysis: true,
      canManageAssignments: true,
      isSmRestricted: false,
    };
  }

  if (merchUserRow && merchUserRow.is_active) {
    if (merchUserRow.merch_role === 'analyst' || merchUserRow.can_view_analysis === true) {
      return {
        merchRole: 'analyst',
        roleDisplay: 'Analyst',
        canViewAnalysis: true,
        canManageAssignments: false,
        isSmRestricted: false,
      };
    }
    return {
      merchRole: 'sm',
      roleDisplay: 'Sales Merchandiser',
      canViewAnalysis: false,
      canManageAssignments: false,
      isSmRestricted: true,
    };
  }

  // Default for any non-superadmin user entering MerchHub: SM (SOH Entry only)
  return {
    merchRole: 'sm',
    roleDisplay: ssoSession?.role_label || 'Sales Merchandiser',
    canViewAnalysis: false,
    canManageAssignments: false,
    isSmRestricted: true,
  };
}

/**
 * Clears any stored SSO session for MerchHub.
 */
export function clearSSOSession() {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(SSO_SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Retrieves and validates the SSO session passed from MainApp.
 * Returns null for any standalone visit, missing/expired token, or unauthorized user.
 */
export function getSSOSession() {
  if (typeof window === 'undefined') return null;

  // Never allow standalone access outside the MainApp Portal iframe
  if (!isEmbeddedInPortal()) {
    clearSSOSession();
    return null;
  }

  try {
    // 1. Check URL query string for sso_token (?sso_token=...)
    const urlParams = new URLSearchParams(window.location.search);
    let token = urlParams.get('sso_token');

    // 2. Also check URL hash fragment (#sso_token=...)
    if (!token && window.location.hash.includes('sso_token=')) {
      const match = window.location.hash.match(/sso_token=([^&]+)/);
      if (match) token = match[1];
    }

    if (token) {
      try {
        const decoded = decodeURIComponent(token);
        const jsonStr = decodeURIComponent(atob(decoded));
        const payload = JSON.parse(jsonStr);

        const issuedAt = Number(payload?.issued_at || 0);
        const isFresh =
          !issuedAt || Math.abs(Date.now() - issuedAt) <= TOKEN_MAX_AGE_MS;

        if (!isAuthorizedMerchHubSession(payload) || !isFresh) {
          clearSSOSession();
          return null;
        }

        sessionStorage.setItem(SSO_SESSION_STORAGE_KEY, JSON.stringify(payload));

        // Strip sso_token and cache-buster _v from URL bar
        const cleanParams = new URLSearchParams(window.location.search);
        cleanParams.delete('sso_token');
        cleanParams.delete('_v');
        const cleanQuery = cleanParams.toString();
        const cleanUrl =
          window.location.origin +
          window.location.pathname +
          (cleanQuery ? `?${cleanQuery}` : '');
        window.history.replaceState({}, document.title, cleanUrl);

        return payload;
      } catch (err) {
        console.warn('Failed to parse incoming SSO token:', err);
        clearSSOSession();
        return null;
      }
    }

    // 3. Check active sessionStorage (within the same iframe tab)
    const saved = sessionStorage.getItem(SSO_SESSION_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (isAuthorizedMerchHubSession(parsed)) {
        return parsed;
      }
      clearSSOSession();
    }
  } catch (err) {
    console.error('Error in getSSOSession:', err);
    clearSSOSession();
  }

  return null;
}

/**
 * Returns to MainApp Hub, optionally navigating to the Restricted Access screen.
 */
export function returnToMainApp(portalUrl, restricted = false) {
  if (typeof window === 'undefined') return;
  clearSSOSession();

  const baseUrl =
    typeof portalUrl === 'string' && /^https?:\/\//i.test(portalUrl.trim())
      ? portalUrl.trim()
      : DEFAULT_MAIN_PORTAL_URL;
  const separator = baseUrl.includes('?') ? '&' : '?';
  const targetUrl = restricted ? `${baseUrl}${separator}restricted=true` : baseUrl;

  if (isEmbeddedInPortal()) {
    try {
      window.parent.postMessage({ type: 'WMD_RETURN_TO_HUB', restricted }, '*');
    } catch {
      // Ignore postMessage errors
    }
    window.setTimeout(() => {
      try {
        window.location.replace(targetUrl);
      } catch {
        // Ignore navigation errors
      }
    }, 150);
    return;
  }

  window.location.replace(targetUrl);
}
