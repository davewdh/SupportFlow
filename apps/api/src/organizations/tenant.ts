import {
  BadRequestException,
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { AuthenticatedRequest } from "../auth/auth.module.js";
import { uuid } from "../common/http.js";
import type { Prisma, Role } from "../generated/prisma/client.js";
import { Database } from "../infra/database.js";

export type Member = {
  id: string;
  organizationId: string;
  userId: string;
  role: Role;
};
type TenantRequest = AuthenticatedRequest & { member: Member };

@Injectable()
export class TenantGuard implements CanActivate {
  constructor(private readonly database: Database) {}
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<TenantRequest>();
    const org = uuid.safeParse(req.params.orgId);
    if (!org.success) throw new BadRequestException("Invalid organization ID");
    const member = await this.database.db.organizationMember.findFirst({
      where: {
        organizationId: org.data,
        userId: req.identity.userId,
        removedAt: null,
      },
    });
    if (!member) throw new NotFoundException("Organization not found");
    req.member = member;
    return true;
  }
}
export const CurrentMember = createParamDecorator(
  (_data: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<TenantRequest>().member,
);

export function requireRole(member: Member, ...roles: Role[]) {
  if (!roles.includes(member.role))
    throw new ForbiddenException("Permission denied");
}

export async function lockOrganization(
  tx: Prisma.TransactionClient,
  organizationId: string,
) {
  await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId}::uuid FOR UPDATE`;
}

// All membership and ticket mutations use the same tenant lock to serialize access changes.
export function tenantWrite<T>(
  database: Database,
  member: Member,
  action: (tx: Prisma.TransactionClient, current: Member) => Promise<T>,
) {
  return database.db.$transaction(async (tx) => {
    await lockOrganization(tx, member.organizationId);
    const current = await tx.organizationMember.findFirst({
      where: {
        id: member.id,
        organizationId: member.organizationId,
        removedAt: null,
      },
    });
    if (!current) throw new NotFoundException("Organization not found");
    return action(tx, current);
  });
}
export function audit(
  tx: Prisma.TransactionClient,
  member: Member,
  action: string,
  resourceId: string,
  changes: Prisma.InputJsonValue = {},
) {
  return tx.auditLog.create({
    data: {
      organizationId: member.organizationId,
      actorMemberId: member.id,
      action,
      resourceId,
      changes,
    },
  });
}
