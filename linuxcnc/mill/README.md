# Mill LinuxCNC config

## Live config is a symlink

LinuxCNC runs this folder directly:

    ~/linuxcnc/configs/Mill -> ~/workshop/linuxcnc/mill

The desktop launchers (`~/Desktop/mill.desktop`,
`~/.local/share/applications/linuxcnc-mill.desktop`) start
`~/linuxcnc/configs/Mill/Mill.ini`, which resolves to `Mill.ini` here.

Anything LinuxCNC, PNCconf or the AXIS preferences write lands in the repo.
`linuxcnc.var` (work offsets) and `tool.tbl` change every time LinuxCNC runs, so
`git status` shows them modified. That's expected. Commit them when the offsets
or tools matter.

The config as it was before the link is kept at
`~/linuxcnc/configs/Mill.orig-20261124`.
