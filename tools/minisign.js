// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const crypto = require('crypto');

const SPKI_ED25519 = Buffer.from('302a300506032b6570032100', 'hex');
const decodeText = (b64) => Buffer.from(b64, 'base64').toString('utf8');
const rawKey = (raw) => crypto.createPublicKey({ key: Buffer.concat([SPKI_ED25519, raw]), format: 'der', type: 'spki' });
const ed = (raw, data, sig) => crypto.verify(null, data, rawKey(raw), sig);

function parsePublicKey(pubkeyB64) {
  const lines = decodeText(pubkeyB64).split('\n');
  const raw = Buffer.from(lines[1] || '', 'base64');
  if (!lines[0].startsWith('untrusted comment:') || raw.length !== 42 || raw.subarray(0, 2).toString() !== 'Ed') throw new Error('not a minisign public key');
  return { keyId: raw.subarray(2, 10), key: raw.subarray(10) };
}

function verify(pubkeyB64, sigB64, bytes) {
  const { keyId, key } = parsePublicKey(pubkeyB64);
  const lines = decodeText(sigB64).split('\n');
  const raw = Buffer.from(lines[1] || '', 'base64');
  if (raw.length !== 74) throw new Error('not a minisign signature');
  const prehashed = raw.subarray(0, 2).toString() === 'ED';
  if (!prehashed && raw.subarray(0, 2).toString() !== 'Ed') throw new Error('unknown signature algorithm');
  if (!raw.subarray(2, 10).equals(keyId)) throw new Error('signature made with another key');
  const sig = raw.subarray(10);
  const data = prehashed ? crypto.createHash('blake2b512').update(bytes).digest() : bytes;
  if (!ed(key, data, sig)) throw new Error('signature does not match the file');
  const trusted = (lines[2] || '').replace(/^trusted comment: /, '');
  const global = Buffer.from(lines[3] || '', 'base64');
  if (!lines[2]?.startsWith('trusted comment: ') || !ed(key, Buffer.concat([sig, Buffer.from(trusted)]), global)) throw new Error('trusted comment not signed by the key');
  return { trustedComment: trusted };
}

module.exports = { verify, parsePublicKey };
