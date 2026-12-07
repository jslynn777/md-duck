// SPDX-License-Identifier: GPL-3.0-or-later
// Read only public AppKit properties in Electron's main process. No accessibility,
// screen capture, private selectors, observers, retained window handles or callbacks.
#import <AppKit/AppKit.h>
#include <node_api.h>
#include <algorithm>
#include <cstring>

namespace {
napi_value Fail(napi_env env, const char* code, bool type = false) {
  if (type) napi_throw_type_error(env, code, code);
  else napi_throw_error(env, code, code);
  return nullptr;
}
napi_value Null(napi_env env) { napi_value value; napi_get_null(env, &value); return value; }
void Number(napi_env env, napi_value object, const char* key, double number) {
  napi_value value; napi_create_double(env, number, &value); napi_set_named_property(env, object, key, value);
}
void Boolean(napi_env env, napi_value object, const char* key, bool boolean) {
  napi_value value; napi_get_boolean(env, boolean, &value); napi_set_named_property(env, object, key, value);
}
napi_value Rect(napi_env env, NSRect rect) {
  napi_value value; napi_create_object(env, &value);
  Number(env, value, "x", rect.origin.x); Number(env, value, "y", rect.origin.y);
  Number(env, value, "width", rect.size.width); Number(env, value, "height", rect.size.height);
  return value;
}
bool Handle(napi_env env, napi_callback_info info, uintptr_t* pointer) {
  size_t argc = 2; napi_value args[2];
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc != 1) {
    Fail(env, "ERR_NATIVE_WINDOW_HANDLE", true); return false;
  }
  bool buffer = false;
  if (napi_is_buffer(env, args[0], &buffer) != napi_ok || !buffer) { Fail(env, "ERR_NATIVE_WINDOW_HANDLE", true); return false; }
  void* data = nullptr; size_t length = 0;
  if (napi_get_buffer_info(env, args[0], &data, &length) != napi_ok || length != sizeof(uintptr_t)) {
    Fail(env, "ERR_NATIVE_WINDOW_HANDLE", true); return false;
  }
  std::memcpy(pointer, data, sizeof(uintptr_t));
  if (![NSThread isMainThread]) { Fail(env, "ERR_NATIVE_WINDOW_THREAD"); return false; }
  return true;
}
// A Buffer is not authority to dereference an arbitrary pointer. Match its numeric
// address against live content views owned by this application before messaging it.
NSWindow* FindWindow(uintptr_t pointer) {
  if (!pointer || !NSApp) return nil;
  for (NSWindow* window in NSApp.windows) {
    if (reinterpret_cast<uintptr_t>((__bridge void*)window.contentView) == pointer) return window;
  }
  return nil;
}
napi_value ReadWindowState(napi_env env, napi_callback_info info) {
  uintptr_t pointer = 0;
  if (!Handle(env, info, &pointer)) return nullptr;
  @autoreleasepool {
    @try {
      NSWindow* window = FindWindow(pointer);
      if (!window) return Null(env);
      NSView* view = window.contentView;
      NSWindowTabGroup* group = window.tabGroup;
      NSArray<NSWindow*>* members = group ? group.windows : @[window];
      NSRect layout = window.contentLayoutRect;
      NSRect layoutInView = [view convertRect:layout fromView:nil];
      NSRect bounds = view.bounds;
      double topInset = view.isFlipped ? NSMinY(layoutInView) - NSMinY(bounds) : NSMaxY(bounds) - NSMaxY(layoutInView);
      napi_value result, numbers; napi_create_object(env, &result);
      Number(env, result, "version", 1); Number(env, result, "windowNumber", window.windowNumber);
      Boolean(env, result, "tabBarVisible", group && group.isTabBarVisible);
      napi_create_array_with_length(env, members.count, &numbers);
      for (NSUInteger index = 0; index < members.count; index++) {
        napi_value number; napi_create_double(env, members[index].windowNumber, &number);
        napi_set_element(env, numbers, static_cast<uint32_t>(index), number);
      }
      napi_set_named_property(env, result, "groupWindowNumbers", numbers);
      if (group.selectedWindow) Number(env, result, "selectedWindowNumber", group.selectedWindow.windowNumber);
      else napi_set_named_property(env, result, "selectedWindowNumber", Null(env));
      napi_set_named_property(env, result, "contentBounds", Rect(env, bounds));
      napi_set_named_property(env, result, "contentLayoutRect", Rect(env, layout));
      napi_set_named_property(env, result, "contentLayoutRectInView", Rect(env, layoutInView));
      Number(env, result, "topInset", std::max(0.0, topInset));
      return result;
    } @catch (NSException* exception) { return Fail(env, "ERR_NATIVE_WINDOW_STATE"); }
  }
}

