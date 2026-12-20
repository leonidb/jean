# The core redesign

In August 2026 Jean's core was rebuilt against two documents: a specification of what the system must guarantee, and a design for cutting the system's decisions out of its I/O. The redesign was central to the system as it is now. The messaging, tasks and supervision in the current docs are what came out of it, and the contracts in `src/domain/contracts/` still cite both documents by section (`spec §4`, `design §9`).

- [spec.md](spec.md), the specification: delivery, independent acknowledgement per recipient, read before clear, announcement liveness, and who each kind of event addresses, stated as properties to test against. Its last section registers where the system before the redesign fell short of them.
- [domain-design.md](domain-design.md), the design: what a domain module is, how the core is cut into modules, how the adapter composes facts for them and performs their effects, and how the rebuild ran in parallel with the old system until one switch.

Both are kept as written. Where they and the code differ, the contracts are the ground truth; for how the system works now, see [Messaging](../../messaging.md) and [Tasks](../../tasks.md), and for the redesign's place in the story, [History](../README.md).
