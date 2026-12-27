import { z } from "zod";

export const ticket = z.object({ id: z.string() });
