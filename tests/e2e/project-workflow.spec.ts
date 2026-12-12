import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test("developer creates a project, adds work, moves it, and filters the board", async ({ page }) => {
  const suffix = randomUUID();
  await page.goto("/");
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.getByLabel("Your name").fill("Workflow Developer");
  await page.getByLabel("Email address").fill(`${suffix}@example.test`);
  await page.getByLabel("First project name").fill("Workflow project");
  await page.getByLabel("Password").fill("A-strong-test-password-2026");
  await page.getByRole("button", { name: "Create account & project" }).click();
  await expect(page.getByRole("heading", { name: "Workflow project" })).toBeVisible();

  await page.getByRole("button", { name: "Create project", exact: true }).click();
  await page.getByLabel("Project name").fill("Second workflow project");
  await page.getByRole("button", { name: "Create project", exact: true }).last().click();
  await expect(page.getByRole("heading", { name: "Second workflow project" })).toBeVisible();

  await page.getByRole("button", { name: "Add task" }).click();
  await page.getByLabel("Work item").fill("Add workflow coverage");
  await page.getByLabel("Type", { exact: true }).selectOption("BUG");
  await page.getByRole("button", { name: "Add work item" }).click();
  const task = page.getByRole("heading", { name: "Add workflow coverage" });
  await expect(task).toBeVisible();

  await page.getByRole("article").filter({ has: task }).hover();
  await page.getByRole("button", { name: "→ Ready" }).click();
  await expect(page.getByRole("region", { name: "Ready, 1 tasks" }).getByRole("heading", { name: "Add workflow coverage" })).toBeVisible();

  await page.getByLabel("Filter by work type").selectOption("FEATURE");
  await expect(page.getByText("No matching tasks")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByRole("heading", { name: "Add workflow coverage" })).toBeVisible();
});
