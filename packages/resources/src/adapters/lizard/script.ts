/**
 * One command does everything: the `docker` of Lizard starts the daemon on the first use, and the daemon ends with that command.
 * Another one may not manage to start it again.
 *
 * `COPY` keeps the mode of the program, and `COPY --chmod` only exists in BuildKit. No `--build-arg`: the program records
 * the environment of its step, and what came in one would stay in the image. `docker export` goes to a file: in a pipe,
 * its failure would be lost. What is erased at the end would only go along in the object.
 */
export const script = `
set -eu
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
