import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  completeInitialSetup,
  getStoredSystemSettings,
  getSystemSettings,
  isSetupComplete,
} from '@/lib/db';
import {
  AuthConfigError,
  assertSessionSecretConfigured,
  createSessionToken,
  getSessionCookieName,
  hashPassword,
} from '@/lib/auth';

// Once setup has completed this endpoint behaves as if it does not exist.
const LOCKED = () => NextResponse.json({ error: 'Not found' }, { status: 404 });

/** Constant-time comparison for the optional SETUP_TOKEN gate. */
function tokenMatches(provided: unknown, expected: string): boolean {
  if (typeof provided !== 'string') return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function formatError(err: unknown): Record<string, unknown> {
  if (err instanceof Error) {
    const pgErr = err as Error & {
      code?: string;
      detail?: string;
      hint?: string;
      constraint?: string;
    };
    return {
      name: pgErr.name,
      message: pgErr.message,
      ...(pgErr.code ? { code: pgErr.code } : {}),
      ...(pgErr.detail ? { detail: pgErr.detail } : {}),
      ...(pgErr.hint ? { hint: pgErr.hint } : {}),
      ...(pgErr.constraint ? { constraint: pgErr.constraint } : {}),
      stack: pgErr.stack,
    };
  }
  return { message: String(err) };
}

export async function GET() {
  const reqId = crypto.randomBytes(4).toString('hex');
  try {
    console.info(`[api/setup][GET][${reqId}] Checking setup status`);
    if (await isSetupComplete()) {
      console.info(`[api/setup][GET][${reqId}] Setup already complete -> returning 404`);
      return LOCKED();
    }

    const settings = await getSystemSettings();
    console.info(`[api/setup][GET][${reqId}] Setup required:`, {
      authMode: settings.authMode,
      dbBackend: settings.dbBackend,
      keycloakSource: settings.keycloakSource,
    });
    return NextResponse.json({
      needsSetup: true,
      authMode: settings.authMode,
      dbBackend: settings.dbBackend,
      brandingConfig: settings.brandingConfig,
    });
  } catch (err) {
    console.error(`[api/setup][GET][${reqId}] Failed to inspect setup status:`, formatError(err));
    return NextResponse.json({ error: 'Failed to check setup status' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const reqId = crypto.randomBytes(4).toString('hex');
  const startedAt = Date.now();
  let step = 'init';

  try {
    console.info(`[api/setup][POST][${reqId}] Setup submission received`, {
      nodeEnv: process.env.NODE_ENV,
      hasAuthSecret: Boolean(process.env.AUTH_SECRET?.trim()),
      hasSetupTokenEnv: Boolean(process.env.SETUP_TOKEN),
      keycloakEnabledEnv: process.env.KEYCLOAK_ENABLED ?? '(unset)',
      contentType: req.headers.get('content-type') ?? '(none)',
    });

    step = 'check_is_setup_complete';
    if (await isSetupComplete()) {
      console.warn(`[api/setup][POST][${reqId}] Setup already locked -> returning 404`);
      return LOCKED();
    }

    step = 'parse_request_body';
    const body = await req.json();
    const { name, email, password, enableKeycloak, keycloakConfig, setupToken } = body ?? {};
    console.info(`[api/setup][POST][${reqId}] Payload parsed`, {
      hasName: typeof name === 'string' && Boolean(name.trim()),
      email: typeof email === 'string' ? email.trim().toLowerCase() : '(invalid)',
      passwordLength: typeof password === 'string' ? password.length : 0,
      enableKeycloak: Boolean(enableKeycloak),
      hasKeycloakIssuer: Boolean(keycloakConfig?.issuerUrl),
      hasKeycloakClientId: Boolean(keycloakConfig?.clientId),
      setupTokenProvided: typeof setupToken === 'string' && setupToken.length > 0,
    });

    // Optional: when SETUP_TOKEN is configured, first-run setup requires it.
    // Stops the first visitor of a fresh deployment from claiming the instance.
    step = 'verify_setup_token';
    const requiredToken = process.env.SETUP_TOKEN;
    if (requiredToken && !tokenMatches(setupToken, requiredToken)) {
      console.warn(`[api/setup][POST][${reqId}] Setup token mismatch -> returning 403`);
      return NextResponse.json({ error: 'A valid setup token is required.' }, { status: 403 });
    }

    step = 'validate_input';
    if (
      typeof name !== 'string' ||
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      !name.trim() ||
      !email.trim() ||
      password.length < 6
    ) {
      console.warn(`[api/setup][POST][${reqId}] Validation failed -> returning 400`, {
        validName: typeof name === 'string' && Boolean(name.trim()),
        validEmail: typeof email === 'string' && Boolean(email.trim()),
        validPassword: typeof password === 'string' && password.length >= 6,
      });
      return NextResponse.json(
        { error: 'Name, email, and a password of at least 6 characters are required.' },
        { status: 400 }
      );
    }

    // Fail before writing to the database if AUTH_SECRET is missing or still the default in production.
    step = 'verify_auth_secret';
    assertSessionSecretConfigured();
    console.info(`[api/setup][POST][${reqId}] AUTH_SECRET check passed`);

    step = 'load_stored_settings';
    const currentSettings = await getStoredSystemSettings();
    const useKeycloak = Boolean(enableKeycloak && keycloakConfig?.issuerUrl && keycloakConfig?.clientId);
    const authMode = useKeycloak ? 'keycloak' : 'local';
    const mergedKeycloakConfig = useKeycloak
      ? { ...currentSettings.keycloakConfig, ...keycloakConfig }
      : currentSettings.keycloakConfig;
    console.info(`[api/setup][POST][${reqId}] Loaded stored settings`, {
      dbBackend: currentSettings.dbBackend,
      storedAuthMode: currentSettings.authMode,
      resolvedAuthMode: authMode,
      useKeycloak,
    });

    step = 'hash_password';
    const hashStart = Date.now();
    const passwordHash = await hashPassword(password);
    console.info(`[api/setup][POST][${reqId}] Password hashed`, {
      durationMs: Date.now() - hashStart,
    });

    step = 'complete_initial_setup';
    const adminUser = await completeInitialSetup({
      name,
      email,
      passwordHash,
      authMode,
      keycloakConfig: mergedKeycloakConfig,
    });
    // Null means another request completed setup first.
    if (!adminUser) {
      console.warn(`[api/setup][POST][${reqId}] Setup lost race (already completed) -> returning 404`);
      return LOCKED();
    }
    console.info(`[api/setup][POST][${reqId}] Admin account persisted`, {
      userId: adminUser.id,
      email: adminUser.email,
      role: adminUser.role,
    });

    step = 'create_session_token';
    const token = await createSessionToken({
      user: adminUser,
      authMode,
    });
    console.info(`[api/setup][POST][${reqId}] Session token signed`);

    step = 'build_response';
    const res = NextResponse.json({ user: adminUser });
    res.cookies.set(getSessionCookieName(), token, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    });
    console.info(`[api/setup][POST][${reqId}] Setup completed successfully`, {
      userId: adminUser.id,
      authMode,
      totalDurationMs: Date.now() - startedAt,
    });
    return res;
  } catch (err) {
    console.error(`[api/setup][POST][${reqId}] Setup failed at step "${step}":`, {
      step,
      elapsedMs: Date.now() - startedAt,
      error: formatError(err),
    });
    if (err instanceof AuthConfigError) {
      return NextResponse.json({ error: err.message }, { status: 500 });
    }
    return NextResponse.json({ error: 'Failed to complete setup' }, { status: 500 });
  }
}
