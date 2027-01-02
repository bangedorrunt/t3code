/**
 * Single source of truth for Thanh's Android parity waiver (2027-01-02).
 *
 * "remove android port from our feature/build parity requirement. note that this
 * should be supported by native/pure blood in future."
 *
 * Android-specific parity entries are marked status=waived with a waiver record
 * and excluded from parity counts. iOS stays in scope for the mobile phase
 * (mobile/mobile-nitro last); future Android support is delivered by native/pure
 * Blood, not by porting the TS/Expo/Kotlin Android implementation.
 */

export const WAIVED_STATUS = "waived";
export const ANDROID_WAIVER_ID = "waiver-android-2027-01-02";
export const ANDROID_WAIVER_OWNER = "Thanh";
export const ANDROID_WAIVER_DATE = "2027-01-02";
export const ANDROID_WAIVER_REVIEW_DATE = "2028-01-02";
export const ANDROID_WAIVER_STATUS = "approved";
export const ANDROID_WAIVER_REASON =
  "Android out of feature/build parity requirement; future native/pure Blood";
export const ANDROID_WAIVER_NOTE =
  "Android out of feature/build parity requirement (Thanh 2027-01-02); future: native/pure Blood";
export const ANDROID_WAIVER_DETAILS =
  "Android is removed from the feature/build parity requirement (Thanh 2027-01-02). " +
  "iOS remains in scope for the mobile phase (mobile/mobile-nitro last). " +
  "Future Android support is to be delivered by native/pure Blood, not by porting the TS/Expo/Kotlin Android implementation.";

/** Android-only source areas waived inside F-MOBILE-01 / F-MOBILE-02. */
export const ANDROID_WAIVER_SOURCE_AREAS = [
  "apps/mobile/android",
  "apps/mobile/modules/*/android",
  "apps/mobile/modules/*/nitrogen/generated/android",
  "apps/mobile/src/**/*.android.{ts,tsx}",
  "apps/mobile/src/lib/android-workspace-navigation.ts",
  "apps/mobile/src/features/layout/workspace/android-workspace-tabs.ts",
  "apps/mobile/src/features/layout/workspace/android-workspace-navigation-colors.ts",
  "apps/mobile/src/features/layout/workspace/AndroidWorkspaceNavigation.tsx",
  "apps/mobile/src/features/layout/workspace/AndroidWorkspaceTabsProvider.tsx",
  "apps/mobile/src/features/layout/workspace/useAndroidWorkspaceNavigation.ts",
  "apps/mobile/src/features/home/AndroidHomeFab.tsx",
  "apps/mobile/src/features/home/AndroidHomeFab.shared.tsx",
  "apps/mobile/src/features/agent-awareness/androidNotifications.ts",
  "apps/mobile/src/features/settings/appearance/sections/AndroidNavigationAppearanceSection.tsx",
  "apps/mobile/src/lib/androidControlSizing.ts",
  "apps/mobile/src/lib/androidNavigationStyle.ts",
  "apps/mobile/src/native/androidLaunchIntent.ts",
  "apps/mobile/src/native/AndroidHingeObserver.tsx",
  "apps/mobile/src/components/ui/useAndroidControlSizing.ts",
  "apps/mobile/modules/t3-terminal/scripts/build-libghostty-android.sh",
  "apps/mobile/modules/t3-terminal/scripts/libghostty-android-patches",
  "apps/mobile-nitro/android",
  "apps/mobile-nitro/Modules/*/android",
  "packages/client-runtime/src/device/androidFoldScene.ts",
];

