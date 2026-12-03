import { stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { NestExpressApplication } from "@nestjs/platform-express";
import express, {
  type NextFunction,
  type Request,
  type Response,
} from "express";

function serverRoute(path: string) {
  return /^\/(?:api|socket\.io)(?:\/|$)/.test(path);
}

export async function mountWebApp(app: NestExpressApplication) {
  const directory = process.env.WEB_DIST_DIR;
  if (!directory) return;
  const root = resolve(directory);
  const index = join(root, "index.html");
  if (!(await stat(index).catch(() => undefined))?.isFile()) {
    throw new Error("WEB_DIST_DIR must contain the built frontend index.html.");
  }

  const files = express.static(root, {
    index: false,
    redirect: false,
    setHeaders(response, file) {
      response.setHeader(
        "Cache-Control",
        file.startsWith(join(root, "assets") + "/")
          ? "public, max-age=31536000, immutable"
          : "no-cache",
      );
    },
  });
  app.use((request: Request, response: Response, next: NextFunction) => {
    if (serverRoute(request.path)) return next();
    files(request, response, next);
  });
  app.use((request: Request, response: Response, next: NextFunction) => {
    const pageRequest = request.method === "GET" || request.method === "HEAD";
    if (
      !pageRequest ||
      serverRoute(request.path) ||
      /^\/assets(?:\/|$)/.test(request.path) ||
      !request.accepts("html")
    )
      return next();
    response.setHeader("Cache-Control", "no-cache");
    response.sendFile(index, (error) => {
      if (error) next(error);
    });
  });
}
