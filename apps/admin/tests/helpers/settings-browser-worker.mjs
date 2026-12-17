/** Owned IPC worker for replacing the entire local API/Next launcher process. No secret output. */
import {
  startSettingsRecoveryPreview,
  startSupportRecoveryPreview,
  startAllocationRecoveryPreview,
  startReferenceRecoveryPreview,
  startReferenceCreationRecoveryPreview,
  startReferenceDraftRecoveryPreview,
  startReferenceTransitionRecoveryPreview,
  startReferenceReviewMediaPreview,
} from '../../../../scripts/settings-recovery-preview.mjs';
import { ledgerTestProtection } from './recovery-ledger-protection.mjs';
let preview,
  queue = Promise.resolve();
process.on('message', (message) => {
  queue = queue.then(async () => {
    const { id, action } = message;
    try {
      let value;
      if (action === 'start' && !preview) {
        const { testWrappingKey, ...options } = message.options;
        const start =
          options.policy === 'owned-reference-review-media-rehearsal-v1'
            ? startReferenceReviewMediaPreview
            : options.policy === 'owned-reference-transition-rehearsal-v1'
              ? startReferenceTransitionRecoveryPreview
              : options.policy === 'owned-reference-draft-rehearsal-v1'
                ? startReferenceDraftRecoveryPreview
                : options.policy === 'owned-reference-creation-rehearsal-v1'
                  ? startReferenceCreationRecoveryPreview
                  : options.policy === 'owned-reference-rehearsal-v1'
                    ? startReferenceRecoveryPreview
                    : options.policy === 'owned-support-rehearsal-v1'
                      ? startSupportRecoveryPreview
                      : options.policy === 'owned-allocation-rehearsal-v1'
                        ? startAllocationRecoveryPreview
                        : startSettingsRecoveryPreview;
        preview = await start({
          ...options,
          custodyOptions: ledgerTestProtection(testWrappingKey),
        });
        value = { ...preview.current, launcherPid: process.pid };
      } else if (action === 'review-media-membership' && preview)
        value = await preview.setReviewMediaMembershipRole(message.role);
      else if (action === 'inspect' && preview)
        value = { ...(await preview.inspect()), writes: preview.writes() };
      else if (action === 'resource-usage' && preview)
        value = {
          launcherRssBytes: process.memoryUsage().rss,
          launcherMaxRssKiB: process.resourceUsage().maxRSS,
          excludesNextAndBrowser: true,
        };
      else if (action === 'authority-diagnostics' && preview) value = preview.diagnostics();
      else if (action === 'support-reply-held' && preview)
        value = { held: preview.heldSupportReply() };
      else if (action === 'release-support-reply' && preview)
        value = { released: preview.releaseSupportReply() };
      else if (action === 'arm-buffered-operator' && preview) {
        preview.armBufferedOperatorReply();
        value = { armed: true };
      } else if (action === 'buffered-operator-held' && preview)
        value = preview.bufferedOperatorReply();
      else if (action === 'release-buffered-operator' && preview)
        value = { released: preview.releaseBufferedOperatorReply() };
      else if (action === 'arm-operator-reply' && preview) {
        preview.armOperatorReply();
        value = { armed: true };
      } else if (action === 'operator-reply-held' && preview)
        value = { held: preview.heldOperatorReply() };
      else if (action === 'release-operator-reply' && preview)
        value = { released: preview.releaseOperatorReply() };
      else if (action === 'refuse-control' && preview) {
        let refused = false;
        try {
          await preview.restart({ root: message.root });
        } catch {
          refused = true;
        }
        value = { refused, nextPid: preview.current.nextPid };
      } else if (action === 'close') {
        await preview?.close();
        preview = null;
        value = { closed: true };
      } else throw Error('Unsupported owned IPC command.');
      process.send({ id, ok: true, value });
    } catch {
      process.send({ id, ok: false, error: 'OWNED_REHEARSAL_WORKER_UNAVAILABLE' });
    }
  });
});
process.once('disconnect', () => {
  void queue.finally(() => preview?.close());
});