/** Android build targets/steps that are no longer part of the parity gate. */
export const ANDROID_WAIVER_BUILD_STEPS = [
  ".github/workflows/mobile-android-apk.yml",
  ".github/actions/build-nitro-android/action.yml",
  "apps/mobile: expo prebuild --platform android / expo run:android (android, android:dev, android:preview, android:prod)",
  "apps/mobile: eas build -p android (eas:android:dev, eas:android:preview, eas:android:preview:dev, eas:android:prod)",
  "apps/mobile: Gradle + Kotlin JUnit (JDK + Android SDK + Gradle, apps/mobile/modules/*/android)",
  "apps/mobile: T3_MOBILE_TEST_PLATFORM=android test lane",
  "apps/mobile: build-libghostty-android.sh (libghostty Android patches)",
  "apps/mobile-nitro: nitro-ui android / Gradle + CMake Android builds (apps/mobile-nitro/android, apps/mobile-nitro/Modules/*/android)",
  "package.json: icons:export:android (scripts/export-android-icons.ts)",
  "CI mobile_native_static_analysis: ktlint/detekt (Kotlin) lanes",
];

/** Android mobile e2e poses/lanes waived; the 3 scripts/scenarios/mobile-*.e2e.ts are iOS-only and stay in scope. */
export const ANDROID_WAIVER_E2E_SCENARIOS = [
  "scripts/mobile-e2e/poses.ts#pixel-10-pro-large-text",
  "scripts/mobile-e2e/poses.ts#pixel-fold-folded-dark",
  "scripts/mobile-e2e/poses.ts#pixel-fold-unfolded",
  "scripts/mobile-e2e/poses.ts#pixel-fold-unfolded-landscape",
  "scripts/mobile-e2e/poses.ts#pixel-tablet-portrait",
  "scripts/mobile-e2e/poses.ts#pixel-tablet-landscape",
  "scripts/mobile-e2e.ts Android device lane",
  "scripts/mobile-behavior/cases.ts Android cases (#13925, #18376) and Android platform lane",
  "scripts/mobile-audit.ts / scripts/mobile-audit/diff.ts Android snapshot",
  "scripts/metrics/mobile/* android-emulator platform lane",
  "scripts/mobile-showcase.config.ts Android device poses (android-tablet-7, android-tablet-10, phone)",
  "scripts/mobile-native-client.ts Android prebuild/adb/APK artifact lane",
  "scripts/e2e.config.ts Android platform target",
];

/** Android-only test files that are not Kotlin and not *.android.test.*. */
export const ANDROID_ONLY_TS_TEST_FILES = [
  "apps/mobile/src/lib/android-workspace-navigation.test.ts",
  "packages/client-runtime/src/device/androidFoldScene.test.ts",
];

/**
 * Returns true for test entries whose only target is the Android port:
 * Kotlin/JUnit tests, *.android.test.* files, tests under android/ paths,
 * Android-only TS tests, and any Android-named e2e scenario.
 */
export function isAndroidTestEntry(relPath, kind) {
  if (kind === "native-kotlin") return true;
  if (relPath.endsWith(".kt")) return true;
  if (/\.android\.(test|spec)\.(c|m)?(t|j)sx?$/.test(relPath)) return true;
  if (/\/android\/.*\.(test|spec|story)\.(c|m)?(t|j)sx?$/.test(relPath)) return true;
  if (ANDROID_ONLY_TS_TEST_FILES.includes(relPath)) return true;
  if (/\.e2e\.(c|m)?(t|j)sx?$/.test(relPath) && /android/i.test(relPath)) return true;
  return false;
}

export function isAndroidTestFilePath(relPath) {
  return isAndroidTestEntry(relPath, relPath.endsWith(".kt") ? "native-kotlin" : "unit");
}

export function countKotlinTestAnnotations(files, readText) {
  let count = 0;
  for (const file of files) {
    const text = readText(file);
    count += (text.match(/@Test\b/g) ?? []).length;
  }
  return count;
}

