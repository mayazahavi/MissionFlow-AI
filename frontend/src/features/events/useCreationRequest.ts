import { useRef, useState } from "react";

import { ApiError } from "../../lib/api";

type Submission<T> = { key: string; payload: T };

const prefix = "missionflow_pending_creation:";

export function clearCreationRequests() {
  for (const key of Object.keys(sessionStorage)) {
    if (key.startsWith(prefix)) sessionStorage.removeItem(key);
  }
}

function readSubmission<T>(storageKey: string): Submission<T> | null {
  const stored = sessionStorage.getItem(storageKey);
  return stored ? JSON.parse(stored) as Submission<T> : null;
}

export function useCreationRequest<T extends object>(ownerId: string, scope: string) {
  const storageKey = `${prefix}${ownerId}:${scope}`;
  const inFlight = useRef(false);
  const [pending, setPending] = useState(() => Boolean(readSubmission<T>(storageKey)));

  async function send<R extends { id: string }>(submit: (payload: T, key: string) => Promise<R>, payload?: T): Promise<R> {
    if (inFlight.current) throw new Error("This save is already in progress.");
    const saved = readSubmission<T>(storageKey);
    if (saved && payload) throw new Error("Retry the previous save before starting a new one.");
    const request = saved ?? (payload && { key: crypto.randomUUID(), payload });
    if (!request) throw new Error("There is no pending save to retry.");

    sessionStorage.setItem(storageKey, JSON.stringify(request));
    inFlight.current = true;
    try {
      const result = await submit(request.payload, request.key);
      if (!result?.id) throw new Error("MissionFlow could not confirm the saved record.");
      sessionStorage.removeItem(storageKey);
      setPending(false);
      return result;
    } catch (error) {
      const rejected = error instanceof ApiError && [400, 403, 404, 409, 422, 428].includes(error.status) && error.code !== "WRITE_CONFLICT";
      if (rejected) sessionStorage.removeItem(storageKey);
      setPending(!rejected);
      throw error;
    } finally {
      inFlight.current = false;
    }
  }

  return { pending, send };
}
