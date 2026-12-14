#!/usr/bin/env python3
"""Install the Myket Billing Capacitor plugin into the throw-away Android project.

Capacitor generates a fresh Android project on the CI machine; this script
wires the plugin from android/RakhtkanBillingPlugin.java into it:

  1. Copies the plugin class next to MainActivity (same package).
  2. Registers it in MainActivity with registerPlugin().
  3. Adds the Myket Maven repo (https://maven.myket.ir) to the root
     build.gradle `allprojects` repositories.
  4. Adds `ir.myket:billing:2.3` and the Myket manifest placeholders
     (market app id, bind address, billing permission) to app/build.gradle.
  5. Appends the Myket ProGuard keep rules to proguard-rules.pro
     (the release build minifies).

Usage: python3 patch-billing.py <android-dir> <plugin-java-path>
Fails loudly if any expected pattern is missing, so a Capacitor template
change is caught in CI instead of silently shipping an APK without billing.
"""

import glob
import os
import re
import sys

MAVEN_REPO = "        maven { url 'https://maven.myket.ir' }"
BILLING_DEPENDENCY = "    implementation 'ir.myket:billing:2.3'"

MANIFEST_PLACEHOLDERS = """        manifestPlaceholders["marketApplicationId"] = "ir.mservices.market"
        manifestPlaceholders["marketBindAddress"] = "ir.mservices.market.InAppBillingService.BIND"
        manifestPlaceholders["marketPermission"] = "ir.mservices.market.BILLING"
"""

PROGUARD_RULES = """
# Myket Billing Client (see https://myket.ir/docs/technical/iab/android/)
-keep class ir.myket.billingclient.** { *; }
-keep interface ir.myket.billingclient.** { *; }
-keep class com.android.vending.billing.** { *; }
-keepclassmembers class ir.myket.billingclient.util.** {
    public <fields>;
    public <methods>;
}
"""


def fail(message):
    print(f"patch-billing: {message}", file=sys.stderr)
    raise SystemExit(1)


def patch_main_activity(android_dir, plugin_path):
    matches = glob.glob(os.path.join(android_dir, "app/src/main/java/**/MainActivity.java"),
                        recursive=True)
    if not matches:
        fail("MainActivity.java not found under app/src/main/java")
    main_activity = matches[0]
    text = open(main_activity, encoding="utf-8").read()

    package = re.search(r"^package\s+([\w.]+);", text, re.MULTILINE)
    if not package:
        fail(f"no package line in {main_activity}")
    package_name = package.group(1)

    plugin_source = open(plugin_path, encoding="utf-8").read()
    if "__PACKAGE__" not in plugin_source:
        fail("plugin source has no __PACKAGE__ placeholder")
    plugin_source = plugin_source.replace("__PACKAGE__", package_name)
    plugin_file = os.path.join(os.path.dirname(main_activity), "RakhtkanBillingPlugin.java")
    open(plugin_file, "w", encoding="utf-8").write(plugin_source)
    print(f"Installed plugin class for package {package_name}")

    if "RakhtkanBillingPlugin.class" in text:
        print("MainActivity already registers the plugin, leaving it alone")
        return
    anchor = "super.onCreate(savedInstanceState);"
    if anchor in text:
        # Capacitor 7+ template: onCreate already exists.
        # registerPlugin MUST run before super.onCreate: BridgeActivity
        # builds the Capacitor bridge (and loads plugins) inside onCreate,
        # so registering afterwards leaves the plugin invisible to JS and
        # the buy buttons disabled (the Myket review rejection).
        text = text.replace(anchor, "registerPlugin(RakhtkanBillingPlugin.class);\n        " + anchor, 1)
    else:
        # Capacitor 6 template: MainActivity is an empty subclass, so add
        # the onCreate that registers the plugin.
        if "import android.os.Bundle;" not in text:
            text = text.replace("import com.getcapacitor.BridgeActivity;",
                                "import android.os.Bundle;\nimport com.getcapacitor.BridgeActivity;", 1)
        on_create = """
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(RakhtkanBillingPlugin.class);
        super.onCreate(savedInstanceState);
    }
"""
        # Insert before the final closing brace of the class.
        text = text.rstrip()
        if not text.endswith("}"):
            fail("MainActivity.java does not end with a closing brace")
        text = text[:text.rfind("}")] + on_create + "}\n"
    open(main_activity, "w", encoding="utf-8").write(text)
    print("Registered the plugin in MainActivity")


def patch_root_build_gradle(android_dir):
    path = os.path.join(android_dir, "build.gradle")
    text = open(path, encoding="utf-8").read()
    if "maven.myket.ir" in text:
        print("Myket Maven repo already present in root build.gradle")
        return
    # The repositories block that resolves app dependencies.
    match = re.search(r"allprojects\s*\{\s*repositories\s*\{[^}]*?mavenCentral\(\)",
                      text, re.DOTALL)
    if not match:
        fail("allprojects repositories block with mavenCentral() not found in root build.gradle")
    insert_at = match.end()
    text = text[:insert_at] + "\n" + MAVEN_REPO + text[insert_at:]
    open(path, "w", encoding="utf-8").write(text)
    print("Added the Myket Maven repo to root build.gradle")


def patch_app_build_gradle(android_dir):
    path = os.path.join(android_dir, "app/build.gradle")
    text = open(path, encoding="utf-8").read()

    if "marketApplicationId" not in text:
        match = re.search(r"applicationId\s+[^\n]+\n", text)
        if not match:
            fail("applicationId line not found in app/build.gradle")
        insert_at = match.end()
        text = text[:insert_at] + MANIFEST_PLACEHOLDERS + text[insert_at:]
        print("Added Myket manifest placeholders to app/build.gradle")
    else:
        print("Manifest placeholders already present in app/build.gradle")

    if "ir.myket:billing" not in text:
        match = re.search(r"implementation\s+project\(':capacitor-android'\)", text)
        if not match:
            fail("capacitor-android dependency line not found in app/build.gradle")
        insert_at = match.end()
        text = text[:insert_at] + "\n" + BILLING_DEPENDENCY + text[insert_at:]
        print("Added ir.myket:billing:2.3 to app/build.gradle")
    else:
        print("Myket billing dependency already present in app/build.gradle")

    open(path, "w", encoding="utf-8").write(text)


def patch_proguard(android_dir):
    path = os.path.join(android_dir, "app/proguard-rules.pro")
    if not os.path.exists(path):
        print("No proguard-rules.pro found, skipping ProGuard rules")
        return
    text = open(path, encoding="utf-8").read()
    if "ir.myket.billingclient" in text:
        print("Myket ProGuard rules already present")
        return
    open(path, "a", encoding="utf-8").write(PROGUARD_RULES)
    print("Appended Myket ProGuard keep rules")


def main():
    if len(sys.argv) != 3:
        print("usage: patch-billing.py <android-dir> <plugin-java-path>", file=sys.stderr)
        return 2
    android_dir, plugin_path = sys.argv[1], sys.argv[2]
    if not os.path.isdir(android_dir):
        fail(f"android dir not found: {android_dir}")
    if not os.path.isfile(plugin_path):
        fail(f"plugin source not found: {plugin_path}")
    patch_main_activity(android_dir, plugin_path)
    patch_root_build_gradle(android_dir)
    patch_app_build_gradle(android_dir)
    patch_proguard(android_dir)
    print("patch-billing: done")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
