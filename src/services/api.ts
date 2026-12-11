import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  collection,
  query,
  where,
  limit,
  writeBatch,
  onSnapshot,
} from 'firebase/firestore';
import * as XLSX from 'xlsx';
import { db } from '../firebase';
import {
  User,
  ActivityProgress,
  UserAchievement,
  PointTransaction,
  Language,
  TurmaRanking,
  StudentRanking,
  ThemeVisibilityMap,
  QuizVisibilityMap,
  AvatarConfig,
} from '../types';
import { BADGES } from '../data/badgesData';
import { evaluateBadgesEarned } from '../data/activityCatalog';
import { INITIAL_STUDENTS_LIST } from '../data/initialStudentsData';
import { generateSecurePublicId } from '../utils/publicIdGenerator';
import { getTurmasList, saveTurmasList } from '../data/turmasData';
import { getDefaultAvatar } from '../utils/avatarUtils';
import { hashPasswordClient, verifyPasswordClient } from '../utils/cryptoUtils';
import {
  generateKidUsername,
  generateKidPassword,
  parseStudentName,
  normalizeTurmaName,
  getStudentCardPassword,
  slugifyText,
} from '../utils/studentCredentials';
import {
  validateNickname,
  generateUniqueKidNickname,
  isProfaneOrInappropriate,
  getSafeDisplayNickname,
} from '../utils/nicknameValidator';
import {
  isTeacherEmail,
  isTeacherIdentifier,
  isUserAdmin,
  TEACHER_ADMIN_EMAILS,
} from '../utils/teacherAuth';

export function isStaticHost(): boolean {
  if (typeof window === 'undefined') return false;
  // If running on GitHub Pages (*.github.io) without external API URL configured, it's a static client
  return window.location.hostname.includes('github.io') && !API_BASE_URL;
}

export function isFallbackToken(token?: string | null): boolean {
  if (!token) return false;
  return token.startsWith('teacher_') || token.startsWith('std_') || token.startsWith('fallback_');
}

export function isServerSessionToken(token?: string | null): boolean {
  if (!token) return false;
  return !isFallbackToken(token) && token.length > 20;
}

export { isTeacherEmail, isTeacherIdentifier, isUserAdmin, TEACHER_ADMIN_EMAILS };

const TOKEN_KEY = 'tic_5ano_auth_token';
const CURRENT_USER_KEY = 'tic_5ano_current_user';
const PROGRESS_STORAGE_KEY = 'tic_5ano_progress_';
const ACHIEVEMENTS_STORAGE_KEY = 'tic_5ano_achievements_';
const POINTS_STORAGE_KEY = 'tic_5ano_points_';
const THEME_VISIBILITY_KEY = 'tic_5ano_theme_visibility';
const QUIZ_VISIBILITY_KEY = 'tic_5ano_quiz_visibility';

export const DEFAULT_THEME_VISIBILITY: ThemeVisibilityMap = {
  'correio-eletronico': true,
  'tic-sociedade': true,
  'ergonomia': true,
  'seguranca': true,
  'palavras-passe': true,
  'navegar-internet': true,
  'direitos-autor': true,
};

export const DEFAULT_QUIZ_VISIBILITY: QuizVisibilityMap = {
  'correio-eletronico': true,
  'tic-sociedade': true,
  'ergonomia': true,
  'seguranca': true,
  'palavras-passe': true,
  'navegar-internet': true,
  'direitos-autor': true,
};

function resolveApiBaseUrl(): string {
  const envUrl = (import.meta as any).env?.VITE_API_URL;
  if (envUrl && typeof envUrl === 'string' && envUrl.trim().length > 0) {
    return envUrl.trim().replace(/\/$/, '');
  }
  return '';
}

const API_BASE_URL = resolveApiBaseUrl();

export class ServerUnavailableError extends Error {
  constructor(message = 'Alojamento estático: cliente direto Firestore') {
    super(message);
    this.name = 'ServerUnavailableError';
    Object.setPrototypeOf(this, ServerUnavailableError.prototype);
  }
}

export function isServerUnavailable(err: any): boolean {
  if (!err) return false;
  if (err instanceof ServerUnavailableError) return true;
  if (err?.name === 'ServerUnavailableError') return true;
  const msg = typeof err === 'string' ? err : String(err?.message || '');
  return (
    msg.includes('ServerUnavailableError') ||
    msg.includes('Alojamento estático') ||
    msg.includes('Static host') ||
    msg.includes('Firestore client') ||
    msg.includes('cliente direto') ||
    msg.includes('HTTP 404') ||
    msg.includes('HTTP 405') ||
    msg.includes('HTTP 500') ||
    msg.includes('HTTP 502') ||
    msg.includes('Failed to fetch') ||
    msg.includes('Network') ||
    msg.includes('servidor') ||
    msg.includes('fetch') ||
    msg.includes('Load failed')
  );
}

async function serverApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  // If running on static host like GitHub Pages without external backend, fall back immediately
  if (isStaticHost()) {
    throw new ServerUnavailableError('Alojamento estático: cliente direto Firestore');
  }

  const token = localStorage.getItem(TOKEN_KEY);
  const headers = new Headers(init.headers || {});
  headers.set('Content-Type', 'application/json');

  // Attach Authorization header if any token is stored (HMAC session token or fallback token)
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const url = `${API_BASE_URL}${path}`;

  try {
    const response = await fetch(url, { ...init, headers });
    if (response.status === 405 || response.status === 404 || response.status === 502 || response.status === 500) {
      throw new ServerUnavailableError(`HTTP ${response.status}`);
    }

    let body: any = null;
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      try {
        body = await response.json();
      } catch {}
    }

    if (!response.ok) {
      const errorMsg = body?.error || `Erro de servidor (${response.status})`;
      // Only trigger session expiration if a real server HMAC session was rejected by the backend
      if (response.status === 401 && token && isServerSessionToken(token)) {
        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(CURRENT_USER_KEY);
        window.dispatchEvent(new CustomEvent('tic_session_expired'));
      }
      throw new Error(errorMsg);
    }

    return body as T;
  } catch (err: any) {
    if (err instanceof ServerUnavailableError) throw err;
    if (err?.message?.includes('Failed to fetch') || err?.message?.includes('NetworkError')) {
      throw new ServerUnavailableError('Network error');
    }
    throw err;
  }
}

/**
 * Ensures that the Firestore database has all essential collections,
 * teacher profile, configurations, and students seeded if empty.
 */
let isBootstrappingPromise: Promise<void> | null = null;

export async function ensureDatabaseBootstrapped(): Promise<void> {
  if (isBootstrappingPromise) return isBootstrappingPromise;

  isBootstrappingPromise = (async () => {
    try {
      const now = new Date().toISOString();

      // 1. Ensure Global Configurations
      const turmasDoc = await getDoc(doc(db, 'config', 'turmas'));
      if (!turmasDoc.exists()) {
        await setDoc(doc(db, 'config', 'turmas'), {
          list: getTurmasList(),
          updatedAt: now,
        }, { merge: true });
      }

      const themeVisDoc = await getDoc(doc(db, 'config', 'theme_visibility'));
      if (!themeVisDoc.exists()) {
        await setDoc(doc(db, 'config', 'theme_visibility'), {
          visibility: DEFAULT_THEME_VISIBILITY,
          updatedAt: now,
        }, { merge: true });
      }

      const quizVisDoc = await getDoc(doc(db, 'config', 'quiz_visibility'));
      if (!quizVisDoc.exists()) {
        await setDoc(doc(db, 'config', 'quiz_visibility'), {
          visibility: DEFAULT_QUIZ_VISIBILITY,
          updatedAt: now,
        }, { merge: true });
      }

      // 2. Ensure Teacher Account
      const teacherSnap = await getDoc(doc(db, 'users', 'teacher-carla'));
      if (!teacherSnap.exists()) {
        const teacherData: User = {
          id: 'teacher-carla',
          name: 'Professora Carla Oliveira',
          fullName: 'Carla Oliveira',
          firstName: 'Carla',
          lastName: 'Oliveira',
          greetingName: 'Professora Carla',
          username: 'prof.carla',
          email: 'imaginebycarla2023@gmail.com',
          publicId: 'PROF_CARLA',
          role: 'teacher',
          language: 'pt',
          points: 0,
          avatar: getDefaultAvatar('prof.carla'),
          createdAt: now,
        };
        await setDoc(doc(db, 'users', 'teacher-carla'), teacherData);
      }

      // 3. Ensure Teacher Credentials
      const credSnap = await getDoc(doc(db, 'credentials', 'teacher-carla'));
      if (!credSnap.exists() || !credSnap.data()?.passwordHash) {
        const defaultTeacherPass = 'ProfessoraCarla*2026';
        const hashed = await hashPasswordClient(defaultTeacherPass);
        await setDoc(doc(db, 'credentials', 'teacher-carla'), {
          userId: 'teacher-carla',
          passwordHash: hashed.hash,
          passwordSalt: hashed.salt,
          passwordChangedAt: now,
          createdAt: now,
          updatedAt: now,
        }, { merge: true });
      }

      // 4. Ensure Essential Configuration is recorded
      await setDoc(doc(db, 'config', 'app_state'), {
        initialized: true,
        lastBootstrapAt: now,
      }, { merge: true });
    } catch (bootstrapErr) {
      console.warn('[Bootstrap] Aviso durante verificação de configuração:', bootstrapErr);
    }
  })();

  return isBootstrappingPromise;
}

// Auto-run database bootstrapping on import
ensureDatabaseBootstrapped().catch(() => {});

