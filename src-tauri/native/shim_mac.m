// macOS permission and front application helpers.
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <Foundation/Foundation.h>
#import <ServiceManagement/ServiceManagement.h>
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

// Where the game is drawn: the largest on-screen window of the game client, in global display points with the
// origin at the top left of the main display. Reads only positions and owners, no window titles, so macOS asks
// for no permission. The League launcher is left out on purpose, it can sit on another display during a match.
// Returns 1 when a window was found, else 0. Safe on any thread.
int32_t juke_game_window(double rect[4]) {
    int32_t found = 0;
    @autoreleasepool {
        NSArray *windows = [(NSArray *) CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly, kCGNullWindowID) autorelease];
        for (NSDictionary *window in windows) {
            CGRect bounds;
            NSDictionary *dict = window[(id) kCGWindowBounds];
            if (dict == nil || !CGRectMakeWithDictionaryRepresentation((CFDictionaryRef) dict, &bounds)) continue;
            double area = bounds.size.width * bounds.size.height;
            if (area <= 0 || (found && area <= rect[2] * rect[3])) continue;
            pid_t pid = [window[(id) kCGWindowOwnerPID] intValue];
            NSRunningApplication *app = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
            if (![app.bundleIdentifier isEqualToString:@"com.riotgames.LeagueofLegends.GameClient"]) continue;
            rect[0] = bounds.origin.x;
            rect[1] = bounds.origin.y;
            rect[2] = bounds.size.width;
            rect[3] = bounds.size.height;
            found = 1;
        }
    }
    return found;
}

// Launch at login through SMAppService, the mechanism of the Electron build, so an existing login item keeps
// working. Returns 0 on success, 1 when the system is too old (before macOS 13), else -1 with a message.
int32_t juke_login_item(int32_t enabled, char *error, size_t error_len) {
    @autoreleasepool {
        // Looked up by name: @available needs a clang runtime function that the Rust release link does not have
        Class available = NSClassFromString(@"SMAppService");
        if (available == Nil) return 1;
        SMAppService *service = [available performSelector:@selector(mainAppService)];
        BOOL registered = service.status == SMAppServiceStatusEnabled;
        if (registered == (enabled != 0)) return 0;
        NSError *failure = nil;
        BOOL ok = enabled ? [service registerAndReturnError:&failure] : [service unregisterAndReturnError:&failure];
        if (ok) return 0;
        strlcpy(error, failure.localizedDescription.UTF8String ?: "unknown", error_len);
        return -1;
    }
}
