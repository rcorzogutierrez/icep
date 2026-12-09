import { Injectable, effect, inject, signal } from '@angular/core';
import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { AuthService } from '../auth/auth.service';
import { CourseStudentsService } from '../courses/course-students.service';
import { FIREBASE_FIRESTORE } from '../firebase/firebase.tokens';
import type { Locale } from '../i18n/translations';
import { UserProfileService } from '../users/user-profile.service';
import { generateInvitationCode } from './invitation-code';
import type { Invitation, InvitableRole } from './invitations.model';

/** Vencimiento de una invitación pendiente: 7 días desde su creación (ver B-04 del audit). */
const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable({ providedIn: 'root' })
export class InvitationsService {
  private readonly firestore = inject(FIREBASE_FIRESTORE);
  private readonly authService = inject(AuthService);
  private readonly userProfileService = inject(UserProfileService);
  private readonly courseStudentsService = inject(CourseStudentsService);

  private readonly _invitations = signal<Invitation[]>([]);
  private readonly _loading = signal(true);

  readonly invitations = this._invitations.asReadonly();
  readonly loading = this._loading.asReadonly();

  constructor() {
    effect((onCleanup) => {
      // Esperar a que resuelva la sesión Y el perfil antes de decidir la
      // query: si no, se puede armar la query de "no admin" con un perfil
      // todavía sin cargar (mismo tipo de carrera que en UserProfileService).
      if (this.authService.initializing() || this.userProfileService.loading()) {
        return;
      }

      const user = this.authService.user();
      const isAdmin = this.userProfileService.isAdmin();

      if (!user) {
        this._invitations.set([]);
        this._loading.set(false);
        return;
      }

      this._loading.set(true);
      const invitationsQuery = isAdmin
        ? query(collection(this.firestore, 'invitations'), orderBy('createdAt', 'desc'))
        : query(
            collection(this.firestore, 'invitations'),
            where('createdBy', '==', user.uid),
            orderBy('createdAt', 'desc'),
          );

      const unsubscribe = onSnapshot(
        invitationsQuery,
        (snapshot) => {
          this._invitations.set(snapshot.docs.map((d) => d.data() as Invitation));
          this._loading.set(false);
        },
        (error) => {
          // Igual que en UsersService: un estudiante dispara un
          // permission-denied esperado acá (ver firestore.rules — "list"
          // es solo staff), en cada sesión — no es un problema, así que no
          // se loguea. Cualquier otra causa sí.
          if (error.code !== 'permission-denied') {
            console.error('[InvitationsService] invitations listener failed:', error);
          }
          this._invitations.set([]);
          this._loading.set(false);
        },
      );

      onCleanup(() => unsubscribe());
    });
  }

  /**
   * Crea una invitación. El caller debe validar antes que el rol y las
   * materias elegidas estén permitidos para su propio rol.
   *
   * `courseId`/`courseName`: solo tiene sentido con rol "student" — liga la
   * invitación a un curso puntual, para matricular automáticamente al
   * canjear (ver `redeemAndCreateProfile`), sin paso manual aparte en
   * Cursos. Pensado para el estudiante que no logra autoinscribirse con el
   * código de clase del curso (ver CourseDetail, pestaña Estudiantes).
   */
  async create(
    email: string,
    role: InvitableRole,
    subjectIds: string[],
    courseId?: string,
    courseName?: string,
  ): Promise<string> {
    const user = this.authService.user();
    if (!user) {
      throw new Error('No hay sesión activa.');
    }

    const code = generateInvitationCode();
    await setDoc(doc(this.firestore, 'invitations', code), {
      code,
      email: email.trim().toLowerCase(),
      role,
      subjectIds: role === 'student' ? subjectIds : [],
      status: 'pending',
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + INVITATION_TTL_MS),
      usedByUid: null,
      usedAt: null,
      ...(role === 'student' && courseId ? { courseId, courseName: courseName ?? '' } : {}),
    });
    return code;
  }

  /**
   * Canjea un código para el uid dado: marca la invitación como usada y
   * devuelve su rol y materias asignadas, o null si el código no existe, ya
   * fue usado, venció, o el email de la sesión actual no coincide con el de
   * la invitación (firestore.rules solo deja leer/canjear al dueño de ese
   * email o a staff, y rechaza canjes vencidos; acá se trata todo eso como
   * "no existe" en vez de dejar propagar el permission-denied). El orden
   * (canjear primero, crear el perfil después) importa: firestore.rules
   * valida la creación de users/{uid} contra la invitación ya comprometida.
   */
  async redeem(
    code: string,
    uid: string,
  ): Promise<{
    role: InvitableRole;
    subjectIds: string[];
    courseId?: string;
    courseName?: string;
  } | null> {
    const ref = doc(this.firestore, 'invitations', code);
    let snapshot;
    try {
      snapshot = await getDoc(ref);
    } catch (error) {
      console.error('[InvitationsService] redeem: could not read invitation:', error);
      return null;
    }
    if (!snapshot.exists() || snapshot.data()['status'] !== 'pending') {
      return null;
    }
    const expiresAt = snapshot.data()['expiresAt'] as Timestamp | undefined;
    if (expiresAt && expiresAt.toMillis() < Date.now()) {
      return null;
    }

    const role = snapshot.data()['role'] as InvitableRole;
    const subjectIds = (snapshot.data()['subjectIds'] as string[] | undefined) ?? [];
    const courseId = snapshot.data()['courseId'] as string | undefined;
    const courseName = snapshot.data()['courseName'] as string | undefined;
    try {
      await updateDoc(ref, { status: 'used', usedByUid: uid, usedAt: serverTimestamp() });
    } catch (error) {
      console.error('[InvitationsService] redeem: could not mark invitation used:', error);
      return null;
    }
    return { role, subjectIds, courseId, courseName };
  }

  revoke(code: string) {
    return updateDoc(doc(this.firestore, 'invitations', code), { status: 'revoked' });
  }

  /** Corrige el email de una invitación todavía pendiente (ej. typo). */
  updateEmail(code: string, email: string) {
    return updateDoc(doc(this.firestore, 'invitations', code), {
      email: email.trim().toLowerCase(),
    });
  }

  remove(code: string) {
    return deleteDoc(doc(this.firestore, 'invitations', code));
  }

  /**
   * Canjea el código y crea el perfil del usuario en un solo paso; si la
   * invitación venía atada a un curso (ver `create`), matricula también de
   * una vez — mismo resultado que el código de clase, con la ventaja de
   * poder dirigirse a un email puntual. true si funcionó.
   */
  async redeemAndCreateProfile(code: string, user: User, locale: Locale): Promise<boolean> {
    const redeemed = await this.redeem(code, user.uid);
    if (!redeemed) {
      return false;
    }
    await this.userProfileService.createFromInvitation(
      user,
      redeemed.role,
      redeemed.subjectIds,
      code,
      locale,
    );
    if (redeemed.courseId) {
      try {
        await this.courseStudentsService.assign(
          redeemed.courseId,
          user.uid,
          user.displayName ?? user.email ?? '',
        );
      } catch (error) {
        // No crítico: el perfil ya quedó creado; en el peor caso un admin
        // tiene que matricularlo a mano desde Cursos (mismo fallback que
        // siempre existió para una invitación sin curso).
        console.error('[InvitationsService] redeem: could not enroll in course:', error);
      }
    }
    return true;
  }
}
