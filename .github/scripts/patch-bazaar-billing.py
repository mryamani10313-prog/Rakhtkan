#!/usr/bin/env python3
"""Install the Cafe Bazaar (Poolakey) Capacitor plugin into the throw-away
Android project, for the Bazaar build only.

Capacitor generates a fresh Android project on the CI machine; this script
wires the plugin from android/RakhtkanBazaarBillingPlugin.java into it:

  1. Copies the plugin class next to MainActivity (same package), injecting
     the Cafe Bazaar RSA public key from the BAZAAR_RSA_PUBLIC_KEY env var
     (empty for the pre-panel build; the plugin then refuses purchases
     before any payment sheet opens — see the plugin header).
  2. Registers it in MainActivity with registerPlugin(), before
     super.onCreate (registering afterwards leaves the plugin invisible
     to JS — the lesson from the Myket review rejection).
  3. Adds the JitPack Maven repo to the root build.gradle `allprojects`
     repositories (Poolakey is published through JitPack).
  4. Adds `com.github.cafebazaar.Poolakey:poolakey:2.3.0` to
     app/build.gradle. The PAY_THROUGH_BAZAAR permission, the Bazaar
     <queries> entries and the billing receiver come from Poolakey's own
     AAR manifest, so no manifest placeholders are needed here.
  5. Appends Poolakey ProGuard keep rules to proguard-rules.pro
     (the release build minifies; Poolakey's consumer rules are empty).

The Myket build (.github/workflows/android.yml + patch-billing.py) is not
touched by this script, and this script is not used by the Myket build.

Usage: python3 patch-bazaar-billing.py <android-dir> <plugin-java-path>
Env:   BAZAAR_RSA_PUBLIC_KEY (optional; public key from the Bazaar panel)
Fails loudly if any expected pattern is missing, so a Capacitor template
change is caught in CI instead of silently shipping an APK without billing.
"""

import base64
import glob
import os
import re
import sys

JITPACK_REPO = "        maven { url 'https://jitpack.io' }"
POOLAKEY_DEPENDENCY = "    implementation 'com.github.cafebazaar.Poolakey:poolakey:2.3.0'"

PROGUARD_RULES = """
# Cafe Bazaar Poolakey (see https://github.com/cafebazaar/Poolakey)
-keep class ir.cafebazaar.poolakey.** { *; }
-keep interface ir.cafebazaar.poolakey.** { *; }
"""


def fail(message):
    print(f"patch-bazaar-billing: {message}", file=sys.stderr)
    raise SystemExit(1)


def rsa_public_key():
    key = "".join(os.environ.get("BAZAAR_RSA_PUBLIC_KEY", "").split())
    if not key:
        print("BAZAAR_RSA_PUBLIC_KEY is empty: pre-panel build, "
              "purchases will be refused as 'unavailable'")
        return ""
    # The key is a base64 X.509 RSA public key. Reject anything else here
    # rather than shipping an APK whose verification always fails.
    try:
        decoded = base64.b64decode(key, validate=True)
    except Exception:
        fail("BAZAAR_RSA_PUBLIC_KEY is not valid base64")
    if len(decoded) < 100:
        fail("BAZAAR_RSA_PUBLIC_KEY is too short to be an RSA public key")
    print(f"BAZAAR_RSA_PUBLIC_KEY set ({len(key)} base64 chars)")
    return key


