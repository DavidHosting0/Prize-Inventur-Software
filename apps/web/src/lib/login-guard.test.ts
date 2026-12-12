import { afterAll, beforeAll, describe, expect, it } from "vitest";
import bcrypt from "bcryptjs";
import { prisma } from "./db";
import { LOCK_MINUTES, MAX_FAILED_LOGINS, checkPasswordWithLockout } from "./login-guard";

describe("login lockout", () => {
  let userId: string;
  const password = "Right-Password-1";

  async function fresh() {
    return prisma.user.findUniqueOrThrow({ where: { id: userId } });
  }

  beforeAll(async () => {
    const hotel = await prisma.hotel.findFirstOrThrow({ where: { slug: "bern" } });
    const role = await prisma.role.findFirstOrThrow({ where: { scope: "HOTEL", code: "ADMIN" } });
    const stamp = Date.now();
    const user = await prisma.user.create({
      data: {
        email: `lockout-${stamp}@test.local`,
        username: `lockout-${stamp}`,
        name: "Lockout Test",
        passwordHash: await bcrypt.hash(password, 4),
        roleId: role.id,
        organizationId: hotel.organizationId,
      },
    });
    userId = user.id;
  });

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("locks after too many wrong passwords and refuses even the right one", async () => {
    for (let i = 1; i < MAX_FAILED_LOGINS; i++) {
      expect(await checkPasswordWithLockout(await fresh(), "wrong")).toBe("invalid");
    }
    expect((await fresh()).failedLoginCount).toBe(MAX_FAILED_LOGINS - 1);
    expect(await checkPasswordWithLockout(await fresh(), "wrong")).toBe("locked");

    const locked = await fresh();
    expect(locked.lockedUntil).not.toBeNull();
    expect(locked.failedLoginCount).toBe(0);
    expect(await checkPasswordWithLockout(locked, password)).toBe("locked");

    const audit = await prisma.auditLog.count({ where: { userId, action: "auth.locked" } });
    expect(audit).toBe(1);
  });

  it("lets the right password in once the lock is over and resets the count", async () => {
    const later = new Date(Date.now() + (LOCK_MINUTES + 1) * 60_000);
    expect(await checkPasswordWithLockout(await fresh(), password, later)).toBe("ok");
    const after = await fresh();
    expect(after.lockedUntil).toBeNull();
    expect(after.failedLoginCount).toBe(0);
  });

  it("resets the count after a successful sign-in", async () => {
    expect(await checkPasswordWithLockout(await fresh(), "wrong")).toBe("invalid");
    expect((await fresh()).failedLoginCount).toBe(1);
    expect(await checkPasswordWithLockout(await fresh(), password)).toBe("ok");
    expect((await fresh()).failedLoginCount).toBe(0);
  });
});
