// Watches the cases collection and certifies new or changed records.
//
// mode "batch" (default): records are collected and certified together under one Merkle
//   root every BATCH_FLUSH_SECONDS (and on start). One Solana entry per batch.
// mode "single": one Solana entry per record, as in the original hackathon version.
//
// The change stream is only a fast path: a catch-up pass runs on start and after any stream
// error, and the stream resumes from a saved token, so missed events get picked up.
const { syncRecord, syncPending, onlySyncFieldsChanged, reviewChangedRecord } = require("./sync");
const { certifyPending } = require("./batch");

const STATE_ID = "cases_watch";

async function startWatcher({ chain, cases, batches, syncState, mode = "batch", flushSeconds = 300, log = console.log }) {
  let queue = Promise.resolve();
  let stopped = false;
  let stream = null;
  let timer = null;

  const enqueue = (job) => {
    queue = queue.then(job).catch((err) => log(`sync error: ${err.message}`));
    return queue;
  };

  const saveToken = (token) =>
    syncState.updateOne({ _id: STATE_ID }, { $set: { token, saved_at: new Date() } }, { upsert: true });

  async function flush() {
    if (mode === "batch") {
      const results = await certifyPending({ chain, cases, batches });
      for (const r of results) log(`batch ${r.batch}: ${r.status}, ${r.certified} records`);
    } else {
      const counts = await syncPending({ chain, cases });
      if (Object.keys(counts).length) log(`catch-up: ${JSON.stringify(counts)}`);
    }
  }

  async function handle(change) {
    const skip = change.operationType === "update" && onlySyncFieldsChanged(change.updateDescription);
    const doc = change.fullDocument;
    if (!skip && doc) {
      const reviewed = await reviewChangedRecord(doc, { cases, batches, mode });
      if (reviewed) log(`${doc.record_id || "MA-" + doc.id}: ${reviewed}`);
      else if (mode === "single" && doc.solana_status !== "certified") {
        log(`${doc.record_id || "MA-" + doc.id}: ${await syncRecord(doc, { chain, cases })}`);
      }
      // batch mode: new records stay pending until the next flush
    }
    await saveToken(change._id);
  }

  async function open() {
    if (stopped) return;
    const saved = await syncState.findOne({ _id: STATE_ID });
    const options = { fullDocument: "updateLookup" };
    if (saved && saved.token) options.resumeAfter = saved.token;
    const pipeline = [{ $match: { operationType: { $in: ["insert", "update", "replace"] } } }];

    stream = cases.watch(pipeline, options);
    stream.on("change", (change) => enqueue(() => handle(change)));
    stream.on("error", async (err) => {
      log(`watch stream error: ${err.message}`);
      try {
        await stream.close();
      } catch (_) {}
      if (/resume|history/i.test(err.message)) await syncState.deleteOne({ _id: STATE_ID });
      setTimeout(() => open().then(() => enqueue(flush)), 5000);
    });
    log(`watching cases (${mode} mode)`);
  }

  // Open the stream first so nothing that happens during catch-up is missed.
  await open();
  await enqueue(flush);
  if (mode === "batch") timer = setInterval(() => enqueue(flush), flushSeconds * 1000);

  return {
    flush: () => enqueue(flush),
    stop: async () => {
      stopped = true;
      if (timer) clearInterval(timer);
      if (stream) await stream.close();
      await queue;
    },
  };
}

module.exports = { startWatcher };
