import { useOutletContext } from "react-router-dom";

import type { EventSnapshot } from "../../lib/types";

export interface WorkspaceContextValue {
  snapshot: EventSnapshot;
  refetch: () => Promise<unknown>;
}

export function useWorkspace() {
  return useOutletContext<WorkspaceContextValue>();
}

