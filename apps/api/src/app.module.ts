import {
  Controller,
  Get,
  Module,
  ServiceUnavailableException,
} from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { AuthModule } from "./auth/auth.module.js";
import { Database, DatabaseModule } from "./infra/database.js";
import { OrganizationsModule } from "./organizations/organizations.module.js";
import { OperationsModule } from "./operations/operations.module.js";
import { TicketsModule } from "./tickets/tickets.module.js";

@Controller("health")
class HealthController {
  constructor(private readonly database: Database) {}

  @Get("live")
  live() {
    return { data: { status: "ok" } };
  }

  @Get("ready")
  async ready() {
    try {
      await this.database.db.$queryRaw`SELECT 1 FROM "Organization" LIMIT 1`;
    } catch {
      throw new ServiceUnavailableException();
    }
    return { data: { status: "ok" } };
  }
}

@Module({
  imports: [
    DatabaseModule,
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
    AuthModule,
    OrganizationsModule,
    TicketsModule,
    OperationsModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
