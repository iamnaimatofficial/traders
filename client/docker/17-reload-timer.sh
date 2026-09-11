#!/bin/sh
# Reloads nginx twice a day, so a renewed certificate is picked up on its own.
#
# nginx reads the certificate files once, at load, and keeps them in memory.
# Renewal replaces the files underneath it without changing their paths, so
# without a reload the old certificate keeps being served until something
# restarts the container — which, with a 90-day certificate renewed at 30 days
# remaining, means the site breaks about a month later for no visible reason.
#
# Backgrounded, because entrypoint scripts run one after another and nginx does
# not start until the last one returns. The subshell is reparented to nginx when
# the entrypoint execs it, and `nginx -s reload` signals the master through its
# pid file, so it keeps working for the life of the container.
#
# This cannot instead be a `command:` override in compose: the stock entrypoint
# only runs /docker-entrypoint.d/ when its first argument is `nginx`, so
# replacing the command with a shell would silently skip rendering the site
# config and leave nginx serving nothing.
set -eu

(
  while :; do
    sleep 12h
    # Failure here must not kill the loop: a reload can fail transiently while
    # a certificate is being written, and the next pass should still run.
    nginx -s reload 2>/dev/null || true
  done
) &

echo "17-reload-timer.sh: nginx will reload every 12h to pick up renewed certificates."
