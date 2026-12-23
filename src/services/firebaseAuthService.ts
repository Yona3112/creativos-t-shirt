import {
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  type User as FirebaseUser
} from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { getFirebaseAuth, getFirebaseDb } from './firebaseClient';
import { User, UserRole } from '../types';

const LS_ACTIVE_USER = 'active_user';
const LS_LEGACY_USER = 'creativos_gift_currentUser';

export interface PosStaffUser extends User {
  firebaseUid?: string;
}

function normalizeRole(raw: unknown): UserRole {
  const s = String(raw || '').trim().toLowerCase();
  return s === 'admin' || s === 'administrador' ? UserRole.ADMIN : UserRole.VENDEDOR;
}

export class FirebaseAuthService {
  static getCachedSession(): PosStaffUser | null {
    try {
      const raw = localStorage.getItem(LS_ACTIVE_USER) || localStorage.getItem(LS_LEGACY_USER);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.id && parsed.active !== false) return parsed as PosStaffUser;
    } catch {
      /* ignore */
    }
    return null;
  }

  static persistSession(user: PosStaffUser | null): void {
    try {
      if (!user) {
        localStorage.removeItem(LS_ACTIVE_USER);
        localStorage.removeItem(LS_LEGACY_USER);
        return;
      }
      const safe: PosStaffUser = { ...user };
      delete (safe as any).password;
      const serialized = JSON.stringify(safe);
      localStorage.setItem(LS_ACTIVE_USER, serialized);
      localStorage.setItem(LS_LEGACY_USER, serialized);
    } catch {
      /* ignore */
    }
  }

  static async loadStaffProfile(fbUser: FirebaseUser): Promise<PosStaffUser> {
    const fs = getFirebaseDb();
    const snap = await getDoc(doc(fs, 'pos_users', fbUser.uid));
    if (!snap.exists()) {
      throw new Error('Tu cuenta no tiene un perfil activo en pos_users. Pide al administrador que la habilite.');
    }
    const data = snap.data() as Record<string, any>;
    if (data.active === false) {
      throw new Error('Esta cuenta de usuario está desactivada.');
    }
    const profile: PosStaffUser = {
      id: String(data.id || fbUser.uid),
      firebaseUid: fbUser.uid,
      name: String(data.name || fbUser.displayName || fbUser.email || 'Staff'),
      email: String(data.email || fbUser.email || '').toLowerCase(),
      role: normalizeRole(data.role),
      branchId: String(data.branchId || 'main'),
      active: data.active !== false
    };
    this.persistSession(profile);
    return profile;
  }

  static async login(email: string, password: string): Promise<PosStaffUser> {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      throw new Error('Ingresa tu correo y contraseña.');
    }
    const auth = getFirebaseAuth();
    const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
    return await this.loadStaffProfile(cred.user);
  }

  static async logout(): Promise<void> {
    this.persistSession(null);
    try {
      await signOut(getFirebaseAuth());
    } catch {
      /* ignore */
    }
  }

  static subscribeAuth(cb: (user: PosStaffUser | null) => void): () => void {
    const auth = getFirebaseAuth();
    return onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        cb(null);
        return;
      }
      try {
        const profile = await this.loadStaffProfile(fbUser);
        cb(profile);
      } catch {
        const cached = this.getCachedSession();
        cb(cached && cached.firebaseUid === fbUser.uid ? cached : null);
      }
    });
  }
}
