const fs = require("fs");
const { config } = require("./lib/config");
const { createUmi } = require("@metaplex-foundation/umi-bundle-defaults");
const { mplTokenMetadata, createNft, fetchDigitalAsset } = require("@metaplex-foundation/mpl-token-metadata");
const { keypairIdentity, generateSigner, percentAmount, publicKey } = require("@metaplex-foundation/umi");

// Load wallet
const secret = JSON.parse(fs.readFileSync(config.keypairPath, "utf8"));
const umi = createUmi(config.rpcUrl).use(mplTokenMetadata());

const keypair = umi.eddsa.createKeypairFromSecretKey(Buffer.from(secret));
umi.use(keypairIdentity(keypair));

// Credential types
const CREDENTIAL_TYPES = {
  COMMUNITY_WATCH: "Court Watch Observer",
  RIGHTS_TRAINING: "Know Your Rights Graduate",
  DEFENDER_CERTIFIED: "BailLens Defender",
  JUDGE_TRANSPARENCY: "Judicial Transparency",
};

async function mintCredentialToken(recipientAddress, credentialType) {
  if (!CREDENTIAL_TYPES[credentialType]) throw new Error(`unknown credential_type ${credentialType}`);
  try {
    const mint = generateSigner(umi);

    await createNft(umi, {
      mint,
      name: CREDENTIAL_TYPES[credentialType],
      symbol: "BAIL",
      uri: "https://baillens.org/credentials/metadata.json",
      sellerFeeBasisPoints: percentAmount(0),
      isMutable: false, // metadata cannot change (this alone does not make it soulbound)
      tokenOwner: publicKey(recipientAddress),
    }).sendAndConfirm(umi);

    console.log(`credential minted: ${mint.publicKey}`);

    return {
      success: true,
      mint_address: mint.publicKey,
      credential_type: CREDENTIAL_TYPES[credentialType],
      recipient: recipientAddress,
      explorer: `https://explorer.solana.com/address/${mint.publicKey}?cluster=${config.cluster}`,
    };

  } catch (err) {
    console.error("Minting error:", err.message);
    throw err;
  }
}

module.exports = { mintCredentialToken, CREDENTIAL_TYPES };