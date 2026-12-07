# Read-only macOS window state

`window-state.mm` is MD Duck source under GPL-3.0-or-later. It uses public AppKit and Node-API v8 only. It reads `NSWindow.tabGroup.isTabBarVisible`, native group members and `contentLayoutRect`; it does not implement a second tab-group model or mutate the application windows.

The main process passes the `NSView*` buffer from `BrowserWindow.getNativeWindowHandle()`. The module validates the Buffer size and main-thread access, then compares the address against `NSApp.windows` content views. It never sends an Objective-C message to the supplied address itself. A closed, unknown or null handle returns `null`. Never expose this module or native handles to renderer IPC.

```js
const bridge = require('/absolute/path/to/mac-window-state.node')
const state = bridge.readWindowState(window.getNativeWindowHandle())
// null, or { version: 1, windowNumber, tabBarVisible, groupWindowNumbers,
// selectedWindowNumber, contentBounds, contentLayoutRect,
// contentLayoutRectInView, topInset }
```

`contentLayoutRect` is in AppKit window coordinates. `contentLayoutRectInView` is converted into the Electron native content view's coordinates. `topInset` is the nonnegative distance from that view's top edge to its content layout, respecting flipped views. Use `tabBarVisible` as native truth; do not infer it from the number of windows or a JavaScript grouping cache.

## Build and packaging

Run after Electron/Vite writes the main bundle:

```sh
node scripts/build-mac-window-state.mjs
```

Or import `buildMacWindowState({ output, arch, nodeHeaders })` from that script. The default output is `out/main/native/mac-window-state.node`; `--output`, `--arch arm64|x64`, and `--node-headers` are supported. Non-macOS hosts skip the build. The script uses locally installed Node-API headers and the macOS SDK selected by `xcrun`; it does not download or redistribute either. `MD_DUCK_NODE_HEADERS` can name a headers directory. Node-API v8 avoids Electron/V8-specific ABI bindings. Only system AppKit, libc++/Objective-C and system runtime libraries are linked.

The output is ad-hoc signed and strictly verified, with a minimum macOS deployment target of 11.0. The app packager must include this file only on macOS, unpack `out/main/native/**` from ASAR, and sign nested native code together with the application. For a packaged CommonJS main bundle, `require(path.join(__dirname, 'native/mac-window-state.node'))` resolves via Electron's ASAR unpacking. The explicit physical path is `Contents/Resources/app.asar.unpacked/out/main/native/mac-window-state.node`. Windows packages must exclude `out/main/native/**` and must not load the bridge.

## Isolated tests

```sh
node --test scripts/build-mac-window-state.test.mjs
```

Tests compile production and fixture binaries into a temporary directory. Only the fixture binary contains test constructors. The fixture creates an activation-prohibited, hidden `NSWindow`, never calls `show`, and closes it before exiting. It verifies real AppKit geometry, repeated reads do not change visibility or frame, closed/forged handles are harmless, the production module has no fixture exports, and worker-thread calls fail. Native tab dragging and actual visible tab geometry remain separate Electron/CUA integration checks.
