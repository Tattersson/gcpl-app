import { KeycloakConfig, SystemSettings } from '@/types/planner';

export interface EnvKeycloakOverride {
  authMode: 'keycloak';
  keycloakConfig: KeycloakConfig;
}

function parseBooleanEnv(value: string | undefined): boolean | null {
  if (value === undefined) return null;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return null;
  if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
  if (['false', '0', 'no', 'off'].includes(normalized)) return false;
  return null;
}

/**
 * Reads Keycloak OIDC authentication settings from environment variables.
 *
 * Precedence rules:
 * - If KEYCLOAK_ENABLED is explicitly false/0/no/off, env Keycloak is disabled
 *   and in-app (database) Keycloak settings are used unchanged.
 * - If KEYCLOAK_ENABLED is explicitly true/1/yes/on, env Keycloak is enabled.
 * - If KEYCLOAK_ENABLED is unset/blank, env Keycloak is enabled automatically
 *   when both KEYCLOAK_ISSUER_URL and KEYCLOAK_CLIENT_ID are set.
 * - Otherwise returns null so the in-app Keycloak setup governs authentication.
 */
export function getEnvKeycloakOverride(
  env: Record<string, string | undefined> = process.env,
  fallbackConfig?: Partial<KeycloakConfig>
): EnvKeycloakOverride | null {
  const enabledFlag = parseBooleanEnv(env.KEYCLOAK_ENABLED);
  if (enabledFlag === false) {
    return null;
  }

  const issuerUrl = (env.KEYCLOAK_ISSUER_URL || '').trim();
  const realm = (env.KEYCLOAK_REALM || '').trim();
  const clientId = (env.KEYCLOAK_CLIENT_ID || '').trim();
  const clientSecret = (env.KEYCLOAK_CLIENT_SECRET || '').trim();
  const publicOrigin = (env.KEYCLOAK_PUBLIC_ORIGIN || '').trim();
  const appUrl = (env.NEXT_PUBLIC_APP_URL || '').trim();

  const hasCompleteEnvConfig = Boolean(issuerUrl && clientId);
  if (enabledFlag !== true && !hasCompleteEnvConfig) {
    return null;
  }

  if (hasCompleteEnvConfig) {
    return {
      authMode: 'keycloak',
      keycloakConfig: {
        issuerUrl,
        realm: realm || 'gcpl',
        clientId,
        clientSecret,
        publicOrigin:
          publicOrigin ||
          appUrl ||
          fallbackConfig?.publicOrigin ||
          'http://localhost:3000',
      },
    };
  }

  return {
    authMode: 'keycloak',
    keycloakConfig: {
      issuerUrl: issuerUrl || fallbackConfig?.issuerUrl || '',
      realm: realm || fallbackConfig?.realm || 'gcpl',
      clientId: clientId || fallbackConfig?.clientId || '',
      clientSecret: clientSecret || fallbackConfig?.clientSecret || '',
      publicOrigin:
        publicOrigin ||
        appUrl ||
        fallbackConfig?.publicOrigin ||
        'http://localhost:3000',
    },
  };
}

/**
 * Optional internal server-to-server Keycloak URL (e.g. http://keycloak:8080/realms/gcpl
 * inside Docker networks) when env-based Keycloak is active.
 */
export function getEnvKeycloakInternalUrl(
  env: Record<string, string | undefined> = process.env
): string | null {
  const enabledFlag = parseBooleanEnv(env.KEYCLOAK_ENABLED);
  if (enabledFlag === false) {
    return null;
  }
  const internalUrl = (env.KEYCLOAK_INTERNAL_URL || '').trim();
  return internalUrl || null;
}

/**
 * Applies environment-based Keycloak settings on top of stored system settings
 * without mutating the stored object.
 */
export function applyEnvKeycloakSettings<T extends SystemSettings>(
  stored: T,
  env: Record<string, string | undefined> = process.env
): T & { keycloakSource: 'env' | 'database' } {
  const envOverride = getEnvKeycloakOverride(env, stored.keycloakConfig);
  if (!envOverride) {
    return {
      ...stored,
      keycloakSource: 'database',
    };
  }

  return {
    ...stored,
    authMode: envOverride.authMode,
    keycloakConfig: envOverride.keycloakConfig,
    keycloakSource: 'env',
  };
}
