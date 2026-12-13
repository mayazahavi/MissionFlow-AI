import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";

import { api } from "../../lib/api";
import { queryClient } from "../../lib/query";
import type { User } from "../../lib/types";
import { clearCreationRequests } from "../events/useCreationRequest";

interface AuthState {
  user: User | null;
  loading: boolean;
  signedOut: boolean;
  login: (email: string, password: string) => Promise<User>;
  register: (name: string, email: string, password: string, confirmation: string) => Promise<User>;
  logout: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(Boolean(sessionStorage.getItem("missionflow_token")));
  const [signedOut, setSignedOut] = useState(false);

  useEffect(() => {
    if (!sessionStorage.getItem("missionflow_token")) return;
    api
      .me()
      .then(setUser)
      .catch(() => sessionStorage.removeItem("missionflow_token"))
      .finally(() => setLoading(false));
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      user,
      loading,
      signedOut,
      login: async (email, password) => {
        const response = await api.login(email, password);
        sessionStorage.setItem("missionflow_token", response.access_token);
        setSignedOut(false);
        setUser(response.user);
        return response.user;
      },
      register: async (name, email, password, confirmation) => {
        const response = await api.register(name, email, password, confirmation);
        sessionStorage.setItem("missionflow_token", response.access_token);
        setSignedOut(false);
        setUser(response.user);
        return response.user;
      },
      logout: () => {
        queryClient.clear();
        clearCreationRequests();
        sessionStorage.removeItem("missionflow_token");
        setSignedOut(true);
        setUser(null);
      },
    }),
    [loading, signedOut, user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}

