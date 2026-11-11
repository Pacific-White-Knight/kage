const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const sharedRoot = path.resolve(projectRoot, '../shared');

const config = getDefaultConfig(projectRoot);

// kage-mobile/ is not one of the root npm workspaces: the root node_modules holds web's React 18,
// while this app uses React 19. Watch ../shared (linked via file:../shared) and resolve
// packages from kage-mobile/node_modules first.
config.watchFolders = Array.from(new Set([...(config.watchFolders || []), sharedRoot]));
config.resolver.nodeModulesPaths = [path.resolve(projectRoot, 'node_modules')];

module.exports = config;
