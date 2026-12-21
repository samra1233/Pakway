import { signInWithEmailAndPassword } from 'firebase/auth';
import { auth } from '../src/firebase';

// Browser tests use isolated emulator accounts. This module cannot sign in to production.
export async function signInFixture(email: string, password: string) {
  if (!import.meta.env.DEV || import.meta.env.VITE_PAKWAY_E2E_EMULATORS !== 'true') {
    throw new Error('Fixture sign-in requires the Firebase emulators.');
  }
  await signInWithEmailAndPassword(auth, email, password);
}
