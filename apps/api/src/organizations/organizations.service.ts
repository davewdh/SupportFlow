import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { newToken, tokenHash } from "../auth/auth.service.js";
import type { Role } from "../generated/prisma/client.js";
import { Database } from "../infra/database.js";
import { Mail } from "../infra/mail.js";
import {
  audit,
  lockOrganization,
  requireRole,
  tenantWrite,
  type Member,
} from "./tenant.js";

const userFields = { id: true, email: true, displayName: true } as const;
const memberFields = {
  id: true,
  role: true,
  user: { select: userFields },
  createdAt: true,
} as const;
const orgFields = {
  id: true,
  name: true,
  timeZone: true,
  createdAt: true,
  updatedAt: true,
} as const;
const invitationFields = {
  id: true,
  email: true,
  role: true,
  expiresAt: true,
  createdAt: true,
} as const;
const activeTicketStatuses = [
  "OPEN",
  "IN_PROGRESS",
  "WAITING_FOR_CUSTOMER",
] as const;

function canManage(current: Member, target: Role) {
  if (target === "ADMIN") requireRole(current, "OWNER");
  else if (target === "OWNER")
    throw new ConflictException("Use ownership transfer");
  else requireRole(current, "OWNER", "ADMIN");
}

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly database: Database,
    private readonly mail: Mail,
  ) {}

  profile(userId: string) {
    return this.database.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: userFields,
    });
  }

  updateProfile(userId: string, displayName: string) {
    return this.database.db.user.update({
      where: { id: userId },
      data: { displayName },
      select: userFields,
    });
  }

  list(userId: string) {
    return this.database.db.organizationMember.findMany({
      where: { userId, removedAt: null },
      select: { role: true, organization: { select: orgFields } },
      orderBy: { createdAt: "asc" },
    });
  }

  create(userId: string, input: { name: string; timeZone?: string }) {
    return this.database.db.organization.create({
      data: { ...input, members: { create: { userId, role: "OWNER" } } },
      select: orgFields,
    });
  }

  get(member: Member) {
    return this.database.db.organization.findUniqueOrThrow({
      where: { id: member.organizationId },
      select: orgFields,
    });
  }

  update(member: Member, input: { name?: string; timeZone?: string }) {
    return tenantWrite(this.database, member, async (tx, current) => {
      requireRole(current, "OWNER", "ADMIN");
      const org = await tx.organization.update({
        where: { id: current.organizationId },
        data: input,
        select: orgFields,
      });
      await audit(tx, current, "ORGANIZATION_UPDATED", org.id, {
        fields: Object.keys(input),
      });
      return org;
    });
  }

  members(member: Member) {
    return this.database.db.organizationMember.findMany({
      where: { organizationId: member.organizationId, removedAt: null },
      orderBy: { createdAt: "asc" },
      select: memberFields,
    });
  }

  updateMember(member: Member, memberId: string, role?: Role) {
    return tenantWrite(this.database, member, async (tx, current) => {
      const target = await tx.organizationMember.findFirst({
        where: {
          id: memberId,
          organizationId: current.organizationId,
          removedAt: null,
        },
      });
      if (!target) throw new NotFoundException("Member not found");
      if (target.id === current.id)
        throw new ConflictException("Cannot change your own membership");
      canManage(current, target.role);
      if (role) canManage(current, role);
      const updated = await tx.organizationMember.update({
        where: { id: target.id },
        data: role ? { role } : { removedAt: new Date() },
        select: memberFields,
      });
      if (!role) {
        const tickets = await tx.ticket.findMany({
          where: {
            organizationId: current.organizationId,
            assigneeMemberId: target.id,
            status: { in: [...activeTicketStatuses] },
            archivedAt: null,
          },
          select: { id: true },
        });
        await tx.ticket.updateMany({
          where: {
            id: { in: tickets.map(({ id }) => id) },
            organizationId: current.organizationId,
          },
          data: { assigneeMemberId: null, version: { increment: 1 } },
        });
        if (tickets.length) {
          const actors = tickets.map(({ id }) => ({
            organizationId: current.organizationId,
            actorMemberId: current.id,
            ticketId: id,
          }));
          await tx.ticketAssignmentHistory.createMany({
            data: actors.map((fields) => ({
              ...fields,
              previousMemberId: target.id,
            })),
          });
          await tx.ticketActivity.createMany({
            data: actors.map((fields) => ({
              ...fields,
              type: "ASSIGNMENT_CHANGED",
              details: { previous: target.id, next: null },
            })),
          });
        }
      }
      await audit(
        tx,
        current,
        role ? "MEMBER_ROLE_CHANGED" : "MEMBER_REMOVED",
        target.id,
        { previousRole: target.role, ...(role ? { role } : {}) },
      );
      return updated;
    });
  }

  transfer(member: Member, memberId: string) {
    return tenantWrite(this.database, member, async (tx, current) => {
      requireRole(current, "OWNER");
      const target = await tx.organizationMember.findFirst({
        where: {
          id: memberId,
          organizationId: current.organizationId,
          removedAt: null,
        },
      });
      if (!target) throw new NotFoundException("Member not found");
      if (target.id === current.id)
        throw new ConflictException("Member already owns this organization");
      await tx.organizationMember.update({
        where: { id: current.id },
        data: { role: "ADMIN" },
      });
      const updated = await tx.organizationMember.update({
        where: { id: target.id },
        data: { role: "OWNER" },
        select: memberFields,
      });
      await audit(tx, current, "OWNERSHIP_TRANSFERRED", target.id);
      return updated;
    });
  }

  invitations(member: Member) {
    requireRole(member, "OWNER", "ADMIN");
    return this.database.db.invitation.findMany({
      where: {
        organizationId: member.organizationId,
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        ...(member.role === "ADMIN"
          ? { role: { in: ["MANAGER", "AGENT"] } }
          : {}),
      },
      orderBy: { createdAt: "desc" },
      select: invitationFields,
    });
  }

  async invite(member: Member, email: string, role: Role) {
    const token = newToken();
    const invitation = await tenantWrite(
      this.database,
      member,
      async (tx, current) => {
        canManage(current, role);
        if (
          await tx.organizationMember.findFirst({
            where: {
              organizationId: current.organizationId,
              removedAt: null,
              user: { email },
            },
          })
        ) {
          throw new ConflictException("Already a member");
        }
        const prior = await tx.invitation.findFirst({
          where: {
            organizationId: current.organizationId,
            email,
            revokedAt: null,
            acceptedAt: null,
            expiresAt: { gt: new Date() },
          },
        });
        if (prior) {
          canManage(current, prior.role);
          await tx.invitation.update({
            where: { id: prior.id },
            data: { revokedAt: new Date() },
          });
        }
        const record = await tx.invitation.create({
          data: {
            organizationId: current.organizationId,
            email,
            role,
            tokenHash: tokenHash(token),
            expiresAt: new Date(Date.now() + 48 * 60 * 60_000),
          },
          select: invitationFields,
        });
        await audit(tx, current, "INVITATION_CREATED", record.id, { role });
        return record;
      },
    );
    await this.mail.send(email, "accept-invitation", token);
    return invitation;
  }

  revoke(member: Member, id: string) {
    return tenantWrite(this.database, member, async (tx, current) => {
      const record = await tx.invitation.findFirst({
        where: {
          id,
          organizationId: current.organizationId,
          revokedAt: null,
          acceptedAt: null,
        },
      });
      if (!record) throw new NotFoundException("Invitation not found");
      canManage(current, record.role);
      await tx.invitation.update({
        where: { id },
        data: { revokedAt: new Date() },
      });
      await audit(tx, current, "INVITATION_REVOKED", id);
    });
  }

  accept(userId: string, token: string) {
    return this.database.db.$transaction(async (tx) => {
      const digest = tokenHash(token);
      const initial = await tx.invitation.findUnique({
        where: { tokenHash: digest },
      });
      if (!initial)
        throw new BadRequestException("Invalid or expired invitation");
      await lockOrganization(tx, initial.organizationId);
      const invitation = await tx.invitation.findUniqueOrThrow({
        where: { tokenHash: digest },
      });
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      const now = new Date();
      if (
        invitation.revokedAt ||
        invitation.acceptedAt ||
        invitation.expiresAt <= now ||
        !user.verifiedAt ||
        user.email !== invitation.email
      ) {
        throw new BadRequestException("Invalid or expired invitation");
      }
      const key = { organizationId: invitation.organizationId, userId };
      const existing = await tx.organizationMember.findUnique({
        where: { organizationId_userId: key },
      });
      if (existing && !existing.removedAt)
        throw new ConflictException("Already a member");
      const membership = await tx.organizationMember.upsert({
        where: { organizationId_userId: key },
        create: { ...key, role: invitation.role },
        update: { removedAt: null, role: invitation.role },
      });
      await tx.invitation.update({
        where: { id: invitation.id },
        data: { acceptedAt: now },
      });
      await audit(tx, membership, "INVITATION_ACCEPTED", invitation.id);
      return {
        organizationId: membership.organizationId,
        role: membership.role,
      };
    });
  }
}
