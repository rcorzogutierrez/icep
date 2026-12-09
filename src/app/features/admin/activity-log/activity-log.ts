import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import type { Timestamp } from 'firebase/firestore';
import { ActivityLogService } from '../../../core/activity-log/activity-log.service';
import type { ActivityLogEntry, ActivityLogType } from '../../../core/activity-log/activity-log.model';
import { I18nService } from '../../../core/i18n/i18n.service';
import type { UserHistoryEntry, UserHistoryField } from '../../../core/users/user-history.model';
import { UserHistoryService } from '../../../core/users/user-history.service';
import type { UserRole } from '../../../core/users/users.model';
import { Loading } from '../../../shared/components/loading/loading';
import { Page } from '../../../shared/layout/page/page';
import { PageHeader } from '../../../shared/layout/page-header/page-header';

interface ActivityRow {
  id: string;
  createdAt: Timestamp | null;
  title: string;
  detail: string;
  actorName: string;
}

/**
 * Línea de tiempo única de "qué pasó" para el admin — mezcla `activityLog`
 * (invitaciones, inscripciones manuales, alta/baja de cursos/materias,
 * cuentas borradas) con `userHistory` (cambios de rol/estado, que ya
 * tenía su propia auditoría — ver activity-log.model.ts) en vez de
 * duplicar esa escritura. Solo lee, nada se crea desde acá.
 */
@Component({
  selector: 'app-activity-log',
  standalone: true,
  imports: [DatePipe, Loading, Page, PageHeader],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './activity-log.html',
})
export class ActivityLog {
  protected readonly activityLogService = inject(ActivityLogService);
  protected readonly userHistoryService = inject(UserHistoryService);
  protected readonly i18n = inject(I18nService);

  protected readonly loading = computed(
    () => this.activityLogService.loading() || this.userHistoryService.loading(),
  );

  protected readonly rows = computed<ActivityRow[]>(() => {
    const fromLog = this.activityLogService.entries().map((entry) => this.rowForLogEntry(entry));
    const fromHistory = this.userHistoryService
      .entries()
      .map((entry) => this.rowForHistoryEntry(entry));
    return [...fromLog, ...fromHistory].sort(
      (a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0),
    );
  });

  private rowForLogEntry(entry: ActivityLogEntry): ActivityRow {
    return {
      id: `log_${entry.id}`,
      createdAt: entry.createdAt,
      title: this.titleFor(entry.type),
      detail: this.detailFor(entry),
      actorName: entry.actorName,
    };
  }

  private rowForHistoryEntry(entry: UserHistoryEntry): ActivityRow {
    const title =
      entry.field === 'role'
        ? this.i18n.t('activityLogPage', 'typeRoleChanged')
        : this.i18n.t('activityLogPage', 'typeStatusChanged');
    const detail = `${entry.targetName}: ${this.historyValueLabel(entry.field, entry.previousValue)} → ${this.historyValueLabel(entry.field, entry.newValue)}`;
    return {
      id: `hist_${entry.id}`,
      createdAt: entry.changedAt,
      title,
      detail,
      actorName: entry.changedByName,
    };
  }

  private titleFor(type: ActivityLogType): string {
    switch (type) {
      case 'invitation_created':
        return this.i18n.t('activityLogPage', 'typeInvitationCreated');
      case 'invitation_revoked':
        return this.i18n.t('activityLogPage', 'typeInvitationRevoked');
      case 'course_invitation_created':
        return this.i18n.t('activityLogPage', 'typeCourseInvitationCreated');
      case 'course_invitation_revoked':
        return this.i18n.t('activityLogPage', 'typeCourseInvitationRevoked');
      case 'course_student_assigned':
        return this.i18n.t('activityLogPage', 'typeCourseStudentAssigned');
      case 'course_student_removed':
        return this.i18n.t('activityLogPage', 'typeCourseStudentRemoved');
      case 'course_created':
        return this.i18n.t('activityLogPage', 'typeCourseCreated');
      case 'course_deleted':
        return this.i18n.t('activityLogPage', 'typeCourseDeleted');
      case 'subject_created':
        return this.i18n.t('activityLogPage', 'typeSubjectCreated');
      case 'subject_deleted':
        return this.i18n.t('activityLogPage', 'typeSubjectDeleted');
      case 'user_removed':
        return this.i18n.t('activityLogPage', 'typeUserRemoved');
    }
  }

  private detailFor(entry: ActivityLogEntry): string {
    const courseConnector = this.i18n.t('activityLogPage', 'courseConnector');
    switch (entry.type) {
      case 'invitation_created':
      case 'invitation_revoked':
        return entry.courseName
          ? `${entry.targetEmail} (${courseConnector} ${entry.courseName})`
          : (entry.targetEmail ?? '');
      case 'course_invitation_created':
      case 'course_invitation_revoked':
        return entry.courseName ?? '';
      case 'course_student_assigned':
      case 'course_student_removed':
        return `${entry.targetName} — ${courseConnector} ${entry.courseName}`;
      case 'course_created':
      case 'course_deleted':
        return entry.courseName ?? '';
      case 'subject_created':
      case 'subject_deleted':
        return entry.subjectName ?? '';
      case 'user_removed':
        return entry.targetEmail ? `${entry.targetName} (${entry.targetEmail})` : (entry.targetName ?? '');
    }
  }

  /** `previousValue`/`newValue` quedan crudos en Firestore ('student'/'approved'/...) — mismas etiquetas que ya usa AdminUsers. */
  private historyValueLabel(field: UserHistoryField, value: string): string {
    if (field === 'role') {
      switch (value as UserRole) {
        case 'student':
          return this.i18n.t('adminUsers', 'roleStudent');
        case 'teacher':
          return this.i18n.t('adminUsers', 'roleTeacher');
        case 'admin':
          return this.i18n.t('adminUsers', 'roleAdmin');
      }
    }
    return value === 'rejected'
      ? this.i18n.t('adminUsers', 'statusRejected')
      : this.i18n.t('adminUsers', 'statusApproved');
  }
}
