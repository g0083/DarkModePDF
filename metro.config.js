const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Add 'pdf' to the asset extensions
config.resolver.assetExts.push('pdf');

module.exports = config;