def patch_main_activity(android_dir, plugin_path, rsa_key):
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
    if "__BAZAAR_RSA_PUBLIC_KEY__" not in plugin_source:
        fail("plugin source has no __BAZAAR_RSA_PUBLIC_KEY__ placeholder")
    plugin_source = plugin_source.replace("__PACKAGE__", package_name)
    plugin_source = plugin_source.replace("__BAZAAR_RSA_PUBLIC_KEY__", rsa_key)
    plugin_file = os.path.join(os.path.dirname(main_activity),
                               "RakhtkanBazaarBillingPlugin.java")
    open(plugin_file, "w", encoding="utf-8").write(plugin_source)
    print(f"Installed Bazaar plugin class for package {package_name}")

    if "RakhtkanBazaarBillingPlugin.class" in text:
        print("MainActivity already registers the plugin, leaving it alone")
        return
    anchor = "super.onCreate(savedInstanceState);"
    if anchor in text:
        # Capacitor 7+ template: onCreate already exists.
        # registerPlugin MUST run before super.onCreate: BridgeActivity
        # builds the Capacitor bridge (and loads plugins) inside onCreate,
        # so registering afterwards leaves the plugin invisible to JS.
        text = text.replace(anchor, "registerPlugin(RakhtkanBazaarBillingPlugin.class);\n        " + anchor, 1)
    else:
        # Capacitor 6 template: MainActivity is an empty subclass, so add
        # the onCreate that registers the plugin.
        if "import android.os.Bundle;" not in text:
            text = text.replace("import com.getcapacitor.BridgeActivity;",
                                "import android.os.Bundle;\nimport com.getcapacitor.BridgeActivity;", 1)
        on_create = """
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(RakhtkanBazaarBillingPlugin.class);
        super.onCreate(savedInstanceState);
    }
"""
        # Insert before the final closing brace of the class.
        text = text.rstrip()
        if not text.endswith("}"):
            fail("MainActivity.java does not end with a closing brace")
        text = text[:text.rfind("}")] + on_create + "}\n"
    open(main_activity, "w", encoding="utf-8").write(text)
    print("Registered the Bazaar plugin in MainActivity")


def patch_root_build_gradle(android_dir):
    path = os.path.join(android_dir, "build.gradle")
    text = open(path, encoding="utf-8").read()
    if "jitpack.io" in text:
        print("JitPack Maven repo already present in root build.gradle")
        return
    # The repositories block that resolves app dependencies.
    match = re.search(r"allprojects\s*\{\s*repositories\s*\{[^}]*?mavenCentral\(\)",
                      text, re.DOTALL)
    if not match:
        fail("allprojects repositories block with mavenCentral() not found in root build.gradle")
    insert_at = match.end()
    text = text[:insert_at] + "\n" + JITPACK_REPO + text[insert_at:]
    open(path, "w", encoding="utf-8").write(text)
    print("Added the JitPack Maven repo to root build.gradle")


def patch_app_build_gradle(android_dir):
    path = os.path.join(android_dir, "app/build.gradle")
    text = open(path, encoding="utf-8").read()

    if "com.github.cafebazaar.Poolakey" not in text:
        match = re.search(r"implementation\s+project\(':capacitor-android'\)", text)
        if not match:
            fail("capacitor-android dependency line not found in app/build.gradle")
        insert_at = match.end()
        text = text[:insert_at] + "\n" + POOLAKEY_DEPENDENCY + text[insert_at:]
        print("Added Poolakey 2.3.0 to app/build.gradle")
    else:
        print("Poolakey dependency already present in app/build.gradle")

    open(path, "w", encoding="utf-8").write(text)


def patch_proguard(android_dir):
    path = os.path.join(android_dir, "app/proguard-rules.pro")
    if not os.path.exists(path):
        print("No proguard-rules.pro found, skipping ProGuard rules")
        return
    text = open(path, encoding="utf-8").read()
    if "ir.cafebazaar.poolakey" in text:
        print("Poolakey ProGuard rules already present")
        return
    open(path, "a", encoding="utf-8").write(PROGUARD_RULES)
    print("Appended Poolakey ProGuard keep rules")


def main():
    if len(sys.argv) != 3:
        print("usage: patch-bazaar-billing.py <android-dir> <plugin-java-path>",
              file=sys.stderr)
        return 2
    android_dir, plugin_path = sys.argv[1], sys.argv[2]
    if not os.path.isdir(android_dir):
        fail(f"android dir not found: {android_dir}")
    if not os.path.isfile(plugin_path):
        fail(f"plugin source not found: {plugin_path}")
    patch_main_activity(android_dir, plugin_path, rsa_public_key())
    patch_root_build_gradle(android_dir)
    patch_app_build_gradle(android_dir)
    patch_proguard(android_dir)
    print("patch-bazaar-billing: done")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
