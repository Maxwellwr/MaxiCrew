# Vision

A team should be able to move its development process to another repository without moving its infrastructure, secrets or business rules.

Consider a maintainer who works on a private service hosted on Gitea and a public library on GitHub. Both projects need a plan, an implementation, checks and independent review. Only one uses a release branch. The maintainer should be able to use the same crew for both and still review a patch on a laptop with no remote.

## What belongs where

| Owner | Examples |
| --- | --- |
| MaxiCrew | Role contracts, task lifecycle, review evidence, usage semantics |
| Organization or user | Available runtimes, provider credentials, permitted models and spending limits |
| Project | Test commands, branch policy, required checks, domain instructions and publication permissions |
| Individual run | Base commit, inputs, selected role, effective model, results and unresolved decisions |

The first release should make one workflow repeatable. A graphical interface, a hosted control plane, universal provider support and unattended merges are outside that milestone.

Success means a second project can adopt the workflow by choosing settings and describing its own checks, without copying agent definitions or editing the implementation of MaxiCrew.
