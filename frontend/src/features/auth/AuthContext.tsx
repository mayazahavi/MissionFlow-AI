import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { api, onSessionExpired } from "../../lib/api";
import { queryClient } from "../../lib/query";
import type { User } from "../../lib/types";
import { clearCreationRequests } from "../events/useCreationRequest";

interface AuthState {
  user: User | null;
  loading: boolean;
  signedOut: boolean;
  signedInHere: boolean;
  login: (email: string, password: string) => Promise<User>;
  register: (name: string, email: string, password: string, confirmation: string) => Promise<User>;
  logout: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(Boolean(sessionStorage.getItem("missionflow_token")));
  const [signedOut, setSignedOut] = useState(false);
  const [signedInHere, setSignedInHere] = useState(false);
  const attempt = useRef(0);

  const endSession = useCallback((explicit: boolean) => {
    attempt.current += 1;
    sessionStorage.removeItem("missionflow_token");
    queryClient.clear();
    clearCreationRequests();
    setSignedOut(explicit);
    setSignedInHere(false);
    setUser(null);
    setLoading(false);
  }, []);

  useEffect(() => {
    const unsubscribe = onSessionExpired(() => endSession(false));
    const controller = new AbortController();
    const current = attempt.current;
    if (sessionStorage.getItem("missionflow_token")) {
      const isCurrent = () => !controller.signal.aborted && attempt.current === current;
      api.me(controller.signal)
        .then(account => { if (isCurrent()) setUser(account); })
        .catch(() => { if (isCurrent()) endSession(false); })
        .finally(() => { if (isCurrent()) setLoading(false); });
    }
    return () => { controller.abort(); unsubscribe(); };
  }, [endSession]);

  const startSession = useCallback(async (send: () => ReturnType<typeof api.login>) => {
    const current = ++attempt.current;
    const response = await send();
    if (attempt.current !== current) throw new DOMException("The session changed.", "AbortError");
    queryClient.clear();
    clearCreationRequests();
    sessionStorage.setItem("missionflow_token", response.access_token);
    setSignedOut(false);
    setSignedInHere(true);
    setUser(response.user);
    setLoading(false);
    return response.user;
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      user,
      loading,
      signedOut,
      signedInHere,
      login: (email, password) => startSession(() => api.login(email, password)),
      register: (name, email, password, confirmation) => startSession(() => api.register(name, email, password, confirmation)),
      logout: () => endSession(true),
    }),
    [endSession, loading, signedOut, signedInHere, startSession, user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}

