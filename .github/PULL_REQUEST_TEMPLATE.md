<!--
Title: Conventional Commit form, one clear sentence that says what changes,
for example "fix(database): refuse Db2 and Supabase sources on agents older than 1.29.0".
Write for a reviewer who has not seen the work. Remove the sections that do not apply.
-->

## Summary

<!-- What changes and why, in two or three plain sentences. Link the issue: Closes #123. -->

## Changes

-

## Before / after

<!-- Behaviour, output or screenshots before and after. For a bug: how it was reproduced. -->

| Before | After |
|---|---|
|  |  |

## Risk

<!-- What could break, who is affected (new installs, upgrades, older agents), how to roll back. -->

## How it was checked

- [ ] `pnpm playwright test --list` shows the new or changed specs
- [ ] Ran locally with `just e2e-auto` (or the affected projects)
- [ ] Tested against: <!-- dashboard and agent images or versions -->

## Cross-repo impact

<!-- Changes needed in other Portabase repositories (dashboard, agent, CLI, documentation, e2e-tests), with links to their pull requests. Write "None" if there are none. -->

## AI assistance

<!-- Mandatory. Tick one. -->

- [ ] No AI assistance
- [ ] AI-assisted: <!-- tool and model, and what it did: code, tests, documentation, review, this description -->

## Checklist

- [ ] The title follows Conventional Commits and says what changes
- [ ] The pull request targets `main`
- [ ] Documentation updated (EN + FR) if user-visible behaviour changed
- [ ] Specs that need a newer agent skip below its minimum version
- [ ] After merge: bump the pin in `.github/workflows/e2e.yml` of Portabase/portabase
- [ ] I reviewed every change, including the parts written by an AI
