import { slots } from "../../resources/api/slots.ts";

export const start = (work: string) => slots.request({ work });
