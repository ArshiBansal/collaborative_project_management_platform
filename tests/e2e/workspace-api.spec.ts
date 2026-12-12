import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";

const apiUrl = process.env.API_URL ?? "http://localhost:4000";

async function register(
  request: APIRequestContext,
  name: string,
  projectName?: string,
) {
  const suffix = randomUUID();
  const response = await request.post(`${apiUrl}/api/auth/register`, {
    data: {
      name,
      email: `${suffix}@example.test`,
      password: "A-strong-test-password-2026",
      ...(projectName ? { projectName } : {}),
    },
  });
  expect(response.status()).toBe(201);
  return response.json() as Promise<{
    accessToken: string;
    user: { id: string; email: string };
    organizations: { id: string; role: string }[];
  }>;
}

function workspaceHeaders(accessToken: string, organizationId: string) {
  return {
    Authorization: `Bearer ${accessToken}`,
    "X-Organization-Id": organizationId,
  };
}

test("API readiness reports PostgreSQL availability", async ({ request }) => {
  const response = await request.get(`${apiUrl}/api/health/ready`);
  expect(response.ok()).toBeTruthy();
  expect(await response.json()).toEqual({ status: "ok", checks: { database: "ok" } });
});

test("registration creates an owner workspace and its first project", async ({ request }) => {
  const account = await register(request, "Test Owner", "First test project");
  const organization = account.organizations[0];

  expect(organization).toBeTruthy();
  expect(organization.role).toBe("OWNER");
  const projects = await request.get(`${apiUrl}/api/projects`, {
    headers: workspaceHeaders(account.accessToken, organization.id),
  });
  expect(projects.ok()).toBeTruthy();
  expect((await projects.json()).projects).toHaveLength(1);
});

test("invitation acceptance grants the invited role and viewers cannot write", async ({ request }) => {
  const owner = await register(request, "Workspace Owner", "Owner project");
  const ownerOrganization = owner.organizations[0];
  const invitee = await register(request, "Invited Developer", "Personal project");
  const invitationResponse = await request.post(`${apiUrl}/api/invitations`, {
    headers: workspaceHeaders(owner.accessToken, ownerOrganization.id),
    data: { email: invitee.user.email, role: "VIEWER" },
  });
  expect(invitationResponse.status()).toBe(201);
  const invitation = await invitationResponse.json() as { inviteUrl: string };
  const invitationToken = new URL(invitation.inviteUrl).searchParams.get("invite");
  expect(invitationToken).toBeTruthy();

  const accepted = await request.post(`${apiUrl}/api/auth/invitations/accept`, {
    headers: { Authorization: `Bearer ${invitee.accessToken}` },
    data: { token: invitationToken },
  });
  expect(accepted.ok()).toBeTruthy();
  expect((await accepted.json()).organization.role).toBe("VIEWER");

  const forbiddenWrite = await request.post(`${apiUrl}/api/projects`, {
    headers: workspaceHeaders(invitee.accessToken, ownerOrganization.id),
    data: { name: "Should not be created" },
  });
  expect(forbiddenWrite.status()).toBe(403);
});

test("workspace context does not expose another workspace's project", async ({ request }) => {
  const firstOwner = await register(request, "First Owner", "Private project");
  const secondOwner = await register(request, "Second Owner", "Other private project");
  const firstOrganization = firstOwner.organizations[0];
  const secondOrganization = secondOwner.organizations[0];

  const firstProjects = await request.get(`${apiUrl}/api/projects`, {
    headers: workspaceHeaders(firstOwner.accessToken, firstOrganization.id),
  });
  const privateProjectId = (await firstProjects.json()).projects[0].id as string;
  const foreignBoard = await request.get(`${apiUrl}/api/projects/${privateProjectId}/board`, {
    headers: workspaceHeaders(secondOwner.accessToken, secondOrganization.id),
  });

  expect(foreignBoard.status()).toBe(404);
});
