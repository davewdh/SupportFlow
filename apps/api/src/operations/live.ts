import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import type { Server as HttpServer } from "node:http";
import { Server, type Socket } from "socket.io";
import { AuthService } from "../auth/auth.service.js";
import { Database } from "../infra/database.js";
import { liveEvent } from "./events.js";
import { eventChannel, redis } from "./redis.js";

@Injectable()
export class LiveNotifications implements OnModuleDestroy {
  private readonly logger = new Logger(LiveNotifications.name);
  private io?: Server;
  private subscriber?: ReturnType<typeof redis>;

  constructor(
    private readonly auth: AuthService,
    private readonly database: Database,
  ) {}

  async attach(server: HttpServer) {
    if (!process.env.REDIS_URL) return;
    const io = new Server(server, {
      transports: ["websocket"],
      maxHttpBufferSize: 4096,
    });
    this.io = io;
    io.use((socket, next) => {
      void this.member(socket)
        .then((id) => {
          socket.data.memberId = id;
          next();
        })
        .catch(() => next(new Error("Unauthorized")));
    });
    io.on("connection", (socket) => {
      void socket.join(String(socket.data.memberId));
    });
    const subscriber = redis();
    this.subscriber = subscriber;
    subscriber.on("error", () =>
      this.logger.warn("Redis subscription unavailable"),
    );
    subscriber.on("message", (_channel, value) => {
      void this.broadcast(value);
    });
    subscriber.on("ready", () => {
      void subscriber
        .subscribe(eventChannel())
        .catch(() => this.logger.warn("Live notification subscription failed"));
    });
    await subscriber
      .connect()
      .catch(() => this.logger.warn("Live notification subscription deferred"));
    if (subscriber.status === "ready")
      await subscriber.subscribe(eventChannel());
  }

  private async member(socket: Socket) {
    if (
      socket.handshake.headers.origin !== process.env.WEB_ORIGIN ||
      !process.env.WEB_ORIGIN
    )
      throw new Error("Invalid origin");
    const { accessToken, organizationId } = socket.handshake.auth;
    if (
      typeof accessToken !== "string" ||
      typeof organizationId !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(organizationId)
    ) {
      throw new Error("Invalid socket credentials");
    }
    const identity = await this.auth.authenticate(`Bearer ${accessToken}`);
    const member = await this.database.db.organizationMember.findFirst({
      where: { organizationId, userId: identity.userId, removedAt: null },
      select: { id: true },
    });
    if (!member) throw new Error("Membership required");
    return member.id;
  }

  private async broadcast(value: string) {
    try {
      const event = liveEvent.parse(JSON.parse(value));
      const namespace = this.io?.sockets;
      const ids = namespace?.adapter.rooms.get(event.recipientMemberId);
      if (!namespace || !ids) return;
      await Promise.all(
        [...ids].map(async (id) => {
          const socket = namespace.sockets.get(id);
          if (
            !socket ||
            socket.handshake.auth.organizationId !== event.organizationId
          )
            return;
          try {
            if ((await this.member(socket)) !== event.recipientMemberId) return;
            socket.emit("notification.created", {
              notificationId: event.notificationId,
              resourceId: event.resourceId,
              kind: event.kind,
            });
          } catch {
            socket.disconnect();
          }
        }),
      );
    } catch {
      this.logger.warn("Live notification could not be delivered");
    }
  }

  async onModuleDestroy() {
    this.subscriber?.disconnect();
    this.io?.disconnectSockets(true);
    await this.io?.close();
  }
}
