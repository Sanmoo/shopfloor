import type { InstallationPreparation } from "../api/installation-preparation.ts";
import type { InstallationFolder } from "./ports.ts";

/** Where the socket of the CLI goes. */
export type Socket =
  | { readonly kind: "fits"; readonly path: string }
  | { readonly kind: "root-too-long"; readonly socketBytes: number };

const configuration = `version: 1
definition:
  repository:
  branch:
  apply: explicit
githubApp:
  id:
  privateKey:
sandboxProviders:
  - name: main
    type: lizard
    capacity: 1
    key:
    project:
`;

export function createPreparation(
  root: string,
  socket: Socket,
  folder: InstallationFolder,
): InstallationPreparation {
  return {
    async prepare() {
      if (socket.kind === "root-too-long") return socket;

      const created: string[] = [];
      const kept: string[] = [];
      const createMissing = async (name: string, create: (path: string) => Promise<void>) => {
        const path = `${root}/${name}`;
        if (await folder.has(path)) {
          kept.push(name);
        } else {
          await create(path);
          created.push(name);
        }
      };
      await createMissing("credentials", (path) => folder.createFolder(path));
      await createMissing("config.yaml", (path) => folder.write(path, configuration));
      return { kind: "prepared", created, kept };
    },
  };
}
