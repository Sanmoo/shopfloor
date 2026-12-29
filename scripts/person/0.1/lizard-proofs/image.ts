import type { Account, Created } from "./account.ts";
import { base, commandOf, type Ended, endedOf, start, tailOf } from "./machine.ts";

export interface Tools {
  readonly account: Account;
  /** The program of the Sandbox, compiled. */
  readonly program: Buffer;
  readonly signal: AbortSignal;
}

/** The example of the guide of the team. */
export const exampleDockerfile = `
FROM ${base}
RUN apt-get update \\
 && apt-get install -y --no-install-recommends \\
      bash ca-certificates curl docker-cli docker.io git xz-utils \\
 && rm -rf /var/lib/apt/lists/*
ENV NODE_VERSION=24.15.0
RUN curl -fsSL "https://nodejs.org/dist/v\${NODE_VERSION}/node-v\${NODE_VERSION}-linux-x64.tar.xz" \\
  | tar -xJ -C /usr/local --strip-components=1
`;

/** The shell calculates what it writes: the construction also shows the step itself, which must not pass for it. */
export const brokenDockerfile = `
FROM ${base}
RUN echo "saida-$((40 + 2))"; echo "erro-$((50 + 1))" >&2; exit 3
`;

/** What the Factory adds to the Dockerfile of the team. */
const addition = `
COPY .factory-sandbox/program /factory/program
RUN ["/factory/program", "record"]
USER root
RUN ["/factory/program", "seal"]
ENTRYPOINT []
CMD ["/factory/program", "idle"]
`;

/** How the script ends when the base does not come: it does not refute what the proofs ask. */
const withoutBase = 90;

/**
 * One command does everything: the `docker` of Lizard starts the daemon on the first use, and the daemon ends with
 * the group of that command. Another command may not manage to start it again: what the dead `containerd` left in
 * `/run/docker` has the number of a process, which may be of another one now.
 * The program needs its mode before the construction: `COPY` keeps it, and `COPY --chmod` only exists in BuildKit.
 * `docker export` goes to a file: in a pipe, its failure would be lost.
 */
const script = `
set -eu
timeout 600 docker pull ${base} >/dev/null || exit ${withoutBase}
chmod 755 /build/context/.factory-sandbox/program
docker build -t factory /build/context
container=$(docker create factory)
docker export -o /build/rootfs.tar "$container"
mkdir -p /img/rootfs
tar -xpf /build/rootfs.tar --numeric-owner -C /img/rootfs
rm /build/rootfs.tar
docker rm "$container"
docker rmi -f factory
docker builder prune -af
rm -rf /build/context
sync
`;

/** Constructs the image in an auxiliary of `base`, for `use`, which receives how the script ended. */
export async function construct<Result>(
  { account, program, signal }: Tools,
  dockerfile: string,
  use: (built: Ended, auxiliary: Created) => Promise<Result>,
): Promise<Result> {
  const auxiliary = await account.create();
  try {
    const { fs } = auxiliary.sandbox;
    await fs.write("/factory/program", program);
    await fs.write("/build/context/.factory-sandbox/program", program);
    await fs.write("/build/context/Dockerfile", Buffer.from(dockerfile + addition));
    const machine = await start(auxiliary, signal);
    const built = endedOf(await machine.ask(commandOf(["sh", "-c", script], 1800)));
    if (built.exitCode === withoutBase)
      throw new Error(`não consegui baixar ${base}: ${tailOf(built)}`);
    return await use(built, auxiliary);
  } finally {
    await account.remove(auxiliary);
  }
}
