// Thin bridge between libuiohook and Rust (src/hook.rs).
//
// It handles two things in C because they are awkward or fragile from stable Rust:
//  1. logger_t is variadic (printf style): formatted here with vsnprintf.
//  2. uiohook_event contains a union: reduced here to a flat (kind, code) pair, so Rust never has to
//     mirror the struct layout.
#include <stdarg.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <uiohook.h>

// Defined in Rust (src/hook.rs)
extern void juke_on_event(int32_t kind, uint16_t code);
extern void juke_on_log(uint32_t level, const char *msg);

enum {
    JUKE_HOOK_ENABLED = 0,
    JUKE_KEYDOWN = 1,
    JUKE_KEYUP = 2,
    JUKE_MOUSEDOWN = 3,
    JUKE_HOOK_DISABLED = 4
};

// Threshold kept on the C side so mouse moves never pay for vsnprintf.
static volatile unsigned int min_level = LOG_LEVEL_WARN;

static bool shim_logger(unsigned int level, const char *format, ...) {
    if (level < min_level) return false;
    char buf[512];
    va_list args;
    va_start(args, format);
    vsnprintf(buf, sizeof(buf), format, args);
    va_end(args);
    juke_on_log(level, buf);
    return true;
}

static void shim_dispatch(uiohook_event *const e) {
    switch (e->type) {
        case EVENT_HOOK_ENABLED:
            juke_on_event(JUKE_HOOK_ENABLED, 0);
            break;
        case EVENT_HOOK_DISABLED:
            juke_on_event(JUKE_HOOK_DISABLED, 0);
            break;
        case EVENT_KEY_PRESSED:
            juke_on_event(JUKE_KEYDOWN, e->data.keyboard.keycode);
            break;
        case EVENT_KEY_RELEASED:
            juke_on_event(JUKE_KEYUP, e->data.keyboard.keycode);
            break;
        case EVENT_MOUSE_PRESSED:
            juke_on_event(JUKE_MOUSEDOWN, e->data.mouse.button);
            break;
        default:
            // Typed keys, mouse moves, drags and wheel: the app does not use them.
            break;
    }
}

void juke_hook_install(void) {
    hook_set_logger_proc(shim_logger);
    hook_set_dispatch_proc(shim_dispatch);
}

#ifndef __APPLE__
// No permission concept outside macOS: WH_KEYBOARD_LL / WH_MOUSE_LL need none on Windows.
int32_t juke_ax_trusted(void) {
    return 1;
}
#endif

#ifdef _WIN32
#include <wchar.h>
#include <windows.h>

// The process that owns the foreground window, for the focus filter (src/focus.rs): its file name without
// the extension, as both id and name. Returns 1 when found, 0 when no window is in front (while switching
// windows), -1 when the process cannot be read.
int32_t juke_front_app(char *id, size_t id_len, char *name, size_t name_len) {
    HWND window = GetForegroundWindow();
    if (window == NULL) return 0;
    DWORD pid = 0;
    GetWindowThreadProcessId(window, &pid);
    if (pid == 0) return 0;
    HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (process == NULL) return -1;
    WCHAR path[1024];
    DWORD len = sizeof(path) / sizeof(path[0]);
    BOOL ok = QueryFullProcessImageNameW(process, 0, path, &len);
    CloseHandle(process);
    if (!ok) return -1;

    WCHAR *file = wcsrchr(path, L'\\');
    file = file ? file + 1 : path;
    WCHAR *dot = wcsrchr(file, L'.');
    if (dot) *dot = L'\0';
    if (!WideCharToMultiByte(CP_UTF8, 0, file, -1, id, (int) id_len, NULL, NULL)) return -1;
    if (!WideCharToMultiByte(CP_UTF8, 0, file, -1, name, (int) name_len, NULL, NULL)) return -1;
    return 1;
}
#endif
