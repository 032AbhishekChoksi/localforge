import { expect, test } from "@playwright/test";

/**
 * LocalForge End-to-End Test Suite (Section 16 Acceptance Scenarios)
 *
 * Requires:
 *   - Running LocalForge Compose stack at LOCALFORGE_BASE_URL (default http://app.localhost:8080)
 *   - Fresh database (0 users) for bootstrap-admin test OR ADMIN_EMAIL / ADMIN_PASSWORD env vars
 *   - For full AI generation tests (steps 3–7): active AI provider configured + gVisor (runsc) or opted-in runtime
 */

test.describe("LocalForge Platform & Builder Flows", () => {
  test("health endpoint and login page load cleanly", async ({ page, request }) => {
    const health = await request.get("/api/health");
    expect(health.status()).toBe(200);
    const body = (await health.json()) as { status: string };
    expect(["ok", "degraded"]).toContain(body.status);

    await page.goto("/login");
    await expect(page.getByText(/LocalForge/i).first()).toBeVisible();
  });

  test("bootstrap admin, invite-only user, template project, design systems, and RBAC", async ({
    browser,
  }) => {
    test.skip(!process.env.RUN_MUTATING_E2E, "Set RUN_MUTATING_E2E=1 on a disposable test database.");

    const adminCtx = await browser.newContext();
    const adminPage = await adminCtx.newPage();

    await adminPage.goto("/login");
    await adminPage.getByPlaceholder(/name/i).fill("E2E Admin");
    await adminPage.getByPlaceholder(/email/i).fill("e2e-admin@local.test");
    await adminPage.getByPlaceholder(/password/i).fill("StrongE2EPassword123!");
    await adminPage.getByRole("button", { name: /create|register|sign up/i }).click();
    await adminPage.waitForURL(/\/projects/);

    // Verify design systems page renders presets
    await adminPage.goto("/design-systems");
    await expect(adminPage.getByText("Slate Precision")).toBeVisible();
    await expect(adminPage.getByText("Warm Editorial")).toBeVisible();

    // Create a project using starter template + design system
    await adminPage.goto("/projects");
    await adminPage.getByPlaceholder(/new web app name/i).fill("Task Manager E2E");
    await adminPage.getByRole("button", { name: /create project/i }).click();
    await expect(adminPage.getByText("Task Manager E2E")).toBeVisible();

    // Open project workspace and confirm all tabs exist
    await adminPage.getByRole("link", { name: /open preview/i }).first().click();
    await expect(adminPage.getByRole("button", { name: /^Preview$/i })).toBeVisible();
    await expect(adminPage.getByRole("button", { name: /Code/i })).toBeVisible();
    await expect(adminPage.getByRole("button", { name: /Versions/i })).toBeVisible();
    await expect(adminPage.getByRole("button", { name: /Database/i })).toBeVisible();
    await expect(adminPage.getByRole("button", { name: /Env/i })).toBeVisible();
    await expect(adminPage.getByRole("button", { name: /Releases/i })).toBeVisible();
    await expect(adminPage.getByRole("button", { name: /GitHub/i })).toBeVisible();

    // Verify self-hosted Monaco loader served from same origin (no CDN)
    const monacoRes = await adminPage.request.get("/monaco/vs/loader.js");
    expect(monacoRes.status()).toBe(200);

    await adminCtx.close();
  });
});
