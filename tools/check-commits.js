// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { execSync } = require('child_process');

const IGNORED = ['008708e', '4c10e98', '77ba3cd', 'a2462e6', '9aabd7a', 'c128f06', 'b67d2cf', '1736381', '9baaa80', '83d87b4', '63505f7', '92ceb1e', 'b926d79', '437167b', '6730a55', '4b37ea2', '6c46ac0', 'f0726e8', 'f3bce64', '9a220f1', '5fb4caa', '98ac7e7', 'ac09c01', '767a890', '5adc862', 'e50f78c', '4dd9d75', 'a8fdc2e', 'e2f759d', '1b69ba3', '786d0fe', '5861cf4', '2b1967f', '97c350d', '21334aa', '24e5de7', '4e192a8', '7bcc746', 'a9632dc', '829c1eb', '70d11f7', '9dcb084', '97b264b', 'be8f6e3', '995caa2', '124aea0', '2c149b2', '0032c3a', 'c9fd86d', 'b1b5c0f', '0ed80b6', 'bd5b959', 'b31438e', '86eb25b', '20952ed', '36d9582', '8ddf8be', '8423bd5', '726eb37', '8b69933', 'a0213cd', '3f1f95c', '5907558', '80fcc8d', 'b30a65f', '0022a0e', '0f5dff7', 'ddde322', 'cf7bfb5', '634981f', '808c33b', '431fe81', '1a35e8b', '550fa76', '42977df', '85f7438', 'bffc985', '211e1a4', 'bb0ce99', '10b3eb8', '3605589', '0e189f9', 'f0bd3ca', '9d4099b', 'b42c9b1', 'd698b3e', '75e6736', 'b1bc4e1', 'a8478bf', '175d9b3', '7a6d5b4', 'd2cb02f', 'ca0f52d', '026d7db', '26b34e2', '11a3ec8', '2fea5ae', 'a69c45a', 'a9401ff', '94c4c6c', '068a9a8', '76714d4', '5979875', '91acbf0', 'e98d07d', '48e216b', 'bffa069', '666d312', '8eac405', 'dc617e7', '5e67590', '05e2437', 'f580dbe', '4ca840b', 'ecff17b', '3d5acac', '244b8b3', '8b1ee30', '734ba4e', 'ddcd6f1', 'acfe67f', '1ff1dc8', 'd112ec7', '764694b', 'f092842', '2f8a0dd', 'bf46d15', 'b6a6309', '5c435b2', 'b9a2504', '9635012', 'd39572c', '921dba8', '02a58c7', 'c490f3a', 'a21d9cb', '07227ef', 'cbce231'];
const RE = /^(\[(FEAT|FIX|STYLE|REFACTOR|CHORE|DOCS|TEST)\] [^\s-][^-]* - \S.*|[A-Z][a-z]+ \S.*[^.\s])$/;
const FORBIDDEN = [['co', 'authored', 'by'].join('-'), ['generated', 'with'].join(' '), ['cla', 'ude'].join(''), ['anthro', 'pic'].join(''), ['open', 'ai'].join(''), '[.]athanor'].map((w) => new RegExp(w, 'i'));

const log = execSync('git log --format=%H%x1f%B%x1e', { encoding: 'utf8' });
const bad = [];
for (const raw of log.split('\x1e')) {
  if (!raw.trim()) continue;
  const [hash, body] = raw.trim().split('\x1f');
  if (IGNORED.some((p) => hash.startsWith(p))) continue;
  const subject = body.split('\n')[0];
  if (subject.length > 72 || !RE.test(subject)) bad.push(`${hash.slice(0, 7)} non-conforming subject: ${subject}`);
  if (FORBIDDEN.some((r) => r.test(body))) bad.push(`${hash.slice(0, 7)} forbidden mention in message`);
}
if (bad.length) { console.error(bad.join('\n')); process.exit(1); }
console.log('commits: convention respected');