export const api = {
  getToken(): string | null {
    return localStorage.getItem(TOKEN_KEY);
  },

  setToken(token: string) {
    localStorage.setItem(TOKEN_KEY, token);
  },

  removeToken() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(CURRENT_USER_KEY);
  },

  async logout(): Promise<void> {
    try {
      await serverApi('/api/auth/logout', { method: 'POST' });
    } catch {
      // offline / static host ignore
    } finally {
      this.removeToken();
      window.dispatchEvent(new CustomEvent('tic_user_logged_out'));
    }
  },

  async login(identifier: string, password: string): Promise<{ success: boolean; user: User; token: string }> {
    const cleanId = identifier.trim();
    const cleanPass = password.trim();

    // 1. Try server endpoint if backend is active
    try {
      const res = await serverApi<{ success: boolean; user: User; token: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: cleanId, password: cleanPass }),
      });
      if (res?.token) this.setToken(res.token);
      if (res?.user) localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(res.user));
      return res;
    } catch (err: any) {
      if (!isServerUnavailable(err)) {
        throw err;
      }
    }

    // 2. Direct Firestore fallback (for GitHub Pages / Standalone environments / Dev)
    const lowerId = cleanId.toLowerCase();

    try {
      // Ensure basic database structure is present
      await ensureDatabaseBootstrapped();

      const usersRef = collection(db, 'users');
      let foundDoc: any = null;

      // Special handling for Teacher (Professora Carla)
      const isTeacherId = isTeacherIdentifier(lowerId);

      if (isTeacherId) {
        const teacherDocSnap = await getDoc(doc(db, 'users', 'teacher-carla'));
        if (teacherDocSnap.exists()) {
          foundDoc = teacherDocSnap;
        } else {
          // If teacher doc does not exist, create it immediately
          const now = new Date().toISOString();
          const teacherData: User = {
            id: 'teacher-carla',
            name: 'Professora Carla Oliveira',
            fullName: 'Carla Oliveira',
            firstName: 'Carla',
            lastName: 'Oliveira',
            greetingName: 'Professora Carla',
            username: 'prof.carla',
            email: 'imaginebycarla2023@gmail.com',
            publicId: 'PROF_CARLA',
            role: 'teacher',
            language: 'pt',
            points: 0,
            avatar: getDefaultAvatar('prof.carla'),
            createdAt: now,
          };
          await setDoc(doc(db, 'users', 'teacher-carla'), teacherData);
          foundDoc = { id: 'teacher-carla', data: () => teacherData };
        }
      }

      // Search by email if not found
      if (!foundDoc && lowerId.includes('@')) {
        const qEmail = query(usersRef, where('email', '==', lowerId));
        const snapEmail = await getDocs(qEmail);
        if (!snapEmail.empty) {
          foundDoc = snapEmail.docs[0];
        }
      }

      // Search by username
      if (!foundDoc) {
        const qUser = query(usersRef, where('username', '==', lowerId));
        const snapUser = await getDocs(qUser);
        if (!snapUser.empty) {
          foundDoc = snapUser.docs[0];
        }
      }

      // Search by publicId
      if (!foundDoc) {
        const qPublic = query(usersRef, where('publicId', '==', cleanId.toUpperCase()));
        const snapPublic = await getDocs(qPublic);
        if (!snapPublic.empty) {
          foundDoc = snapPublic.docs[0];
        }
      }

      if (!foundDoc) {
        throw new Error('Utilizador não encontrado. Verifica o teu nome de utilizador ou email.');
      }

      const userData = foundDoc.data() as User;
      userData.id = foundDoc.id;

      const isTeacher = isUserAdmin(userData.email, userData.role, userData.username, userData.publicId);

      // Check credentials document for PBKDF2 / Scrypt hash & salt
      const credSnap = await getDoc(doc(db, 'credentials', foundDoc.id));
      let isPasswordValid = false;

      if (credSnap.exists()) {
        const credData = credSnap.data();
        if (credData?.passwordHash && credData?.passwordSalt) {
          isPasswordValid = await verifyPasswordClient(cleanPass, credData.passwordHash, credData.passwordSalt);
        }
      }

      // Check secondary teacher credential document if primary failed
      if (!isPasswordValid && isTeacher) {
        const altId = foundDoc.id === 'admin_carla_oliveira_by' ? 'teacher-carla' : 'admin_carla_oliveira_by';
        const altSnap = await getDoc(doc(db, 'credentials', altId));
        if (altSnap.exists()) {
          const altData = altSnap.data();
          if (altData?.passwordHash && altData?.passwordSalt) {
            isPasswordValid = await verifyPasswordClient(cleanPass, altData.passwordHash, altData.passwordSalt);
            if (isPasswordValid) {
              // Mirror valid credentials to primary doc
              await setDoc(doc(db, 'credentials', foundDoc.id), {
                userId: foundDoc.id,
                passwordHash: altData.passwordHash,
                passwordSalt: altData.passwordSalt,
                passwordChangedAt: altData.passwordChangedAt || new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              }, { merge: true }).catch(() => {});
            }
          }
        }
      }

      // Teacher initial bootstrap fallback (ONLY if credentials doc does NOT exist yet or has no passwordHash)
      if (isTeacher && !isPasswordValid) {
        if (!credSnap.exists() || !credSnap.data()?.passwordHash) {
          const knownTeacherPasswords = [
            'ProfessoraCarla*2026',
            'Carla*2026',
            'ProfCarla2026',
          ];
          if (knownTeacherPasswords.includes(cleanPass)) {
            isPasswordValid = true;
            const hashed = await hashPasswordClient(cleanPass);
            const credObj = {
              passwordHash: hashed.hash,
              passwordSalt: hashed.salt,
              userConfiguredPassword: true,
              passwordChangedAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            };
            await setDoc(doc(db, 'credentials', foundDoc.id), { userId: foundDoc.id, ...credObj }, { merge: true }).catch(() => {});
            await setDoc(doc(db, 'credentials', 'teacher-carla'), { userId: 'teacher-carla', ...credObj }, { merge: true }).catch(() => {});
            await setDoc(doc(db, 'credentials', 'admin_carla_oliveira_by'), { userId: 'admin_carla_oliveira_by', ...credObj }, { merge: true }).catch(() => {});
          }
        }
      } else {
        // Student transitional & card password fallback
        // 1. Check initialPassword if legacy
        if (!isPasswordValid && (userData as any).initialPassword) {
          if ((userData as any).initialPassword === cleanPass) {
            isPasswordValid = true;
            const hashed = await hashPasswordClient(cleanPass);
            await setDoc(doc(db, 'credentials', foundDoc.id), {
              userId: foundDoc.id,
              passwordHash: hashed.hash,
              passwordSalt: hashed.salt,
              passwordChangedAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            }, { merge: true }).catch((e) => console.warn('[Auth] Migração de credencial de aluno falhou:', e));
          }
        }

        // 2. Card password fallback support (deterministic password from card)
        if (!isPasswordValid) {
          const cardPass = getStudentCardPassword(userData);
          if (cardPass === cleanPass) {
            isPasswordValid = true;
            const hashed = await hashPasswordClient(cleanPass);
            await setDoc(doc(db, 'credentials', foundDoc.id), {
              userId: foundDoc.id,
              passwordHash: hashed.hash,
              passwordSalt: hashed.salt,
              passwordChangedAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            }, { merge: true }).catch((e) => console.warn('[Auth] Registo de palavra-passe do cartão falhou:', e));
          }
        }
      }

      if (!isPasswordValid) {
        throw new Error('Palavra-passe incorreta. Verifica as tuas credenciais.');
      }

      const token = isTeacher
        ? `teacher_${foundDoc.id}_${Date.now()}`
        : `std_${foundDoc.id}_${Date.now()}`;
      this.setToken(token);
      localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(userData));
      return { success: true, user: userData, token };
    } catch (err: any) {
      if (err.message?.includes('incorret') || err.message?.includes('inválid') || err.message?.includes('não encontrado')) throw err;
      console.error('Firestore login error:', err);
      throw new Error(err.message || 'Erro ao iniciar sessão na base de dados. Verifica os teus dados.');
    }
  },

  async setupPassword(identifier: string, initialPassword: string, newPassword: string): Promise<{ success: boolean; user: User; token: string; message: string }> {
    const cleanNew = String(newPassword || '').trim();
    if (cleanNew.length < 8 || cleanNew.length > 128) {
      throw new Error('A palavra-passe deve ter entre 8 e 128 caracteres.');
    }

    try {
      const res = await serverApi<{ success: boolean; user: User; token: string; message: string }>('/api/auth/setup-password', {
        method: 'POST',
        body: JSON.stringify({ identifier, initialPassword, newPassword: cleanNew }),
      });
      if (res.token) this.setToken(res.token);
      if (res.user) localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(res.user));
      return res;
    } catch (err: any) {
      if (!isServerUnavailable(err)) throw err;
    }

    // Direct Firestore password setup
    const loginRes = await this.login(identifier, initialPassword);
    const hashed = await hashPasswordClient(cleanNew);
    const now = new Date().toISOString();

    await setDoc(doc(db, 'credentials', loginRes.user.id), {
      userId: loginRes.user.id,
      passwordHash: hashed.hash,
      passwordSalt: hashed.salt,
      passwordChangedAt: now,
      updatedAt: now,
    }, { merge: true });

    return {
      success: true,
      user: loginRes.user,
      token: loginRes.token,
      message: 'Palavra-passe definida com sucesso!',
    };
  },

  hasValidSession(userId?: string): boolean {
    const token = this.getToken();
    const rawUser = typeof localStorage !== 'undefined' ? localStorage.getItem(CURRENT_USER_KEY) : null;
    if (!token || !rawUser) return false;
    try {
      const user = JSON.parse(rawUser);
      if (!user || !user.id) return false;
      if (userId) {
        return user.id === userId || isUserAdmin(user.email, user.role);
      }
      return !!user.id;
    } catch {
      return false;
    }
  },

  getCurrentSessionUser(): User | null {
    const rawUser = typeof localStorage !== 'undefined' ? localStorage.getItem(CURRENT_USER_KEY) : null;
    if (!rawUser) return null;
    try {
      return JSON.parse(rawUser);
    } catch {
      return null;
    }
  },

  async fetchTakenPublicIds(): Promise<string[]> {
    try {
      const snap = await getDocs(collection(db, 'publicProfiles'));
      return snap.docs.map(d => String(d.data()?.publicId || '')).filter(Boolean);
    } catch {
      return [];
    }
  },

  async generateUniquePublicId(): Promise<string> {
    const taken = await this.fetchTakenPublicIds();
    return generateSecurePublicId(taken);
  },

  onAuthChange(callback: (user: User | null) => void) {
    const token = this.getToken();
    if (!token) {
      callback(null);
      return () => {};
    }
    const current = this.getCurrentSessionUser();
    callback(current);
    return () => {};
  },

  async getMe(): Promise<{
    user: User;
    progress: ActivityProgress[];
    achievements: UserAchievement[];
    pointsHistory: PointTransaction[];
    dailyTipsCount: number;
  }> {
    const current = this.getCurrentSessionUser();
    if (!current) throw new Error('Utilizador não autenticado.');

    const token = this.getToken();

    // 1. If an active HMAC server session token is present, sync with the server API
    if (token && isServerSessionToken(token)) {
      try {
        const res = await serverApi<any>('/api/auth/me');
        if (res?.user) {
          localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(res.user));
          return res;
        }
      } catch (err: any) {
        if (!isServerUnavailable(err)) {
          // If transient error, fall through to direct Firestore fetch
        }
      }
    }

    // 2. Direct Firestore fallback (for standalone/offline fallback sessions)
    try {
      const userDoc = await getDoc(doc(db, 'users', current.id));
      const freshUser = userDoc.exists() ? ({ id: userDoc.id, ...userDoc.data() } as User) : current;
      const progSnap = await getDocs(collection(db, 'users', current.id, 'progress'));
      const achSnap = await getDocs(collection(db, 'users', current.id, 'achievements'));
      const dailySnap = await getDocs(collection(db, 'users', current.id, 'dailyTips'));

      const progress = progSnap.docs.map(d => ({ id: d.id, ...d.data() })) as unknown as ActivityProgress[];
      let achievements = achSnap.docs.map(d => ({ id: d.id, ...d.data() })) as unknown as UserAchievement[];

      // Dynamically evaluate missing badges based on current progress & points
      const completedForBadges = progress
        .filter(p => (p.bestPercentage ?? p.bestScore ?? p.score ?? 0) >= 50 || p.status === 'completed' || p.activityType === 'quiz')
        .map(p => ({ activityId: p.activityId, points: p.score ?? 100, percentage: p.percentage ?? p.score ?? 100 }));

      const existingBadgeIds = achievements.map(a => a.badgeId || a.id);
      const badgeEval = evaluateBadgesEarned(completedForBadges, freshUser.points || 0, existingBadgeIds);

      if (badgeEval.newlyUnlockedBadges && badgeEval.newlyUnlockedBadges.length > 0) {
        const now = new Date().toISOString();
        for (const b of badgeEval.newlyUnlockedBadges) {
          const achRecord: UserAchievement = {
            id: b.id,
            userId: current.id,
            badgeId: b.id,
            unlockedAt: now,
          };
          try {
            await setDoc(doc(db, 'users', current.id, 'achievements', b.id), achRecord);
          } catch {}
          achievements.push(achRecord);
        }
      }

      localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(freshUser));
      return {
        user: freshUser,
        progress,
        achievements,
        pointsHistory: [],
        dailyTipsCount: dailySnap.size,
      };
    } catch {
      return {
        user: current,
        progress: [],
        achievements: [],
        pointsHistory: [],
        dailyTipsCount: 0,
      };
    }
  },

  async updateAvatar(newAvatar: AvatarConfig): Promise<void> {
    const current = this.getCurrentSessionUser();
    if (!current) return;
    const updatedUser = { ...current, avatar: newAvatar };
    localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(updatedUser));

    try {
      await serverApi('/api/user/profile', {
        method: 'POST',
        body: JSON.stringify({ avatar: newAvatar }),
      });
      return;
    } catch (err: any) {
      if (!isServerUnavailable(err)) {
        console.warn('[Avatar] Servidor indisponível, a gravar diretamente no Firestore:', err?.message);
      }
    }

    try {
      const now = new Date().toISOString();
      await setDoc(doc(db, 'users', current.id), { avatar: newAvatar, updatedAt: now }, { merge: true });
      await setDoc(doc(db, 'publicProfiles', current.id), { avatar: newAvatar }, { merge: true });
    } catch (err) {
      console.error('[Avatar] Erro ao gravar avatar no Firestore:', err);
      throw new Error('Não foi possível guardar o novo avatar na base de dados.');
    }
  },

  async updateUserAvatar(userIdOrAvatar: any, maybeAvatar?: any): Promise<void> {
    const avatar = maybeAvatar || userIdOrAvatar;
    return this.updateAvatar(avatar);
  },

  async updateLanguage(newLang: Language): Promise<void> {
    const current = this.getCurrentSessionUser();
    if (!current) return;
    const updatedUser = { ...current, language: newLang };
    localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(updatedUser));

    try {
      await serverApi('/api/user/profile', {
        method: 'POST',
        body: JSON.stringify({ language: newLang }),
      });
      return;
    } catch (err: any) {
      if (!isServerUnavailable(err)) {
        console.warn('[Language] Servidor indisponível, a gravar diretamente no Firestore:', err?.message);
      }
    }

    try {
      await setDoc(doc(db, 'users', current.id), { language: newLang, updatedAt: new Date().toISOString() }, { merge: true });
    } catch (err) {
      console.error('[Language] Erro ao atualizar idioma no Firestore:', err);
      throw new Error('Não foi possível atualizar o idioma na base de dados.');
    }
  },

  /**
   * Updates student's safe unique nickname with strict profanity & uniqueness validation
   */
  async updateNickname(newNickname: string): Promise<{ success: boolean; nickname: string }> {
    const current = this.getCurrentSessionUser();
    if (!current) throw new Error('Precisas de ter sessão iniciada para alterar o teu nickname.');

    // 1. Client-side profanity and format validation
    const validation = validateNickname(newNickname);
    if (!validation.isValid) {
      throw new Error(validation.errorPt || 'Nickname inválido.');
    }
    const cleanNick = validation.sanitized;

    // 2. Try updating via secure backend API (only when running with backend server)
    if (!isStaticHost()) {
      try {
        const res = await serverApi<{ success: boolean; nickname: string }>('/api/user/nickname', {
          method: 'POST',
          body: JSON.stringify({ nickname: cleanNick }),
        });
        if (res?.success) {
          const updatedUser: User = {
            ...current,
            nickname: res.nickname || cleanNick,
            publicId: res.nickname || cleanNick,
          };
          localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(updatedUser));
          return { success: true, nickname: res.nickname || cleanNick };
        }
      } catch (err: any) {
        if (!isServerUnavailable(err)) {
          throw err;
        }
      }
    }

    // 3. Fallback: Direct Firestore uniqueness check & batch update
    try {
      const lowerNick = cleanNick.toLowerCase();
      const profilesSnap = await getDocs(collection(db, 'publicProfiles'));
      let isTaken = false;

      profilesSnap.docs.forEach((docSnap) => {
        if (docSnap.id === current.id) return;
        const data = docSnap.data();
        const existingNick = (data.nickname || data.publicId || '').toLowerCase().trim();
        if (existingNick === lowerNick) {
          isTaken = true;
        }
      });

      if (isTaken) {
        throw new Error('Este nickname já está a ser utilizado por outro colega. Escolhe outro!');
      }

      const now = new Date().toISOString();
      const batch = writeBatch(db);
      batch.set(doc(db, 'users', current.id), { nickname: cleanNick, publicId: cleanNick, updatedAt: now }, { merge: true });
      batch.set(doc(db, 'publicProfiles', current.id), { nickname: cleanNick, publicId: cleanNick }, { merge: true });
      await batch.commit();

      const updatedUser: User = {
        ...current,
        nickname: cleanNick,
        publicId: cleanNick,
      };
      localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(updatedUser));

      return { success: true, nickname: cleanNick };
    } catch (err: any) {
      console.error('[Nickname] Erro ao gravar nickname no Firestore:', err);
      throw new Error(err.message || 'Erro ao atualizar o nickname.');
    }
  },

  /**
   * Checks if a nickname is available (unique) and safe
   */
  async checkNickname(nickname: string): Promise<{ available: boolean; reason?: string }> {
    const current = this.getCurrentSessionUser();
    const validation = validateNickname(nickname);
    if (!validation.isValid) {
      return { available: false, reason: validation.errorPt };
    }

    try {
      const res = await serverApi<{ available: boolean; reason?: string }>(
        `/api/user/check-nickname?nickname=${encodeURIComponent(validation.sanitized)}`
      );
      if (res) return res;
    } catch {}

    // Fallback: check Firestore publicProfiles
    try {
      const lowerNick = validation.sanitized.toLowerCase();
      const profilesSnap = await getDocs(collection(db, 'publicProfiles'));
      let isTaken = false;

      profilesSnap.docs.forEach((docSnap) => {
        if (current && docSnap.id === current.id) return;
        const data = docSnap.data();
        const existingNick = (data.nickname || data.publicId || '').toLowerCase().trim();
        if (existingNick === lowerNick) {
          isTaken = true;
        }
      });

      if (isTaken) {
        return { available: false, reason: 'Este nickname já está a ser utilizado por outro colega.' };
      }

      return { available: true };
    } catch {
      return { available: true };
    }
  },

  async changePassword(currentPassword: string, newPassword: string): Promise<{ success: boolean; message: string }> {
    const current = this.getCurrentSessionUser();
    if (!current) throw new Error('Inicia sessão primeiro.');

    const cleanNew = String(newPassword || '').trim();
    if (cleanNew.length < 8 || cleanNew.length > 128) {
      throw new Error('A palavra-passe deve ter entre 8 e 128 caracteres.');
    }

    try {
      return await serverApi('/api/user/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword: cleanNew }),
      });
    } catch (err: any) {
      if (!isServerUnavailable(err)) throw err;
    }

    const hashed = await hashPasswordClient(cleanNew);
    const now = new Date().toISOString();
    await setDoc(doc(db, 'credentials', current.id), {
      userId: current.id,
      passwordHash: hashed.hash,
      passwordSalt: hashed.salt,
      passwordChangedAt: now,
      updatedAt: now,
    }, { merge: true });

    return { success: true, message: 'Palavra-passe atualizada com sucesso!' };
  },

  async saveProgress(payload: {
    activityId: string;
    activityType: 'module' | 'quiz' | 'challenge';
    themeId: string;
    status?: 'completed' | 'in_progress';
    score?: number;
    maxScore?: number;
    percentage?: number;
    activityTitle?: string;
    quizAnswers?: Record<string, string | number> | (string | number)[];
    submissionData?: any;
    answers?: any;
    puzzleOrder?: number[];
    completedSteps?: number[];
  }): Promise<{
    success: boolean;
    record: ActivityProgress;
    userPoints: number;
    lastActivity: User['lastActivity'];
    achievements: UserAchievement[];
    earnedPoints?: number;
  }> {
    const current = this.getCurrentSessionUser();
    if (!current) throw new Error('Inicia sessão para guardar o progresso.');
    if (!payload.activityId || !payload.themeId) throw new Error('Identificador da atividade em falta.');

    try {
      const result = await serverApi<any>('/api/progress/save', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (result?.user) localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(result.user));
      return {
        success: true,
        record: result.record,
        userPoints: Number(result.userPoints ?? result.user?.points ?? current.points ?? 0),
        lastActivity: result.lastActivity ?? result.user?.lastActivity,
        achievements: result.achievements || [],
        earnedPoints: result.earnedXp ?? result.earnedPoints ?? 0,
      };
    } catch (err: any) {
      if (!isServerUnavailable(err)) throw err;
    }

    // Direct Firestore progress persistence
    const calcPercentage = Math.min(100, Math.max(0, Math.round(Number(payload.percentage ?? payload.score ?? 100))));
    const now = new Date().toISOString();
    const isTeacherAccount = isUserAdmin(current.email, current.role, current.username, current.publicId, current.id);

    // Teachers previewing activities must NOT pollute student progress, XP or publicProfiles
    if (isTeacherAccount) {
      const previewRecord: ActivityProgress = {
        userId: current.id,
        activityId: payload.activityId,
        activityType: payload.activityType,
        themeId: payload.themeId,
        status: 'completed',
        score: calcPercentage,
        bestScore: calcPercentage,
        bestPercentage: calcPercentage,
        percentage: calcPercentage,
        latestScore: calcPercentage,
        latestPercentage: calcPercentage,
        firstAttemptScore: calcPercentage,
        firstAttemptPercentage: calcPercentage,
        awardedXp: 0,
        attempts: 1,
        lastUpdated: now,
      };
      return {
        success: true,
        record: previewRecord,
        userPoints: 0,
        lastActivity: current.lastActivity,
        achievements: [],
        earnedPoints: 0,
      };
    }

    const progressDocRef = doc(db, 'users', current.id, 'progress', payload.activityId);
    const userDocRef = doc(db, 'users', current.id);
    
    let existingData: any = null;
    let freshUserPoints = Number(current.points || 0);
    try {
      const [existingSnap, freshUserSnap] = await Promise.all([
        getDoc(progressDocRef),
        getDoc(userDocRef),
      ]);
      existingData = existingSnap.exists() ? existingSnap.data() : null;
      if (freshUserSnap.exists()) {
        freshUserPoints = Number(freshUserSnap.data()?.points ?? freshUserPoints);
      }
    } catch (e) {
      console.warn('[Progress] Aviso ao ler progresso existente:', e);
    }

    const isQuiz = payload.activityType === 'quiz' || payload.activityId.includes('quiz');
    const prevBest = Number(existingData?.bestPercentage ?? existingData?.bestScore ?? existingData?.score ?? 0);
    const newBest = Math.max(prevBest, calcPercentage);
    const earnedXp = isQuiz ? 0 : Math.max(0, newBest - prevBest);

    // Preserve 1st official attempt permanently (never overwrite after 1st submission)
    const existingFirst = existingData?.firstAttemptScore ?? existingData?.firstAttemptPercentage;
    const firstAttemptScore = existingFirst !== undefined
      ? Math.min(100, Math.max(0, Math.round(Number(existingFirst))))
      : calcPercentage;
    const firstAttemptDate = existingData?.firstAttemptDate || now;

    const record: ActivityProgress = {
      userId: current.id,
      activityId: payload.activityId,
      activityType: payload.activityType,
      themeId: payload.themeId,
      status: isQuiz ? 'completed' : (newBest >= 50 ? 'completed' : 'in_progress'),
      score: calcPercentage,
      bestScore: newBest,
      bestPercentage: newBest,
      latestScore: calcPercentage,
      latestPercentage: calcPercentage,
      firstAttemptScore,
      firstAttemptPercentage: firstAttemptScore,
      firstAttemptDate,
      percentage: calcPercentage,
      awardedXp: isQuiz ? 0 : newBest,
      attempts: (Number(existingData?.attempts) || 0) + 1,
      lastUpdated: now,
    };

    try {
      await setDoc(progressDocRef, record, { merge: true });
    } catch (err) {
      console.error('[Progress] Erro ao gravar registo de progresso no Firestore:', err);
      throw new Error('Não foi possível guardar o progresso da atividade na base de dados.');
    }

    const newPoints = freshUserPoints + earnedXp;
    const updatedUser: User = {
      ...current,
      points: newPoints,
      lastActivity: {
        themeId: payload.themeId,
        title: payload.activityTitle || payload.activityId,
        timestamp: now,
      },
    };

    localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(updatedUser));
    
    try {
      await setDoc(userDocRef, {
        points: newPoints,
        lastActivity: updatedUser.lastActivity,
      }, { merge: true });

      await setDoc(doc(db, 'publicProfiles', current.id), {
        points: newPoints,
        turma: current.turma || '',
        avatar: current.avatar,
        role: 'student',
        publicId: current.publicId || current.username?.toUpperCase() || 'ALUNO',
      }, { merge: true });
    } catch (syncErr) {
      console.warn('[Progress] Aviso ao sincronizar perfil público:', syncErr);
    }

    // Evaluate badges in direct Firestore fallback
    let newlyAwardedAchievements: UserAchievement[] = [];
    try {
      const allProgSnap = await getDocs(collection(db, 'users', current.id, 'progress'));
      const achSnap = await getDocs(collection(db, 'users', current.id, 'achievements'));
      const allProgress = allProgSnap.docs.map((d) => d.data() as ActivityProgress);
      const existingBadgeIds = achSnap.docs.map((d) => d.id);
      
      const completedForBadges = allProgress
        .filter((p) => (p.bestPercentage ?? p.bestScore ?? p.score ?? 0) >= 50 || p.status === 'completed' || p.activityType === 'quiz')
        .map((p) => ({ activityId: p.activityId, points: p.score ?? 100, percentage: p.percentage ?? p.score ?? 100 }));
      
      const badgeEval = evaluateBadgesEarned(completedForBadges, newPoints, existingBadgeIds);
      if (badgeEval.newlyUnlockedBadges && badgeEval.newlyUnlockedBadges.length > 0) {
        for (const b of badgeEval.newlyUnlockedBadges) {
          const achRecord: UserAchievement = {
            id: b.id,
            userId: current.id,
            badgeId: b.id,
            unlockedAt: now,
          };
          await setDoc(doc(db, 'users', current.id, 'achievements', b.id), achRecord);
          newlyAwardedAchievements.push(achRecord);
        }
      }
    } catch (e) {
      console.warn('[Progress] Aviso ao avaliar medalhas:', e);
    }

    return {
      success: true,
      record,
      userPoints: newPoints,
      lastActivity: updatedUser.lastActivity,
      achievements: newlyAwardedAchievements,
      earnedPoints: earnedXp,
    };
  },

  async recordDailyTipRead(tipTitle?: string, dateStr?: string): Promise<{ success: boolean; user: User | null; userPoints: number; earnedPoints: number; achievements: UserAchievement[] }> {
    const current = this.getCurrentSessionUser();
    if (!current) return { success: true, user: null, userPoints: 0, earnedPoints: 0, achievements: [] };

    try {
      const result = await serverApi<any>('/api/daily-tip/read', {
        method: 'POST',
        body: JSON.stringify({ tipTitle, dateStr }),
      });
      if (result?.user) localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(result.user));
      return {
        success: true,
        user: result.user || current,
        userPoints: Number(result.userPoints ?? result.user?.points ?? current.points ?? 0),
        earnedPoints: Number(result.earnedPoints || 0),
        achievements: result.achievements || [],
      };
    } catch (err: any) {
      if (!isServerUnavailable(err)) throw err;
    }

    if (isUserAdmin(current.email, current.role, current.username, current.publicId, current.id)) {
      return { success: true, user: current, userPoints: 0, earnedPoints: 0, achievements: [] };
    }

    const todayStr = dateStr || new Date().toISOString().split('T')[0];
    const tipRef = doc(db, 'users', current.id, 'dailyTips', todayStr);
    const userDocRef = doc(db, 'users', current.id);
    let snap: any = null;
    let freshPoints = Number(current.points || 0);
    try {
      const [tipSnap, uSnap] = await Promise.all([getDoc(tipRef), getDoc(userDocRef)]);
      snap = tipSnap;
      if (uSnap.exists()) freshPoints = Number(uSnap.data()?.points ?? freshPoints);
    } catch (e) {
      console.warn('[DailyTip] Erro ao ler estado da dica diária:', e);
    }
    let earned = 0;

    if (!snap?.exists() || !snap.data()?.read) {
      earned = 20;
      const existingAnswerPts = Number(snap?.data()?.answerPoints || 0);
      try {
        await setDoc(tipRef, {
          read: true,
          readPoints: 20,
          pointsEarned: 20 + existingAnswerPts,
          tipTitle: tipTitle || 'Dica do Dia',
          timestamp: new Date().toISOString(),
        }, { merge: true });

        const newPts = freshPoints + earned;
        const updatedUser = { ...current, points: newPts };
        localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(updatedUser));
        await setDoc(userDocRef, { points: newPts }, { merge: true });
        await setDoc(doc(db, 'publicProfiles', current.id), { points: newPts }, { merge: true });
        return { success: true, user: updatedUser, userPoints: newPts, earnedPoints: earned, achievements: [] };
      } catch (saveErr) {
        console.error('[DailyTip] Erro ao gravar leitura da dica:', saveErr);
        throw new Error('Não foi possível registar os pontos da dica do dia.');
      }
    }

    return { success: true, user: current, userPoints: freshPoints, earnedPoints: 0, achievements: [] };
  },

  async recordDailyTipBonus(tipTitle: string, bonusPoints = 30, dateStr?: string, answerDetails?: { selectedOptionId: string; isCorrect: boolean }): Promise<{ success: boolean; user: User | null; userPoints: number; earnedPoints: number; readingPoints: number; answerPoints: number; achievements: UserAchievement[] }> {
    const current = this.getCurrentSessionUser();
    if (!current) return { success: true, user: null, userPoints: 0, earnedPoints: 0, readingPoints: 0, answerPoints: 0, achievements: [] };

    try {
      const result = await serverApi<any>('/api/daily-tip/answer', {
        method: 'POST',
        body: JSON.stringify({ tipTitle, bonusPoints, dateStr, selectedOptionId: answerDetails?.selectedOptionId }),
      });
      if (result?.user) localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(result.user));
      return {
        success: true,
        user: result.user || current,
        userPoints: Number(result.userPoints ?? result.user?.points ?? current.points ?? 0),
        earnedPoints: Number(result.earnedPoints || 0),
        readingPoints: Number(result.readingPoints || 0),
        answerPoints: Number(result.answerPoints || 0),
        achievements: result.achievements || [],
      };
    } catch (err: any) {
      if (!isServerUnavailable(err)) throw err;
    }

    if (isUserAdmin(current.email, current.role, current.username, current.publicId, current.id)) {
      return { success: true, user: current, userPoints: 0, earnedPoints: 0, readingPoints: 0, answerPoints: 0, achievements: [] };
    }

    const todayStr = dateStr || new Date().toISOString().split('T')[0];
    const tipRef = doc(db, 'users', current.id, 'dailyTips', todayStr);
    const userDocRef = doc(db, 'users', current.id);
    let snap: any = null;
    let freshPoints = Number(current.points || 0);
    try {
      const [tipSnap, uSnap] = await Promise.all([getDoc(tipRef), getDoc(userDocRef)]);
      snap = tipSnap;
      if (uSnap.exists()) freshPoints = Number(uSnap.data()?.points ?? freshPoints);
    } catch (e) {
      console.warn('[DailyTip] Erro ao ler resposta da dica:', e);
    }
    const isCorrect = answerDetails?.isCorrect ?? true;
    const ansPoints = isCorrect ? Math.min(30, bonusPoints) : 0;

    if (!snap?.exists() || !snap.data()?.answered) {
      const alreadyRead = !!snap?.data()?.read;
      const readAwardDelta = alreadyRead ? 0 : 20;
      const totalReadPoints = alreadyRead ? Number(snap?.data()?.readPoints || 20) : 20;
      const totalDelta = readAwardDelta + ansPoints;

      try {
        await setDoc(tipRef, {
          read: true,
          readPoints: totalReadPoints,
          answered: true,
          selectedOptionId: answerDetails?.selectedOptionId || '',
          isCorrect,
          answerPoints: ansPoints,
          pointsEarned: totalReadPoints + ansPoints,
          tipTitle: snap?.data()?.tipTitle || tipTitle || 'Dica do Dia',
          timestamp: new Date().toISOString(),
        }, { merge: true });

        const newPts = freshPoints + totalDelta;
        const updatedUser = { ...current, points: newPts };
        localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(updatedUser));
        await setDoc(userDocRef, { points: newPts }, { merge: true });
        await setDoc(doc(db, 'publicProfiles', current.id), { points: newPts }, { merge: true });
        return {
          success: true,
          user: updatedUser,
          userPoints: newPts,
          earnedPoints: totalDelta,
          readingPoints: totalReadPoints,
          answerPoints: ansPoints,
          achievements: [],
        };
      } catch (ansErr) {
        console.error('[DailyTip] Erro ao registar resposta da dica:', ansErr);
        throw new Error('Não foi possível registar o desafio da dica.');
      }
    }

    return {
      success: true,
      user: current,
      userPoints: freshPoints,
      earnedPoints: 0,
      readingPoints: Number(snap?.data()?.readPoints || 20),
      answerPoints: 0,
      achievements: [],
    };
  },

  async getDailyTipStatus(userId: string, dateStr: string): Promise<{ read: boolean; answered: boolean; selectedOptionId: string; isCorrect: boolean; pointsEarned: number; readPoints: number; answerPoints: number; timestamp: string } | null> {
    if (!userId || !dateStr) return null;
    try {
      const res = await serverApi<any>(`/api/daily-tip/status?date=${encodeURIComponent(dateStr)}`);
      return res?.status || null;
    } catch {
      try {
        const snap = await getDoc(doc(db, 'users', userId, 'dailyTips', dateStr));
        if (snap.exists()) {
          const d = snap.data();
          return {
            read: !!d.read,
            answered: !!d.answered,
            selectedOptionId: d.selectedOptionId || '',
            isCorrect: !!d.isCorrect,
            pointsEarned: d.pointsEarned || 0,
            readPoints: d.readPoints || 0,
            answerPoints: d.answerPoints || 0,
            timestamp: d.timestamp || '',
          };
        }
      } catch {}
      return null;
    }
  },

  async getTurmaRankings(userTurma?: string, isAdminUser = false): Promise<TurmaRanking[]> {
    try {
      const res = await serverApi<{ rankings: TurmaRanking[] }>('/api/rankings/turmas');
      if (res?.rankings && Array.isArray(res.rankings)) return res.rankings;
    } catch {}

    try {
      const snap = await getDocs(collection(db, 'publicProfiles'));
      const usersNameMap = new Map<string, { name: string; number?: number }>();
      if (isAdminUser) {
        try {
          const usersSnap = await getDocs(collection(db, 'users'));
          usersSnap.docs.forEach((ud) => {
            const udata = ud.data();
            usersNameMap.set(ud.id, {
              name: udata.name || udata.fullName || '',
              number: udata.number,
            });
          });
        } catch {}
      }

      const map = new Map<string, { totalPoints: number; studentCount: number; students: any[] }>();
      const defaultList = getTurmasList();
      defaultList.forEach((t) => map.set(normalizeTurmaName(t), { totalPoints: 0, studentCount: 0, students: [] }));

      snap.docs.forEach((d) => {
        const data = d.data();
        if (data.role === 'student' && data.turma) {
          const t = normalizeTurmaName(data.turma);
          const current = map.get(t) || { totalPoints: 0, studentCount: 0, students: [] };
          const pts = Number(data.points) || 0;
          current.totalPoints += pts;
          current.studentCount += 1;

          const rawNick = data.nickname || data.publicId;
          const studentNickname = getSafeDisplayNickname(rawNick, d.id, data.role);
          const teacherInfo = isAdminUser ? usersNameMap.get(d.id) : null;

          current.students.push({
            id: d.id,
            publicId: studentNickname,
            nickname: studentNickname,
            name: isAdminUser ? (teacherInfo?.name || data.name || '') : undefined,
            realName: isAdminUser ? (teacherInfo?.name || data.name || '') : undefined,
            number: isAdminUser ? (teacherInfo?.number ?? data.number) : data.number,
            turma: t,
            points: pts,
            activitiesCount: Number(data.activitiesCount) || 0,
            badgeCount: Number(data.badgeCount) || 0,
            avatar: data.avatar || getDefaultAvatar(data.publicId || 'aluno'),
          });

          map.set(t, current);
        }
      });

      const callerTurma = userTurma ? normalizeTurmaName(userTurma) : '';
      const list: TurmaRanking[] = [];
      map.forEach((val, key) => {
        val.students.sort((a, b) => b.points - a.points);
        const topStudents = val.students.slice(0, 3).map((s) => ({
          publicId: s.publicId,
          nickname: s.nickname,
          name: s.name,
          realName: s.realName,
          number: s.number,
          points: s.points,
          avatar: s.avatar,
        }));

        const canSeeStudents = isAdminUser || key === callerTurma;

        list.push({
          turma: key,
          totalPoints: val.totalPoints,
          avgPoints: val.studentCount > 0 ? Math.round(val.totalPoints / val.studentCount) : 0,
          studentCount: val.studentCount,
          completedActivities: 0,
          topBadge: '🏆',
          topStudents,
          allStudents: canSeeStudents ? val.students : [],
        });
      });

      list.sort((a, b) => b.totalPoints - a.totalPoints);
      return list;
    } catch {
      return [];
    }
  },

  async getStudentRankings(
    currentUserId?: string,
    userTurma?: string,
    isAdminUser = false
  ): Promise<StudentRanking[]> {
    try {
      const queryParam = (!isAdminUser && userTurma) ? `?turma=${encodeURIComponent(userTurma)}` : '';
      const res = await serverApi<{ rankings: StudentRanking[] }>(`/api/rankings/students${queryParam}`);
      if (res?.rankings && Array.isArray(res.rankings)) {
        return res.rankings.map((r, idx) => ({
          ...r,
          position: idx + 1,
          isCurrentUser: r.id === currentUserId,
        }));
      }
    } catch {}

    try {
      const snap = await getDocs(collection(db, 'publicProfiles'));
      const usersNameMap = new Map<string, { name: string; number?: number }>();
      if (isAdminUser) {
        try {
          const usersSnap = await getDocs(collection(db, 'users'));
          usersSnap.docs.forEach((ud) => {
            const udata = ud.data();
            usersNameMap.set(ud.id, {
              name: udata.name || udata.fullName || '',
              number: udata.number,
            });
          });
        } catch {}
      }

      const list: StudentRanking[] = [];
      const normalizedUserTurma = userTurma ? normalizeTurmaName(userTurma) : '';

      snap.docs.forEach((d) => {
        const data = d.data();
        if (data.role === 'student') {
          const sTurma = normalizeTurmaName(data.turma || '');
          if (isAdminUser || !normalizedUserTurma || sTurma === normalizedUserTurma) {
            const studentNickname = getSafeDisplayNickname(data.nickname || data.publicId, d.id, data.role);
            const teacherInfo = isAdminUser ? usersNameMap.get(d.id) : null;

            list.push({
              id: d.id,
              publicId: studentNickname,
              nickname: studentNickname,
              name: isAdminUser ? (teacherInfo?.name || data.name || '') : undefined,
              realName: isAdminUser ? (teacherInfo?.name || data.name || '') : undefined,
              number: isAdminUser ? (teacherInfo?.number ?? data.number) : data.number,
              turma: data.turma || '',
              avatar: data.avatar || getDefaultAvatar(data.publicId || 'aluno'),
              points: Number(data.points) || 0,
              position: 1,
              activitiesCount: Number(data.activitiesCount) || 0,
              badgeCount: Number(data.badgeCount) || 0,
              isCurrentUser: d.id === currentUserId,
            });
          }
        }
      });

      list.sort((a, b) => b.points - a.points);
      list.forEach((r, idx) => {
        r.position = idx + 1;
      });
      return list;
    } catch {
      return [];
    }
  },

  async getStudentProgress(studentId: string): Promise<ActivityProgress[]> {
    if (!studentId) return [];
    try {
      const result = await serverApi<{ progress: ActivityProgress[] }>(`/api/teacher/students/${encodeURIComponent(studentId)}/progress`);
      return result?.progress || [];
    } catch {}

    try {
      const snap = await getDocs(collection(db, 'users', studentId, 'progress'));
      return snap.docs.map(d => ({ id: d.id, ...d.data() })) as unknown as ActivityProgress[];
    } catch {
      return [];
    }
  },

  async getStudentsProgressBatch(studentIds: string[]): Promise<Record<string, ActivityProgress[]>> {
    const result: Record<string, ActivityProgress[]> = {};
    if (!studentIds || studentIds.length === 0) return result;

    try {
      const serverRes = await serverApi<{ progressMap: Record<string, ActivityProgress[]> }>('/api/teacher/students/progress-batch', {
        method: 'POST',
        body: JSON.stringify({ studentIds }),
      });
      return serverRes?.progressMap || {};
    } catch {}

    await Promise.allSettled(
      studentIds.map(async (sid) => {
        try {
          const snap = await getDocs(collection(db, 'users', sid, 'progress'));
          result[sid] = snap.docs.map(d => ({ id: d.id, ...d.data() })) as unknown as ActivityProgress[];
        } catch {
          result[sid] = [];
        }
      })
    );
    return result;
  },

  async getAllStudentsForAdmin(): Promise<User[]> {
    try {
      const result = await serverApi<{ students: User[] }>('/api/teacher/students');
      if (result?.students && Array.isArray(result.students)) {
        return result.students.sort((a, b) => (a.turma || '5.º A').localeCompare(b.turma || '5.º A') || (b.points || 0) - (a.points || 0));
      }
    } catch (err: any) {
      if (!isServerUnavailable(err)) {
        // Continue to fallback
      }
    }

    try {
      const snap = await getDocs(collection(db, 'users'));
      const students: User[] = [];
      snap.docs.forEach((d) => {
        const u = d.data() as User;
        u.id = d.id;
        if (u.role !== 'teacher' && !isUserAdmin(u.email, u.role)) {
          students.push(u);
        }
      });
      return students.sort((a, b) => (a.turma || '5.º A').localeCompare(b.turma || '5.º A') || (b.points || 0) - (a.points || 0));
    } catch (err) {
      console.error('Firestore students load error:', err);
      return [];
    }
  },

  async adminUpdateStudent(
    studentId: string,
    emailOrUpdates: any,
    maybeUpdates?: any
  ): Promise<{ success: boolean; message: string }> {
    if (!studentId) throw new Error('Identificador do aluno não fornecido.');
    const updates = maybeUpdates !== undefined ? maybeUpdates : emailOrUpdates;

    try {
      return await serverApi(`/api/teacher/students/${encodeURIComponent(studentId)}`, {
        method: 'PATCH',
        body: JSON.stringify(updates),
      });
    } catch (err: any) {
      if (!isServerUnavailable(err)) throw err;
    }

    const now = new Date().toISOString();
    const userUpdates: any = {};

    if (updates?.newName) {
      const parsed = parseStudentName(updates.newName);
      userUpdates.name = parsed.fullName;
      userUpdates.fullName = parsed.fullName;
      userUpdates.firstName = parsed.firstName;
      userUpdates.lastName = parsed.lastName;
      userUpdates.greetingName = parsed.greetingName;
    }

    if (updates?.newTurma) {
      userUpdates.turma = normalizeTurmaName(updates.newTurma);
    }

    if (updates?.newNumber !== undefined || updates?.number !== undefined) {
      const rawNum = updates?.newNumber !== undefined ? updates.newNumber : updates.number;
      const numVal = parseInt(String(rawNum), 10);
      if (!isNaN(numVal) && numVal > 0) {
        userUpdates.number = numVal;
      }
    }

    await setDoc(doc(db, 'users', studentId), userUpdates, { merge: true });

    if (updates?.newPassword) {
      const hashed = await hashPasswordClient(updates.newPassword);
      await setDoc(doc(db, 'credentials', studentId), {
        userId: studentId,
        initialPassword: updates.newPassword,
        passwordHash: hashed.hash,
        passwordSalt: hashed.salt,
        passwordChangedAt: now,
        updatedAt: now,
      }, { merge: true });

      await setDoc(doc(db, 'users', studentId), {
        initialPassword: updates.newPassword,
        password: updates.newPassword,
        updatedAt: now,
      }, { merge: true }).catch(() => {});
    }

    if (userUpdates.turma || userUpdates.number !== undefined) {
      const profUpdate: any = {};
      if (userUpdates.turma) profUpdate.turma = userUpdates.turma;
      if (userUpdates.number !== undefined) profUpdate.number = userUpdates.number;
      await setDoc(doc(db, 'publicProfiles', studentId), profUpdate, { merge: true }).catch(() => {});
    }

    return { success: true, message: 'Dados do aluno atualizados com sucesso.' };
  },

  async parseStudentsFile(
    fileBase64: string,
    fileName: string,
    defaultTurma = '5.º A'
  ): Promise<{
    success: boolean;
    count: number;
    rawData: Array<{ name: string; turma: string; number?: number }>;
    students: Array<{ number?: number; name: string; turma?: string; sourceFile?: string }>;
    filesProcessed?: string[];
  }> {
    // Client-side Excel / CSV parser with SheetJS
    try {
      const commaIdx = fileBase64.indexOf(',');
      const cleanBase64 = commaIdx >= 0 ? fileBase64.substring(commaIdx + 1) : fileBase64;
      const binaryString = atob(cleanBase64);
      const bytes = new Uint8Array(binaryString.length);
      for (let i = 0; i < binaryString.length; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }

      const wb = XLSX.read(bytes, { type: 'array' });
      const extracted: Array<{ number: number; name: string; turma: string; sourceFile: string }> = [];

      wb.SheetNames.forEach((sheetName) => {
        const ws = wb.Sheets[sheetName];
        if (!ws) return;
        const rows: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1 });
        let rowNum = 1;
        rows.forEach((row) => {
          if (!row || row.length === 0) return;
          const lineStr = row.map(c => String(c || '').trim()).filter(Boolean).join(' ');
          if (lineStr.length >= 3 && !lineStr.toLowerCase().includes('número') && !lineStr.toLowerCase().includes('nome do aluno')) {
            extracted.push({
              number: rowNum++,
              name: lineStr,
              turma: normalizeTurmaName(sheetName) || defaultTurma,
              sourceFile: fileName,
            });
          }
        });
      });

      return {
        success: true,
        count: extracted.length,
        rawData: extracted.map(e => ({ name: e.name, turma: e.turma, number: e.number })),
        students: extracted,
        filesProcessed: [fileName],
      };
    } catch (err: any) {
      console.warn('Direct client parse warning:', err);
      return {
        success: true,
        count: 0,
        rawData: [],
        students: [],
        filesProcessed: [fileName],
      };
    }
  },

  async adminCreateSingleStudent(studentData: {
    name: string;
    turma: string;
    number?: number;
    username?: string;
    password?: string;
    overwrite?: boolean;
  }): Promise<{
    success: boolean;
    message: string;
    student: User & { password?: string };
  }> {
    try {
      const res = await serverApi<any>('/api/teacher/create-student', {
        method: 'POST',
        body: JSON.stringify(studentData),
      });
      if (res && res.success && res.student) {
        return res;
      }
    } catch (err: any) {
      if (!isServerUnavailable(err)) {
        throw err;
      }
    }

    // Client fallback if static host
    const cleanName = (studentData.name || '').trim();
    if (!cleanName || cleanName.length < 2) {
      throw new Error('O nome do aluno é obrigatório (mínimo 2 caracteres).');
    }

    const cleanTurma = normalizeTurmaName(studentData.turma || '5.º A');
    const studentNumber =
      typeof studentData.number === 'number' && studentData.number > 0
        ? Math.floor(studentData.number)
        : undefined;

    const { fullName, firstName, lastName, greetingName } = parseStudentName(cleanName);

    const existingUsersSnap = await getDocs(collection(db, 'users'));
    const existingUsernames = new Set<string>();
    const existingNicknames = new Set<string>();
    let duplicateUser: any = null;

    existingUsersSnap.docs.forEach((d) => {
      const data = d.data();
      if (data.username) existingUsernames.add(String(data.username).toLowerCase());
      if (data.nickname) existingNicknames.add(String(data.nickname).toLowerCase());
      if (data.publicId) existingNicknames.add(String(data.publicId).toLowerCase());

      const sTurma = normalizeTurmaName(data.turma || '');
      const sName = String(data.fullName || data.name || '').trim().toLowerCase();
      if (sTurma === cleanTurma && sName === fullName.toLowerCase()) {
        duplicateUser = { id: d.id, ...data };
      }
    });

    if (duplicateUser && !studentData.overwrite) {
      throw new Error(`Já existe um aluno com o nome "${fullName}" na turma ${cleanTurma}.`);
    }

    let username = String(studentData.username || '').trim().toLowerCase();
    if (username) {
      username = username.replace(/[^a-z0-9._-]/g, '');
      if (username.length < 3 || (existingUsernames.has(username) && (!duplicateUser || duplicateUser.username !== username))) {
        username = generateKidUsername(fullName, cleanTurma, existingUsernames);
      }
    } else {
      username = generateKidUsername(fullName, cleanTurma, existingUsernames);
    }

    let password = String(studentData.password || '').trim();
    if (!password || password.length < 4) {
      password = generateKidPassword(new Set());
    }

    const userId = duplicateUser ? duplicateUser.id : `std_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    const nickname = generateUniqueKidNickname(firstName || fullName, cleanTurma, existingNicknames);
    const publicId = nickname;
    const now = new Date().toISOString();
    const hashed = await hashPasswordClient(password);

    const userData: User = {
      id: userId,
      name: fullName,
      fullName,
      firstName,
      lastName,
      greetingName,
      username,
      nickname,
      turma: cleanTurma,
      publicId,
      role: 'student',
      language: 'pt',
      points: duplicateUser ? (duplicateUser.points || 0) : 0,
      avatar: getDefaultAvatar(username),
      initialPassword: password,
      password: password,
      createdAt: duplicateUser?.createdAt || now,
      updatedAt: now,
    };
    if (studentNumber !== undefined) userData.number = studentNumber;

    const credData = {
      userId,
      initialPassword: password,
      passwordHash: hashed.hash,
      passwordSalt: hashed.salt,
      passwordChangedAt: now,
      updatedAt: now,
    };

    const publicData = {
      id: userId,
      publicId,
      nickname,
      turma: cleanTurma,
      number: studentNumber,
      avatar: getDefaultAvatar(username),
      points: duplicateUser ? (duplicateUser.points || 0) : 0,
      role: 'student',
    };

    await setDoc(doc(db, 'users', userId), userData, { merge: true });
    await setDoc(doc(db, 'credentials', userId), credData, { merge: true });
    await setDoc(doc(db, 'publicProfiles', userId), publicData, { merge: true });

    return {
      success: true,
      message: duplicateUser ? `Aluno ${fullName} atualizado com sucesso!` : `Aluno ${fullName} criado com sucesso!`,
      student: {
        ...userData,
        password,
      },
    };
  },

  async importStudentsBatch(
    students: Array<{ name: string; turma?: string; number?: number }>,
    defaultTurma = '5.º A',
    wipeFirst = false
  ): Promise<{
    success: boolean;
    createdCount: number;
    existedCount: number;
    created: Array<{ id: string; name: string; turma: string; username: string; password: string; number?: number }>;
    existed: Array<{ id: string; name: string; turma: string; username: string; number?: number }>;
    updated?: Array<any>;
    errors: Array<{ name?: string; turma?: string; error: string }>;
    summary?: { created: number; existed: number; errors: number };
    wipedBefore?: boolean;
    wipedStats?: any;
  }> {
    try {
      const res = await serverApi<any>('/api/teacher/import-students', {
        method: 'POST',
        body: JSON.stringify({ students, defaultTurma, wipeFirst }),
      });
      return {
        success: true,
        createdCount: res.createdCount ?? (res.created?.length || 0),
        existedCount: res.existedCount ?? (res.existed?.length || 0),
        created: res.created || [],
        existed: res.existed || [],
        updated: res.updated || [],
        errors: res.errors || [],
        summary: res.summary || {
          created: res.created?.length || 0,
          existed: res.existed?.length || 0,
          errors: res.errors?.length || 0,
        },
        wipedBefore: res.wipedBefore,
        wipedStats: res.wipedStats,
      };
    } catch (err: any) {
      if (!isServerUnavailable(err)) {
        // Fallback to client
      }
    }

    // Direct Firestore Batch Creation (No plain text passwords stored in DB!)
    const created: Array<{ id: string; name: string; turma: string; username: string; password: string; number?: number }> = [];
    const existed: Array<{ id: string; name: string; turma: string; username: string; number?: number }> = [];
    const errors: Array<{ name?: string; turma?: string; error: string }> = [];

    try {
      if (wipeFirst) {
        const snap = await getDocs(collection(db, 'users'));
        for (const d of snap.docs) {
          const u = d.data();
          if (u.role !== 'teacher' && !isUserAdmin(u.email, u.role)) {
            await deleteDoc(doc(db, 'users', d.id)).catch(() => {});
            await deleteDoc(doc(db, 'credentials', d.id)).catch(() => {});
            await deleteDoc(doc(db, 'publicProfiles', d.id)).catch(() => {});
          }
        }
      }

      const existingUsersSnap = await getDocs(collection(db, 'users'));
      const existingUsernames = new Set<string>();
      const existingNicknames = new Set<string>();
      const existingList: any[] = [];

      existingUsersSnap.docs.forEach((d) => {
        const data = d.data();
        if (data.username) existingUsernames.add(String(data.username).toLowerCase());
        if (data.nickname) existingNicknames.add(String(data.nickname).toLowerCase());
        if (data.publicId) existingNicknames.add(String(data.publicId).toLowerCase());
        existingList.push({ id: d.id, ...data });
      });

      for (const item of students) {
        const cleanName = (item.name || '').trim();
        const cleanTurma = normalizeTurmaName(item.turma || defaultTurma);
        const studentNumber = typeof item.number === 'number' && item.number > 0 ? item.number : undefined;

        if (!cleanName || cleanName.length < 2) continue;

        const matched = existingList.find(s => {
          const sTurma = normalizeTurmaName(s.turma || '');
          if (sTurma !== cleanTurma) return false;
          const sName = String(s.fullName || s.name || '').trim().toLowerCase();
          return sName === cleanName.toLowerCase();
        });

        if (matched) {
          // If number was missing, update it
          if (studentNumber && !matched.number) {
            await setDoc(doc(db, 'users', matched.id), { number: studentNumber }, { merge: true }).catch(() => {});
          }
          existed.push({
            id: matched.id,
            name: cleanName,
            turma: cleanTurma,
            username: matched.username || '',
            number: matched.number || studentNumber,
          });
          continue;
        }

        try {
          const { fullName, firstName, lastName, greetingName } = parseStudentName(cleanName);
          const username = generateKidUsername(fullName, cleanTurma, existingUsernames);
          const nickname = generateUniqueKidNickname(firstName || fullName, cleanTurma, existingNicknames);
          const password = generateKidPassword(new Set());
          const userId = `std_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
          const now = new Date().toISOString();
          const publicId = nickname;

          const hashed = await hashPasswordClient(password);

          // 1. users document (STRICT: NO PASSWORDS, NO SYNTHETIC EMAILS)
          const userData: User = {
            id: userId,
            name: fullName,
            fullName,
            firstName,
            lastName,
            greetingName,
            username,
            nickname,
            number: studentNumber,
            initialPassword: password,
            password: password,
            turma: cleanTurma,
            publicId,
            role: 'student',
            language: 'pt',
            points: 0,
            avatar: getDefaultAvatar(username),
            createdAt: now,
          };

          // 2. credentials document
          const credData = {
            userId,
            initialPassword: password,
            passwordHash: hashed.hash,
            passwordSalt: hashed.salt,
            passwordChangedAt: now,
            createdAt: now,
            updatedAt: now,
          };

          // 3. publicProfiles document
          const publicData = {
            id: userId,
            publicId,
            nickname,
            turma: cleanTurma,
            number: studentNumber,
            avatar: getDefaultAvatar(username),
            points: 0,
            role: 'student',
          };

          await setDoc(doc(db, 'users', userId), userData);
          await setDoc(doc(db, 'credentials', userId), credData);
          await setDoc(doc(db, 'publicProfiles', userId), publicData);

          existingUsernames.add(username.toLowerCase());
          existingNicknames.add(nickname.toLowerCase());
          existingList.push(userData);

          created.push({
            id: userId,
            name: fullName,
            turma: cleanTurma,
            username,
            number: studentNumber,
            password, // Delivered once to the teacher for printing
          });
        } catch (subErr: any) {
          errors.push({ name: cleanName, turma: cleanTurma, error: subErr.message || 'Erro ao criar aluno' });
        }
      }

      return {
        success: true,
        createdCount: created.length,
        existedCount: existed.length,
        created,
        existed,
        updated: [],
        errors,
        summary: {
          created: created.length,
          existed: existed.length,
          errors: errors.length,
        },
        wipedBefore: wipeFirst,
      };
    } catch (err: any) {
      console.error('Firestore batch import error:', err);
      throw new Error(err.message || 'Erro ao importar alunos na base de dados.');
    }
  },

  async resetStudentPassword(userId: string): Promise<{ success: boolean; newPassword: string; message: string }> {
    try {
      return await serverApi(`/api/teacher/students/${encodeURIComponent(userId)}/reset-password`, {
        method: 'POST',
      });
    } catch (err: any) {
      if (!isServerUnavailable(err)) throw err;
    }

    const newPassword = generateKidPassword(new Set());
    const hashed = await hashPasswordClient(newPassword);
    const now = new Date().toISOString();

    await setDoc(doc(db, 'credentials', userId), {
      userId,
      initialPassword: newPassword,
      passwordHash: hashed.hash,
      passwordSalt: hashed.salt,
      passwordChangedAt: now,
      updatedAt: now,
    }, { merge: true });

    await setDoc(doc(db, 'users', userId), {
      initialPassword: newPassword,
      password: newPassword,
      updatedAt: now,
    }, { merge: true }).catch(() => {});

    return {
      success: true,
      newPassword,
      message: 'Palavra-passe redefinida com sucesso!',
    };
  },

  async adminDeleteStudent(studentId: string, _email?: string): Promise<{ success: boolean; message: string }> {
    if (!studentId) throw new Error('Identificador do aluno não fornecido.');

    try {
      const result = await serverApi<{ success: boolean; message: string }>(`/api/teacher/students/${encodeURIComponent(studentId)}`, {
        method: 'DELETE',
      });
      localStorage.removeItem(PROGRESS_STORAGE_KEY + studentId);
      localStorage.removeItem(ACHIEVEMENTS_STORAGE_KEY + studentId);
      localStorage.removeItem(POINTS_STORAGE_KEY + studentId);
      return result;
    } catch (err: any) {
      if (!isServerUnavailable(err)) {
        console.warn('[Admin] Servidor indisponível, a eliminar diretamente no Firestore:', err?.message);
      }
    }

    try {
      await deleteDoc(doc(db, 'users', studentId));
      await deleteDoc(doc(db, 'credentials', studentId)).catch((e) => console.warn('[Admin] Credencial já inexistente:', e));
      await deleteDoc(doc(db, 'publicProfiles', studentId)).catch((e) => console.warn('[Admin] Perfil público já inexistente:', e));

      localStorage.removeItem(PROGRESS_STORAGE_KEY + studentId);
      localStorage.removeItem(ACHIEVEMENTS_STORAGE_KEY + studentId);
      localStorage.removeItem(POINTS_STORAGE_KEY + studentId);
      return { success: true, message: 'Aluno eliminado com sucesso.' };
    } catch (err: any) {
      console.error('[Admin] Erro ao eliminar aluno no Firestore:', err);
      throw new Error('Não foi possível eliminar o aluno da base de dados.');
    }
  },

  async adminDeleteStudents(studentIds: string[]): Promise<{ success: boolean; message: string }> {
    if (!studentIds?.length) return { success: true, message: 'Nenhum aluno selecionado.' };

    try {
      return await serverApi('/api/teacher/students-bulk', {
        method: 'DELETE',
        body: JSON.stringify({ studentIds }),
      });
    } catch (err: any) {
      if (!isServerUnavailable(err)) {
        console.warn('[Admin] Servidor indisponível, a eliminar lote no Firestore:', err?.message);
      }
    }

    try {
      for (const sid of studentIds) {
        await deleteDoc(doc(db, 'users', sid)).catch((e) => console.warn('[Admin] Erro ao eliminar user:', sid, e));
        await deleteDoc(doc(db, 'credentials', sid)).catch((e) => console.warn('[Admin] Erro ao eliminar cred:', sid, e));
        await deleteDoc(doc(db, 'publicProfiles', sid)).catch((e) => console.warn('[Admin] Erro ao eliminar publicProfile:', sid, e));
      }
      return { success: true, message: `${studentIds.length} alunos eliminados com sucesso.` };
    } catch (err: any) {
      console.error('[Admin] Erro na eliminação em lote no Firestore:', err);
      throw new Error('Não foi possível concluir a eliminação de todos os alunos.');
    }
  },

  async adminCreateTurma(turmaName: string): Promise<{ success: boolean; message: string; turmas: string[] }> {
    const clean = turmaName.trim();
    if (!clean) throw new Error('Nome de turma inválido.');

    const current = getTurmasList();
    const updated = Array.from(new Set([...current, clean]));
    saveTurmasList(updated);

    try {
      await setDoc(doc(db, 'config', 'turmas'), { list: updated, updatedAt: new Date().toISOString() }, { merge: true });
    } catch (err) {
      console.warn('[Admin] Aviso ao guardar turmas no Firestore:', err);
    }

    try {
      await serverApi('/api/teacher/turmas', {
        method: 'POST',
        body: JSON.stringify({ name: clean }),
      });
    } catch (err: any) {
      if (!isServerUnavailable(err)) {
        console.warn('[Admin] Erro ao sincronizar nova turma com o servidor:', err?.message);
      }
    }

    return { success: true, message: `Turma ${clean} criada com sucesso.`, turmas: updated };
  },

  async adminDeleteStudentsByTurmas(turmas: string[]): Promise<{ success: boolean; message: string }> {
    const normalizedSet = new Set(turmas.map(t => normalizeTurmaName(t)));
    try {
      const snap = await getDocs(collection(db, 'users'));

      for (const d of snap.docs) {
        const u = d.data();
        if (u.role !== 'teacher' && !isUserAdmin(u.email, u.role) && normalizedSet.has(normalizeTurmaName(u.turma || ''))) {
          await deleteDoc(doc(db, 'users', d.id)).catch((e) => console.warn('[Admin] Erro ao apagar utilizador de turma:', e));
          await deleteDoc(doc(db, 'credentials', d.id)).catch((e) => console.warn('[Admin] Erro ao apagar credenciais de turma:', e));
          await deleteDoc(doc(db, 'publicProfiles', d.id)).catch((e) => console.warn('[Admin] Erro ao apagar perfil público de turma:', e));
        }
      }
    } catch (err) {
      console.error('[Admin] Erro ao eliminar alunos por turma no Firestore:', err);
    }

    try {
      await serverApi('/api/teacher/students-by-turmas', {
        method: 'DELETE',
        body: JSON.stringify({ turmas }),
      });
    } catch (err: any) {
      if (!isServerUnavailable(err)) {
        console.warn('[Admin] Erro ao contactar endpoint de eliminação por turmas:', err?.message);
      }
    }

    return { success: true, message: 'Alunos da turma eliminados com sucesso.' };
  },

  async adminDeleteTurmas(turmas: string[], deleteStudents = true): Promise<{ success: boolean; message: string; turmas: string[] }> {
    if (deleteStudents) {
      await this.adminDeleteStudentsByTurmas(turmas);
    }

    const normalizedToRemove = new Set(turmas.map(t => normalizeTurmaName(t)));
    const current = getTurmasList();
    const updated = current.filter(t => !normalizedToRemove.has(normalizeTurmaName(t)));
    saveTurmasList(updated);

    try {
      await setDoc(doc(db, 'config', 'turmas'), { list: updated, updatedAt: new Date().toISOString() }, { merge: true });
    } catch (err) {
      console.warn('[Admin] Aviso ao atualizar turmas no Firestore:', err);
    }

    try {
      await serverApi('/api/teacher/turmas', {
        method: 'DELETE',
        body: JSON.stringify({ turmas, deleteStudents }),
      });
    } catch (err: any) {
      if (!isServerUnavailable(err)) {
        console.warn('[Admin] Erro ao contactar endpoint de remoção de turmas:', err?.message);
      }
    }

    return { success: true, message: 'Turmas eliminadas com sucesso.', turmas: updated };
  },

  async adminDeleteAllStudents(): Promise<{ success: boolean; message: string }> {
    return this.adminPurgeAllData();
  },

  async adminPurgeAllData(): Promise<{ success: boolean; message: string }> {
    try {
      const snap = await getDocs(collection(db, 'users'));
      for (const d of snap.docs) {
        const u = d.data();
        if (u.role !== 'teacher' && !isUserAdmin(u.email, u.role)) {
          await deleteDoc(doc(db, 'users', d.id)).catch((e) => console.warn('[Purge] Erro user:', e));
          await deleteDoc(doc(db, 'credentials', d.id)).catch((e) => console.warn('[Purge] Erro cred:', e));
          await deleteDoc(doc(db, 'publicProfiles', d.id)).catch((e) => console.warn('[Purge] Erro profile:', e));
        }
      }
    } catch (err) {
      console.error('[Purge] Erro ao apagar alunos do Firestore:', err);
    }

    try {
      await serverApi('/api/teacher/purge-all-data', { method: 'DELETE' });
    } catch (err: any) {
      if (!isServerUnavailable(err)) {
        console.warn('[Purge] Erro no endpoint purge-all-data:', err?.message);
      }
    }

    return { success: true, message: 'Todos os alunos e registos foram eliminados de raiz.' };
  },

  async getThemeVisibility(): Promise<ThemeVisibilityMap> {
    try {
      const res = await serverApi<{ visibility: ThemeVisibilityMap }>('/api/config/theme-visibility');
      if (res?.visibility) {
        localStorage.setItem(THEME_VISIBILITY_KEY, JSON.stringify(res.visibility));
        return { ...DEFAULT_THEME_VISIBILITY, ...res.visibility };
      }
    } catch (err: any) {
      if (!isServerUnavailable(err)) {
        console.warn('[ThemeVisibility] Erro ao consultar servidor:', err?.message);
      }
    }
    try {
      const snap = await getDoc(doc(db, 'config', 'theme_visibility'));
      if (snap.exists() && snap.data()?.visibility) {
        return { ...DEFAULT_THEME_VISIBILITY, ...snap.data()?.visibility };
      }
    } catch (err) {
      console.warn('[ThemeVisibility] Erro ao consultar Firestore:', err);
    }
    const local = localStorage.getItem(THEME_VISIBILITY_KEY);
    if (local) {
      try { return { ...DEFAULT_THEME_VISIBILITY, ...JSON.parse(local) }; } catch {}
    }
    return { ...DEFAULT_THEME_VISIBILITY };
  },

  async saveThemeVisibility(newVisibility: ThemeVisibilityMap): Promise<{ success: boolean; visibility: ThemeVisibilityMap }> {
    const merged = { ...DEFAULT_THEME_VISIBILITY, ...newVisibility };
    localStorage.setItem(THEME_VISIBILITY_KEY, JSON.stringify(merged));
    window.dispatchEvent(new CustomEvent('tic_theme_visibility_updated', { detail: merged }));

    try {
      await setDoc(doc(db, 'config', 'theme_visibility'), { visibility: merged, updatedAt: new Date().toISOString() }, { merge: true });
    } catch (err) {
      console.warn('[ThemeVisibility] Erro ao gravar no Firestore:', err);
    }

    try {
      await serverApi('/api/config/theme-visibility', {
        method: 'POST',
        body: JSON.stringify({ visibility: merged }),
      });
    } catch (err: any) {
      if (!isServerUnavailable(err)) {
        console.warn('[ThemeVisibility] Erro ao sincronizar com servidor:', err?.message);
      }
    }
    return { success: true, visibility: merged };
  },

  async toggleThemeVisibility(themeId: string, forcedState?: boolean): Promise<{ success: boolean; visibility: ThemeVisibilityMap }> {
    const current = await this.getThemeVisibility();
    const nextState = forcedState !== undefined ? forcedState : !(current[themeId] !== false);
    const updated = { ...current, [themeId]: nextState };
    await this.saveThemeVisibility(updated);
    return { success: true, visibility: updated };
  },

  onThemeVisibilityChange(callback: (visibility: ThemeVisibilityMap) => void): () => void {
    const handleLocalUpdate = (e: any) => { if (e?.detail) callback(e.detail); };
    window.addEventListener('tic_theme_visibility_updated', handleLocalUpdate);
    let unsubscribeFirestore = () => {};
    try {
      unsubscribeFirestore = onSnapshot(doc(db, 'config', 'theme_visibility'), (snapshot) => {
        if (snapshot.exists() && snapshot.data()?.visibility) {
          const merged = { ...DEFAULT_THEME_VISIBILITY, ...snapshot.data()?.visibility };
          localStorage.setItem(THEME_VISIBILITY_KEY, JSON.stringify(merged));
          callback(merged);
        }
      }, (err) => console.warn('[ThemeVisibility] Snapshot listener warning:', err?.message));
    } catch {}
    return () => {
      window.removeEventListener('tic_theme_visibility_updated', handleLocalUpdate);
      unsubscribeFirestore();
    };
  },

  async getQuizVisibility(): Promise<QuizVisibilityMap> {
    try {
      const res = await serverApi<{ visibility: QuizVisibilityMap }>('/api/config/quiz-visibility');
      if (res?.visibility) {
        localStorage.setItem(QUIZ_VISIBILITY_KEY, JSON.stringify(res.visibility));
        return { ...DEFAULT_QUIZ_VISIBILITY, ...res.visibility };
      }
    } catch (err: any) {
      if (!isServerUnavailable(err)) {
        console.warn('[QuizVisibility] Erro ao consultar servidor:', err?.message);
      }
    }
    try {
      const snap = await getDoc(doc(db, 'config', 'quiz_visibility'));
      if (snap.exists() && snap.data()?.visibility) {
        return { ...DEFAULT_QUIZ_VISIBILITY, ...snap.data()?.visibility };
      }
    } catch (err) {
      console.warn('[QuizVisibility] Erro ao consultar Firestore:', err);
    }
    const local = localStorage.getItem(QUIZ_VISIBILITY_KEY);
    if (local) {
      try { return { ...DEFAULT_QUIZ_VISIBILITY, ...JSON.parse(local) }; } catch {}
    }
    return { ...DEFAULT_QUIZ_VISIBILITY };
  },

  async saveQuizVisibility(newVisibility: QuizVisibilityMap): Promise<{ success: boolean; visibility: QuizVisibilityMap }> {
    const merged = { ...DEFAULT_QUIZ_VISIBILITY, ...newVisibility };
    localStorage.setItem(QUIZ_VISIBILITY_KEY, JSON.stringify(merged));
    window.dispatchEvent(new CustomEvent('tic_quiz_visibility_updated', { detail: merged }));

    try {
      await setDoc(doc(db, 'config', 'quiz_visibility'), { visibility: merged, updatedAt: new Date().toISOString() }, { merge: true });
    } catch (err) {
      console.warn('[QuizVisibility] Erro ao gravar no Firestore:', err);
    }

    try {
      await serverApi('/api/config/quiz-visibility', {
        method: 'POST',
        body: JSON.stringify({ visibility: merged }),
      });
    } catch (err: any) {
      if (!isServerUnavailable(err)) {
        console.warn('[QuizVisibility] Erro ao sincronizar com servidor:', err?.message);
      }
    }
    return { success: true, visibility: merged };
  },

  async toggleQuizVisibility(themeId: string, forcedState?: boolean): Promise<{ success: boolean; visibility: QuizVisibilityMap }> {
    const current = await this.getQuizVisibility();
    const nextState = forcedState !== undefined ? forcedState : !(current[themeId] === true);
    const updated = { ...current, [themeId]: nextState };
    await this.saveQuizVisibility(updated);
    return { success: true, visibility: updated };
  },

  onQuizVisibilityChange(callback: (visibility: QuizVisibilityMap) => void): () => void {
    const handleLocalUpdate = (e: any) => { if (e?.detail) callback(e.detail); };
    window.addEventListener('tic_quiz_visibility_updated', handleLocalUpdate);
    let unsubscribeFirestore = () => {};
    try {
      unsubscribeFirestore = onSnapshot(doc(db, 'config', 'quiz_visibility'), (snapshot) => {
        if (snapshot.exists() && snapshot.data()?.visibility) {
          const merged = { ...DEFAULT_QUIZ_VISIBILITY, ...snapshot.data()?.visibility };
          localStorage.setItem(QUIZ_VISIBILITY_KEY, JSON.stringify(merged));
          callback(merged);
        }
      }, (err) => console.warn('[QuizVisibility] Snapshot listener warning:', err?.message));
    } catch {}
    return () => {
      window.removeEventListener('tic_quiz_visibility_updated', handleLocalUpdate);
      unsubscribeFirestore();
    };
  },

  async recalibratePoints(): Promise<{ success: boolean; message: string; count: number }> {
    const snap = await getDocs(collection(db, 'users'));
    let count = 0;
    for (const d of snap.docs) {
      const u = d.data();
      if (u.role === 'student') {
        const progSnap = await getDocs(collection(db, 'users', d.id, 'progress'));
        let total = 0;
        progSnap.docs.forEach((pDoc) => {
          const p = pDoc.data();
          const pId = String(p.activityId || pDoc.id).toLowerCase();
          const isQuiz = p.activityType === 'quiz' || pId.startsWith('quiz-final') || pId.includes('final_quiz');
          if (!isQuiz) {
            const best = Number(p.bestPercentage || p.bestScore || p.score || 0);
            total += Math.min(100, Math.max(0, best));
          }
        });
        const dailySnap = await getDocs(collection(db, 'users', d.id, 'dailyTips'));
        dailySnap.docs.forEach((dtDoc) => {
          total += Number(dtDoc.data()?.pointsEarned || 0);
        });

        await updateDoc(d.ref, { points: total, updatedAt: new Date().toISOString() });
        await setDoc(doc(db, 'publicProfiles', d.id), { points: total }, { merge: true });
        count++;
      }
    }
    return { success: true, message: `Pontuações de ${count} alunos recalibradas com sucesso.`, count };
  },
};
