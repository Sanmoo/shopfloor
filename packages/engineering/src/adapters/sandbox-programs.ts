import { factoryEmail } from "../domain/inspection.ts";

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
 * of the marks in its index. Each program has its own: one that lost its contact goes on, and would change the files of the next.
 */
const newControl = `
# The name is of the process. One that was killed left its own there.
for left in "$control"/*; do kill -0 "\${left##*/}" 2> /dev/null || rm -rf "$left"; done
control=$control/$$
rm -rf "$control"
trap 'rm -rf "$control"' EXIT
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

/** Git does not look for files in the folder of a submodule that nobody brought. `submodules`: a commit and a folder in each line. */
const leaveOutEmpty = `while IFS= read -r line; do
  path=\${line#*\t}
  if test -d "$path" && ! test -e "$path/.git"; then git update-index --force-remove -- "$path"; fi
done < "$control/submodules"
`;

/** From here on, no conversion of a file counts. */
const onlyBytes = `mkdir -p "$control/info"
echo '* -text -ident !eol !filter !working-tree-encoding' > "$control/info/attributes"
`;

/** The lines that `grep` picks. 1 is only that there is none. */
const chosen = `chosen() { grep "$@" || test $? = 1; }
`;

/** The files that are not in the index, in `others`. `git` only warns about a folder that it cannot open, and goes on. */
const listOthers = `git ls-files --others --exclude-per-directory=.gitignore > "$control/others" 2> "$control/warned"
sed -n "s/^warning: could not open directory '\\(.*\\)': .*/\\1/p" "$control/warned" > "$control/closed"
`;

/** The files that are not as in the index, in `unlike`. Of the ones that it cannot look at, `git` only says so, and goes on. */
const listUnlike = `unlike() {
  git diff-files --name-only --ignore-submodules=dirty "$@" > "$control/unlike" 2> "$control/warned"
  sed -n 's/^\\(.*\\): Permission denied$/\\1/p' "$control/warned" > "$control/unseen"
}
`;
/** What of a list is a file. A repository inside the code comes as a folder, between quotes if its name needs them. */
const folder = String.raw`/"\{0,1\}$`;

const longestList = 20;
const longestName = 255;

/** From here on, the arguments are only the known commits that are there, each one as what to leave out. */
const leaveOutKnown = `for known; do
  shift
  # The agent may have thrown it away.
  if git --git-dir="$control" cat-file -e "$known^{commit}" 2> "$control/missing"; then
    set -- "$@" "^$known"
  fi
done
`;
const mostCommits = 200;
const longestSubject = 200;
const longestCommit = 40 + 1 + longestSubject;
/**
 * Where the agent is, and the commits there that the Installation does not have. To say what they are is worth less than the rest: a
 * failure only makes the list one that was cut.
 */
const tellTips = `cd "$checkout"
commitOf() { git rev-parse --verify --quiet "$1^{commit}" || echo -; }
head=$(commitOf HEAD)
echo "head $head"
tip=$(commitOf "refs/heads/$branch")
echo "branch $tip"
${leaveOutKnown}for each in "$head" "$tip"; do if test "$each" != -; then set -- "$@" "$each"; fi; done
cut=no
git --git-dir="$control" log --max-count=${mostCommits + 1} --format='%H %s' "$@" \\
  > "$control/commits" 2> "$control/missing" || cut=yes
if test $(($(wc -l < "$control/commits"))) -gt ${mostCommits}; then cut=yes; fi
echo "cut $cut"
head -n ${mostCommits} "$control/commits" | sed 's/^\\(.\\{${longestCommit}\\}\\).*/\\1/; s/^/- /'
`;
/** For the time in which the agent still works: nothing looks at the files. */
export const tipsProgram = `
set -eu
checkout=$1 control=$2 branch=$3
shift 3
${ownGit}${newControl}${tellTips}echo end
`;

/** Writes the state of the checkout, a fact in each line. It changes nothing of the agent. */
export const readProgram = `
set -eu
checkout=$1 control=$2 branch=$3 accepted=$4
shift 4
${ownGit}${newControl}${tellTips}
echo "at $(git symbolic-ref --quiet HEAD || echo -)"
# Whether the repository has one of these files.
hasAny() {
  for name; do shift; set -- "$@" --git-path "$name"; done
  git rev-parse "$@" > "$control/paths"
  while IFS= read -r path; do
    if test -e "$path"; then echo yes; return; fi
  done < "$control/paths"
  echo no
}
# What --autostash took from the folder is apart until the operation ends.
stash=$(hasAny rebase-merge/autostash rebase-apply/autostash MERGE_AUTOSTASH)
if git rev-parse --verify --quiet refs/stash > "$control/stash"; then stash=yes; fi
echo "stash $stash"
operation=$(hasAny rebase-merge rebase-apply MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD sequencer)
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
${leaveOutEmpty}${listUnlike}differ() {
  git update-index -q --refresh > "$control/refreshed" || true
  unlike
  cat "$control/unlike"
}
# A checkout converts some files, as in the ends of their lines, and some it only would if they were committed again.
# A file is as in the commit if it has the same bytes, or if a commit of it would have them.
cp "$control/index" "$control/untouched"
${onlyBytes}differ > "$control/bytes"
# Each list of patterns has an empty line, because there are versions of grep that do not read an empty list.
echo > "$control/converted"
if test -s "$control/bytes"; then
  rm "$control/info/attributes"
  mv "$control/untouched" "$control/index"
  differ >> "$control/converted"
fi

${chosen}chosen -Fxf "$control/converted" "$control/bytes" > "$control/changed"
${listOthers}# Only a repository of its own comes as a folder.
chosen -v '${folder}' "$control/others" > "$control/untracked"
cat "$control/closed" >> "$control/untracked"
chosen '${folder}' "$control/others" >> "$control/nested"
echo > "$control/new"
cat "$control/others" >> "$control/new"
chosen -vFxf "$control/new" "$control/staged" >> "$control/changed"
cat "$control/unseen" >> "$control/changed"
sort -u "$control/changed" > "$control/uncommitted"
for list in uncommitted untracked nested; do
  echo "$list $(($(wc -l < "$control/$list")))"
  head -n ${longestList} "$control/$list" | sed 's/^\\(.\\{${longestName}\\}\\).*/\\1/; s/^/- /'
done
echo end
`;

/** How the next program ends when it writes the names of what cannot be in the commit. */
export const notKept = 3;
const mostNames = 6;
/**
 * Writes a commit, over `base`, with all that is in the folder and no .gitignore covers, or `base` itself when it has all that. The folder and the
 * index of the agent stay as they are. The objects go to the repository of the agent, because the control one is made again before they leave.
 */
export const emergencyProgram = `
set -eu
checkout=$1 control=$2 base=$3 message=$4
${ownGit}${newControl}
${chosen}${listUnlike}cd "$checkout"
# The agent put them in its index, maybe because a .gitignore covers them.
git diff-index --cached --name-only --diff-filter=A --ignore-submodules=all "$base" > "$control/added"
export GIT_DIR="$control" GIT_WORK_TREE="$PWD" GIT_OBJECT_DIRECTORY="$objects"
git read-tree "$base"
git ls-tree -r "$base" > "$control/tree"
sed -n 's/^160000 commit //p' "$control/tree" > "$control/submodules"
${leaveOutEmpty}
# They enter as empty files, and what each one is comes from the folder, as with the ones that changed. Only a repository of its own is a folder.
# Each step has a file of its own, because a failure in the middle of a pipe would go unseen.
empty=$(git hash-object -w -t blob /dev/null)
enter() {
  chosen -v '${folder}' "$1" > "$control/files"
  sed "s/^/100644 $empty\t/" "$control/files" > "$control/entries"
  git update-index --index-info < "$control/entries"
}
# Without the names, nobody knows what to correct in the sandbox. They go to the log too.
allKept() { if test -s "$1"; then head -n ${mostNames} "$1"; head -n ${mostNames} "$1" >&2; exit ${notKept}; fi; }
enter "$control/added"
${listOthers}allKept "$control/closed"
enter "$control/others"
# A name that Git refuses is passed over, without a failure: what was seen and is not in the index would be lost.
echo > "$control/seen"
cat "$control/others" >> "$control/seen"
${listOthers}chosen -v '${folder}' "$control/others" > "$control/left"
chosen -Fxf "$control/seen" "$control/left" > "$control/refused"
allKept "$control/refused"

# What a checkout converted did not change.
git update-index -q --refresh > "$control/refreshed" || true
unlike --diff-filter=D
mv "$control/unlike" "$control/gone"
unlike --diff-filter=d
allKept "$control/unseen"
# The bytes of the folder are the ones that come back in another one. A text in UTF-16 without a mark is also good UTF-8, and would come
# back converted twice: it is kept as Git keeps it, unless some file is not in the encoding that it should have.
mkdir -p "$control/info"
echo '* -text -ident !eol !filter' > "$control/info/attributes"
git update-index --force-remove --stdin < "$control/gone"
if ! git update-index --remove --stdin < "$control/unlike" 2> "$control/wrong"; then
  ${onlyBytes}  git update-index --remove --stdin < "$control/unlike"
fi
while IFS= read -r line; do
  inside=$(git ls-files -- ":(literal)\${line#*\t}")
  if test -z "$inside" && test -d "\${line#*\t}"; then
    git update-index --add --cacheinfo "160000,\${line%%\t*},\${line#*\t}"
  fi
done < "$control/submodules"

tree=$(git write-tree)
if test "$tree" = "$(git rev-parse "$base^{tree}")"; then echo "$base"; exit; fi
export GIT_AUTHOR_NAME=Factory GIT_AUTHOR_EMAIL=${factoryEmail}
export GIT_COMMITTER_NAME=Factory GIT_COMMITTER_EMAIL=${factoryEmail}
printf '%s\\n' "$message" | git commit-tree "$tree" -p "$base"
`;

/** Puts in the bundle the commits that are in `tips`, separated by spaces, without what comes before the others. Writes `bundled`. */
export const bundleProgram = `
set -eu
checkout=$1 control=$2 bundle=$3 tips=$4
shift 4
${ownGit}${newControl}
mkdir -p "\${bundle%/*}"
export GIT_DIR="$control"
${leaveOutKnown}for tip in $tips; do
  git update-ref "refs/factory/$tip" "$tip"
  set -- "$@" "refs/factory/$tip"
done
# To look for what the files have in common takes most of the deadline of a large delivery, and seldom makes it much smaller.
git -c pack.window=0 bundle create --quiet "$control/bundle" "$@"
# Not there from the start: one that was killed would leave a lock, and no other would ever be made.
mv -f "$control/bundle" "$bundle"
echo bundled
`;
