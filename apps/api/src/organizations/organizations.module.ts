import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import {
  AccountController,
  OrganizationsController,
} from "./organizations.controller.js";
import { OrganizationsService } from "./organizations.service.js";
import { TenantGuard } from "./tenant.js";

@Module({
  imports: [AuthModule],
  controllers: [AccountController, OrganizationsController],
  providers: [OrganizationsService, TenantGuard],
  exports: [TenantGuard],
})
export class OrganizationsModule {}
