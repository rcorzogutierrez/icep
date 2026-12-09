import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ActivityLogService } from '../../../core/activity-log/activity-log.service';
import { CourseSubjectTeachersService } from '../../../core/courses/course-subject-teachers.service';
import { CourseSubjectsService } from '../../../core/courses/course-subjects.service';
import { CoursesService } from '../../../core/courses/courses.service';
import { isCourseActive } from '../../../core/courses/courses.util';
import { I18nService } from '../../../core/i18n/i18n.service';
import { SubjectsService } from '../../../core/subjects/subjects.service';
import type { Subject } from '../../../core/subjects/subjects.model';
import { ActionMenu } from '../../../shared/components/action-menu/action-menu';
import { Button } from '../../../shared/components/button/button';
import { ConfirmDialog } from '../../../shared/components/confirm-dialog/confirm-dialog';
import { Loading } from '../../../shared/components/loading/loading';
import { Modal } from '../../../shared/components/modal/modal';
import { Select, type SelectOption } from '../../../shared/components/select/select';
import { Page } from '../../../shared/layout/page/page';
import { PageHeader } from '../../../shared/layout/page-header/page-header';
import { ToastService } from '../../../shared/toast/toast.service';

interface SubjectOffering {
  courseId: string;
  courseName: string;
  teacherName: string | null;
}

/** Chip de la columna "Cursos" en la tabla: estado agregado de todas las ofertas de una materia. */
interface SubjectCourseStatus {
  chipClass: string;
  dotClass: string;
  label: string;
  detail: string | null;
  detailFull: string;
}

const ACTIVE_CHIP_CLASS = 'bg-status-active-soft text-status-active';
const ACTIVE_DOT_CLASS = 'bg-status-active';
const NEUTRAL_CHIP_CLASS = 'bg-slate-100 text-text-muted';
const NEUTRAL_DOT_CLASS = 'bg-slate-300';
/** Cuántos nombres de curso se listan antes de resumir el resto en "+N más". */
const MAX_DETAIL_NAMES = 2;

