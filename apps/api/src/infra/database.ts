import {
  Global,
  Injectable,
  Module,
  OnModuleDestroy,
  ServiceUnavailableException,
} from "@nestjs/common";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";

@Injectable()
export class Database implements OnModuleDestroy {
  private client?: PrismaClient;

  get db() {
    if (!this.client) {
      const connectionString = process.env.DATABASE_URL;
      if (!connectionString)
        throw new ServiceUnavailableException("Database unavailable");
      this.client = new PrismaClient({
        adapter: new PrismaPg({ connectionString }),
      });
    }
    return this.client;
  }

  async onModuleDestroy() {
    await this.client?.$disconnect();
  }
}

@Global()
@Module({ providers: [Database], exports: [Database] })
export class DatabaseModule {}
