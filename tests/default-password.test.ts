import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIsolatedTestDb, type AppDb } from "@/db";
import { resolveAuthContextFromToken } from "@/lib/auth";
import { getDefaultYearPassword } from "@/lib/default-password";
import { UnauthorizedError } from "@/lib/errors";
import { loginSchema } from "@/lib/validation";
import {
  adminInviteUserByEmail,
  adminProvisionClientWorkspace,
  adminResetClientUserPassword,
} from "@/services/admin-license-service";
import {
  bootstrapOwnerAccount,
  changeUserPassword,
  createOwnerBootstrapToken,
} from "@/services/bootstrap-service";
import { loginWithEmailPassword } from "@/services/workspace-service";

describe("Senha predefinida do ano corrente (2027) e troca livre pelo cliente", () => {
  let db: AppDb;
  let closeDb: () => Promise<void>;

  beforeAll(async () => {
    const isolated = await createIsolatedTestDb();
    db = isolated.db;
    closeDb = isolated.close;
  });

  afterAll(async () => {
    await closeDb();
  });

  it("1. getDefaultYearPassword devolve o ano corrente em Africa/Luanda e loginSchema aceita 2027", () => {
    expect(getDefaultYearPassword(new Date("2027-01-02T12:00:00Z"))).toBe("2027");
    expect(getDefaultYearPassword(new Date("2026-12-31T23:30:00Z"))).toBe("2027");
    expect(loginSchema.safeParse({ email: "cliente@empresa.ao", password: "2027" }).success).toBe(
      true
    );
    expect(loginSchema.safeParse({ email: "cliente@empresa.ao", password: "202" }).success).toBe(
      false
    );
  });

  it("2. Novo cliente, novo utilizador convidado e reposição padrão usam a senha do ano corrente e permitem troca livre", async () => {
    const expectedYearPwd = getDefaultYearPassword();
    const token = await createOwnerBootstrapToken(db, { emailHint: "owner@somaqui.ao" });
    const boot = await bootstrapOwnerAccount(db, {
      bootstrapToken: token.rawToken,
      workspaceName: "Somaqui Admin Central",
      adminName: "Admin Plataforma",
      email: "owner@somaqui.ao",
      password: "OwnerStrongPassword#2027!",
    });
    const platformAdminCtx = (await resolveAuthContextFromToken(db, boot.session.rawToken, {
      demoModeEnabled: false,
    }))!;

    // 2a. Provisionar novo cliente sem initialPassword -> senha padrão do ano
    const provisioned = await adminProvisionClientWorkspace(db, platformAdminCtx, {
      workspaceName: "Luanda Audit, Lda.",
      ownerName: "Joana Cliente",
      ownerEmail: "joana@luandaaudit.ao",
      planType: "TRIAL_7D",
      createInitialCompany: false,
    });
    expect(provisioned.defaultPassword).toBe(expectedYearPwd);

    // Cliente entra imediatamente com a senha padrão (ex.: "2027")
    const clientLogin = await loginWithEmailPassword(
      db,
      { email: "joana@luandaaudit.ao", password: expectedYearPwd },
      { demoModeEnabled: false }
    );
    const clientCtx = (await resolveAuthContextFromToken(db, clientLogin.session.rawToken, {
      demoModeEnabled: false,
    }))!;
    expect(clientCtx.user.email).toBe("joana@luandaaudit.ao");

    // Cliente troca livremente para a senha que escolher (ex.: "nova27")
    await changeUserPassword(db, clientCtx, {
      currentPassword: expectedYearPwd,
      newPassword: "nova27",
    });

    await expect(
      loginWithEmailPassword(
        db,
        { email: "joana@luandaaudit.ao", password: expectedYearPwd },
        { demoModeEnabled: false }
      )
    ).rejects.toThrow(UnauthorizedError);

    const newPwdLogin = await loginWithEmailPassword(
      db,
      { email: "joana@luandaaudit.ao", password: "nova27" },
      { demoModeEnabled: false }
    );
    expect(newPwdLogin.user.email).toBe("joana@luandaaudit.ao");

    // 2b. Utilizador adicionado/convidado pelo Portal Admin também entra com a senha padrão
    const invited = await adminInviteUserByEmail(db, platformAdminCtx, provisioned.workspace.id, {
      name: "Carlos Técnico",
      email: "carlos@luandaaudit.ao",
      role: "TECHNICIAN",
    });
    expect(invited.defaultPassword).toBe(expectedYearPwd);

    const invitedLogin = await loginWithEmailPassword(
      db,
      { email: "carlos@luandaaudit.ao", password: expectedYearPwd },
      { demoModeEnabled: false }
    );
    expect(invitedLogin.user.email).toBe("carlos@luandaaudit.ao");

    // 2c. Reposição pelo Portal Admin com useDefaultYear volta para a senha padrão do ano
    const resetRes = await adminResetClientUserPassword(
      db,
      platformAdminCtx,
      provisioned.workspace.id,
      provisioned.user.id,
      { mode: "SET_PASSWORD", useDefaultYear: true }
    );
    expect(resetRes.mode).toBe("SET_PASSWORD");
    if (resetRes.mode !== "SET_PASSWORD") throw new Error("Esperava SET_PASSWORD");
    expect(resetRes.temporaryPassword).toBe(expectedYearPwd);

    const loginAfterReset = await loginWithEmailPassword(
      db,
      { email: "joana@luandaaudit.ao", password: expectedYearPwd },
      { demoModeEnabled: false }
    );
    expect(loginAfterReset.user.email).toBe("joana@luandaaudit.ao");
  });
});
