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

// File name of a process without the extension. False when the process cannot be read.
static BOOL process_name(DWORD pid, WCHAR *out, size_t out_len) {
    HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (process == NULL) return FALSE;
    WCHAR path[1024];
    DWORD len = sizeof(path) / sizeof(path[0]);
    BOOL ok = QueryFullProcessImageNameW(process, 0, path, &len);
    CloseHandle(process);
    if (!ok) return FALSE;

    WCHAR *file = wcsrchr(path, L'\\');
    file = file ? file + 1 : path;
    WCHAR *dot = wcsrchr(file, L'.');
    if (dot) *dot = L'\0';
    return wcscpy_s(out, out_len, file) == 0;
}

// The process that owns the foreground window, for the focus filter (src/focus.rs): its file name without
// the extension, as both id and name. Returns 1 when found, 0 when no window is in front (while switching
// windows), -1 when the process cannot be read.
int32_t juke_front_app(char *id, size_t id_len, char *name, size_t name_len) {
    HWND window = GetForegroundWindow();
    if (window == NULL) return 0;
    DWORD pid = 0;
    GetWindowThreadProcessId(window, &pid);
    if (pid == 0) return 0;
    WCHAR file[1024];
    if (!process_name(pid, file, sizeof(file) / sizeof(file[0]))) return -1;
    if (!WideCharToMultiByte(CP_UTF8, 0, file, -1, id, (int) id_len, NULL, NULL)) return -1;
    if (!WideCharToMultiByte(CP_UTF8, 0, file, -1, name, (int) name_len, NULL, NULL)) return -1;
    return 1;
}

typedef struct {
    RECT rect;
    LONGLONG area;
} game_search;

static BOOL CALLBACK consider_window(HWND window, LPARAM param) {
    game_search *search = (game_search *) param;
    RECT r;
    // A minimized window sits at -32000,-32000
    if (!IsWindowVisible(window) || IsIconic(window) || !GetWindowRect(window, &r)) return TRUE;
    LONGLONG area = (LONGLONG) (r.right - r.left) * (r.bottom - r.top);
    if (area <= search->area) return TRUE;
    DWORD pid = 0;
    GetWindowThreadProcessId(window, &pid);
    WCHAR file[1024];
    if (!process_name(pid, file, sizeof(file) / sizeof(file[0])) || _wcsicmp(file, L"League of Legends") != 0) return TRUE;
    search->rect = r;
    search->area = area;
    return TRUE;
}

// Where the game is drawn: its largest visible window, in physical pixels of the virtual screen. The launcher
// (LeagueClientUx) is left out on purpose, it can sit on another display. Returns 1 when found, else 0.
int32_t juke_game_window(double rect[4]) {
    // Without this, a thread that is not DPI aware gets scaled coordinates
    DPI_AWARENESS_CONTEXT before = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    game_search search = {{0, 0, 0, 0}, 0};
    EnumWindows(consider_window, (LPARAM) &search);
    if (before != NULL) SetThreadDpiAwarenessContext(before);
    if (search.area <= 0) return 0;
    rect[0] = search.rect.left;
    rect[1] = search.rect.top;
    rect[2] = search.rect.right - search.rect.left;
    rect[3] = search.rect.bottom - search.rect.top;
    return 1;
}

// Shows the overlay at x,y (physical pixels) on top of everything, without activating it. Not done through
// Tauri, because tao shows a window with SW_SHOW from the second time on, which takes the focus from the game.
// The styles make clicks pass through, and keep the window out of the taskbar and Alt+Tab.
// Call on the thread that owns the window.
void juke_overlay_show(void *handle, int32_t x, int32_t y, double width, double height) {
    HWND window = (HWND) handle;
    LONG_PTR style = GetWindowLongPtrW(window, GWL_EXSTYLE);
    LONG_PTR wanted = (style | WS_EX_TRANSPARENT | WS_EX_LAYERED | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW) & ~(LONG_PTR) WS_EX_APPWINDOW;
    if (wanted != style) SetWindowLongPtrW(window, GWL_EXSTYLE, wanted);
    // Move first: on a display with another scale the window gets its new DPI, which decides the size
    SetWindowPos(window, HWND_TOPMOST, x, y, 0, 0, SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED);
    double scale = GetDpiForWindow(window) / 96.0;
    SetWindowPos(window, HWND_TOPMOST, x, y, (int) (width * scale + 0.5), (int) (height * scale + 0.5), SWP_NOACTIVATE | SWP_SHOWWINDOW);
}

void juke_overlay_hide(void *handle) {
    ShowWindow((HWND) handle, SW_HIDE);
}

// Launch at login: the per-user Run key, under the value name the Electron build used (its default
// AppUserModelId), so switching builds never leaves two entries. Returns 0 on success, else -1 with a message.
int32_t juke_login_item(int32_t enabled, char *error, size_t error_len) {
    static const WCHAR *key = L"Software\\Microsoft\\Windows\\CurrentVersion\\Run";
    static const WCHAR *value = L"electron.app.Juke APM";
    LSTATUS rc;
    if (enabled) {
        WCHAR command[1024];
        command[0] = L'"';
        DWORD len = GetModuleFileNameW(NULL, command + 1, 1000);
        if (len == 0 || len >= 1000) {
            snprintf(error, error_len, "no program path");
            return -1;
        }
        command[len + 1] = L'"';
        command[len + 2] = L'\0';
        rc = RegSetKeyValueW(HKEY_CURRENT_USER, key, value, REG_SZ, command, (len + 3) * sizeof(WCHAR));
    } else {
        rc = RegDeleteKeyValueW(HKEY_CURRENT_USER, key, value);
        if (rc == ERROR_FILE_NOT_FOUND) rc = ERROR_SUCCESS;
    }
    if (rc == ERROR_SUCCESS) return 0;
    snprintf(error, error_len, "registry error %ld", (long) rc);
    return -1;
}
#endif
