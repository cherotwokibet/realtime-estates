# Exact viewing time and explicit agreement

19 December 2026. Boniface with Codex. Synthetic rehearsal only.

The shared staff date formatter previously showed a proposed slot such as `09:00:00.123Z` as `12:00:00 EAT`, omitting its fractional seconds. It now shows the full Nairobi civil time, including milliseconds. This applies consistently to proposed and confirmed slots, agreement timestamps, history and calendar displays.

The new regression failed against the previous formatter and passed after the correction. The focused enquiry tests passed 20/20, including host-timezone independence and Nairobi midnight rollover. The real signed HTTP/SQL fixture prepared an exact proposed viewing for each synthetic company; this local fixture check did not launch a browser. Initial failure and corrected logs are retained under `docs/evidence/recovery567-*`.

The existing separate CI browser job now also runs the viewing form for both companies. It checks the two fractional slot endpoints, an initially blank agreement time, required explicit phone acknowledgement, one committed confirmation despite an intentionally invalid first reply, original-result recovery, reload and a single confirmed history state. It uses compiled Next, real loopback signed API/SQL and disposable Chromium. No browser network interception or actual phone call is used. CI results are pending at this implementation checkpoint; do not treat the added test as an executed browser pass.

Local physical headroom was 832660 KiB, below the existing 2097152 KiB browser-launch threshold. No local compiled browser or native device walkthrough is claimed. The new mobile catalogue screen from checkpoint566 still needs actual device interaction. No new APK, hosted provider acceptance, operator UAT or cutover is claimed. Accepted tasks remain 59/97 (61%) and all 14 launch gates remain open. Billing stays disabled; preserve vendor resources and the old live system. The recurring total client price remains KES10,000 per realtor/month.

Next: inspect actual exact-source CI results and correct any genuine form/test failure, retain terminal evidence, update the canonical tracker and private dashboard while preserving browser notes, then continue the connected mobile screen walkthrough and remaining first-release journeys. Additional Windows bootstrap work remains lower priority unless an essential workflow demonstrates a concrete need.
