// The small panel next to System Settings that shows the app's icon, to be dragged into the Accessibility list.
// Everything here runs on the main thread. Compiled without ARC, like shim_mac.m.
#import <AppKit/AppKit.h>
#include <stdint.h>

static const CGFloat kWidth = 400;
static const CGFloat kHeight = 84;
static const CGFloat kIcon = 52;
static const CGFloat kPad = 16;
static const CGFloat kGap = 10;
static const CGFloat kClose = 20;
static const NSTimeInterval kTick = 0.05;
// How long System Settings may take to open before the panel gives up
static const NSTimeInterval kOpenTimeout = 20;

static NSString *const kSettingsId = @"com.apple.systempreferences";

static NSPanel *gPanel;
static NSTimer *gTimer;
static NSDate *gDeadline;
static BOOL gSeen;
static BOOL gDragging;

static void close_panel(void) {
    [gTimer invalidate];
    [gTimer release];
    gTimer = nil;
    [gDeadline release];
    gDeadline = nil;
    [gPanel orderOut:nil];
    [gPanel release];
    gPanel = nil;
    gDragging = NO;
}

// The whole panel can be grabbed, not only the icon. What it drags is the app bundle as a file, like Finder does.
@interface JukeAppDragView : NSVisualEffectView <NSDraggingSource> {
    NSPoint _down;
}
@end

@implementation JukeAppDragView

// Clicks on the icon and the texts belong to the panel; only the close button keeps its own
- (NSView *)hitTest:(NSPoint)point {
    NSView *hit = [super hitTest:point];
    return hit == nil || [hit isKindOfClass:[NSButton class]] ? hit : self;
}

// System Settings is the active application, so the first click must count already
- (BOOL)acceptsFirstMouse:(NSEvent *)event {
    return YES;
}

- (void)resetCursorRects {
    [self addCursorRect:self.bounds cursor:[NSCursor openHandCursor]];
}

- (void)mouseDown:(NSEvent *)event {
    _down = event.locationInWindow;
}

- (void)mouseDragged:(NSEvent *)event {
    NSPoint at = event.locationInWindow;
    if (gDragging || hypot(at.x - _down.x, at.y - _down.y) < 4) return;
    gDragging = YES;
    NSURL *app = [[NSBundle mainBundle] bundleURL];
    NSDraggingItem *item = [[[NSDraggingItem alloc] initWithPasteboardWriter:app] autorelease];
    NSImage *icon = [[NSWorkspace sharedWorkspace] iconForFile:app.path];
    NSPoint p = [self convertPoint:at fromView:nil];
    [item setDraggingFrame:NSMakeRect(p.x - kIcon / 2, p.y - kIcon / 2, kIcon, kIcon) contents:icon];
    NSDraggingSession *session = [self beginDraggingSessionWithItems:@[ item ] event:event source:self];
    session.animatesToStartingPositionsOnCancelOrFail = YES;
}

- (NSDragOperation)draggingSession:(NSDraggingSession *)session sourceOperationMaskForDraggingContext:(NSDraggingContext)context {
    // Never "move": nothing may take the app out of its folder
    return context == NSDraggingContextOutsideApplication ? NSDragOperationCopy : NSDragOperationNone;
}

- (BOOL)ignoreModifierKeysForDraggingSession:(NSDraggingSession *)session {
    return YES;
}

- (void)draggingSession:(NSDraggingSession *)session willBeginAtPoint:(NSPoint)point {
    // The panel can lie over the list when there is no room below the window: let the drop through
    self.window.ignoresMouseEvents = YES;
    self.window.alphaValue = 0.6;
}

- (void)draggingSession:(NSDraggingSession *)session endedAtPoint:(NSPoint)point operation:(NSDragOperation)operation {
    self.window.ignoresMouseEvents = NO;
    self.window.alphaValue = 1;
    gDragging = NO;
}

- (void)closePressed:(id)sender {
    // After the button has finished with its own click
    dispatch_async(dispatch_get_main_queue(), ^{
        close_panel();
    });
}

@end

// The System Settings window in AppKit coordinates. Reads only owners and positions, which needs no permission.
static BOOL settings_frame(NSRect *frame) {
    BOOL found = NO;
    NSArray *windows = [(NSArray *) CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly, kCGNullWindowID) autorelease];
    for (NSDictionary *window in windows) {
        CGRect bounds;
        NSDictionary *dict = window[(id) kCGWindowBounds];
        if ([window[(id) kCGWindowLayer] intValue] != 0 || dict == nil) continue;
        if (!CGRectMakeWithDictionaryRepresentation((CFDictionaryRef) dict, &bounds)) continue;
        if (found && bounds.size.width * bounds.size.height <= frame->size.width * frame->size.height) continue;
        pid_t pid = [window[(id) kCGWindowOwnerPID] intValue];
        NSRunningApplication *app = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
        if (![app.bundleIdentifier isEqualToString:kSettingsId]) continue;
        // Window server: origin at the top left of the main display. AppKit: at its bottom left.
        CGFloat top = NSMaxY([NSScreen screens].firstObject.frame);
        *frame = NSMakeRect(bounds.origin.x, top - CGRectGetMaxY(bounds), bounds.size.width, bounds.size.height);
        found = YES;
    }
    return found;
}

