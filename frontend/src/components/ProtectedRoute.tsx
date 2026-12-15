import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";

import { useAuth } from "../features/auth/AuthContext";
import { LoadingState } from "./Feedback";

export function ProtectedRoute({ children, managerOnly = false }: { children: ReactNode; managerOnly?: boolean }) {
  const { user, loading, signedOut } = useAuth();
  const location = useLocation();
  if (loading) return <LoadingState label="Opening your control room" />;
  if (signedOut) return <Navigate to="/" replace />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  if (managerOnly && user.role !== "MANAGER") return <Navigate to="/events" replace />;
  return children;
}

