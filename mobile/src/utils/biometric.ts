import { Platform } from 'react-native';
import { browserSupportsWebAuthn, platformAuthenticatorIsAvailable, startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { api, ApiError } from '../api/client';
import { useAuth } from '../store/auth';
import { endExcuse, excuseLeaving } from '../store/lock';
import type { User } from '../api/types';

/**
 * Fingerprint lock with the phone's own sensor (WebAuthn). The server checks every unlock; this device
 * remembers only that the lock is on and which key it registered.
 */
const KEY = (userId: string) => `optimas.lock.${userId}`;

const storage = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

/** Does this phone/browser have a fingerprint, face or screen-lock sensor the app can use? */
export async function biometricAvailable(): Promise<boolean> {
  if (Platform.OS !== 'web' || !browserSupportsWebAuthn()) return false;
  try {
    return await platformAuthenticatorIsAvailable();
  } catch {
    return false;
  }
}

/** The key this device registered for the person, when the lock is on here. */
export const lockKeyOnThisDevice = (userId: string): string | null => storage()?.getItem(KEY(userId)) ?? null;

type RegOptions = Parameters<typeof startRegistration>[0]['optionsJSON'];
type AuthOptions = Parameters<typeof startAuthentication>[0]['optionsJSON'];

/**
 * Options are fetched before the tap, so the phone's fingerprint prompt opens straight from the tap
 * (iPhones refuse it when a network wait comes in between). They are used once and kept 4 minutes.
 */
const FRESH_MS = 4 * 60_000;
const PREPARE_WAIT_MS = 2_000;
let ready: { kind: 'register' | 'unlock'; at: number; options: RegOptions | AuthOptions } | null = null;

let fetching: Promise<void> | null = null;

export type BiometricStep = 'preparing' | 'prompt' | 'checking';
type BiometricProgress = (step: BiometricStep) => void;

const offline = () => Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.onLine === false;

async function waitFor<T>(promise: Promise<T>, ms: number): Promise<{ ready: true; value: T } | { ready: false }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<{ ready: false }>((resolve) => {
    timer = setTimeout(() => resolve({ ready: false }), ms);
  });
  const result = await Promise.race([promise.then((value) => ({ ready: true as const, value })), timeout]);
  if (timer) clearTimeout(timer);
  return result;
}

export function prepareBiometric(kind: 'register' | 'unlock') {
  // A remembered passkey can unlock the saved session offline. Don't leave the lock screen waiting for
  // a challenge request that cannot complete while the phone has no connection.
  if (kind === 'unlock' && offline()) return Promise.resolve();
  // The server keeps one challenge per person, so only one fetch at a time and only the latest counts
  if (fetching || (ready && ready.kind === kind && Date.now() - ready.at < FRESH_MS)) return fetching ?? Promise.resolve();
  fetching = api<RegOptions | AuthOptions>(kind === 'register' ? '/auth/passkeys/register-options' : '/auth/passkeys/unlock-options', { body: {} })
    .then((options) => {
      ready = { kind, at: Date.now(), options };
    })
    .catch(() => {
      ready = null; // fetched again on the tap, which shows the reason
    })
    .finally(() => {
      fetching = null;
    });
  return fetching;
}

async function take(kind: 'register' | 'unlock'): Promise<RegOptions | AuthOptions | null> {
  if (kind === 'unlock' && offline()) {
    ready = null;
    return null;
  }
  if (fetching) {
    if (kind === 'unlock') {
      const prepared = await waitFor(fetching, PREPARE_WAIT_MS);
      if (!prepared.ready) return null;
    } else {
      await fetching;
    }
  }
  const r = ready;
  ready = null;
  if (r && r.kind === kind && Date.now() - r.at < FRESH_MS) return r.options;
  const request = api<RegOptions | AuthOptions>(kind === 'register' ? '/auth/passkeys/register-options' : '/auth/passkeys/unlock-options', { body: {} });
  if (kind === 'unlock') {
    const prepared = await waitFor(request, PREPARE_WAIT_MS);
    return prepared.ready ? prepared.value : null;
  }
  return request;
}

/** Registers this phone's sensor and turns the lock on for this device. */
export async function enableBiometricLock(userId: string) {
  const optionsJSON = (await take('register')) as RegOptions | null;
  if (!optionsJSON) throw new Error('Could not prepare fingerprint registration. Try again while connected.');
  excuseLeaving(60_000); // the phone's fingerprint prompt may count as leaving the app
  const response = await startRegistration({ optionsJSON }).finally(endExcuse);
  const device = typeof navigator !== 'undefined' ? navigator.userAgent.replace(/\s*\(.*?\)\s*/g, ' ').slice(0, 70) : undefined;
  const { id } = await api<{ id: string }>('/auth/passkeys/register', { body: { response: response as unknown as Record<string, unknown>, deviceName: device } });
  storage()?.setItem(KEY(userId), id);
  storage()?.setItem(CRED(userId), response.id);
  const u = useAuth.getState().user;
  if (u?.id === userId) rememberFingerprintAccount(u);
}

