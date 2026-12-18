/** Maintained synthetic floor-plan services after resource/supervisor admission.
 * This composition does not establish custody, exclusivity or permission to restart.
 */
import { randomUUID } from 'node:crypto';
import {
  retireWindowsSyntheticSupervisor,
  ownsWindowsSyntheticRetirement,
} from '@realtor/media/windows-supervisor';
import {
  createFloorPlanRequests,
  createFloorPlanSourceAdmission,
} from '@realtor/media/floor-plan-request';
import { createFloorPlanProcessor } from '@realtor/media/floor-plan-processing';
import {
  createFloorPlanOutputDelivery,
  FloorPlanSealUncertainError,
} from '@realtor/media/floor-plan-output';
import {
  createFloorPlanPreparation,
  FloorPlanPreparationUncertainError,
} from '@realtor/media/floor-plan-preparation';
import { assertSafeFloorPlanCoordinatorConnection } from '@realtor/media/coordinator-database';
export async function createSyntheticFloorPlanServices({
  tenantId,
  database,
  mediaPool,
  resources,
  supervisor,
  publicationEnabled = false,
}) {
  if (process.env.NODE_ENV === 'production')
    throw Error('Synthetic floor-plan services unavailable.');
  const { inputStore, requestStore, outputStore, metadataStore, journal, worker } = resources;
  let requests, processor, delivery, preparation, closing;
  let fenced = false;
  const close = () => {
    fenced = true;
    return (closing ??= (async () => {
      await preparation?.close();
      await delivery?.close();
      const retirement = await retireWindowsSyntheticSupervisor(supervisor);
      if (!retirement || !ownsWindowsSyntheticRetirement(supervisor, retirement))
        throw Error('Floor-plan native retirement is unconfirmed; owned resources retained.');
      const workerState = (await resources.worker.inspect()).state;
      for (const resource of [processor, requests, resources]) await resource?.close();
      // This is an original live supervisor permit, never reconstructed history.
      // A future owner-bound handoff must additionally require workerState=idle.
      return Object.freeze({ retirement, workerState });
    })());
  };
  const api = (t, sql, args) =>
    database.transaction(
      { tenantId: t.companyId, actorId: t.actorId, correlationId: randomUUID() },
      async (q) => {
        const result = await q.query(sql, args);
        if (result.rows.length !== 1 || !Object.hasOwn(result.rows[0], 'value'))
          throw Error('Invalid floor-plan SQL result');
        return result.rows[0].value;
      },
    );
  async function media(t, sql, args, uncertainty) {
    const client = await mediaPool.connect();
    let began = false,
      commit = false,
      destroy = false;
    try {
      await assertSafeFloorPlanCoordinatorConnection(client);
      await client.query('BEGIN');
      began = true;
      await client.query('SET LOCAL ROLE media_coordinator');
      await client.query(
        "SELECT set_config('realtor.tenant_id',$1,true),set_config('realtor.actor_id',$2,true)",
        [t.companyId, t.actorId],
      );
      const result = await client.query(sql, args);
      if (result.rows.length !== 1 || !Object.hasOwn(result.rows[0], 'value'))
        throw Error('Invalid floor-plan coordinator result');
      commit = true;
      await client.query('COMMIT');
      began = false;
      return result.rows[0].value;
    } catch (error) {
      if (!began || commit) destroy = true;
      if (began)
        try {
          await client.query('ROLLBACK');
        } catch {
          destroy = true;
        }
      if (commit && uncertainty === 'claim') throw new FloorPlanPreparationUncertainError();
      if (commit && uncertainty === 'seal') throw new FloorPlanSealUncertainError();
      throw error;
    } finally {
      client.release(destroy);
    }
  }
  try {
    requests = createFloorPlanRequests({ inputStore, requestStore });
    const preflight = (t) =>
      media(t, 'SELECT app_media.preflight_synthetic_floor_plan_worker($1,$2,$3,$4,$5) AS value', [
        t.listingId,
        t.revision,
        t.requestId,
        t.claimId,
        t.leaseNonce,
      ]);
    const sourceAdmission = createFloorPlanSourceAdmission({
      requests,
      preflight: (t) =>
        api(t, 'SELECT app_api.preflight_synthetic_floor_plan($1,$2,$3) AS value', [
          t.listingId,
          t.revision,
          t.requestId,
        ]),
    });
    processor = await createFloorPlanProcessor({
      requests,
      journal,
      worker,
      preflight,
      supervisor,
    });
    delivery = createFloorPlanOutputDelivery({
      processor,
      requests,
      outputStore,
      metadataStore,
      preflight,
      seal: (t, outputId, manifest) =>
        media(
          t,
          'SELECT app_media.seal_synthetic_floor_plan($1,$2,$3,$4,$5,$6,$7) AS value',
          [t.listingId, t.revision, t.requestId, t.claimId, t.leaseNonce, outputId, manifest],
          'seal',
        ),
      readSeal: (t) =>
        media(t, 'SELECT app_media.read_synthetic_floor_plan_output($1,$2,$3) AS value', [
          t.listingId,
          t.revision,
          t.requestId,
        ]),
      ...(publicationEnabled
        ? {
            readReviewGallery: (t) =>
              api(t, 'SELECT app_api.read_synthetic_review_floor_plan($1,$2,$3) AS value', [
                t.listingId,
                t.revision,
                t.expectedVersion,
              ]),
            readPublishedGallery: (t) =>
              api(
                { ...t, actorId: null },
                'SELECT app_api.read_synthetic_published_floor_plan_output($1,$2,$3) AS value',
                [t.listingId, t.revision, t.approvedVersion],
              ),
          }
        : {}),
      readGallery: (t) =>
        api(t, 'SELECT app_api.read_synthetic_floor_plan_gallery($1,$2) AS value', [
          t.listingId,
          t.revision,
        ]),
    });
    preparation = createFloorPlanPreparation({
      requests,
      sourceAdmission,
      delivery,
      register: (t, s) =>
        api(t, 'SELECT app_api.register_synthetic_floor_plan($1,$2,$3,$4,$5,$6,$7) AS value', [
          t.listingId,
          t.revision,
          t.expectedVersion,
          t.requestId,
          s.sha256,
          s.bytes,
          s.format,
        ]),
      readRegistration: (t) =>
        api(t, 'SELECT app_api.read_synthetic_floor_plan_registration($1,$2) AS value', [
          t.listingId,
          t.requestId,
        ]),
      claim: (t, claim) =>
        media(
          t,
          'SELECT app_media.claim_synthetic_floor_plan($1,$2,$3,$4) AS value',
          [t.listingId, t.revision, t.requestId, claim],
          'claim',
        ),
      readLease: (t) =>
        media(t, 'SELECT app_media.read_synthetic_floor_plan_lease($1,$2,$3) AS value', [
          t.listingId,
          t.revision,
          t.requestId,
        ]),
    });
    const target = (ctx, c) => {
      if (fenced || ctx.tenantId !== tenantId) throw Error('Floor-plan preview unavailable.');
      return {
        companyId: tenantId,
        actorId: ctx.actorId,
        listingId: c.listingId,
        revision: c.revision,
        requestId: c.requestId,
        expectedVersion: Number(c.expectedVersion),
      };
    };
    return Object.freeze({
      prepare: (ctx, c, source) => preparation.prepare(target(ctx, c), source),
      recover: (ctx, c) => preparation.recover(target(ctx, c)),
      ...(publicationEnabled
        ? {
            readReviewImage: (ctx, listingId, revision, expectedVersion) => {
              if (fenced || ctx.tenantId !== tenantId || typeof ctx.actorId !== 'string')
                throw Error('Review floor-plan preview unavailable.');
              return delivery.readReviewed({
                companyId: tenantId,
                actorId: ctx.actorId,
                listingId,
                revision,
                expectedVersion,
              });
            },
            readPublishedImage: (ctx, listingId, revision, approvedVersion) => {
              if (fenced || ctx.tenantId !== tenantId || ctx.actorId !== null)
                throw Error('Published floor-plan preview unavailable.');
              return delivery.readPublished({
                companyId: tenantId,
                listingId,
                revision,
                approvedVersion,
              });
            },
          }
        : {}),
      readImage: (ctx, listingId, revision) => {
        if (fenced || ctx.tenantId !== tenantId) throw Error('Floor-plan preview unavailable.');
        return delivery.readAttached({
          companyId: tenantId,
          actorId: ctx.actorId,
          listingId,
          revision,
        });
      },
      close,
    });
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }
}
