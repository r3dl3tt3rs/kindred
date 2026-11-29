/* Supabase sync: not built yet.
 *
 * Everything already lines up for it:
 *   - local stores use the Supabase table and column names (supabase/001_schema.sql)
 *   - ids are UUIDs made on the device, so rows keep their id when uploaded
 *   - every write to a synced table is queued in the outbox store, in order
 *   - weights are kilograms, times are ISO strings
 *
 * The future flush() reads the outbox oldest first, upserts each row (or
 * deletes it) through supabase-js, fills user_id with the signed-in user, maps
 * exercise_key to exercises.id by (source, source_id), splits a plan's inline
 * items into template_items, sends starter ids ("starter-...") as a null
 * template_id, and removes the outbox
 * entry once the server accepts it. Until config.supabase.url is set, the
 * outbox simply grows on the device, which is harmless at this size.
 */
(function () {
  var KD = window.KD;

  KD.sync = {
    enabled: function () { return !!(KD.config.supabase.url && KD.config.supabase.anonKey); },
    pending: function () { return KD.db.all('outbox').then(function (l) { return l.length; }); },
    flush: function () { return Promise.resolve({ sent: 0, reason: KD.sync.enabled() ? 'not built yet' : 'Supabase not set up' }); }
  };
})();
