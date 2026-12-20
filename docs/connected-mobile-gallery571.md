# Connected mobile photo feedback

20 December 2026 EAT. Boniface with Codex. Synthetic data only.

The connected mobile catalogue now uses the maintained bounded gallery instead of passing every photo URL directly to native Image. It displays one photo at a time with loading, empty and unavailable states and previous/next controls. Selecting a different property or revision creates a fresh gallery. Leaving an image cancels the outstanding request; late replies are discarded. Requests stay anonymous and target the exact configured origin, listing, revision and photo identifiers. Size, framing, response headers and deadlines remain checked; no persistent photo cache or automatic retry is introduced.

The existing reference-gallery configuration remains default-off. The connected pilot already loaded photos; its strict development-only company and loopback configuration remains required. No production endpoint, staff credential or media authorization is added.

Ten actual source-level checks passed: four connected-pilot checks and six existing reference-gallery checks, including both company brands, exact byte framing, anonymous request targets, empty/denied/malformed responses, overflow/truncation and cancellation of held replies. See [local test evidence](evidence/recovery571-local-gallery-tests.json). Unit-generated image bytes do not establish successful media conversion or native gallery display.

Native Android run50621087629 and full Foundation50621092168 exercise application source67179b679113fa3289aa22b83e3068d768e5f2ba. Their outcomes must be read from actual terminal evidence. The new native check requires explicit unavailable feedback for the metadata-only fixture after one refused photo request, then preserves the original enquiry and publication-pause journey. No successful native gallery bytes, new-listing screen, updated owned APK, physical device, offline release, iOS or provider/operator acceptance is claimed at implementation time.

Checkpoint569 APK downloads and the old474 preview remain separately identified and preserved. KES10,000 remains the total monthly client price, billing stays disabled and the vendor/live service remains untouched. Accepted tasks remain59/97; all14 launch gates remain open. Next retain actual native results, integrate only after meaningful checks, and verify genuine gallery bytes/new-publication through an authorized media pipeline without weakening Windows resource or provenance requirements.
