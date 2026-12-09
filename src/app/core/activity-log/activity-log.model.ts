import type { Timestamp } from 'firebase/firestore';

/**
 * Qué pasó. Deliberadamente NO incluye cambios de rol/estado de cuenta —
 * esos ya tienen su propia auditoría en `userHistory` (ver
 * user-history.model.ts); este log cubre lo que userHistory no cubre:
 * invitaciones, inscripciones manuales a un curso, y alta/baja de
 * cursos/materias. La pantalla de Actividad (ver activity-log.ts) mezcla
 * ambas fuentes en una sola línea de tiempo en vez de duplicar la escritura.
 */
export type ActivityLogType =
  | 'invitation_created'
  | 'invitation_revoked'
  | 'course_invitation_created'
  | 'course_invitation_revoked'
  | 'course_student_assigned'
  | 'course_student_removed'
  | 'course_created'
  | 'course_deleted'
  | 'subject_created'
  | 'subject_deleted'
  | 'user_removed';

/**
 * Documento en Firestore: activityLog/{id}, id autogenerado. Auditoría
 * inmutable (nunca update/delete, mismo criterio que gradeHistory/
 * userHistory) de acciones administrativas que antes no dejaban ningún
 * rastro en la app — la única forma de saber "¿qué pasó?" era que alguien
 * te llamara. Los campos de detalle son todos opcionales y se completan
 * según `type` (ver ACTIVITY_LOG_DETAIL_FIELDS en activity-log.ts para qué
 * campo corresponde a cada tipo).
 */
export interface ActivityLogEntry {
  id: string;
  type: ActivityLogType;
  actorUid: string;
  /** Denormalizado: sigue siendo legible aunque la cuenta del actor se borre después. */
  actorName: string;
  createdAt: Timestamp;
  targetName?: string;
  targetEmail?: string;
  courseName?: string;
  subjectName?: string;
}