/** Panel de admin: crear/editar materias. Quién las dicta se asigna desde acá (modal "Gestionar") o desde Cursos. */
@Component({
  selector: 'app-admin-subjects',
  standalone: true,
  imports: [
    ActionMenu,
    Button,
    ConfirmDialog,
    Loading,
    Modal,
    NgTemplateOutlet,
    Page,
    PageHeader,
    Select,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './subjects.html',
})
export class AdminSubjects {
  protected readonly subjectsService = inject(SubjectsService);
  protected readonly i18n = inject(I18nService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly coursesService = inject(CoursesService);
  private readonly courseSubjectsService = inject(CourseSubjectsService);
  private readonly courseSubjectTeachersService = inject(CourseSubjectTeachersService);
  private readonly activityLog = inject(ActivityLogService);

  protected readonly name = signal('');
  protected readonly code = signal('');
  protected readonly creating = signal(false);
  protected readonly removingId = signal<string | null>(null);
  protected readonly confirmingRemoveSubject = signal<Subject | null>(null);

  protected readonly editingId = signal<string | null>(null);
  protected readonly editName = signal('');
  protected readonly editCode = signal('');
  protected readonly savingEdit = signal(false);

  protected readonly managingSubject = signal<Subject | null>(null);
  protected readonly addingCourseId = signal<string | undefined>(undefined);
  protected readonly addingToCourse = signal(false);

  /** Cursos donde esta materia ya se dicta, con el nombre del curso y el profesor asignado (si hay). */
  protected readonly offeringsForManaging = computed<SubjectOffering[]>(() => {
    const subject = this.managingSubject();
    if (!subject) {
      return [];
    }
    const courses = this.coursesService.courses();
    const teacherRows = this.courseSubjectTeachersService.rows();
    return this.courseSubjectsService.forSubject(subject.id).map((cs) => ({
      courseId: cs.courseId,
      courseName: courses.find((c) => c.id === cs.courseId)?.name ?? cs.courseId,
      teacherName:
        teacherRows.find((r) => r.courseId === cs.courseId && r.subjectId === subject.id)
          ?.teacherName ?? null,
    }));
  });

  /** Cursos que todavía NO dictan esta materia, para el selector "agregar a un curso nuevo". */
  protected readonly coursesWithoutSubjectOptions = computed<SelectOption<string>[]>(() => {
    const subject = this.managingSubject();
    if (!subject) {
      return [];
    }
    const offeredCourseIds = new Set(
      this.courseSubjectsService.forSubject(subject.id).map((cs) => cs.courseId),
    );
    return this.coursesService
      .courses()
      .filter((course) => !offeredCourseIds.has(course.id))
      .map((course) => ({ value: course.id, label: course.name }));
  });

  /**
   * Estado agregado de las ofertas de una materia para el chip de la columna
   * "Cursos" — evita tener que entrar a "Gestionar" materia por materia para
   * saber cuáles tienen curso cursando hoy. Mismo criterio "fail-open" de
   * vigencia que `activeCourses` en AdminUsers (ver courses.util.ts).
   */
  protected courseStatusFor(subject: Subject): SubjectCourseStatus {
    const courses = this.coursesService.courses();
    const offerings = this.courseSubjectsService.forSubject(subject.id).map((cs) => {
      const course = courses.find((c) => c.id === cs.courseId);
      return {
        name: course?.name ?? cs.courseId,
        active: isCourseActive(course?.endDate ?? null),
      };
    });

    const active = offerings.filter((o) => o.active);
    if (active.length > 0) {
      const names = active.map((o) => o.name);
      return {
        chipClass: ACTIVE_CHIP_CLASS,
        dotClass: ACTIVE_DOT_CLASS,
        label: `${active.length} ${this.i18n.t('adminSubjects', 'coursesActiveLabel')}`,
        detail: this.summarizeNames(names),
        detailFull: names.join(', '),
      };
    }

    const finished = offerings.filter((o) => !o.active);
    if (finished.length > 0) {
      const names = finished.map((o) => o.name);
      return {
        chipClass: NEUTRAL_CHIP_CLASS,
        dotClass: NEUTRAL_DOT_CLASS,
        label: this.i18n.t('adminSubjects', 'coursesNoneActive'),
        detail: this.summarizeNames(names),
        detailFull: names.join(', '),
      };
    }

    return {
      chipClass: NEUTRAL_CHIP_CLASS,
      dotClass: NEUTRAL_DOT_CLASS,
      label: this.i18n.t('adminSubjects', 'coursesUnassigned'),
      detail: null,
      detailFull: '',
    };
  }

  private summarizeNames(names: string[]): string {
    const shown = names.slice(0, MAX_DETAIL_NAMES);
    const extra = names.length - shown.length;
    return extra > 0
      ? `${shown.join(', ')} +${extra} ${this.i18n.t('adminSubjects', 'coursesMoreSuffix')}`
      : shown.join(', ');
  }

  /** El código ya existe en otra materia (comparación case-insensitive, excluyendo `excludeId`). */
  private isCodeTaken(code: string, excludeId?: string): boolean {
    const normalized = code.trim().toUpperCase();
    return this.subjectsService
      .subjects()
      .some((subject) => subject.id !== excludeId && subject.code === normalized);
  }

  protected async onCreate(): Promise<void> {
    if (!this.name().trim() || !this.code().trim()) {
      return;
    }
    if (this.isCodeTaken(this.code())) {
      this.toast.error(this.i18n.t('adminSubjects', 'duplicateCode'));
      return;
    }

    this.creating.set(true);
    try {
      const name = this.name();
      await this.subjectsService.create(name, this.code());
      this.activityLog.log('subject_created', { subjectName: name });
      this.name.set('');
      this.code.set('');
      this.toast.success(this.i18n.t('adminSubjects', 'created'));
    } catch (error) {
      console.error('[AdminSubjects]', error);
      this.toast.error(this.i18n.t('adminSubjects', 'errorGeneric'));
    } finally {
      this.creating.set(false);
    }
  }

  protected startEdit(subject: Subject): void {
    this.editingId.set(subject.id);
    this.editName.set(subject.name);
    this.editCode.set(subject.code);
  }

  protected cancelEdit(): void {
    this.editingId.set(null);
  }

  protected async saveEdit(subject: Subject): Promise<void> {
    if (!this.editName().trim() || !this.editCode().trim()) {
      return;
    }
    if (this.isCodeTaken(this.editCode(), subject.id)) {
      this.toast.error(this.i18n.t('adminSubjects', 'duplicateCode'));
      return;
    }

    this.savingEdit.set(true);
    try {
      await this.subjectsService.update(subject.id, {
        name: this.editName().trim(),
        code: this.editCode().trim().toUpperCase(),
      });
      this.editingId.set(null);
      this.toast.success(this.i18n.t('adminSubjects', 'updated'));
    } catch (error) {
      console.error('[AdminSubjects]', error);
      this.toast.error(this.i18n.t('adminSubjects', 'errorGeneric'));
    } finally {
      this.savingEdit.set(false);
    }
  }

  protected openManage(subject: Subject): void {
    this.managingSubject.set(subject);
    // Si es una materia nueva (sin ninguna oferta todavía) y hay un solo
    // curso disponible para agregarla, preseleccionarlo ahorra un click en
    // el caso más común (recién creaste la materia, tenés un curso en
    // mente) en vez de obligar a elegirlo de una lista de uno solo.
    const options = this.coursesWithoutSubjectOptions();
    this.addingCourseId.set(
      this.offeringsForManaging().length === 0 && options.length === 1
        ? options[0].value
        : undefined,
    );
  }

  protected closeManage(): void {
    this.managingSubject.set(null);
  }

  protected goToOffering(courseId: string): void {
    const subject = this.managingSubject();
    if (!subject) {
      return;
    }
    this.managingSubject.set(null);
    void this.router.navigate(['/subjects', subject.id, 'gradebook', courseId]);
  }

  protected async addToCourse(): Promise<void> {
    const subject = this.managingSubject();
    const courseId = this.addingCourseId();
    if (!subject || !courseId) {
      return;
    }

    this.addingToCourse.set(true);
    try {
      await this.courseSubjectsService.assign(courseId, subject.id, subject.name, subject.code);
      this.toast.success(this.i18n.t('adminSubjects', 'manageAddSuccess'));
      this.goToOffering(courseId);
    } catch (error) {
      console.error('[AdminSubjects]', error);
      this.toast.error(this.i18n.t('adminSubjects', 'errorGeneric'));
    } finally {
      this.addingToCourse.set(false);
    }
  }

  protected async onRemove(subject: Subject): Promise<void> {
    this.removingId.set(subject.id);
    try {
      await this.subjectsService.remove(subject.id);
      this.activityLog.log('subject_deleted', { subjectName: subject.name });
      this.toast.success(this.i18n.t('adminSubjects', 'deleted'));
    } catch (error) {
      console.error('[AdminSubjects]', error);
      this.toast.error(this.i18n.t('adminSubjects', 'errorGeneric'));
    } finally {
      this.removingId.set(null);
    }
  }
}
