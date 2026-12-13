import bcrypt from "bcryptjs";
import type { AccountType } from "@prize/types";
import { prisma } from "./db";
import { writeAuditLog } from "./audit";

/** Wrong passwords in a row before the account is locked. */
export const MAX_FAILED_LOGINS = 5;
/** How long the account stays locked. */
export const LOCK_MINUTES = 15;

export type PasswordCheck = "ok" | "invalid" | "locked";

export function isLocked(user: { lockedUntil: Date | null }, now = new Date()) {
  return user.lockedUntil != null && user.lockedUntil > now;
}

/**
 * Checks a password and locks the account for LOCK_MINUTES after
 * MAX_FAILED_LOGINS wrong ones in a row. A locked account refuses even the
 * right password until the time is up. A successful sign-in resets the count.
 */
export async function checkPasswordWithLockout(
  user: {
    id: string;
    passwordHash: string;
    failedLoginCount: number;
    lockedUntil: Date | null;
    organizationId: string;
    accountType: AccountType | string;
  },
  password: string,
  now = new Date()
): Promise<PasswordCheck> {
  if (isLocked(user, now)) return "locked";

  const ok = await bcrypt.compare(password, user.passwordHash);
  if (ok) {
    if (user.failedLoginCount > 0 || user.lockedUntil) {
      await prisma.user.update({
        where: { id: user.id },
        data: { failedLoginCount: 0, lockedUntil: null },
      });
    }
    return "ok";
  }

  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { failedLoginCount: { increment: 1 } },
    select: { failedLoginCount: true },
  });
  if (updated.failedLoginCount < MAX_FAILED_LOGINS) return "invalid";

  const lockedUntil = new Date(now.getTime() + LOCK_MINUTES * 60_000);
  await prisma.user.update({
    where: { id: user.id },
    data: { failedLoginCount: 0, lockedUntil },
  });
  await writeAuditLog({
    organizationId: user.organizationId,
    accountType: user.accountType as AccountType,
    userId: user.id,
    action: "auth.locked",
    entity: "User",
    entityId: user.id,
    newValue: { lockedUntil, attempts: updated.failedLoginCount },
  });
  return "locked";
}
