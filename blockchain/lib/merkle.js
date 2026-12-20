// Merkle trees for certifying many records with one on-chain entry.
//
// leaf  = sha256(0x00 || recordHashBytes)          recordHash is the canonical v1 record hash
// node  = sha256(0x01 || left || right)
// An odd node at the end of a level moves up unchanged (no duplication).
// The 0x00 / 0x01 prefixes stop a leaf from being passed off as an inner node.
//
// A proof is a list of { hash, side } steps from the leaf up; side says where the sibling sits.
const crypto = require("crypto");

const sha = (...parts) => crypto.createHash("sha256").update(Buffer.concat(parts)).digest();

function leafHash(recordHashHex) {
  return sha(Buffer.from([0]), Buffer.from(recordHashHex, "hex"));
}

function parent(left, right) {
  return sha(Buffer.from([1]), left, right);
}

// Returns { root (hex), proofs: [[{hash, side}], ...] } in the same order as recordHashes.
function buildTree(recordHashes) {
  if (!recordHashes.length) throw new Error("cannot build a tree with no leaves");
  let level = recordHashes.map(leafHash);
  let positions = recordHashes.map((_, i) => i); // where each leaf currently sits in `level`
  const proofs = recordHashes.map(() => []);

  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      next.push(i + 1 < level.length ? parent(level[i], level[i + 1]) : level[i]);
    }
    for (let leaf = 0; leaf < positions.length; leaf++) {
      const pos = positions[leaf];
      const sibling = pos % 2 === 0 ? pos + 1 : pos - 1;
      if (sibling < level.length) {
        proofs[leaf].push({ hash: level[sibling].toString("hex"), side: pos % 2 === 0 ? "R" : "L" });
      }
      positions[leaf] = Math.floor(pos / 2);
    }
    level = next;
  }
  return { root: level[0].toString("hex"), proofs };
}

function rootFromProof(recordHashHex, proof) {
  let node = leafHash(recordHashHex);
  for (const step of proof || []) {
    const sibling = Buffer.from(step.hash, "hex");
    node = step.side === "L" ? parent(sibling, node) : parent(node, sibling);
  }
  return node.toString("hex");
}

function verifyProof(recordHashHex, proof, rootHex) {
  return rootFromProof(recordHashHex, proof) === rootHex;
}

module.exports = { buildTree, rootFromProof, verifyProof, leafHash };
