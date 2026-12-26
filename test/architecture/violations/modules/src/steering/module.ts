import type { WorkAuthorization } from "../engineering/api/work-authorization.ts";
import type { Slots } from "../resources/api/slots.ts";

export function createSteering(slots: Slots) {
  const workAuthorization: WorkAuthorization = { check: async () => ({ kind: "authorized" }) };
  return { start: (work: string) => slots.request({ work }), workAuthorization };
}
