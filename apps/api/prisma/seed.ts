import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const email = process.env.DEMO_EMAIL?.trim().toLowerCase();
  const password = process.env.DEMO_PASSWORD;
  if (!email || !password) {
    console.log("Skipping demo seed: set DEMO_EMAIL and DEMO_PASSWORD to create a sample workspace.");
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
        name: "Product launch",
        description: "Plan the next release together.",
        color: "#635bff",
        boards: {
          create: {
            name: "Launch board",
            columns: {
              create: [
                { name: "Backlog", position: 0 },
                { name: "In progress", position: 1 },
                { name: "In review", position: 2 },
                { name: "Done", position: 3 },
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
        { organizationId: organization.id, projectId: project.id, columnId: columns[0].id, title: "Map the first-run experience", priority: "HIGH", position: 0, createdById: user.id },
        { organizationId: organization.id, projectId: project.id, columnId: columns[0].id, title: "Collect launch feedback", priority: "MEDIUM", position: 1, createdById: user.id },
        { organizationId: organization.id, projectId: project.id, columnId: columns[1].id, title: "Draft release notes", priority: "LOW", position: 0, createdById: user.id },
        { organizationId: organization.id, projectId: project.id, columnId: columns[3].id, title: "Set up the project workspace", priority: "MEDIUM", position: 0, createdById: user.id },
      ],
    });
  });
  console.log(`Created sample workspace for ${email}.`);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
