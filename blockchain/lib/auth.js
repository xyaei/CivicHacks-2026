const crypto = require("crypto");
const { config } = require("./config");

// Write routes need the x-api-key header. With no key configured, writes are refused.
function requireApiKey(req, res, next) {
  if (!config.apiKey) {
    return res.status(503).json({ error: "writes are disabled: BLOCKCHAIN_API_KEY is not set" });
  }
  const given = Buffer.from(String(req.get("x-api-key") || ""));
  const expected = Buffer.from(config.apiKey);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    return res.status(401).json({ error: "invalid or missing API key" });
  }
  next();
}

function requireExperimental(req, res, next) {
  if (!config.enableExperimentalRoutes) {
    return res.status(404).json({ error: "this route is turned off (ENABLE_EXPERIMENTAL_ROUTES)" });
  }
  next();
}

module.exports = { requireApiKey, requireExperimental };
