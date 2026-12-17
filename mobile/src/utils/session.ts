import { router } from 'expo-router';
import { unsentCount } from '../offline/outbox';
import { useAuth } from '../store/auth';
import { unregisterPush } from './push';
import { confirmAction } from './confirm';

/** Sign out locally after warning if offline work is still queued. */
export async function signOutCurrentUser() {
  const unsent = unsentCount();
  const message = unsent
    ? `${unsent} thing${unsent === 1 ? '' : 's'} you did offline ha${unsent === 1 ? 's' : 've'} not reached the office yet. They stay on this phone and are sent when you sign in again. Sign out anyway?`
    : 'Are you sure you want to sign out?';
  if (!(await confirmAction('Sign out', message, 'Sign out'))) return;

  await unregisterPush();
  await useAuth.getState().logout();
  router.replace('/login');
}
