const test = require('node:test');
const assert = require('node:assert');
const { publisherNames, withPublisher } = require('../../tools/write-update-config');
const { latestYml, sha512 } = require('../../tools/update-server');

test('publisherName comes from GUPPY_PUBLISHER_NAME only', () => {
  const base = { provider: 'github', owner: 'o', repo: 'r', updaterCacheDirName: 'guppy-updater' };
  assert.deepStrictEqual(withPublisher(base, publisherNames({})), base);
  assert.deepStrictEqual(withPublisher(base, publisherNames({ GUPPY_PUBLISHER_NAME: '  ' })), base);
  assert.deepStrictEqual(withPublisher(base, publisherNames({ GUPPY_PUBLISHER_NAME: 'Acme' })).publisherName, ['Acme']);
  assert.deepStrictEqual(publisherNames({ GUPPY_PUBLISHER_NAME: 'Acme Ltd, Acme Inc ,' }), ['Acme Ltd', 'Acme Inc']);
  assert.ok(!('publisherName' in base), 'the input is not modified');
});

test('update server latest.yml has the electron-builder fields', () => {
  const pkg = Buffer.from('hello');
  const yml = latestYml({ version: '2.0.0', name: 'GuppySetup.exe', pkg });
  const sum = sha512(pkg);
  assert.match(yml, /^version: 2\.0\.0$/m);
  assert.ok(yml.includes(`files:
  - url: GuppySetup.exe
    sha512: ${sum}
    size: 5
`));
  assert.match(yml, /^path: GuppySetup\.exe$/m);
  assert.match(yml, /^releaseDate: '\d{4}-/m);
});
