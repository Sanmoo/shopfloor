import { runTool, type Check } from "../check.ts";

export const formatting: Check = {
  name: "formatação",
  jobs: (context) => [
    { name: "formatação", run: () => runTool(context, "formatação", "oxfmt", ["--check", "."]) },
  ],
};
