// macOS permission and front application helpers.
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <Foundation/Foundation.h>
#include <stdint.h>
#include <string.h>

// IMPORTANT: libuiohook's hook_run() calls AXIsProcessTrustedWithOptions with the prompt option when
// permission is missing, so it would open the system dialog by itself. Rust therefore always checks with
// this dialog-free call before hook_run().
int32_t juke_ax_trusted(void) {
    return AXIsProcessTrusted() ? 1 : 0;
}

// Opens the system Accessibility dialog. Called once when listening first fails for lack of permission,
// matching the Electron build's isTrustedAccessibilityClient(true).
int32_t juke_ax_prompt(void) {
    @autoreleasepool {
        NSDictionary *opts = @{(id) kAXTrustedCheckOptionPrompt : @YES};
        return AXIsProcessTrustedWithOptions((CFDictionaryRef) opts) ? 1 : 0;
    }
}

// The frontmost application, for the focus filter (src/focus.rs). Returns 1 when one was found, else -1.
// An application without a bundle id gives an empty id. NSWorkspace keeps this value current through the
// main run loop, which Tauri runs, and NSRunningApplication may be read from any thread.
int32_t juke_front_app(char *id, size_t id_len, char *name, size_t name_len) {
    @autoreleasepool {
        NSRunningApplication *app = [[NSWorkspace sharedWorkspace] frontmostApplication];
        if (app == nil) return -1;
        strlcpy(id, app.bundleIdentifier.UTF8String ?: "", id_len);
        strlcpy(name, app.localizedName.UTF8String ?: "", name_len);
        return 1;
    }
}
