import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { useEffect } from "react";
import { Link } from "react-router-dom";
import { io } from "socket.io-client";
import { accessForSocket, api } from "../lib/api";
import { scope } from "./workspace";

export function useNotifications(orgId: string) {
  return useInfiniteQuery({
    queryKey: [...scope(orgId), "notifications"],
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) =>
      api.notifications(orgId, pageParam, signal),
    getNextPageParam: (page) => page.meta.nextCursor ?? undefined,
    refetchInterval: 45_000,
  });
}

export function WorkspaceNotifications({
  id,
  base,
}: {
  id: string;
  base: string;
}) {
  const client = useQueryClient();
  const notifications = useNotifications(id);
  useEffect(() => {
    let active = true;
    let refreshed = false;
    const socket = io({ autoConnect: false, transports: ["websocket"] });
    const connect = async (force = false) => {
      const accessToken = await accessForSocket(force).catch(() => undefined);
      if (!active || !accessToken) return;
      socket.auth = { accessToken, organizationId: id };
      socket.connect();
    };
    const invalidate = () =>
      void client.invalidateQueries({
        queryKey: [...scope(id), "notifications"],
      });
    socket.on("connect", () => {
      refreshed = false;
      invalidate();
    });
    socket.on("notification.created", () => {
      void client.invalidateQueries({ queryKey: scope(id) });
    });
    socket.on("connect_error", (error) => {
      if (error.message === "Unauthorized" && !refreshed) {
        refreshed = true;
        void connect(true);
      }
    });
    socket.on("disconnect", (reason) => {
      if (reason === "io server disconnect") void connect(true);
    });
    void connect();
    return () => {
      active = false;
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [client, id]);
  const unread = notifications.data?.pages[0]?.meta.unreadCount ?? 0;
  return (
    <Link
      className="icon-button notification-link"
      to={`${base}/notifications`}
      aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
    >
      <Bell size={18} />
      {unread > 0 && (
        <span className="notification-count">
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </Link>
  );
}
