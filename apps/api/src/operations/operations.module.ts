import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Module,
  Param,
  Patch,
  Post,
  Query,
  StreamableFile,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth } from "@nestjs/swagger";
import { z } from "zod";
import { AuthGuard, AuthModule } from "../auth/auth.module.js";
import { DescribeBody, uuid, Validate } from "../common/http.js";
import { OrganizationsModule } from "../organizations/organizations.module.js";
import {
  CurrentMember,
  TenantGuard,
  type Member,
} from "../organizations/tenant.js";
import { listPage } from "../tickets/ticket.input.js";
import { reportFilters } from "./csv.js";
import { LiveNotifications } from "./live.js";
import {
  auditQuery,
  dashboardQuery,
  notificationQuery,
  OperationsService,
} from "./operations.service.js";

const id = new Validate(uuid);

@ApiBearerAuth()
@UseGuards(AuthGuard, TenantGuard)
@Controller("organizations/:orgId")
class OperationsController {
  constructor(private readonly operations: OperationsService) {}

  @Get("notifications")
  notifications(
    @CurrentMember() member: Member,
    @Query(new Validate(notificationQuery))
    query: z.infer<typeof notificationQuery>,
  ) {
    return this.operations.notifications(member, query);
  }

  @Patch("notifications/:notificationId")
  async markRead(
    @CurrentMember() member: Member,
    @Param("notificationId", id) notificationId: string,
  ) {
    return { data: await this.operations.markRead(member, notificationId) };
  }

  @Get("analytics/dashboard")
  async dashboard(
    @CurrentMember() member: Member,
    @Query(new Validate(dashboardQuery)) query: z.infer<typeof dashboardQuery>,
  ) {
    return { data: await this.operations.dashboard(member, query) };
  }

  @Get("audit-logs")
  audit(
    @CurrentMember() member: Member,
    @Query(new Validate(auditQuery)) query: z.infer<typeof auditQuery>,
  ) {
    return this.operations.auditLog(member, query);
  }

  @Get("reports")
  reports(
    @CurrentMember() member: Member,
    @Query(new Validate(listPage)) query: z.infer<typeof listPage>,
  ) {
    return this.operations.reports(member, query);
  }

  @Post("reports")
  @HttpCode(202)
  @DescribeBody(reportFilters)
  async request(
    @CurrentMember() member: Member,
    @Body(new Validate(reportFilters)) input: z.infer<typeof reportFilters>,
  ) {
    return { data: await this.operations.requestReport(member, input) };
  }

  @Get("reports/:reportId")
  async report(
    @CurrentMember() member: Member,
    @Param("reportId", id) reportId: string,
  ) {
    return { data: await this.operations.report(member, reportId, false) };
  }

  @Get("reports/:reportId/download")
  @Header("Cache-Control", "private, no-store")
  async download(
    @CurrentMember() member: Member,
    @Param("reportId", id) reportId: string,
  ) {
    const result = await this.operations.report(member, reportId, true);
    return new StreamableFile(Buffer.from(result.csv ?? ""), {
      type: "text/csv; charset=utf-8",
      disposition: 'attachment; filename="supportflow-tickets.csv"',
    });
  }
}

@Module({
  imports: [AuthModule, OrganizationsModule],
  controllers: [OperationsController],
  providers: [OperationsService, LiveNotifications],
  exports: [LiveNotifications],
})
export class OperationsModule {}
