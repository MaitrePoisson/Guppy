// electron-builder afterPack hook: `dist:dir` (target "dir") does not write resources/app-update.yml, the file electron-updater reads.
// Writes it with the same code as an installer build; leaves it alone when electron-builder already wrote it.
const fs = require('fs');
const path = require('path');
const { serializeToYaml } = require('builder-util');
const { getAppUpdatePublishConfiguration } = require('app-builder-lib/out/publish/PublishManager');

module.exports = async function afterPack({ packager, appOutDir, arch }) {
  const file = path.join(packager.getResourcesDir(appOutDir), 'app-update.yml');
  if (fs.existsSync(file)) return;
  const config = await getAppUpdatePublishConfiguration(packager, null, arch, false);
  if (config) fs.writeFileSync(file, serializeToYaml(config));
};
