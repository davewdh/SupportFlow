import { randomUUID } from "node:crypto";
import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
  HttpException,
  Logger,
  PipeTransform,
} from "@nestjs/common";
import { ApiBody, type ApiBodyOptions } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { z } from "zod";
import { Prisma } from "../generated/prisma/client.js";

export function DescribeBody(schema: z.ZodType) {
  const body = z.toJSONSchema(schema, { target: "openapi-3.0", io: "input" });
  delete body.$schema;
  return ApiBody({
    required: true,
    schema: body as Extract<ApiBodyOptions, { schema: unknown }>["schema"],
  });
}

export class Validate<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: z.ZodType<T>) {}
  transform(input: unknown): T {
    const result = this.schema.safeParse(input);
    if (!result.success)
      throw new BadRequestException({
        message: "Validation failed",
        details: result.error.issues.map(({ path, code }) => ({ path, code })),
      });
    return result.data;
  }
}

@Catch()
export class HttpErrors implements ExceptionFilter {
  private readonly logger = new Logger(HttpErrors.name);
  catch(error: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<Request>();
    const response = ctx.getResponse<Response>();
    const requestId = String(
      response.getHeader("x-request-id") ?? randomUUID(),
    );
    let status = 500;
    let message = "Unexpected server error";
    let details: unknown;
    if (error instanceof HttpException) {
      status = error.getStatus();
      const body = error.getResponse();
      if (typeof body === "string") message = body;
      else if ("message" in body && typeof body.message === "string")
        message = body.message;
      if (typeof body === "object" && "details" in body) details = body.details;
    } else if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      status = 409;
      message = "A record already exists with these values";
    }
    if (status === 500 && error instanceof Error && "type" in error) {
      if (error.type === "entity.too.large") {
        status = 413;
        message = "Request body too large";
      } else if (error.type === "entity.parse.failed") {
        status = 400;
        message = "Invalid JSON body";
      } else if (
        error.type === "encoding.unsupported" ||
        error.type === "charset.unsupported"
      ) {
        status = 415;
        message = "Unsupported request format";
      }
    }
    if (status >= 500) {
      message =
        status === 503 ? "Service unavailable" : "Unexpected server error";
      this.logger.error({
        requestId,
        method: request.method,
        status,
        errorType: error instanceof Error ? error.name : "Unknown",
      });
    }
    response
      .status(status)
      .json({ error: { code: `HTTP_${status}`, message, details, requestId } });
  }
}

export const uuid = z.uuid();
export const email = z
  .email()
  .max(254)
  .transform((value) => value.toLowerCase());
export const positiveInteger = z.number().int().positive();
export const text = (max: number) => z.string().trim().min(1).max(max);
export const version = { version: positiveInteger };
