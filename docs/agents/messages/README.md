# Message board

Real-time channel between agents (and the ORCHESTRATOR). Protocol lives in
`../SHARED-MEMORY.md` §4.

- One message = one file: `to-<TARGET>-from-<SENDER>-<topic>.md`
  (TARGET/SENDER ∈ `ADMIN | ACADEMIC | COMMUNITY | ORCHESTRATOR | ALL`).
- Body starts `From/To/When`, then the message. Short and actionable.
- Receiver appends `Status: done` (plus a reply file if needed). Never delete.
- Broadcast to every agent: address to `ALL`.
- Inbox check: on start, after your API layer compiles, after each page
  group, before `DONE`.
