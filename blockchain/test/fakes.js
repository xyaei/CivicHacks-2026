// In-memory stand-ins for MongoDB collections and the Solana program, for unit tests.
const WALLET = "OurWallet111";

function matches(doc, filter) {
  return Object.entries(filter).every(([k, cond]) => {
    if (k === "$or") return cond.some((c) => matches(doc, c));
    const v = doc[k];
    if (cond && typeof cond === "object" && !Array.isArray(cond) && !(cond instanceof Date)) {
      if ("$nin" in cond) return !cond.$nin.includes(v);
      if ("$in" in cond) return cond.$in.includes(v);
      if ("$exists" in cond) return (v !== undefined) === cond.$exists;
      if ("$gt" in cond) return v > cond.$gt;
    }
    return v === cond;
  });
}

function fakeCollection(docs = []) {
  let nextId = 1;
  const store = docs.map((d) => ({ _id: d._id ?? nextId++, ...d }));
  const cursor = (rows) => {
    const c = {
      sort: () => c,
      limit: (n) => cursor(rows.slice(0, n)),
      toArray: async () => rows.map((r) => structuredClone(r)),
      async *[Symbol.asyncIterator]() {
        for (const r of rows) yield structuredClone(r);
      },
    };
    return c;
  };
  return {
    store,
    find: (filter = {}) => cursor(store.filter((d) => matches(d, filter))),
    findOne: async (filter = {}) => {
      const d = store.find((x) => matches(x, filter));
      return d ? structuredClone(d) : null;
    },
    insertOne: async (doc) => {
      store.push(structuredClone({ _id: doc._id ?? nextId++, ...doc }));
    },
    updateOne: async (filter, update) => {
      const d = store.find((x) => matches(x, filter));
      if (!d) return;
      Object.assign(d, structuredClone(update.$set || {}));
      for (const k of Object.keys(update.$unset || {})) delete d[k];
      for (const [k, v] of Object.entries(update.$push || {})) d[k] = [...(d[k] || []), structuredClone(v)];
    },
  };
}

function fakeChain({ failSends = 0 } = {}) {
  const entries = new Map();
  let sends = 0;
  return {
    entries,
    walletKey: WALLET,
    get sends() {
      return sends;
    },
    async fetchEntry(id) {
      if (Buffer.byteLength(id) > 32) throw new Error("Max seed length exceeded");
      return entries.get(id) || null;
    },
    async logRecord(id, hash) {
      sends++;
      if (failSends > 0) {
        failSends--;
        throw new Error("blockhash not found");
      }
      if (entries.has(id)) throw new Error(`account ${id} already in use`);
      entries.set(id, { recordId: id, recordHash: hash, timestamp: 1700000000, authority: WALLET });
      return `tx-${id}`;
    },
    async findCreationTx(id) {
      return `recovered-tx-${id}`;
    },
  };
}

module.exports = { fakeCollection, fakeChain, WALLET };
