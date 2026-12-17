import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT_DIR = resolve(__dirname, '../..');

describe('Android configuration & edge-to-edge safe-area bridge', () => {
  it('declares optional CAMERA permission and FileProvider in AndroidManifest.xml', () => {
    const manifest = readFileSync(
      resolve(ROOT_DIR, 'src-tauri/gen/android/app/src/main/AndroidManifest.xml'),
      'utf8',
    );
    expect(manifest).toContain('<uses-permission android:name="android.permission.CAMERA" />');
    expect(manifest).toContain('<uses-feature android:name="android.hardware.camera" android:required="false" />');
    expect(manifest).toContain('<queries>');
    expect(manifest).toContain('android.intent.action.CREATE_DOCUMENT');
    expect(manifest).toContain('android.intent.category.OPENABLE');
    expect(manifest).toContain('android:mimeType="audio/wav"');
    expect(manifest).toContain('androidx.core.content.FileProvider');
  });

  it('installs WindowInsetsCompat & WindowInsetsControllerCompat bridge and share/export handlers in MainActivity.kt', () => {
    const activity = readFileSync(
      resolve(ROOT_DIR, 'src-tauri/gen/android/app/src/main/java/tools/guitarist/studio/MainActivity.kt'),
      'utf8',
    );
    expect(activity).toContain('ViewCompat.setOnApplyWindowInsetsListener');
    expect(activity).toContain('WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()');
    expect(activity).toContain('WindowInsetsControllerCompat');
    expect(activity).toContain('--android-safe-top');
    expect(activity).toContain('--android-safe-right');
    expect(activity).toContain('--android-safe-bottom');
    expect(activity).toContain('--android-safe-left');
    expect(activity).toContain('fun shareAudioFile(context: Context, path: String)');
    expect(activity).toContain('fun exportAudioFile(context: Context, path: String)');
    expect(activity).toContain('catch (_: ActivityNotFoundException)');
    expect(activity).toContain('applySafeAreaCss(it)');

    const proguard = readFileSync(
      resolve(ROOT_DIR, 'src-tauri/gen/android/app/proguard-rules.pro'),
      'utf8',
    );
    expect(proguard).toContain('tools.guitarist.studio.MainActivity');
    expect(proguard).toContain('shareAudioFile');
    expect(proguard).toContain('exportAudioFile');
    expect(proguard).toContain('SafeAreaBridge');

    const filePaths = readFileSync(
      resolve(ROOT_DIR, 'src-tauri/gen/android/app/src/main/res/xml/file_paths.xml'),
      'utf8',
    );
    expect(filePaths).toContain('<cache-path');
    expect(filePaths).toContain('<files-path');
  });

  it('bridges Android safe-area CSS custom properties via shared --safe-* tokens', () => {
    const primitives = readFileSync(
      resolve(ROOT_DIR, 'src/styles/tokens/primitives.css'),
      'utf8',
    );
    expect(primitives).toContain('--android-safe-top: 0px;');
    expect(primitives).toContain('--safe-top: max(env(safe-area-inset-top, 0px), var(--android-safe-top));');
    expect(primitives).toContain('--safe-bottom: max(env(safe-area-inset-bottom, 0px), var(--android-safe-bottom));');

    for (const relPath of [
      'src/components/layout/AppShell.module.css',
      'src/components/tracks/MobileStemMixer.module.css',
      'src/components/ui/MobileActionSheet.module.css',
      'src/pages/TabBuilderPage.module.css',
    ]) {
      const css = readFileSync(resolve(ROOT_DIR, relPath), 'utf8');
      expect(css).not.toContain('env(safe-area-inset-');
      expect(css).toContain('var(--safe-');
    }
  });

  it('caps --landscape-safe-top in phone landscape without breaking portrait --safe-top clearance (AUD-014)', () => {
    const primitives = readFileSync(
      resolve(ROOT_DIR, 'src/styles/tokens/primitives.css'),
      'utf8',
    );
    expect(primitives).toContain('--landscape-safe-top: var(--safe-top);');
    expect(primitives).toContain('--landscape-safe-top: min(var(--safe-top), 1.25rem);');

    for (const relPath of [
      'src/styles/base.css',
      'src/components/ui/Primitives.module.css',
      'src/components/studies/TabFields.module.css',
      'src/components/rig/RigPresetCatalogModal.module.css',
      'src/components/tracks/SeparationTradeoffsTooltip.module.css',
    ]) {
      const css = readFileSync(resolve(ROOT_DIR, relPath), 'utf8');
      expect(css).toContain('var(--safe-top');
      expect(css).toContain('var(--landscape-safe-top');
    }
  });
});
