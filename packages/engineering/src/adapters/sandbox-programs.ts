/**
 * The programs that the Factory runs in a sandbox, with `sh`. The paths come as arguments. What the image or the agent configured
 * for `git` does not count: with it goes every hook, filter and monitor.
 */
const ownGit = `
for name in $(export -p | sed -n 's/^export \\(GIT_[A-Za-z0-9_]*\\)=.*/\\1/p'); do unset "$name"; done
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_ATTR_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0
export GIT_NO_REPLACE_OBJECTS=1 GIT_NO_LAZY_FETCH=1 LC_ALL=C
git() {
  command git -c core.attributesFile=/dev/null -c maintenance.auto=false \
    -c core.fsmonitor=false -c core.quotePath=false "$@"
}
`;

/**
 * A repository of the Factory over the objects of the one of the agent. It has none of its configuration, of its exclusions, nor
 * of the marks in its index.
 */
const newControl = `
rm -rf "$control"
git init --quiet --bare --object-format=sha1 --template= "$control"
objects=$(cd "$checkout" && git rev-parse --path-format=absolute --git-path objects)
printf '%s\\n' "$objects" > "$control/objects/info/alternates"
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

const longestList = 20;
const longestName = 255;

/** Writes the state of the checkout, a fact in each line. It changes nothing of the agent. */
export const readProgram = `
set -eu
checkout=$1 control=$2 branch=$3 accepted=$4
${ownGit}${newControl}
cd "$checkout"
commitOf() { git rev-parse --verify --quiet "$1^{commit}" || echo -; }
head=$(commitOf HEAD)
echo "head $head"
echo "branch $(commitOf "refs/heads/$branch")"
echo "at $(git symbolic-ref --quiet HEAD || echo -)"
if git rev-parse --verify --quiet refs/stash > "$control/stash"; then echo 'stash yes'; else echo 'stash no'; fi
operation=no
for name in rebase-merge rebase-apply MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD sequencer; do
  if test -e "$(git rev-parse --git-path "$name")"; then operation=yes; fi
done
echo "operation $operation"

tree=$head
if test "$head" = -; then tree=$(git --git-dir="$control" hash-object -t tree /dev/null); fi
git diff-index --cached --name-only --ignore-submodules=dirty "$tree" > "$control/staged"

# A commit has nothing of a repository inside the code but the name of one of its commits. Answers whether what is in it may be only
# in the sandbox: nobody accepted that name yet and the submodule is not here to say that it has it, or there is work in the folder
# that was sent nowhere.
isOnlyHere() {
  known=$(git rev-parse --verify --quiet "$accepted:$2" || true)
  if test "$1" = "$known"; then
    test -e "$2/.git" || return 1
  else
    test -e "$2/.git" && git config --blob "$tree:.gitmodules" --fixed-value \
      --get-regexp '^submodule\\..*\\.path$' "$2" > "$control/inside" 2>&1 || return 0
  fi
  git --no-optional-locks -C "$2" --git-dir=.git --work-tree=. \
    status --porcelain --untracked-files=normal --ignore-submodules=none > "$control/inside" || return 0
  git -C "$2" --git-dir=.git rev-list --ignore-missing --max-count=1 HEAD --branches \
    --not --remotes --tags $known >> "$control/inside" || return 0
  test -s "$control/inside"
}
git ls-tree -r "$tree" > "$control/tree"
sed -n 's/^160000 commit //p' "$control/tree" > "$control/submodules"
while IFS= read -r line; do
  if isOnlyHere "\${line%%\t*}" "\${line#*\t}"; then echo "\${line#*\t}/"; fi
done < "$control/submodules" > "$control/nested"

export GIT_DIR="$control" GIT_WORK_TREE="$PWD"
git read-tree "$tree"
# Git does not look for files in the folder of a submodule that nobody brought.
while IFS= read -r line; do
  path=\${line#*\t}
  if test -d "$path" && ! test -e "$path/.git"; then git update-index --force-remove -- "$path"; fi
done < "$control/submodules"
differ() {
  git update-index -q --refresh > "$control/refreshed" || true
  git diff-files --name-only --ignore-submodules=dirty
}
# A checkout converts some files, as in the ends of their lines, and some it only would if they were committed again.
# A file is as in the commit if it has the same bytes, or if a commit of it would have them.
mkdir -p "$control/info"
cp "$control/index" "$control/untouched"
echo '* -text -ident !eol !filter !working-tree-encoding' > "$control/info/attributes"
differ > "$control/bytes"
# Each list of patterns has an empty line, because there are versions of grep that do not read an empty list.
echo > "$control/converted"
if test -s "$control/bytes"; then
  rm "$control/info/attributes"
  mv "$control/untouched" "$control/index"
  differ >> "$control/converted"
fi

# 1 is only that no line passes.
chosen() { grep "$@" || test $? = 1; }
chosen -Fxf "$control/converted" "$control/bytes" > "$control/changed"
git ls-files --others --exclude-per-directory=.gitignore > "$control/others"
# Only a repository of its own comes as a folder.
chosen -v '/$' "$control/others" > "$control/untracked"
chosen '/$' "$control/others" >> "$control/nested"
echo > "$control/new"
cat "$control/others" >> "$control/new"
chosen -vFxf "$control/new" "$control/staged" >> "$control/changed"
sort -u "$control/changed" > "$control/uncommitted"
for list in uncommitted untracked nested; do
  echo "$list $(($(wc -l < "$control/$list")))"
  head -n ${longestList} "$control/$list" | sed 's/^\\(.\\{${longestName}\\}\\).*/\\1/; s/^/- /'
done
echo end
`;

/** Puts in the bundle the commits that are in `tips`, separated by spaces, without what comes before the others. Writes `bundled`. */
export const bundleProgram = `
set -eu
checkout=$1 control=$2 bundle=$3 tips=$4
shift 4
${ownGit}${newControl}
mkdir -p "\${bundle%/*}"
rm -f "$bundle"
export GIT_DIR="$control"
for known; do
  shift
  # The agent may have thrown it away.
  if git cat-file -e "$known^{commit}" 2> "$control/missing"; then set -- "$@" "^$known"; fi
done
for tip in $tips; do
  git update-ref "refs/factory/$tip" "$tip"
  set -- "$@" "refs/factory/$tip"
done
# To look for what the files have in common takes most of the deadline of a large delivery, and seldom makes it much smaller.
git -c pack.window=0 bundle create --quiet "$bundle" "$@"
echo bundled
`;
