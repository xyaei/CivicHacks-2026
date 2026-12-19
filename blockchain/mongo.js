const path = require("path");
const mongoose = require("mongoose");

require("dotenv").config({ path: path.join(__dirname, ".env") });

function getMongoUri() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error(
      "MONGODB_URI is not set. Copy blockchain/.env.example to blockchain/.env and fill in the connection string."
    );
  }
  return uri;
}

function connectMongo() {
  return mongoose.connect(getMongoUri());
}

module.exports = { mongoose, connectMongo, getMongoUri };
