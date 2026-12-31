/**
 * The programs that the Factory runs in a sandbox, with `sh`. The paths come as arguments. What the image or the agent configured
 * for `git` does not count: with it goes every hook, filter and monitor.
 */
const ownGit = `
for name in $(export -p | sed -n 's/^export \\(GIT_[A-Za-z0-9_]*\\)=.*/\\1/p'); do unset "$name"; done
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_ATTR_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0
git() { command git -c core.attributesFile=/dev/null -c maintenance.auto=false "$@"; }
`;

/** Writes the commit that is in the branch. */
export const fillProgram = `
set -eu
checkout=$1 bundle=$2 branch=$3
shift 3
${ownGit}
rm -rf "$checkout"
git init --quiet --object-format=sha1 --template= --initial-branch="$branch" "$checkout"
cd "$checkout"
git config user.name 'Factory Builder'
git config user.email factory-builder@users.noreply.invalid
git config commit.gpgSign false
# The branch has no commit yet: there are no files that the fetch could leave behind.
git fetch --quiet --no-write-fetch-head --update-head-ok "$bundle" "$@"
rm -f "$bundle"
git reset --quiet --hard
git rev-parse HEAD
`;

/** Writes `there`. A file with no bytes would fit in a full disk. */
export const checkProgram = `
set -eu
checkout=$1 probe=$2
test -d "$checkout"
test -e "$checkout/.git"
mkdir -p "\${probe%/*}"
trap 'rm -f "$probe"' EXIT
printf '%08192d' 0 > "$probe"
echo there
`;
