import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyEnvKeycloakSettings,
  getEnvKeycloakInternalUrl,
  getEnvKeycloakOverride,
} from './keycloakEnv';
import { DEFAULT_BRANDING_CONFIG } from './branding';
import { SystemSettings } from '@/types/planner';

const baseStoredSettings: SystemSettings = {
  authMode: 'local',
  keycloakConfig: {
    issuerUrl: '',
    realm: 'gcpl',
    clientId: 'gcpl-web',
    clientSecret: '',
    publicOrigin: 'http://localhost:3000',
  },
  brandingConfig: { ...DEFAULT_BRANDING_CONFIG },
};

describe('Environment-based Keycloak Configuration', () => {
  it('leaves stored local settings untouched when env vars are unset', () => {
    const result = applyEnvKeycloakSettings(baseStoredSettings, {});
    assert.equal(result.authMode, 'local');
    assert.equal(result.keycloakSource, 'database');
    assert.deepEqual(result.keycloakConfig, baseStoredSettings.keycloakConfig);
  });

  it('preserves in-app database Keycloak settings when KEYCLOAK_ENABLED=false', () => {
    const dbKeycloak: SystemSettings = {
      ...baseStoredSettings,
      authMode: 'keycloak',
      keycloakConfig: {
        issuerUrl: 'https://inapp.example.com/realms/club',
        realm: 'club',
        clientId: 'inapp-client',
        clientSecret: 'inapp-secret',
        publicOrigin: 'https://planner.example.com',
      },
    };

    const result = applyEnvKeycloakSettings(dbKeycloak, {
      KEYCLOAK_ENABLED: 'false',
      KEYCLOAK_ISSUER_URL: 'http://localhost:8080/realms/gcpl',
      KEYCLOAK_REALM: 'gcpl',
      KEYCLOAK_CLIENT_ID: 'gcpl-web',
      KEYCLOAK_CLIENT_SECRET: 'gcpl-keycloak-secret',
      KEYCLOAK_PUBLIC_ORIGIN: 'http://localhost:3000',
    });

    assert.equal(result.authMode, 'keycloak');
    assert.equal(result.keycloakSource, 'database');
    assert.deepEqual(result.keycloakConfig, dbKeycloak.keycloakConfig);
    assert.equal(
      getEnvKeycloakInternalUrl({
        KEYCLOAK_ENABLED: 'false',
        KEYCLOAK_INTERNAL_URL: 'http://keycloak:8080/realms/gcpl',
      }),
      null
    );
  });

  it('activates env Keycloak when KEYCLOAK_ENABLED=true with full credentials', () => {
    const result = applyEnvKeycloakSettings(baseStoredSettings, {
      KEYCLOAK_ENABLED: 'true',
      KEYCLOAK_ISSUER_URL: 'https://sso.club.fi/realms/goalies',
      KEYCLOAK_REALM: 'goalies',
      KEYCLOAK_CLIENT_ID: 'gcpl-prod',
      KEYCLOAK_CLIENT_SECRET: 'prod-secret',
      KEYCLOAK_PUBLIC_ORIGIN: 'https://gcpl.club.fi',
    });

    assert.equal(result.authMode, 'keycloak');
    assert.equal(result.keycloakSource, 'env');
    assert.deepEqual(result.keycloakConfig, {
      issuerUrl: 'https://sso.club.fi/realms/goalies',
      realm: 'goalies',
      clientId: 'gcpl-prod',
      clientSecret: 'prod-secret',
      publicOrigin: 'https://gcpl.club.fi',
    });
    // Does not mutate input
    assert.equal(baseStoredSettings.authMode, 'local');
  });

  it('activates env Keycloak automatically when KEYCLOAK_ISSUER_URL and KEYCLOAK_CLIENT_ID are set without KEYCLOAK_ENABLED', () => {
    const result = applyEnvKeycloakSettings(baseStoredSettings, {
      KEYCLOAK_ISSUER_URL: 'http://localhost:8080/realms/gcpl',
      KEYCLOAK_CLIENT_ID: 'gcpl-web',
      KEYCLOAK_CLIENT_SECRET: 'gcpl-keycloak-secret',
      NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
    });

    assert.equal(result.authMode, 'keycloak');
    assert.equal(result.keycloakSource, 'env');
    assert.equal(result.keycloakConfig.issuerUrl, 'http://localhost:8080/realms/gcpl');
    assert.equal(result.keycloakConfig.realm, 'gcpl');
    assert.equal(result.keycloakConfig.clientId, 'gcpl-web');
    assert.equal(result.keycloakConfig.clientSecret, 'gcpl-keycloak-secret');
    assert.equal(result.keycloakConfig.publicOrigin, 'http://localhost:3000');
  });

  it('does not leak stale database clientSecret into a public client configured via env', () => {
    const dbKeycloak: SystemSettings = {
      ...baseStoredSettings,
      authMode: 'keycloak',
      keycloakConfig: {
        issuerUrl: 'https://old.example.com/realms/old',
        realm: 'old',
        clientId: 'old-client',
        clientSecret: 'old-db-secret',
        publicOrigin: 'https://old-app.example.com',
      },
    };

    const result = applyEnvKeycloakSettings(dbKeycloak, {
      KEYCLOAK_ENABLED: 'true',
      KEYCLOAK_ISSUER_URL: 'https://new.example.com/realms/new',
      KEYCLOAK_REALM: 'new',
      KEYCLOAK_CLIENT_ID: 'public-client',
      KEYCLOAK_CLIENT_SECRET: '',
    });

    assert.equal(result.keycloakSource, 'env');
    assert.equal(result.keycloakConfig.clientSecret, '');
    assert.equal(result.keycloakConfig.publicOrigin, 'https://old-app.example.com');
  });

  it('resolves optional KEYCLOAK_INTERNAL_URL when env Keycloak is not disabled', () => {
    assert.equal(
      getEnvKeycloakInternalUrl({
        KEYCLOAK_ENABLED: 'true',
        KEYCLOAK_INTERNAL_URL: 'http://keycloak:8080/realms/gcpl',
      }),
      'http://keycloak:8080/realms/gcpl'
    );
    assert.equal(getEnvKeycloakInternalUrl({}), null);
    assert.equal(
      getEnvKeycloakOverride({ KEYCLOAK_ISSUER_URL: 'http://localhost:8080' }),
      null
    );
  });
});
