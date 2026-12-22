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
// An application without a bundle id gives an empty id.
//
// The value must be read on the main thread: on any other thread NSWorkspace keeps answering with the
// application that was in front at the first call (measured on macOS 27.2). The wait is limited, so a busy
// main thread is a failed reading and never blocks the caller for long.
int32_t juke_front_app(char *id, size_t id_len, char *name, size_t name_len) {
    @autoreleasepool {
        __block NSString *bundle = nil;
        __block NSString *title = nil;
        void (^look)(void) = ^{
            NSRunningApplication *app = [[NSWorkspace sharedWorkspace] frontmostApplication];
            if (app == nil) return;
            title = [app.localizedName copy];
            bundle = [(app.bundleIdentifier ?: @"") copy];
        };
        if ([NSThread isMainThread]) {
            look();
        } else {
            dispatch_semaphore_t done = dispatch_semaphore_create(0);
            dispatch_async(dispatch_get_main_queue(), ^{
                look();
                dispatch_semaphore_signal(done);
            });
            long late = dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 500 * NSEC_PER_MSEC));
            dispatch_release(done);
            // The block may still run later; it only writes its own copies of these variables
            if (late) return -1;
        }
        if (bundle == nil) return -1;
        strlcpy(id, bundle.UTF8String ?: "", id_len);
        strlcpy(name, title.UTF8String ?: "", name_len);
        [bundle release];
        [title release];
        return 1;
    }
}
