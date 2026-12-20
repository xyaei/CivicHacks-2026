const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const { buildTree, verifyProof, rootFromProof } = require("../lib/merkle");

const h = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");

test("every leaf proves into the root, for many tree sizes", () => {
  for (const n of [1, 2, 3, 4, 5, 7, 8, 9, 16, 17, 100, 1025]) {
    const leaves = Array.from({ length: n }, (_, i) => h(i));
    const { root, proofs } = buildTree(leaves);
    leaves.forEach((leaf, i) => assert.ok(verifyProof(leaf, proofs[i], root), `n=${n} leaf=${i}`));
    assert.ok(proofs.every((p) => p.length <= Math.ceil(Math.log2(n))));
  }
});

test("a changed record no longer proves into the root", () => {
  const leaves = [h("a"), h("b"), h("c")];
  const { root, proofs } = buildTree(leaves);
  assert.equal(verifyProof(h("b-changed"), proofs[1], root), false);
});

test("a proof cannot be moved to another record or reordered", () => {
  const leaves = [h(1), h(2), h(3), h(4)];
  const { root, proofs } = buildTree(leaves);
  assert.equal(verifyProof(leaves[0], proofs[1], root), false);
  assert.equal(verifyProof(leaves[0], [...proofs[0]].reverse(), root), false);
});

test("an inner node cannot pose as a leaf", () => {
  const leaves = [h(1), h(2), h(3), h(4)];
  const { root, proofs } = buildTree(leaves);
  const inner = proofs[0][0].hash; // sibling of leaf 0, i.e. leafHash(h(2))
  assert.notEqual(rootFromProof(inner, proofs[0].slice(1)), root);
});
