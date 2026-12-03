import { hash } from "@node-rs/argon2";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client.js";

const { DATABASE_URL, DEMO_PASSWORD } = process.env;
if (!DATABASE_URL || !DEMO_PASSWORD || DEMO_PASSWORD.length < 12) {
  throw new Error(
    "Set DATABASE_URL and a DEMO_PASSWORD of at least 12 characters.",
  );
}

const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: DATABASE_URL }),
});
const demos = [
  {
    id: "9e17e9d3-3e21-4980-8f48-6a61c53810a1",
    name: "Harbour IT",
    key: "harbour",
  },
  {
    id: "9e17e9d3-3e21-4980-8f48-6a61c53810a2",
    name: "Cedar Support",
    key: "cedar",
  },
] as const;
try {
  for (const { id, name, key } of demos) {
    const ownerPassword = await hash(DEMO_PASSWORD);
    const agentPassword = await hash(DEMO_PASSWORD);
    await db.$transaction(async (tx) => {
      const existing = await tx.organization.findUnique({ where: { id } });
      if (existing) return;
      const owner = await tx.user.create({
        data: {
          email: `${key}.owner@example.test`,
          displayName: `${name} Owner`,
          passwordHash: ownerPassword,
          verifiedAt: new Date(),
        },
      });
      const agent = await tx.user.create({
        data: {
          email: `${key}.agent@example.test`,
          displayName: `${name} Agent`,
          passwordHash: agentPassword,
          verifiedAt: new Date(),
        },
      });
      await tx.organization.create({
        data: {
          id,
          name,
          timeZone: "America/Toronto",
          nextTicketNumber: 2,
          members: {
            create: [
              { userId: owner.id, role: "OWNER" },
              { userId: agent.id, role: "AGENT" },
            ],
          },
        },
      });
      await tx.ticket.create({
        data: {
          organizationId: id,
          number: 1,
          subject: "Unable to access shared mailbox",
          description:
            "The customer needs access restored before their next shift.",
          requesterEmail: `${key}.customer@example.test`,
          requesterName: "Demo Customer",
          priority: "HIGH",
        },
      });
    });
  }
} finally {
  await db.$disconnect();
}
