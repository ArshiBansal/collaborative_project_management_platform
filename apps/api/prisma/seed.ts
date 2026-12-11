import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const email = process.env.DEMO_EMAIL?.trim().toLowerCase();
  const password = process.env.DEMO_PASSWORD;
  if (!email || !password) {
    console.log("Skipping demo seed: set DEMO_EMAIL and DEMO_PASSWORD to create a sample developer project.");
    return;
  }
  if (password.length < 10) throw new Error("DEMO_PASSWORD must contain at least 10 characters.");
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    console.log("Demo user already exists; no changes made.");
    return;
  }
  const safeEmailPrefix = email.split("@")[0].replace(/[^a-z0-9-]/g, "-").slice(0, 24) || "demo";
  await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: { name: "Demo teammate", email, passwordHash: await bcrypt.hash(password, 12) },
    });
    const organization = await tx.organization.create({
      data: {
        name: "Northstar Studio",
        slug: `${safeEmailPrefix}-${user.id.slice(-6)}`,
      },
    });
    await tx.membership.create({
      data: { userId: user.id, organizationId: organization.id, role: "OWNER" },
    });
    const project = await tx.project.create({
      data: {
        organizationId: organization.id,
        name: "Platform API",
        description: "Build and ship reliable API releases with the engineering team.",
        color: "#635bff",
        techStack: ["TypeScript", "Node.js", "PostgreSQL"],
        boards: {
          create: {
            name: "Engineering delivery",
            columns: {
              create: [
                { name: "Backlog", position: 0 },
                { name: "Ready", position: 1 },
                { name: "In progress", position: 2 },
                { name: "Code review", position: 3 },
                { name: "Testing", position: 4 },
                { name: "Done", position: 5 },
              ],
            },
          },
        },
      },
      include: { boards: { include: { columns: true } } },
    });
    const columns = project.boards[0].columns;
    await tx.task.createMany({
      data: [
        { organizationId: organization.id, projectId: project.id, columnId: columns[0].id, title: "Add deployment health checks", description: "Expose a readiness endpoint for the release pipeline.", type: "FEATURE", acceptanceCriteria: "The service returns a healthy status only after dependencies are ready.", priority: "HIGH", position: 0, createdById: user.id },
        { organizationId: organization.id, projectId: project.id, columnId: columns[0].id, title: "Fix token refresh race", description: "Concurrent refresh requests can invalidate the newest session.", type: "BUG", priority: "URGENT", position: 1, createdById: user.id },
        { organizationId: organization.id, projectId: project.id, columnId: columns[2].id, title: "Add release notes endpoint", description: "Publish release metadata for the deployment dashboard.", type: "FEATURE", priority: "MEDIUM", position: 0, createdById: user.id },
        { organizationId: organization.id, projectId: project.id, columnId: columns[4].id, title: "Document local test workflow", description: "Describe how to run unit and integration checks.", type: "DOCS", priority: "LOW", position: 0, createdById: user.id },
      ],
    });
  });
  console.log(`Created sample developer project for ${email}.`);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
