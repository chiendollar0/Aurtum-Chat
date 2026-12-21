// Áp cấu hình phát hành lên dự án native do Capacitor sinh ra: phiên bản, icon, màn hình chờ,
// ký số Android và khai báo App Store. Chạy lại nhiều lần vẫn cho cùng kết quả.
import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const { version } = JSON.parse(readFileSync(`${root}/package.json`, 'utf8'));
const [major, minor, patch] = version.split('.').map(Number);
// Play và App Store yêu cầu số build tăng dần. 1.3.0 -> 1030000; mỗi phiên bản có 100 lượt build.
const buildNumber = (major * 10000 + minor * 100 + patch) * 100 + (Number(process.env.BUILD_REVISION) || 0);

function edit(path, replacements) {
  let text = readFileSync(path, 'utf8');
  for (const [pattern, value] of replacements) {
    if (!pattern.test(text)) throw new Error(`${path}: không tìm thấy ${pattern}`);
    pattern.lastIndex = 0;
    text = text.replace(pattern, value);
  }
  writeFileSync(path, text);
}

function android() {
  const app = `${root}/android/app`;
  edit(`${app}/build.gradle`, [
    [/versionCode \d+/, `versionCode ${buildNumber}`],
    [/versionName "[^"]*"/, `versionName "${version}"`],
  ]);
  const signing = `
// AUTUMN_SIGNING: ký bản release khi có đủ biến môi trường.
if (System.getenv("ANDROID_KEYSTORE_FILE")) {
    android.signingConfigs {
        autumn {
            storeFile file(System.getenv("ANDROID_KEYSTORE_FILE"))
            storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
            keyAlias System.getenv("ANDROID_KEY_ALIAS")
            keyPassword System.getenv("ANDROID_KEY_PASSWORD")
        }
    }
    android.buildTypes.release.signingConfig android.signingConfigs.autumn
}
`;
  const gradle = readFileSync(`${app}/build.gradle`, 'utf8');
  if (!gradle.includes('AUTUMN_SIGNING')) writeFileSync(`${app}/build.gradle`, gradle + signing);

  // Phiên đăng nhập nằm trong dữ liệu WebView, không đưa vào bản sao lưu của Google.
  edit(`${app}/src/main/AndroidManifest.xml`, [
    [/android:allowBackup="(true|false)"/, 'android:allowBackup="false"'],
  ]);
  cpSync(`${root}/native/android/res`, `${app}/src/main/res`, { recursive: true });
  edit(`${app}/src/main/res/values/styles.xml`, [
    [
      /<style name="AppTheme.NoActionBarLaunch"[\s\S]*?<\/style>/,
      `<style name="AppTheme.NoActionBarLaunch" parent="Theme.SplashScreen">
        <item name="windowSplashScreenBackground">@color/ic_launcher_background</item>
        <item name="windowSplashScreenAnimatedIcon">@mipmap/ic_launcher_foreground</item>
        <item name="postSplashScreenTheme">@style/AppTheme.NoActionBar</item>
    </style>`,
    ],
  ]);
}

function ios() {
  const app = `${root}/ios/App/App`;
  edit(`${root}/ios/App/App.xcodeproj/project.pbxproj`, [
    [/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${version};`],
    [/CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${buildNumber};`],
  ]);
  const plist = readFileSync(`${app}/Info.plist`, 'utf8');
  edit(`${app}/Info.plist`, [
    [/(<key>CFBundleDevelopmentRegion<\/key>\s*<string>)[^<]*/, '$1vi'],
    [/<string>(armv7|arm64)<\/string>/, '<string>arm64</string>'],
    // App chỉ dùng HTTPS chuẩn nên không phải nộp giấy tờ xuất khẩu mã hoá.
    ...(plist.includes('ITSAppUsesNonExemptEncryption') ? [] : [
      [/<dict>/, '<dict>\n\t<key>ITSAppUsesNonExemptEncryption</key>\n\t<false/>'],
    ]),
  ]);
  cpSync(`${root}/native/ios/Assets.xcassets`, `${app}/Assets.xcassets`, { recursive: true });
}

const platform = process.argv[2];
if (!existsSync(`${root}/${platform}`)) throw new Error(`Chưa có thư mục ${platform}/`);
({ android, ios })[platform]();
console.log(`${platform}: v${version} (build ${buildNumber})`);
