import fs from 'node:fs';
import path from 'node:path';

const bumpType = process.argv[2] || 'patch';
if (!['patch', 'minor', 'major'].includes(bumpType)) {
  console.error('Usage: node scripts/bump-version.mjs [patch|minor|major]');
  process.exit(1);
}

const root = process.cwd();
const pkgPath = path.join(root, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

const [major, minor, patch] = pkg.version.split('.').map(Number);
const nextVersion =
  bumpType === 'major'
    ? `${major + 1}.0.0`
    : bumpType === 'minor'
    ? `${major}.${minor + 1}.0`
    : `${major}.${minor}.${patch + 1}`;

pkg.version = nextVersion;
fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
console.log(`Updated package.json -> ${nextVersion}`);

const gradlePath = path.join(root, 'android', 'app', 'build.gradle');
if (fs.existsSync(gradlePath)) {
  let gradle = fs.readFileSync(gradlePath, 'utf8');
  gradle = gradle.replace(/versionCode\s+(\d+)/, (_, code) => `versionCode ${Number(code) + 1}`);
  gradle = gradle.replace(/versionName\s+"[^"]+"/, `versionName "${nextVersion}"`);
  fs.writeFileSync(gradlePath, gradle, 'utf8');
  console.log(`Updated android/app/build.gradle -> ${nextVersion}`);
} else {
  console.log('android/app/build.gradle not found (skipped until cap add android).');
}
