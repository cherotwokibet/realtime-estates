/** One serialized PGlite session; fixed isolated logins only. Development fixtures only. */
import { DatabaseSafetyError } from '../dist/database.js';

export function createStaffRuntimePools(db, withMedia, inspectViewingAudit, ownership) {
  if (
    process.env.NODE_ENV === 'production' ||
    (ownership !== undefined && ownership !== 'owned-floor-plan-pools-v1')
  )
    throw new DatabaseSafetyError();
  const owned = ownership === 'owned-floor-plan-pools-v1';
  let tail = Promise.resolve();
  let closed = false,
    poisoned = false,
    closing;
  function pool(login) {
    return {
      async connect() {
        if (closed || poisoned) throw new DatabaseSafetyError();
        let unlock;
        const next = new Promise((resolve) => {
          unlock = resolve;
        });
        const previous = tail;
        tail = next;
        await previous;
        if (closed || poisoned) {
          unlock();
          throw new DatabaseSafetyError();
        }
        try {
          // PGlite has one session. A shared queue changes only between fixed,
          // separately granted logins; request SQL never receives bootstrap access.
          await db.exec(`SET SESSION AUTHORIZATION ${login}; RESET ROLE;`);
        } catch (error) {
          poisoned = true;
          unlock();
          throw error;
        }
        let released = false;
        const pending = new Set();
        return {
          query(sql, args) {
            // A released API/media handle must never run under the next login,
            // especially when the next queued operation verifies owner state.
            if (released) return Promise.reject(new DatabaseSafetyError());
            let query;
            try {
              query = Promise.resolve(db.query(sql, args ? [...args] : []));
            } catch (error) {
              return Promise.reject(error);
            }
            pending.add(query);
            query.then(
              () => pending.delete(query),
              () => pending.delete(query),
            );
            return query;
          },
          release(destroy = false) {
            if (!released) {
              released = true;
              if (destroy || pending.size) poisoned = true;
              // An early release cannot switch identities beneath admitted SQL.
              // Its unknown transaction state poisons future admission instead.
              if (pending.size) Promise.allSettled([...pending]).then(unlock);
              else unlock();
            }
          },
        };
      },
    };
  }
  const close = () =>
    (closing ??= (async () => {
      closed = true;
      await tail;
      if (!owned) await db.close();
    })());
  return {
    api: { ...pool('synthetic_staff_login'), end: close },
    auditInspection: inspectViewingAudit ? pool('synthetic_viewing_audit_login') : undefined,
    media: withMedia ? pool('synthetic_staff_media_login') : undefined,
    // Never present on the ordinary fresh fixture's pool result. The owned SQL
    // module retains this private pool; its runtime view exports only api/media.
    ...(owned ? { owner: pool('postgres') } : {}),
    close,
  };
}
