import { codeFolders, runTool, type Check } from "../check.ts";

export const types: Check = {
  name: "tipos",
  jobs: (context) =>
    codeFolders(context).map((folder) => {
      const name = `tipos: ${folder}`;
      return {
        name,
        cache: `${folder}/tsconfig.tsbuildinfo`,
        run: () => runTool(context, name, "tsc", ["-p", folder, "--pretty", "false"]),
      };
    }),
};
