# The machine of an agent that develops this repository: what setup-machine installs for the Actions, and the agent's tools.

# The version of sandbox-program/go.mod.
FROM golang:1.26.3-trixie AS go

# The version of mise.toml.
FROM node:26.15.1-trixie-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git ripgrep fd-find python3 procps bubblewrap uidmap gcc libc6-dev \
 && rm -rf /var/lib/apt/lists/* \
 && ln -s /usr/bin/fdfind /usr/local/bin/fd
COPY --from=go /usr/local/go /usr/local/go
ENV PATH=/usr/local/go/bin:$PATH
# gh: Debian's is too old for GitHub's current API (`gh issue view` and `gh pr edit` fail).
RUN v=2.106.0 a="$(dpkg --print-architecture)" \
 && curl -fsSL "https://github.com/cli/cli/releases/download/v$v/gh_${v}_linux_$a.tar.gz" \
  | tar -xz --no-same-owner -C /usr/local --strip-components=1 "gh_${v}_linux_$a/bin/gh"
# rtk: a Pi extension rewrites the commands to `rtk ...`.
RUN case "$(uname -m)" in \
      x86_64) t=x86_64-unknown-linux-musl ;; \
      aarch64) t=aarch64-unknown-linux-gnu ;; \
      *) echo "rtk: unsupported arch $(uname -m)" >&2; exit 1 ;; \
    esac \
 && curl -fsSL "https://github.com/rtk-ai/rtk/releases/download/v0.51.0/rtk-$t.tar.gz" | tar -xz --no-same-owner -C /usr/local/bin rtk
# The default is 10 tasks at once: on the 4 processors of `medium`, a test then passes the limit of 10 s, and the whole takes the same.
ENV TURBO_CONCURRENCY=2
# As root, the permission tests fail.
USER node
