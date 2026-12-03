import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import {
  api,
  ApiError,
  clearSession,
  errorMessage,
  refreshSession,
  setExpiryHandler,
} from "./api";
import { Notice, Spinner } from "../components/ui";

export const sessionKey = ["session"];
export function useSession() {
  return useQuery({
    queryKey: sessionKey,
    queryFn: async ({ signal }) => {
      if (!(await refreshSession())) return null;
      return api.me(signal);
    },
    staleTime: Infinity,
    retry: false,
  });
}
export function Protected() {
  const client = useQueryClient();
  const session = useSession();
  const location = useLocation();
  useEffect(
    () =>
      setExpiryHandler(() => {
        clearSession();
        client.clear();
        client.setQueryData(sessionKey, null);
      }),
    [client],
  );
  if (session.isPending) return <Spinner label="Checking your session" />;
  if (
    session.isError &&
    !(session.error instanceof ApiError && session.error.status === 401)
  ) {
    return (
      <Notice
        error
        message={errorMessage(session.error)}
        retry={() => void session.refetch()}
      />
    );
  }
  if (!session.data)
    return (
      <Navigate
        to="/login"
        replace
        state={{ next: location.pathname + location.search + location.hash }}
      />
    );
  return <Outlet />;
}
