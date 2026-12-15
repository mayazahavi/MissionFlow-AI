import { useOutletContext } from "react-router-dom";

import type { EventSnapshot } from "../../lib/types";
import { useAuth } from "../auth/AuthContext";

export interface WorkspaceContextValue {
  snapshot: EventSnapshot;
  refetch: () => Promise<unknown>;
}

export function useWorkspace() {
  const context = useOutletContext<WorkspaceContextValue>();
  const { user } = useAuth();
  return { ...context, canManage: user?.role === "MANAGER" };
}

