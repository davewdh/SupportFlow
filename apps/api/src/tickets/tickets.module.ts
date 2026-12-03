import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { OrganizationsModule } from "../organizations/organizations.module.js";
import { TicketsController } from "./tickets.controller.js";
import { TicketsService } from "./tickets.service.js";

@Module({
  imports: [AuthModule, OrganizationsModule],
  controllers: [TicketsController],
  providers: [TicketsService],
})
export class TicketsModule {}
