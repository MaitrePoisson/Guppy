// electron-builder afterPack hook: writes resources/app-update.yml, the file electron-updater reads.
// - `dist:dir` (target "dir") does not get one from electron-builder: written here with the same code as an installer build;
// - GUPPY_PUBLISHER_NAME (comma-separated certificate subject names) is written as `publisherName`, which makes the updater refuse any
//   package whose signature is not by that publisher. A signed build without it still gets the name of its own certificate.
const fs = require('fs');
const path = require('path');

const publisherNames = (env) => String(env.GUPPY_PUBLISHER_NAME ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const withPublisher = (config, names) => (names.length ? { ...config, publisherName: names } : config);

async function afterPack({ packager, appOutDir, arch }) {
  const { serializeToYaml } = require('builder-util');
  const { getAppUpdatePublishConfiguration } = require('app-builder-lib/out/publish/PublishManager');
  const file = path.join(packager.getResourcesDir(appOutDir), 'app-update.yml');
  const names = publisherNames(process.env);
  if (fs.existsSync(file) && !names.length) return;
  const config = await getAppUpdatePublishConfiguration(packager, null, arch, false);
  if (config) fs.writeFileSync(file, serializeToYaml(withPublisher(config, names)));
}

module.exports = afterPack;
module.exports.publisherNames = publisherNames;
module.exports.withPublisher = withPublisher;
