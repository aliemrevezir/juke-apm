// macOS permission helpers.
#import <ApplicationServices/ApplicationServices.h>
#import <Foundation/Foundation.h>
#include <stdint.h>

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
