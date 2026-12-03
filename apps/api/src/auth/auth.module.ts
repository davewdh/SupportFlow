import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Injectable,
  Module,
} from "@nestjs/common";
import type { Request } from "express";
import { Mail } from "../infra/mail.js";
import { AuthController } from "./auth.controller.js";
import { AccountRateLimit } from "./rate-limit.js";
import { AuthService } from "./auth.service.js";

export type Identity = { userId: string; sessionId: string };
export type AuthenticatedRequest = Request & { identity: Identity };

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    request.identity = await this.auth.authenticate(
      request.headers.authorization,
    );
    return true;
  }
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<AuthenticatedRequest>().identity,
);

@Module({
  controllers: [AuthController],
  providers: [AuthService, AuthGuard, Mail, AccountRateLimit],
  exports: [AuthGuard, AuthService, Mail],
})
export class AuthModule {}
