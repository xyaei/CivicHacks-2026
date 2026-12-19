const { connectMongo, mongoose } = require("./mongo");

connectMongo()
  .then(() => console.log("MongoDB connected"))
  .catch(err => console.log("MongoDB error:", err));

setTimeout(async () => {
  const db = mongoose.connection.db;
  const sample = await db.collection("cases").findOne();
  console.log("Sample record:", JSON.stringify(sample, null, 2));
  mongoose.disconnect();
}, 2000);
