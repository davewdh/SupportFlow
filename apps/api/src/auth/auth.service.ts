import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { hash, verify } from "@node-rs/argon2";
import { SignJWT, jwtVerify } from "jose";
import { Prisma, TokenPurpose } from "../generated/prisma/client.js";
import { Database } from "../infra/database.js";
import { Mail } from "../infra/mail.js";

const sessionDuration = 30 * 24 * 60 * 60 * 1000;
const passwordOptions = { memoryCost: 19456, timeCost: 2, parallelism: 1 };
const dummyHash = hash(randomUUID(), passwordOptions);
export const tokenHash = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export const newToken = () => randomBytes(32).toString("base64url");
const issuer = "supportflow";
const audience = "supportflow-api";

function signingKey() {
  const secret = process.env.JWT_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32)
    throw new ServiceUnavailableException("Authentication unavailable");
  return new TextEncoder().encode(secret);
}

@Injectable()
export class AuthService {
  constructor(
    private readonly database: Database,
    private readonly mail: Mail,
  ) {}

  async register(email: string, displayName: string, password: string) {
    try {
      await this.database.db.user.create({
        data: {
          email,
          displayName,
          passwordHash: await hash(password, passwordOptions),
        },
      });
    } catch (error) {
      if (!(
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ))
        throw error;
    }
    await this.sendAccountToken(email, "VERIFY");
  }

  async sendAccountToken(email: string, purpose: TokenPurpose) {
    const user = await this.database.db.user.findUnique({ where: { email } });
    if (!user || (purpose === "VERIFY" && user.verifiedAt)) return;
    const token = newToken();
    await this.database.db.accountToken.create({
      data: {
        userId: user.id,
        tokenHash: tokenHash(token),
        purpose,
        expiresAt: new Date(Date.now() + 30 * 60_000),
      },
    });
    // Return the same accepted result for all addresses, including mail delivery failure.
    await this.mail
      .send(
        email,
        purpose === "VERIFY" ? "verify-email" : "reset-password",
        token,
      )
      .catch(() => undefined);
  }

  async consumeAccountToken(
    token: string,
    purpose: TokenPurpose,
    password: string,
  ) {
    const passwordHash =
      purpose === "RESET" ? await hash(password, passwordOptions) : undefined;
    const now = new Date();
    await this.database.db.$transaction(async (tx) => {
      const record = await tx.accountToken.findUnique({
        where: { tokenHash: tokenHash(token) },
      });
      if (!record || record.purpose !== purpose)
        throw new BadRequestException("Invalid or expired token");
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${record.userId}::uuid FOR UPDATE`;
      const user = await tx.user.findUniqueOrThrow({
        where: { id: record.userId },
      });
      if (purpose === "VERIFY") {
        if (user.verifiedAt || !(await verify(user.passwordHash, password))) {
          throw new BadRequestException("Invalid or expired token");
        }
      }
      const result = await tx.accountToken.updateMany({
        where: { id: record.id, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (result.count !== 1)
        throw new BadRequestException("Invalid or expired token");
      await tx.accountToken.updateMany({
        where: { userId: record.userId, purpose, usedAt: null },
        data: { usedAt: now },
      });
      await tx.user.update({
        where: { id: record.userId },
        data:
          purpose === "VERIFY"
            ? { verifiedAt: now }
            : { passwordHash, verifiedAt: user.verifiedAt ?? now },
      });
      if (purpose === "RESET")
        await tx.session.updateMany({
          where: { userId: record.userId, revokedAt: null },
          data: { revokedAt: now },
        });
    });
  }

  async login(email: string, password: string) {
    signingKey();
    const user = await this.database.db.user.findUnique({ where: { email } });
    const matches = await verify(
      user?.passwordHash ?? (await dummyHash),
      password,
    );
    if (!user?.verifiedAt || !matches)
      throw new UnauthorizedException(
        "Invalid credentials or unverified email",
      );
    const refreshToken = newToken();
    const session = await this.database.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id}::uuid FOR UPDATE`;
      const current = await tx.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      if (current.passwordHash !== user.passwordHash)
        throw new UnauthorizedException("Credentials have changed");
      return tx.session.create({
        data: {
          userId: user.id,
          expiresAt: new Date(Date.now() + sessionDuration),
          tokens: { create: { tokenHash: tokenHash(refreshToken) } },
        },
      });
    });
    return this.credentials(session, refreshToken);
  }

  async refresh(raw: string) {
    signingKey();
    const refreshToken = newToken();
    const result = await this.database.db.$transaction(async (tx) => {
      const record = await tx.refreshToken.findUnique({
        where: { tokenHash: tokenHash(raw) },
      });
      if (!record) return null;
      await tx.$queryRaw`SELECT id FROM "Session" WHERE id = ${record.sessionId}::uuid FOR UPDATE`;
      const now = new Date();
      const current = await tx.refreshToken.findUniqueOrThrow({
        where: { id: record.id },
        include: { session: true },
      });
      if (current.session.revokedAt || current.session.expiresAt <= now)
        return null;
      if (current.consumedAt) {
        await tx.session.update({
          where: { id: record.sessionId },
          data: { revokedAt: now },
        });
        return null;
      }
      await tx.refreshToken.update({
        where: { id: record.id },
        data: { consumedAt: now },
      });
      await tx.refreshToken.create({
        data: {
          sessionId: record.sessionId,
          tokenHash: tokenHash(refreshToken),
        },
      });
      return current.session;
    });
    if (!result) throw new UnauthorizedException("Invalid session");
    return this.credentials(result, refreshToken);
  }

  async logout(raw?: string, authorization?: string) {
    const token = raw
      ? await this.database.db.refreshToken.findUnique({
          where: { tokenHash: tokenHash(raw) },
        })
      : undefined;
    const sessionId =
      token?.sessionId ??
      (authorization
        ? (
            await this.authenticate(authorization).catch((error: unknown) => {
              if (error instanceof UnauthorizedException) return undefined;
              throw error;
            })
          )?.sessionId
        : undefined);
    if (sessionId)
      await this.database.db.session.updateMany({
        where: { id: sessionId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
  }

  async authenticate(authorization?: string) {
    const match = authorization?.match(/^Bearer (\S+)$/i);
    if (!match?.[1]) throw new UnauthorizedException();
    const key = signingKey();
    const claims = await jwtVerify(match[1], key, {
      issuer,
      audience,
      algorithms: ["HS256"],
    }).catch(() => {
      throw new UnauthorizedException("Invalid access token");
    });
    const sessionId = claims.payload.sid;
    if (typeof sessionId !== "string" || typeof claims.payload.sub !== "string")
      throw new UnauthorizedException();
    const session = await this.database.db.session.findFirst({
      where: {
        id: sessionId,
        userId: claims.payload.sub,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { id: true, userId: true },
    });
    if (!session) throw new UnauthorizedException("Invalid session");
    return { userId: session.userId, sessionId: session.id };
  }

  private async credentials(
    session: { id: string; userId: string; expiresAt: Date },
    refreshToken: string,
  ) {
    const accessToken = await new SignJWT({ sid: session.id })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(session.userId)
      .setIssuer(issuer)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime("10m")
      .sign(signingKey());
    return { accessToken, refreshToken, expiresAt: session.expiresAt };
  }
}
