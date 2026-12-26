import { codeFolders, runTool, type Check, type Context, type Outcome } from "../check.ts";

export const types: Check = {
  name: "tipos",
  full: true,
  jobs: (context) =>
    codeFolders(context).map((folder) => {
      const name = `tipos: ${folder}`;
      return {
        name,
        cache: `${folder}/tsconfig.tsbuildinfo`,
        run: () => checkTypes(context, name, folder),
      };
    }),
};

export function checkTypes(context: Context, name: string, folder: string): Promise<Outcome> {
  return runTool(context, name, "tsc", ["-p", folder, "--pretty", "false"]);
}
