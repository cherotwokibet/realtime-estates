# Verify refused decisions before clearing

Checkpoint 546, 16 December 2026. Synthetic mechanism verification; moderation screen integration remains open.

The encrypted transition executor now reads back the complete authorized original before dispatch. A validated API refusal can produce a server-authenticated proof bound to the exact actor, operation and complete original digest. A caller flag, malformed error, server failure, cancellation or uncertain reply cannot produce that proof. The default-off execution mode requires `PRIVATE_RECOVERY_REFERENCE_TRANSITION_EXECUTION_MODE=synthetic-reference-transition-execution-v1` in addition to the existing recovery and synthetic staff modes.

Explicit refusal settlement verifies the proof, rechecks current authority and listing access, and looks for an exact positive receipt before permitting removal. A receipt found after the refusal prevents negative settlement and directs recovery through that applied receipt. The client checks the full original and exact ciphertext slot again before removing only that slot. Settlement sends no business transition POST. This is not a durable SQL negative tombstone or a claim of global exclusion across concurrent devices.

Six focused groups cover forgery, changed private originals, lost replies, current denial after dispatch, cancelled settlement and a replaced slot. Five signed API/SQL journeys cover admin approval/rejection/withdrawal, assigned-agent withdrawal and an applied decision whose reply is lost. Refused decisions make one attempted transition POST; recovery and settlement do not repeat it. Actual applied outcomes retain ciphertext until the exact receipt is recovered.

Local Windows verification passed 797 admin tests, 59 UI checks, all 36 canonical reference integration journeys and the production build. Initial failed fixture assertions and a fixture timestamp race were corrected; failure logs remain available. Both relevant lease fixtures now use one sampled clock for checked and expiry times; production lease limits remain unchanged. Exact-source CI is pending.

The moderation screen still uses its legacy consumer. Known legacy refused records remain preserved; their stored flags do not authorize release. Actual moderation browser/file/process recovery, unsent-edit navigation, native-device, managed-provider and launch acceptance remain unverified. Overall completion remains 59/97 (61%) and all 14 launch gates remain open. Billing stays disabled; vendor resources and the old live system remain intact.