#ifdef MD_DUCK_WINDOW_STATE_TESTING
// Compiled only into an explicitly named temporary test binary. Never exported by
// the production bridge. Fixtures are hidden, prohibited from activating, and closed.
NSMutableArray<NSWindow*>* fixtures;
napi_value CreateTestWindow(napi_env env, napi_callback_info info) {
  if (![NSThread isMainThread]) return Fail(env, "ERR_NATIVE_WINDOW_THREAD");
  @autoreleasepool {
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
    NSWindow* window = [[NSWindow alloc] initWithContentRect:NSMakeRect(20, 20, 640, 480)
      styleMask:(NSWindowStyleMaskTitled | NSWindowStyleMaskResizable | NSWindowStyleMaskFullSizeContentView)
      backing:NSBackingStoreBuffered defer:NO];
    window.releasedWhenClosed = NO;
    window.titleVisibility = NSWindowTitleHidden;
    window.tabbingMode = NSWindowTabbingModeDisallowed;
    if (!fixtures) fixtures = [[NSMutableArray alloc] init];
    [fixtures addObject:window];
    uintptr_t pointer = reinterpret_cast<uintptr_t>((__bridge void*)window.contentView);
    napi_value result; napi_create_buffer_copy(env, sizeof(pointer), &pointer, nullptr, &result); return result;
  }
}
napi_value TestWindowInfo(napi_env env, napi_callback_info info) {
  uintptr_t pointer = 0; if (!Handle(env, info, &pointer)) return nullptr;
  @autoreleasepool {
    NSWindow* window = FindWindow(pointer);
    if (!window || ![fixtures containsObject:window]) return Null(env);
    napi_value result; napi_create_object(env, &result);
    Boolean(env, result, "visible", window.isVisible);
    napi_set_named_property(env, result, "frame", Rect(env, window.frame));
    return result;
  }
}
napi_value ResizeTestWindow(napi_env env, napi_callback_info info) {
  uintptr_t pointer = 0; if (!Handle(env, info, &pointer)) return nullptr;
  @autoreleasepool {
    NSWindow* window = FindWindow(pointer);
    if (window && [fixtures containsObject:window]) [window setContentSize:NSMakeSize(720, 540)];
    return Null(env);
  }
}
napi_value CloseTestWindow(napi_env env, napi_callback_info info) {
  uintptr_t pointer = 0; if (!Handle(env, info, &pointer)) return nullptr;
  @autoreleasepool {
    NSWindow* window = FindWindow(pointer);
    if (window && [fixtures containsObject:window]) { [window close]; [fixtures removeObject:window]; }
    return Null(env);
  }
}
#endif

napi_value Init(napi_env env, napi_value exports) {
  const napi_property_descriptor properties[] = {
    {"readWindowState", nullptr, ReadWindowState, nullptr, nullptr, nullptr, napi_default, nullptr},
#ifdef MD_DUCK_WINDOW_STATE_TESTING
    {"_createTestWindow", nullptr, CreateTestWindow, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"_testWindowInfo", nullptr, TestWindowInfo, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"_resizeTestWindow", nullptr, ResizeTestWindow, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"_closeTestWindow", nullptr, CloseTestWindow, nullptr, nullptr, nullptr, napi_default, nullptr},
#endif
  };
  napi_define_properties(env, exports, sizeof(properties) / sizeof(properties[0]), properties);
  return exports;
}
} // namespace
NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
