# huldr docs

- [README](../README.md) — what huldr is, why it erases before it glitches, privacy facts, quick start
- [ARCHITECTURE](ARCHITECTURE.md) — the per-region pipeline order, why the JPEG codec is ours, the worker split, privacy invariants and the tests that pin them
- [SETUP](SETUP.md) — Node 22, dev/test/build, the Python reference env, the render script, GitHub Pages
- [CHANGELOG](CHANGELOG.md) — dated entries tagged Feature / Fix / Break

Briefs and background:

- [Base brief](../huldr-brief.md) — the original brief: goal, UI, pipeline, acceptance criteria
- [Analog extension brief](../huldr-extension-analog.md) — the follow-up project: film-burn, tear and scratch-out censor styles
- [Design spec](superpowers/specs/2026-11-29-huldr-base-design.md) — the decisions that changed the base brief: the erase step, the ragged shape, block size, colour mode, per-region seeds
- [Implementation plan](superpowers/plans/2026-11-29-huldr-base.md) — the task-by-task plan the base was built from
- [Python reference](../glitchcensor.py) — the script the look was ported from (visual reference only)
