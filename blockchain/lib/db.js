const mongoose = require("mongoose");
const { config, requireEnv } = require("./config");

let connected = null;

async function connectDb() {
  if (!connected) {
    connected = mongoose
      .connect(requireEnv("MONGODB_URI"), { dbName: config.mongoDb })
      .then(() => mongoose.connection.db);
  }
  const db = await connected;
  return {
    db,
    cases: db.collection(config.casesCollection),
    syncState: db.collection("sync_state"),
    batches: db.collection("merkle_batches"),
  };
}

function disconnectDb() {
  return mongoose.disconnect();
}

module.exports = { connectDb, disconnectDb };
