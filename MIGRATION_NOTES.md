# Migration notes: ccpmcwf 8.x to max 9.0.0

In 9.0.0 the plugin `ccpmcwf` is renamed `max` (ADR-1754, yaadgaar `#126` car 1). This rename changes
no behaviour. The plugin owner must make the changes below in their own Claude Code settings and
instructions. This PR does not edit those files.

## 1. Update the marketplace and swap the plugin

Run these in Claude Code:

```
/plugin marketplace update maxagahi-marketplace
/plugin uninstall ccpmcwf@maxagahi-marketplace
/plugin install max@maxagahi-marketplace
/reload-plugins
```

## 2. `enabledPlugins` in `settings.json`

If your settings file pins the plugin, replace this line:

```json
"ccpmcwf@maxagahi-marketplace": true,
```

with this line:

```json
"max@maxagahi-marketplace": true,
```

## 3. Allow rules that name the plugin cache path

The census allow rules name the plugin dir and the version. Replace each old rule that names
`.../maxagahi-marketplace/ccpmcwf/<version>/...` with the 9.0.0 rule. Replace `<user>` with your
user name:

```json
"Bash(sha256sum -- '/home/<user>/.claude/plugins/cache/maxagahi-marketplace/max/9.0.0/scripts/gate_tools.py')",
"Bash(python3 -I '/home/<user>/.claude/plugins/cache/maxagahi-marketplace/max/9.0.0/scripts/gate_tools.py' *)",
```

Since 8.9.28 the plugin's own PreToolUse hook allows the census command. The plugin README tells you
to keep these rules until a real auto-mode `/max:build-task probe` shows the hook line in the debug
log.

Also replace any allow rule that names a `ccpmcwf:` skill, agent or workflow. Use the same name with
`max:` (for example `Workflow(ccpmcwf:build-engine)` becomes `Workflow(max:build-engine)`).

## 4. The fleet-routing rule in your global CLAUDE.md (or a file it imports)

Replace this text:

```
invoke `/ccpmcwf:build-task <the request verbatim>` (plugin `ccpmcwf`)
```

with this text:

```
invoke `/max:build-task <the request verbatim>` (plugin `max`)
```

## 5. The policy file

There is no change. The policy file stays at `~/.config/fleet/policy.json`, and its contents do not
name the plugin.

## 6. What 9.0.0 refuses

- A plan ref sealed by 8.x is refused with "re-run plan with /max:build-task <task>". Run the plan
  step again with `/max:build-task`.
- A parked plan checkpoint from 8.x is not used. The run makes a full plan.

## 7. Known remaining name: the census hook reason

The census hook moved to `plugins/max/hooks/` byte for byte. Until a follow-up PR renames it, the
reason it shows for the allowed census command still reads `ccpmcwf census (exact command)`. The hook
still works: it checks the plugin root and the `gate_tools.py` hash, not the plugin name.

## Unchanged names

These names stay `fleet`, so existing state keeps working: `refs/fleet/*`, the `fleet/` branches and
`fleet-` worktrees, `~/.config/fleet` (policy file and held-out store), `~/.cache/fleet`, the
`fleet_*` DB names, the `fleet-*.md` role files and the write-back markers.
