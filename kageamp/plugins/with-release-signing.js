/**
 * Signs release builds with the Kage Android key (one key for every Kage Android app) instead of
 * the template's debug key.
 *
 * The key never lives in the repo: Gradle reads a properties file (storeFile, storePassword,
 * keyAlias, keyPassword) from KAGE_ANDROID_SIGNING, else ~/.kage-android/signing.properties.
 * Without that file a release build falls back to the debug key and says so, so a fresh clone
 * still builds. Runs on every prebuild, so it survives `expo prebuild --clean` (android/ is
 * generated). See kageamp/README.md, "Releases".
 */
const { withAppBuildGradle } = require('expo/config-plugins');

// scripts/build-apk.js regenerates android/ when its build.gradle doesn't have this mark yet.
const MARK = '// kage-android-release-signing';

const LOADER = `${MARK}: release key from outside the repo (see kageamp/README.md, "Releases").
def kageSigningFile = file(System.getenv('KAGE_ANDROID_SIGNING') ?: "\${System.getProperty('user.home')}/.kage-android/signing.properties")
def kageSigning = new Properties()
if (kageSigningFile.exists()) kageSigningFile.withInputStream { kageSigning.load(it) }
def kageSigned = kageSigning.getProperty('storeFile') != null
if (!kageSigned) logger.warn("Kage: no Android release key at \${kageSigningFile}; release builds use the debug key.")

`;

const RELEASE_CONFIG = `
        release {
            if (kageSigned) {
                storeFile file(kageSigning.getProperty('storeFile'))
                storePassword kageSigning.getProperty('storePassword')
                keyAlias kageSigning.getProperty('keyAlias')
                keyPassword kageSigning.getProperty('keyPassword')
            }
        }`;

const withReleaseSigning = (config) => withAppBuildGradle(config, (cfg) => {
  let gradle = cfg.modResults.contents;
  if (gradle.includes(MARK)) return cfg;

  const androidBlock = gradle.search(/^android\s*\{/m);
  if (androidBlock < 0) throw new Error('with-release-signing: no android { } block in app/build.gradle');
  gradle = gradle.slice(0, androidBlock) + LOADER + gradle.slice(androidBlock);

  const signingBlock = /signingConfigs\s*\{/;
  if (!signingBlock.test(gradle)) throw new Error('with-release-signing: no signingConfigs { } block');
  gradle = gradle.replace(signingBlock, (m) => m + RELEASE_CONFIG);

  const releaseType = /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig signingConfigs\.debug/;
  if (!releaseType.test(gradle)) throw new Error('with-release-signing: release build type not found');
  gradle = gradle.replace(releaseType, '$1signingConfig kageSigned ? signingConfigs.release : signingConfigs.debug');

  cfg.modResults.contents = gradle;
  return cfg;
});

module.exports = withReleaseSigning;