// Centered below the window, or over its lower edge when the screen ends there
static NSPoint panel_origin(NSRect settings) {
    NSScreen *screen = [NSScreen mainScreen];
    CGFloat best = 0;
    for (NSScreen *s in [NSScreen screens]) {
        NSRect shared = NSIntersectionRect(s.frame, settings);
        if (shared.size.width * shared.size.height > best) {
            best = shared.size.width * shared.size.height;
            screen = s;
        }
    }
    NSRect area = NSInsetRect(screen.visibleFrame, kGap, kGap);
    CGFloat x = NSMidX(settings) - kWidth / 2;
    CGFloat y = NSMinY(settings) - kGap - kHeight;
    return NSMakePoint(MAX(NSMinX(area), MIN(x, NSMaxX(area) - kWidth)), MAX(NSMinY(area), MIN(y, NSMaxY(area) - kHeight)));
}

// Follows the System Settings window and goes away with it
static void tick(void) {
    if (gPanel == nil || gDragging) return;
    BOOL running = [NSRunningApplication runningApplicationsWithBundleIdentifier:kSettingsId].count > 0;
    if (gSeen ? !running : [gDeadline timeIntervalSinceNow] < 0) {
        close_panel();
        return;
    }
    // Floats above everything, so it shows only while the user is in System Settings
    NSString *front = [NSWorkspace sharedWorkspace].frontmostApplication.bundleIdentifier;
    NSRect settings;
    if (![front isEqualToString:kSettingsId] || !settings_frame(&settings)) {
        [gPanel orderOut:nil];
        return;
    }
    gSeen = YES;
    [gPanel setFrameOrigin:panel_origin(settings)];
    if (!gPanel.visible) [gPanel orderFrontRegardless];
}

static NSTextField *label(NSString *text, NSFont *font, NSColor *color, NSRect frame) {
    NSTextField *field = [NSTextField wrappingLabelWithString:text];
    field.selectable = NO;
    field.font = font;
    field.textColor = color;
    field.frame = frame;
    return field;
}

static NSPanel *build_panel(NSString *title, NSString *hint, NSString *closeLabel) {
    NSRect frame = NSMakeRect(0, 0, kWidth, kHeight);
    NSPanel *panel = [[NSPanel alloc] initWithContentRect:frame
                                                styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel
                                                  backing:NSBackingStoreBuffered
                                                    defer:NO];
    panel.releasedWhenClosed = NO;
    panel.level = NSFloatingWindowLevel;
    panel.hidesOnDeactivate = NO;
    panel.opaque = NO;
    panel.backgroundColor = [NSColor clearColor];
    panel.hasShadow = YES;
    panel.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorFullScreenAuxiliary;
    panel.title = title;

    JukeAppDragView *view = [[[JukeAppDragView alloc] initWithFrame:frame] autorelease];
    view.material = NSVisualEffectMaterialPopover;
    view.state = NSVisualEffectStateActive;
    view.wantsLayer = YES;
    view.layer.cornerRadius = 14;
    view.layer.masksToBounds = YES;

    NSImageView *icon = [[[NSImageView alloc] initWithFrame:NSMakeRect(kPad, (kHeight - kIcon) / 2, kIcon, kIcon)] autorelease];
    icon.image = [[NSWorkspace sharedWorkspace] iconForFile:[NSBundle mainBundle].bundlePath];
    icon.imageScaling = NSImageScaleProportionallyUpOrDown;
    [view addSubview:icon];

    CGFloat x = kPad + kIcon + 12;
    CGFloat width = kWidth - x - kClose - kPad;
    [view addSubview:label(title, [NSFont systemFontOfSize:13 weight:NSFontWeightSemibold], [NSColor labelColor], NSMakeRect(x, 49, width, 18))];
    [view addSubview:label(hint, [NSFont systemFontOfSize:11], [NSColor secondaryLabelColor], NSMakeRect(x, 16, width, 30))];

    NSImage *cross = [NSImage imageNamed:NSImageNameStopProgressTemplate];
    NSButton *button = [NSButton buttonWithImage:cross target:view action:@selector(closePressed:)];
    button.bordered = NO;
    button.imageScaling = NSImageScaleProportionallyDown;
    button.contentTintColor = [NSColor secondaryLabelColor];
    button.frame = NSMakeRect(kWidth - kClose - 8, kHeight - kClose - 8, kClose, kClose);
    button.accessibilityLabel = closeLabel;
    button.toolTip = closeLabel;
    [view addSubview:button];

    panel.contentView = view;
    return panel;
}

// Shows the panel as soon as System Settings is in front. Returns 0 when this is not an app bundle (a development
// binary), which the list would not accept. Safe on any thread.
int32_t juke_permission_panel_show(const char *title, const char *hint, const char *close) {
    @autoreleasepool {
        if (![[NSBundle mainBundle].bundlePath.pathExtension isEqualToString:@"app"]) return 0;
        NSString *t = [NSString stringWithUTF8String:title] ?: @"";
        NSString *h = [NSString stringWithUTF8String:hint] ?: @"";
        NSString *c = [NSString stringWithUTF8String:close] ?: @"";
        dispatch_async(dispatch_get_main_queue(), ^{
            close_panel();
            gPanel = build_panel(t, h, c);
            gSeen = NO;
            gDeadline = [[NSDate alloc] initWithTimeIntervalSinceNow:kOpenTimeout];
            gTimer = [[NSTimer timerWithTimeInterval:kTick repeats:YES block:^(NSTimer *timer) { tick(); }] retain];
            // Common modes: keeps following while a menu is open or a window is being dragged
            [[NSRunLoop mainRunLoop] addTimer:gTimer forMode:NSRunLoopCommonModes];
        });
        return 1;
    }
}

// Safe on any thread, also when no panel is open.
void juke_permission_panel_hide(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        close_panel();
    });
}
