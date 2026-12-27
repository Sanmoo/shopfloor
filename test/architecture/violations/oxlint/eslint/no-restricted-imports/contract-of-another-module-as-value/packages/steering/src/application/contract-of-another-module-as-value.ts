import { slots } from "@factory/resources/api/slots";

export const start = (work: string) => slots.request({ work });
