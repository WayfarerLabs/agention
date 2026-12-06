# Closing notifications elsewhere: Plan

- Status: Accepted with the [FRD](frd.md), 2026-12-03.
- Date: 2026-12-02
- Delivery: this design as one pull request; the build as one more, once accepted, with its LLD.

## P0: Design

- [x] The operator accepts the FRD and rules on Q1, Q2, and Q3. (#261)
- [x] `push-lld.md`: the migration, the clearing statements' returns and the after-commit list, the
      check's new outcomes, the close's payload and its padding, what "still wanted" reads, the
      sender's shutdown change, the device input's new field and the page's question, and the
      worker's branch and its record of closes, each at the code it changes. (#272)

## P1: Build

- [x] The device's worker field, in one migration, with its frozen hash. (#272)
- [x] The store: the mark's clearing statements report what they cleared after commit; the
      notification check clears a set mark for a thread no notifying view keeps, and for Q3's
      settling, and returns a close. (#272)
- [x] The sender: closes sent with their payload and headers, cancelled by a newer notification; an
      open accepted after its mark left followed by its close; shutdown keeping an accepted mark.
      (#272)
- [x] The worker and the page: notifications carry their sequence; the worker answers what it can do
      and closes by tag at or below a close's sequence, with Q1's ruled behavior; it keeps the
      closes it handled for the push lifetime and shows no notification one covers; turning on and
      refreshing state its answer. (#272)
- [x] The follow-up close removed by FRD ruling 5, with its check and test; the sender box above
      records it as built. (#272)
- [x] Tests at the levels the HLA's "Testing" names; gates and CI pass. (#272; on the operator's
      devices, Android Chrome and Edge on Windows, 2026-12-06; Chrome on Windows and a phone not yet
      loaded since the upgrade by their stand-ins, FRD ruling 6)
- [x] Docs: a new ADR beside ADR 0008 (closes, notifying again after falling out by Q2, and the API
      key crossing); `docs/architecture.md` "Notifications" and "Closing notifications";
      `docs/web-ui.md`; the operator guide; `SECURITY.md`; review checks A18 and A21; the live
      testing guide; and CONTRIBUTING's browser gate. The new ADR amends ADR 0009's notifications
      line where Q3's ruling changes S12, as ADR 0008 amended ADR 0007; this FRD records the ruling.
      (#272)

Done when: the FRD's definition of done holds on the operator's devices.

## Closeout

- [x] Permanent docs carry everything the codebase relies on; `locked.md` written; the development
      contract no longer lists this effort as active. (#291)
