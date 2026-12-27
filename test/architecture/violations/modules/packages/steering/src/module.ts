import type { WorkAuthorization } from "@factory/engineering/api/work-authorization";
import type { Slots } from "@factory/resources/api/slots";

export function createSteering(slots: Slots) {
  const workAuthorization: WorkAuthorization = { check: async () => ({ kind: "authorized" }) };
  return { start: (work: string) => slots.request({ work }), workAuthorization };
}
