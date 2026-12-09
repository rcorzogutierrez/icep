import type { Invitation } from './invitations.model';
import type { UserProfile } from '../users/users.model';

/** Una "pending" vencida se trata como no canjeable aunque el status siga "pending" (ver firestore.rules). */
export function isInvitationExpired(invitation: Pick<Invitation, 'status' | 'expiresAt'>): boolean {
  return (
    invitation.status === 'pending' &&
    invitation.expiresAt != null &&
    invitation.expiresAt.toMillis() < Date.now()
  );
}

/** Ya existe una cuenta con ese email (comparación case-insensitive). */
export function isEmailRegistered(users: UserProfile[], email: string): boolean {
  const normalized = email.trim().toLowerCase();
  return users.some((user) => user.email?.toLowerCase() === normalized);
}

/**
 * Ya hay una invitación pendiente y vigente para ese email (comparación
 * case-insensitive) — sin este chequeo, nada impide crear dos invitaciones
 * activas para la misma persona con solo tipear el email de nuevo en el
 * form. `excludeCode` sirve para no comparar una invitación contra sí misma
 * al editarla.
 */
export function isEmailAlreadyInvited(
  invitations: Invitation[],
  email: string,
  excludeCode?: string,
): boolean {
  const normalized = email.trim().toLowerCase();
  return invitations.some(
    (invitation) =>
      invitation.code !== excludeCode &&
      invitation.status === 'pending' &&
      !isInvitationExpired(invitation) &&
      invitation.email.toLowerCase() === normalized,
  );
}
