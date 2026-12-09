import { Injectable, effect, inject, signal } from '@angular/core';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { AuthService } from '../auth/auth.service';
import { FIREBASE_FIRESTORE } from '../firebase/firebase.tokens';
import { UserProfileService } from '../users/user-profile.service';
import type { ActivityLogEntry, ActivityLogType } from './activity-log.model';

/** Alcanza y de sobra para una institución de este tamaño; evita que el feed crezca sin límite. */
const MAX_ENTRIES = 300;

/**
 * Registro de actividad administrativa (ver activity-log.model.ts para qué
 * cubre y qué no). Solo admin lee — mismo criterio que userHistory. Cada
 * feature que genera un evento llama a `log()` desde el propio componente
 * (no desde los servicios de dominio, que tienen varios call sites con
 * distinto significado) justo después de que la acción real tuvo éxito.
 * Nunca debe romper el flujo principal si falla: se usa fire-and-forget con
 * console.error, igual que redemptionCount en CourseInvitationsService.
 */
@Injectable({ providedIn: 'root' })
export class ActivityLogService {
  private readonly firestore = inject(FIREBASE_FIRESTORE);
  private readonly authService = inject(AuthService);
  private readonly userProfileService = inject(UserProfileService);

  private readonly _entries = signal<ActivityLogEntry[]>([]);
  private readonly _loading = signal(true);

  readonly entries = this._entries.asReadonly();
  readonly loading = this._loading.asReadonly();

  constructor() {
    effect((onCleanup) => {
      if (this.authService.initializing() || this.userProfileService.loading()) {
        return;
      }

      const user = this.authService.user();
      const isAdmin = this.userProfileService.isAdmin();

      if (!user || !isAdmin) {
        this._entries.set([]);
        this._loading.set(false);
        return;
      }

      this._loading.set(true);
      const entriesQuery = query(
        collection(this.firestore, 'activityLog'),
        orderBy('createdAt', 'desc'),
        limit(MAX_ENTRIES),
      );

      const unsubscribe = onSnapshot(
        entriesQuery,
        (snapshot) => {
          this._entries.set(
            snapshot.docs.map((d) => ({ id: d.id, ...d.data() }) as ActivityLogEntry),
          );
          this._loading.set(false);
        },
        (error) => {
          console.error('[ActivityLogService] activity log listener failed:', error);
          this._entries.set([]);
          this._loading.set(false);
        },
      );

      onCleanup(() => unsubscribe());
    });
  }

  /**
   * Nunca se espera desde el caller como parte crítica del flujo: siempre
   * fire-and-forget con el error solo logueado, para que un fallo acá
   * jamás bloquee ni revierta la acción real que ya tuvo éxito.
   */
  log(
    type: ActivityLogType,
    details: Partial<Pick<ActivityLogEntry, 'targetName' | 'targetEmail' | 'courseName' | 'subjectName'>>,
  ): void {
    const user = this.authService.user();
    if (!user) {
      return;
    }
    const actorName =
      this.userProfileService.profile()?.displayName ?? user.displayName ?? user.email ?? '';
    const ref = doc(collection(this.firestore, 'activityLog'));
    setDoc(ref, {
      type,
      actorUid: user.uid,
      actorName,
      createdAt: serverTimestamp(),
      ...details,
    }).catch((error) => {
      console.error('[ActivityLogService] could not record entry:', error);
    });
  }
}
