import { get } from "node:https";

export const open = () => get("https://github.com");
