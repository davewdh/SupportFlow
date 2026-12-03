import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { ConsoleLogger, Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import express, {
  type Request,
  type Response,
  type NextFunction,
} from "express";
import helmet from "helmet";
import { LiveNotifications } from "./operations/live.js";
import { mountWebApp } from "./infra/web-app.js";
import { AppModule } from "./app.module.js";
import { validateApiConfig } from "./infra/config.js";
import { HttpErrors } from "./common/http.js";

export async function createApp() {
  const { proxyHops } = validateApiConfig();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    abortOnError: false,
    logger:
      process.env.NODE_ENV === "test"
        ? false
        : new ConsoleLogger({ json: true }),
  });
  if (proxyHops) app.set("trust proxy", proxyHops);
  app.setGlobalPrefix("api/v1");
  const logger = new Logger("HTTP");
  app.use((req: Request, res: Response, next: NextFunction) => {
    const requestId = randomUUID();
    const started = performance.now();
    res.setHeader("x-request-id", requestId);
    res.once("finish", () =>
      logger.log({
        requestId,
        method: req.method,
        status: res.statusCode,
        durationMs: Math.round(performance.now() - started),
      }),
    );
    if (req.path.startsWith("/api/v1/"))
      res.setHeader("cache-control", "no-store");
    next();
  });
  app.use(helmet());
  app.use(express.json({ limit: "64kb" }));
  if (process.env.WEB_ORIGIN)
    app.enableCors({ origin: process.env.WEB_ORIGIN, credentials: true });
  app.useGlobalFilters(new HttpErrors());
  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle("SupportFlow API")
      .setVersion("1")
      .addBearerAuth()
      .build(),
  );
  SwaggerModule.setup("api/docs", app, document, {
    ui: false,
    jsonDocumentUrl: "api/openapi.json",
  });
  await mountWebApp(app);
  await app.get(LiveNotifications).attach(app.getHttpServer());
  return app;
}