/**
 * The account whose fingerprint is set up on this phone. Kept after the sign-in expires or after
 * signing out, so the person comes back in with the fingerprint (or phone screen lock), never a password.
 */
const ACCOUNT = 'optimas.fp.account';
type FingerprintAccount = { userId: string; staffNo: string; name: string };
export function rememberFingerprintAccount(u: { id: string; staffNo: string; name: string }) {
  try {
    storage()?.setItem(ACCOUNT, JSON.stringify({ userId: u.id, staffNo: u.staffNo, name: u.name } satisfies FingerprintAccount));
  } catch {
    /* storage blocked: the password still works */
  }
}
/** The remembered account, if its fingerprint key is still on this phone. */
export function fingerprintAccount(): FingerprintAccount | null {
  try {
    const a = JSON.parse(storage()?.getItem(ACCOUNT) ?? 'null') as FingerprintAccount | null;
    return a && lockKeyOnThisDevice(a.userId) ? a : null;
  } catch {
    return null;
  }
}

/** Turns the lock off on this device and forgets its key on the server. */
export async function disableBiometricLock(userId: string) {
  const id = lockKeyOnThisDevice(userId);
  storage()?.removeItem(KEY(userId));
  if (fingerprintAccount()?.userId === userId || !fingerprintAccount()) storage()?.removeItem(ACCOUNT);
  if (id) await api(`/auth/passkeys/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => undefined);
}

/** The fingerprint key's id on this phone, so it can be asked for with no signal. */
const CRED = (userId: string) => `optimas.lock.cred.${userId}`;

/**
 * Asks for the fingerprint and has the server check it. Resolves true when unlocked. With no signal the
 * phone's own sensor decides, as WhatsApp's fingerprint lock does (the server is not needed to open the
 * app; nothing reaches the office until there is a signal, and then with the sign-in it already has).
 */
export async function unlockWithBiometric(onProgress?: BiometricProgress): Promise<boolean> {
  const userId = useAuth.getState().user?.id;
  onProgress?.('preparing');
  let optionsJSON: AuthOptions | null;
  try {
    optionsJSON = (await take('unlock')) as AuthOptions | null;
  } catch (e) {
    if (!(e instanceof ApiError && e.code === 'NETWORK')) throw e;
    optionsJSON = null;
  }
  if (!optionsJSON) return unlockOffline(userId, onProgress);
  onProgress?.('prompt');
  excuseLeaving(60_000);
  const response = await startAuthentication({ optionsJSON }).finally(endExcuse);
  onProgress?.('checking');
  try {
    await api('/auth/passkeys/unlock', { body: { response: response as unknown as Record<string, unknown> } });
  } catch (e) {
    // The signal went while checking: the phone already accepted the finger
    if (!(e instanceof ApiError && e.code === 'NETWORK')) throw e;
  }
  if (userId) storage()?.setItem(CRED(userId), response.id);
  return true;
}

async function unlockOffline(userId?: string, onProgress?: BiometricProgress): Promise<boolean> {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const challenge = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const id = userId ? storage()?.getItem(CRED(userId)) : null;
  onProgress?.('prompt');
  excuseLeaving(60_000);
  await startAuthentication({
    optionsJSON: {
      challenge,
      rpId: location.hostname,
      userVerification: 'required',
      timeout: 60_000,
      allowCredentials: id ? [{ id, type: 'public-key', transports: ['internal', 'hybrid'] }] : [],
    } as AuthOptions,
  }).finally(endExcuse);
  return true;
}

/** Sign in with fingerprint alone: enter the staff/account number, tap the sensor, get a session. */
export async function loginWithBiometric(identifier: string, onProgress?: BiometricProgress): Promise<User> {
  onProgress?.('preparing');
  const optionsJSON = await api<AuthOptions>('/auth/passkeys/login-options', { body: { identifier } });
  onProgress?.('prompt');
  excuseLeaving(60_000);
  const response = await startAuthentication({ optionsJSON: optionsJSON as unknown as AuthOptions }).finally(endExcuse);
  onProgress?.('checking');
  const { token, user } = await api<{ token: string; user: User }>('/auth/passkeys/login', {
    body: { identifier, response: response as unknown as Record<string, unknown> },
  });
  await useAuth.getState().setSession(token, user);
  return user;
}

/** A plain-words reason for a failed fingerprint step (the phone's own errors are cryptic). */
export function biometricProblem(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  const name = (e as { name?: string })?.name;
  switch (name) {
    case 'NotAllowedError':
    case 'AbortError':
      return 'The fingerprint prompt was closed or timed out. Make sure this phone has a screen lock and a fingerprint set up in its Settings, then try again.';
    case 'SecurityError':
      return 'Fingerprint lock works only on the secure https:// address of the app.';
    case 'NotSupportedError':
    case 'ConstraintError':
      return 'This browser cannot use the fingerprint sensor. Open the app in Chrome (Android) or Safari (iPhone).';
    case 'InvalidStateError':
      return 'This phone already has a fingerprint key for your account. Try again.';
    default:
      return (e as { message?: string })?.message || 'Try again.';
  }
}
