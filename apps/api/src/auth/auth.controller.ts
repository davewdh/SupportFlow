import {
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { z } from "zod";
import { email, text, Validate, DescribeBody } from "../common/http.js";
import { AccountRateLimit } from "./rate-limit.js";
import { AuthService } from "./auth.service.js";

const emailInput = z.strictObject({ email });
const password = z.string().min(12).max(128);
const loginInput = z.strictObject({
  email,
  password: z.string().min(1).max(128),
});
const registerInput = z.strictObject({
  email,
  displayName: text(100),
  password,
});
const token = z.base64url().length(43);
const resetInput = z.strictObject({ token, password });
const cookieName = "supportflow_refresh";
const cookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict" as const,
  path: "/api/v1/auth",
});

function refreshCookie(req: Request) {
  const cookie = req.headers.cookie
    ?.split(";")
    .map((value) => value.trim())
    .find((value) => value.startsWith(`${cookieName}=`))
    ?.slice(cookieName.length + 1);
  const parsed = token.safeParse(cookie);
  return parsed.success ? parsed.data : undefined;
}

function checkOrigin(req: Request) {
  if (!req.headers.origin || req.headers.origin !== process.env.WEB_ORIGIN)
    throw new ForbiddenException("Invalid origin");
}

@Controller("auth")
@Throttle({ default: { limit: 10, ttl: 60_000 } })
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly rate: AccountRateLimit,
  ) {}

  @Post("register")
  @HttpCode(202)
  @DescribeBody(registerInput)
  async register(
    @Body(new Validate(registerInput)) input: z.infer<typeof registerInput>,
  ) {
    await this.rate.consume("mail", input.email);
    await this.auth.register(input.email, input.displayName, input.password);
    return { data: { accepted: true } };
  }

  @Post("verify-email")
  @HttpCode(204)
  @DescribeBody(resetInput)
  async verify(
    @Body(new Validate(resetInput)) input: z.infer<typeof resetInput>,
  ) {
    await this.rate.consume("token", input.token);
    await this.auth.consumeAccountToken(input.token, "VERIFY", input.password);
  }

  @Post("resend-verification")
  @HttpCode(202)
  @DescribeBody(emailInput)
  async resend(
    @Body(new Validate(emailInput)) input: z.infer<typeof emailInput>,
  ) {
    await this.rate.consume("mail", input.email);
    await this.auth.sendAccountToken(input.email, "VERIFY");
    return { data: { accepted: true } };
  }

  @Post("forgot-password")
  @HttpCode(202)
  @DescribeBody(emailInput)
  async forgot(
    @Body(new Validate(emailInput)) input: z.infer<typeof emailInput>,
  ) {
    await this.rate.consume("mail", input.email);
    await this.auth.sendAccountToken(input.email, "RESET");
    return { data: { accepted: true } };
  }

  @Post("reset-password")
  @HttpCode(204)
  @DescribeBody(resetInput)
  async reset(
    @Body(new Validate(resetInput)) input: z.infer<typeof resetInput>,
  ) {
    await this.rate.consume("token", input.token);
    await this.auth.consumeAccountToken(input.token, "RESET", input.password);
  }

  @Post("login")
  @DescribeBody(loginInput)
  @HttpCode(200)
  async login(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body(new Validate(loginInput)) input: z.infer<typeof loginInput>,
  ) {
    checkOrigin(req);
    await this.rate.consume("login", input.email);
    const result = await this.auth.login(input.email, input.password);
    return this.setCredentials(res, result);
  }

  @Post("refresh")
  @HttpCode(200)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    checkOrigin(req);
    const raw = refreshCookie(req);
    if (!raw) throw new UnauthorizedException("Invalid session");
    return this.setCredentials(res, await this.auth.refresh(raw));
  }

  @Post("logout")
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    checkOrigin(req);
    await this.auth.logout(refreshCookie(req), req.headers.authorization);
    res.clearCookie(cookieName, cookieOptions());
  }

  private setCredentials(
    res: Response,
    {
      accessToken,
      refreshToken,
      expiresAt,
    }: { accessToken: string; refreshToken: string; expiresAt: Date },
  ) {
    res.cookie(cookieName, refreshToken, {
      ...cookieOptions(),
      expires: expiresAt,
    });
    res.setHeader("Cache-Control", "no-store");
    return { data: { accessToken } };
  }
}
