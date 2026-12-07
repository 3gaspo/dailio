import { initializeApp } from 'firebase/app';
import { clearAccountOnboarding, startAccountOnboarding } from '@3gaspo/app-ui/accountOnboarding';
import { getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail, signOut, onAuthStateChanged } from 'firebase/auth';
import { AuthProvider, User } from '../types';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export class FirebaseAuthProvider implements AuthProvider {
  private auth;

  constructor() {
    const app = initializeApp(firebaseConfig);
    this.auth = getAuth(app);
  }

  getUser() {
    const u = this.auth.currentUser;
    return u ? { uid: u.uid, email: u.email } : null;
  }

  async signIn(email: string, pass: string) {
    await signInWithEmailAndPassword(this.auth, email, pass);
  }

  async signUp(email: string, pass: string) {
    const { user } = await createUserWithEmailAndPassword(this.auth, email, pass);
    startAccountOnboarding(user.uid);
  }

  resetPassword = (email: string) => sendPasswordResetEmail(this.auth, email);

  async signOut() {
    await signOut(this.auth);
    clearAccountOnboarding();
  }

  onAuthStateChanged(callback: (user: User | null) => void, onError?: (error: unknown) => void) {
    return onAuthStateChanged(this.auth, (u) => {
      callback(u ? { uid: u.uid, email: u.email } : null);
    }, onError);
  }
}