export function androidWaiverRecord(extra = {}) {
  return {
    id: ANDROID_WAIVER_ID,
    scope: "platform",
    platform: "android",
    feature: null,
    surface: "all",
    surfaces: ["mobile", "mobile-nitro"],
    reason: ANDROID_WAIVER_REASON,
    owner: ANDROID_WAIVER_OWNER,
    createdAt: ANDROID_WAIVER_DATE,
    reviewDate: ANDROID_WAIVER_REVIEW_DATE,
    status: ANDROID_WAIVER_STATUS,
    note: ANDROID_WAIVER_NOTE,
    details: ANDROID_WAIVER_DETAILS,
    appliesTo: {
      featureIds: ["F-MOBILE-01", "F-MOBILE-02"],
      surfaces: ["mobile", "mobile-nitro"],
      sourceAreas: ANDROID_WAIVER_SOURCE_AREAS,
      buildSteps: ANDROID_WAIVER_BUILD_STEPS,
      mobileE2EAndroidScenarios: ANDROID_WAIVER_E2E_SCENARIOS,
      ...extra,
    },
  };
}

/** Metadata attached to the apps/mobile and apps/mobile-nitro workspaces. */
export const ANDROID_WAIVER_WORKSPACES = {
  "apps/mobile": {
    waivedDeclaredCounts: {
      androidTestFiles: 3,
      kotlinTestFiles: 20,
      kotlinTestAnnotations: 120,
    },
    waivedBuildSteps: ANDROID_WAIVER_BUILD_STEPS.filter((step) => step.startsWith("apps/mobile:")),
  },
  "apps/mobile-nitro": {
    waivedDeclaredCounts: {
      androidTestFiles: 0,
      kotlinTestFiles: 0,
      kotlinTestAnnotations: 0,
    },
    waivedBuildSteps: ANDROID_WAIVER_BUILD_STEPS.filter((step) => step.startsWith("apps/mobile-nitro:")),
  },
};

export function androidWorkspaceWaiver(workspace, waivedFiles) {
  const meta = ANDROID_WAIVER_WORKSPACES[workspace];
  if (!meta) return undefined;
  return {
    id: ANDROID_WAIVER_ID,
    note: ANDROID_WAIVER_NOTE,
    waivedFiles,
    ...meta,
  };
}

export const ANDROID_WAIVER_FEATURE_IDS = ["F-MOBILE-01", "F-MOBILE-02"];

export const ANDROID_WAIVER_FEATURE_SOURCE_AREAS = {
  "F-MOBILE-01": [
    "apps/mobile/android",
    "apps/mobile/modules/*/android",
    "apps/mobile/modules/*/nitrogen/generated/android",
    "apps/mobile/src/**/*.android.{ts,tsx}",
    "apps/mobile/src/lib/android-workspace-navigation.ts",
    "apps/mobile/src/features/layout/workspace/android-workspace-tabs.ts",
    "apps/mobile/src/features/layout/workspace/AndroidWorkspaceNavigation.tsx",
    "apps/mobile/src/features/layout/workspace/AndroidWorkspaceTabsProvider.tsx",
    "apps/mobile/src/features/layout/workspace/useAndroidWorkspaceNavigation.ts",
    "apps/mobile/src/features/home/AndroidHomeFab.tsx",
    "apps/mobile/src/features/layout/workspace/android-workspace-navigation-colors.ts",
    "apps/mobile/src/features/agent-awareness/androidNotifications.ts",
    "apps/mobile/src/features/settings/appearance/sections/AndroidNavigationAppearanceSection.tsx",
    "apps/mobile/src/lib/androidControlSizing.ts",
    "apps/mobile/src/lib/androidNavigationStyle.ts",
    "apps/mobile/src/native/androidLaunchIntent.ts",
    "apps/mobile/src/native/AndroidHingeObserver.tsx",
    "apps/mobile/src/components/ui/useAndroidControlSizing.ts",
    "apps/mobile/modules/t3-terminal/scripts/build-libghostty-android.sh",
    "apps/mobile/modules/t3-terminal/scripts/libghostty-android-patches",
    "packages/client-runtime/src/device/androidFoldScene.ts",
  ],
  "F-MOBILE-02": ["apps/mobile-nitro/android", "apps/mobile-nitro/Modules/*/android"],
};
