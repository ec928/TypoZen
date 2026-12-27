# Detached Tabs Proposal, Design & Implementation Plan

**Status:** Second prototype, in `bin\` only (2026-12-27); not committed or released. The first was reverted: Section 7 has its lessons. Where this plan and the code differ, the code is right: `MoveSurface`, `HostActivated` and `TabOn` in `TypoZen_DetachedTabs.cs`  
**Date:** 2026-12-27  
**Goal:** Let the user detach tabs into separate visible windows (and re-dock them back into the main tab strip) so multiple documents can be viewed side by side — while keeping **one live WebView2 engine**, **zero JavaScript changes**, and **zero duplication** of tab, save, recovery, or session logic.

---

## 1. Core Idea: One Live Engine, Frozen Visual Illusion

Running multiple full `TypoZenWindow` / WebView2 instances would break single-instance IPC, create write races on `settings.json` / `bookmarks.json` / session & recovery files, and multiply Chromium and PDF.js memory usage.

Instead, TypoZen keeps **exactly one active tab and one live `_webViewPanel` at any time**:

- **The active window** (either the main window or one detached window) hosts the real `_webViewPanel` (`_webView`, `_pdfWebView`, `_nativeWebView`, `_libraryWebView`). Typing, scrolling, selection, Find, undo, and shortcuts work identically to today.
- **Every inactive visible window** displays a pixel-accurate **frozen snapshot** (`BitmapSource` captured via `CoreWebView2.CapturePreviewAsync`, already proven in `TypoZen_DebugCapture.cs`) inside a lightweight WPF `Image`.
- **Clicking or activating any inactive window** freezes the outgoing window, reparents `_webViewPanel` into the incoming window, and runs the **existing `SwitchToTab` / `LeaveTab` / `ShowTab`** pipeline.

### Why this fits TypoZen with minimal code

| Existing piece | Location | How it is reused untouched |
| --- | --- | --- |
| Single surface panel | `TypoZen_App.cs` (`_webViewPanel`) | All four WebViews already live inside one WinForms `Panel`. Only one panel ever moves. |
| WebView snapshot | `TypoZen_DebugCapture.cs` (`CapturePreviewAsync`) | Captures the exact rendered pixels of whichever WebView is visible, in memory (Privacy Mode safe). |
| Serialized tab queue | `TypoZen_Documents.cs` (`WaitsItsTurn`, `BeginTabOp`/`EndTabOp`) | Prevents racing switches, rapid click ping-pong, and lost edits. |
| Single display choke point | `TypoZen_Documents.cs` (`ShowTab`) | Every switch, open, close, reload, and restore already ends in `ShowTab`. |
| Tab header refresh | `TypoZen_TabStrip.cs` (`RebuildTabStrip`) | Every dirty, save, rename, and disk-reload path already calls `RebuildTabStrip`. |
| Tab drag tracking | `TypoZen_TabStrip.cs` (`WireTabDrag`) | Already captures the mouse and tracks pointer deltas; tear-off adds a vertical threshold. |

**Zero-cost invariant for docked use:** When no tabs are detached (or when switching between two docked tabs in the main window), the target host is already the current host — no snapshot is captured, no reparenting happens, and existing behaviour is 100% unchanged.

---

## 2. Architecture & Design

### 2.1 Data Model

Add two fields — no parallel tab list, no separate document manager:

1. On `DocTab` (`TypoZen_App.cs`):
   ```csharp
   public DetachedTabWindow DetachedHost;   // null = docked in main window
   ```
   Detached tabs **stay inside `_tabs`**, kept at the **end** of the list after all docked tabs (`0 .. D-1` docked in visual strip order; `D .. N-1` detached in detach order). Because they remain in `_tabs`, `GetDirtyTabs()`, `Ctrl+Tab`, `IndexOfTabPath()`, disk watchers, crash recovery, and `PersistTabSession()` continue to cover every open document automatically — while docked tabs stay a contiguous prefix matching `_tabChips[0 .. D-1]` 1-to-1.

2. On `TypoZenWindow`:
   ```csharp
   private DocTab _lastDockedTab;           // last docked tab shown in the main window
   private IDocSurfaceHost _currentHost;    // window currently holding _webViewPanel
   ```
   `_lastDockedTab` ensures that when the user clicks back into the inactive main window (or Alt+Tabs to it), the main window restores the docked tab it was showing rather than jumping to `_tabs[0]`.

### 2.2 Uniform Surface Host (`IDocSurfaceHost`)

Both `TypoZenWindow` (inside `webViewContainer`) and every `DetachedTabWindow` expose the exact same surface slot:

```csharp
internal interface IDocSurfaceHost
{
    Window Window { get; }
    WinForms.Panel HostSlot { get; }         // Dock=Fill panel inside a permanent WindowsFormsHost
    void SetFrozenSnapshot(BitmapSource bmp);
    void ShowLiveSurface(bool coverUntilPainted);
    void RevealLiveSurface();
    void ShowFrozenSurface();
}
```

#### Critical Win32 / WPF Rules for the Surface Host

1. **Never move the `WindowsFormsHost` between WPF windows.** Detaching a `WindowsFormsHost` from a WPF visual tree tears down its `HwndHost` wrapper and risks destroying child HWNDs. Instead, each window owns its own permanent `WindowsFormsHost` containing an empty WinForms `Panel` (`HostSlot`), and `_webViewPanel` moves between slots via `target.HostSlot.Controls.Add(_webViewPanel)` (Win32 `SetParent`, which keeps `_webViewPanel` and all `CoreWebView2` controllers alive).
2. **Avoid the WPF airspace & `0×0` layout traps during swaps:**
   - **Outgoing window:** Capture `CapturePreviewAsync` → assign to its WPF `Image` and show it → move `_webViewPanel` out → collapse outgoing `WindowsFormsHost`. Because the `Image` is already drawn underneath, outgoing freeze has **zero flash**.
   - **Incoming window:** Do **not** leave incoming `WindowsFormsHost` at `Visibility.Collapsed` while `ShowTab` loads — `Collapsed` gives `_webView` a `0×0` layout rect. Instead, make incoming `WindowsFormsHost` visible at full size *before* `ShowText`/`ShowBook`/`ShowPdf` runs so the document lays out **once** at the target window's exact width/height.
   - To prevent the outgoing window's text from briefly flashing inside the incoming window for ~40–80 ms while the new document paints, keep a lightweight WinForms `PictureBox` (`Dock = Fill`, holding the incoming window's previous frozen bitmap or `_currentThemeBg`) inside `HostSlot` on top of `_webViewPanel` until the new tab finishes painting (or a 200 ms safety timer expires), then hide the `PictureBox`.
3. **Never set `detachedWindow.Owner = mainWindow`.** In Windows, an owned window is permanently forced on top of its owner in Z-order — the main window could never come in front of a detached window. Leave `Owner = null` so main and detached windows are independent peers (overlap freely, appear in Alt+Tab and the taskbar), and close detached windows explicitly when the main window exits.
4. **Keep the 6 px `WindowChrome` resize inset on `DetachedTabWindow`.** Reuse the same `WindowChrome` + 6 px container margin pattern as `ApplyNotepadTitleChrome()` in `TypoZen_App.cs`; without that WPF border strip around `WindowsFormsHost`, Win32 swallows edge hits and left/right/bottom resizing breaks.

### 2.3 Minimal Chrome for `DetachedTabWindow`

To avoid duplicating menus, toolbars, status bars, or sidebar state, a `DetachedTabWindow` is a **chrome-light document frame**:

- **Title bar (~32 px, themed to match current TypoZen theme):**
  - Document title + dirty dot (`•`) — updated automatically from `RebuildTabStrip()`.
  - **Dock** button (re-docks the tab back into the main strip).
  - Standard Minimize / Maximize / Close (`X`) buttons.
  - Empty title-bar space supports native drag, double-click maximize, Windows Aero Snap, and drag-over-main-tab-strip to re-dock.
- **Content area:** The `IDocSurfaceHost` grid (frozen `Image` + `WindowsFormsHost`/`HostSlot` with 6 px resize inset).
- **No menu bar, toolbar, status bar, or tab strip.** Keyboard shortcuts (`Ctrl+S`, `Ctrl+F`, `Ctrl+Z`, `Ctrl+W`, `Ctrl+Tab`, zoom, etc.) work inside detached windows via the page's own JS listeners and the shared host key filter. Main-window menus always act on the main window's tab.

### 2.4 Single Host-Switch Path (Inside `ShowTab`)

Because `ShowTab(DocTab tab, string book = null)` in `TypoZen_Documents.cs` is already `async void` and already wrapped in `BeginTabOp()` / `EndTabOp()`, host switching lives in **one method** called right at the start of `ShowTab`:

```text
ShowTab(tab):
  targetHost = tab.DetachedHost ?? _mainHost
  if targetHost != _currentHost:
      await MoveSurfaceToHostAsync(targetHost)
        1. Snapshot _currentHost via ActiveSurfaceView().CoreWebView2.CapturePreviewAsync(...)
           (bounded by 250 ms timeout; on timeout/error, fall back to solid theme bg — never block switch)
        2. _currentHost.SetFrozenSnapshot(bmp); _currentHost.ShowFrozenSurface()
        3. targetHost.ShowLiveSurface(coverUntilPainted: true)
        4. targetHost.HostSlot.Controls.Add(_webViewPanel)
        5. Nudge active WebView2 bounds / NotifyParentWindowPositionChanged if needed
        6. _currentHost = targetHost
        7. If !targetHost.Window.IsActive, activate/bring targetHost.Window to front
  ... existing ShowTab body unchanged ...
  (RevealLiveSurface once document paints / load_done / immediately for cached surface, with 200 ms fallback timer)
```

**Why this single hook handles every path automatically:**
- Clicking a detached window → activates it → calls `SwitchToTab(detachedIdx)` → `LeaveTab()` → `ShowTab(detachedTab)` → freezes main, moves panel to detached.
- Clicking the inactive main window → activates it → calls `SwitchToTab(_lastDockedTab)` → freezes detached, moves panel to main.
- `Ctrl+Tab` → calls `SwitchToTab(nextIdx)` → moves panel and brings the owning window forward.
- Explorer double-click on a file already open in a detached window → `OpenInTab` → `ShowTab(existingTab)` → activates that detached window.
- Closing the active detached tab → `CloseTabAt` → `RemoveTab` → `ShowTab(nextTab)` → moves panel back to main (or next tab's host) before destroying the closed `DetachedTabWindow`.
- Switching between a detached Markdown tab (`_webView`) and a docked PDF tab (`_pdfWebView`) → they already use distinct WebViews inside `_webViewPanel`, so neither document even reloads!

---

## 3. Interaction Rules & Subtle Edge Cases

Every edge case below was traced against the current codebase and has a specific, small guard:

### 3.1 Activation & Scrolling: Click or Mouse-Wheel to Wake (Never Hover)
- **Hover does nothing:** Moving the pointer over an inactive window (main or detached) must never steal focus, raise Z-order, or trigger a tab switch.
- **Click wakes:** Clicking anywhere in an inactive window activates it and moves `_webViewPanel` to it.
- **Mouse-wheel wakes:** Spinning the mouse wheel over an inactive window's frozen snapshot (`PreviewMouseWheel` on the WPF `Image` — delivered by Windows 10/11 even when inactive) activates that window so the user can scroll immediately without hitting a dead surface. *(Note: waking the window moves active keyboard focus to it, so the user clicks back before typing in another window.)*

### 3.2 Clicking a Tab Pill in an Inactive Main Window (Avoid Double Switch)
When detached Window C is active and the user clicks **Tab A's pill** in the inactive main window (whose frozen image currently shows Tab B):
1. Windows fires `TypoZenWindow.Activated` on `WM_LBUTTONDOWN` *before* Tab A's pill receives `MouseLeftButtonUp`.
2. If `Window_Activated` eagerly ran `SwitchToTab(_lastDockedTab)`, the app would double-switch `C → B → A`.

**Fix:** In `Window_Activated`, if `ActiveTab()?.DetachedHost != null`, schedule the restore of `_lastDockedTab` via `Dispatcher.BeginInvoke(DispatcherPriority.Input)` and abort it if `_tabDragFrom >= 0` (user clicked/pressed a tab pill), `_tabOpInProgress`, or a tab switch already moved focus back to a docked tab. Clicking the frozen snapshot, title bar, menu bar, or pressing `Alt+Tab` restores `_lastDockedTab` cleanly; clicking Tab A's pill switches directly `C → A`.

### 3.3 `Ctrl+Tab`, `Alt+Tab`, and Tab Strip Order
- **`Ctrl+Tab` / `Ctrl+Shift+Tab` (`CycleTab` in `TypoZen_App.cs`):** Moving a newly detached tab to the **end** of `_tabs` guarantees all docked tabs stay contiguous at `0 .. D-1` and detached tabs sit at `D .. N-1` in detach order. Cycling with `Ctrl+Tab` walks cleanly through every docked tab left-to-right first, then visits detached windows at the end (never jumping out to another window in the middle of the strip), and wraps back to index 0.
- **Re-docking (`RedockTab`):** Moves the tab back into the docked prefix (at the dropped slot if dragged onto the strip, or at index `D` — end of the docked strip — when clicking the Dock button).
- **Strip indexing stays 1-to-1:** Because docked tabs are always `_tabs[0 .. D-1]`, `_tabChips[i]` still maps directly to `_tabs[i]` for every docked tab, keeping `TabDropSlot` and `MoveTabToSlot` trivial (simply clamp `MoveTabToSlot` to `0 .. D`).
- **`Alt+Tab` (Windows OS switcher):** Managed by Windows in native **Most-Recently-Used (MRU)** window order. Because `DetachedTabWindow.Owner` is `null`, detaching a tab immediately puts the main window next in `Alt+Tab`, so a single `Alt+Tab` toggles straight back and forth between the active detached window and the main window.

### 3.4 Drag-to-Detach, Tear-Off & Drag-to-Redock
- **Any docked tab can be detached (including the last one):**
  - If other docked tabs remain, the main window switches to the next available docked tab (same neighbour rule as closing/switching a tab).
  - If the last docked tab is detached, the main window simply opens a fresh blank untitled tab (`AddTab()` at index 0 — identical to startup or closing the last tab). No special placeholder UI and no "minimum 2 tabs" restriction.
  - **Active-tab tear-off flow:** When tearing off the *currently active* tab, first switch the main window to its next available docked tab (or fresh blank tab), wait briefly for it to paint so its frozen snapshot is real, then move `_webViewPanel` to the new `DetachedTabWindow` and show the detached tab live. When detaching a *background* (inactive) docked tab, the main window is already painted — snapshot it immediately and load the detached tab live into the new window.
- **Vertical tear-off in `WireTabDrag`:** Today `WireTabDrag` only enters drag mode on horizontal movement (`MinimumHorizontalDragDistance`). Check **both** horizontal and vertical drag thresholds; if vertical distance from `_tabDragStart.Y` exceeds `42 px`, end strip reorder, call `DetachTab(tab, screenCursorPos)`, and place the new detached window's title bar under the cursor.
- **Re-docking:**
  1. Click the **Dock** button on the detached title bar → calls `RedockTab(tab, insertSlot: null)`, appending it as the **last docked tab** (index `D`, right end of the docked strip, still ahead of any other detached tabs).
  2. Drag a detached window's title bar and release over the main window's tab-bar screen rect → hit-test on drag-end (`WM_EXITSIZEMOVE` or title-bar mouse-up) → calls `RedockTab(tab, TabDropSlot(x))`, inserting it at the exact slot where the user dropped it (or at index `D` if dropped on empty space to the right of the tabs).

### 3.5 Keyboard Filter, Shortcuts, and Menus (`OnThreadPreprocessMessage`)
- In `TypoZen_App.cs` line 2326, change `if (!IsActive) return;` to `if (!IsActive && !IsAnyDetachedWindowActive()) return;`.
- Skip `ShowMenuKeyCues` and `Alt+letter` menu activation when a detached window is active (detached windows have no menu bar, so pressing `Alt` must not open menus on the background main window).
- `Ctrl+W` while a detached window is active calls `CloseTabAt(_activeTabIndex)` as usual, closing that detached tab (and its frame).

### 3.6 Window Geometry, Sizing, Closing, Fullscreen, Library, and Dialogs
- **Initial detached window size:** Identical to the main window's current size (`ActualWidth × ActualHeight`).
- **`View > Reset View Settings` (`ResetViewSettings()` in `TypoZen_App.cs` line 7644):** In addition to resetting the main window via `ApplyDefaultWindowBounds()`, also restore every open `DetachedTabWindow` to `WindowState.Normal` and resize it to the same default window size.
- **`FitWindowToTab` / `ApplyColumnWindowGeometry` (`TypoZen_App.cs` line 5599):** Return immediately when `ActiveTab()?.DetachedHost != null`. User-placed detached windows must never jump size or resize the main window on tab switch.
- **Minimizing & inactive visuals:** Because `DetachedTabWindow.Owner` is `null`, minimizing the main window leaves detached windows visible independently. Inactive document snapshots remain at full brightness (no dimming veil over text); only the inactive window's title-bar text mutes subtly like standard Windows chrome.
- **`Ctrl+N` / `Ctrl+O` while a detached window is active:** Always opens the new/opened tab **docked in the main window** (bringing the main window forward), keeping every detached window strictly single-tab.
- **`IsReusableEmptyUntitled` (`TypoZen_Documents.cs` line 121):** Require `tab.DetachedHost == null` so opening a file from Explorer or `File → Open` opens in the main window instead of hijacking a detached scratch window.
- **Fullscreen (`F11`) / Zen Mode (`F12`):** Keep main-window-only in v1 (no-op when a detached window is active) to avoid duplicating fullscreen state tracking.
- **Library (`Ctrl+L`):** Always opens in the main window (if triggered while a detached window is active, activates main window first and opens Library as usual).
- **Read Aloud:** `LeaveTab` / `ShowSurface` already stops narration on tab switch; no detached-specific audio logic needed.
- **Theme changes (`ApplyTheme`):** Loop over detached windows and update their title-bar brushes, text color, and background brush. (Existing frozen snapshots keep their old theme until that window is next activated; acceptable for v1.)
- **Closing a detached window (`X`):** Closes the tab via existing `CloseTabAt(idx)` (prompting to save if dirty), consistent with docked tabs. Because `LeaveTab()` already synced an inactive detached tab's text into `tab.Content`, closing an inactive detached window prompts/saves **without activating it or moving `_webViewPanel`**.
- **Closing the last docked tab while detached windows are open:** Same rule as detaching the last docked tab — `EnsureAtLeastOneDockedTab()` creates a fresh blank untitled tab in the main window (identical to closing the last tab today), leaving detached windows untouched.
- **Closing the main window (`TypoZenWindow_Closing`):**
  - Also guard `_tabOpInProgress` alongside `_scriptBlockDepth > 0` so an in-flight `CapturePreviewAsync` never races app exit.
  - Existing `TakeActiveTab(5000)` + `GetDirtyTabs()` already handles dirty detached tabs seamlessly (including the currently active detached tab!).
  - If the user clicks Cancel on any prompt, `e.Cancel = true` leaves all detached windows intact.
  - Once exit is confirmed (in `TypoZenWindow.Closed` or after prompts succeed with `e.Cancel == false`), silently close all `DetachedTabWindow`s via `ForceClose()` (bypassing per-window `CloseTabAt`).
- **Session persistence (`PersistTabSession`):** In v1, keep session persistence unchanged — all tabs reopen docked in the main window on next launch (zero session schema risk). Persisting detached bounds can be evaluated later only if needed.

---

## 4. Honest Trade-Offs (Accepted by Design)

These are inherent to the single-engine frozen-illusion model and should be accepted upfront rather than papered over with complexity:

1. **Inactive windows wake on click or mouse-wheel (never hover), which moves active focus to that window.** Unlike two separate OS apps where scrolling an inactive window leaves keyboard focus in the original app, wheel-waking a detached TypoZen window moves the live `_webViewPanel` (and keyboard focus) to it, so you click back into your writing window before typing again. Text selection likewise requires clicking first.
2. **Brief switch latency on click:** Expect ~60–150 ms for Markdown tabs (`CapturePreviewAsync` + `LeaveTab` + `ShowTab`), and longer for large ePubs or heavy PDFs (identical to switching tabs today, except the old frozen snapshot remains visible until ready).
3. **Resizing an inactive window** does not reflow text until it activates — on Windows, grabbing a window border activates the window immediately, so this resolves itself naturally.
4. **One window per open tab** (two *different* open files side by side, not two independent split views of the exact same `DocTab`).

---

## 5. Phased Implementation Plan

### Phase 0 — 15–30 Minute Feasibility Spike (Go / No-Go Gate)

**Do this before writing any drag-and-drop or chrome polish.** Add a temporary **"Pop out tab"** item to the tab context menu that opens a plain WPF window with a `WindowsFormsHost` + `HostSlot` + `Image` and swaps `_webViewPanel` via `CapturePreviewAsync` + `HostSlot.Controls.Add(_webViewPanel)`.

**Pass/Fail checklist (all must pass on Windows with current WebView2 runtime):**
1. **Controller survival:** Reparenting `_webViewPanel` 20 times back and forth does not dispose `CoreWebView2`, trigger `ProcessFailed`, or drop the editor DOM.
2. **Input & focus:** Typing, Backspace, arrows, IME/accent keys, `Ctrl+S`, `Ctrl+F`, `Ctrl+Z`, right-click context menu, and mouse wheel all work immediately after clicking into a detached window and back into the main window.
3. **Mixed DPI / multi-monitor:** Dragging the detached window onto a second monitor with a different DPI scale (e.g., 100% ↔ 150%) renders sharply and reports accurate mouse hit-testing / caret click positions.
4. **No cross-window flash:** Clicking from Window A to Window B does not flash Window A's text inside Window B; Window A freezes cleanly with no white blink.
5. **All surfaces:** Detaching and switching works for Markdown (Preview + Source), ePub/Word, PDF (`_pdfWebView`), and Image/HTML (`_nativeWebView`).
6. **Subjective feel:** The ~100 ms Markdown handoff feels crisp enough for real side-by-side reference/editing work.

*If `SetParent` causes WebView2 focus, DPI, or rendering corruption that cannot be fixed cleanly with `NotifyParentWindowPositionChanged` / bounds refresh, stop here with minimal sunk cost.*

---

### Phase 1 — Core Detached Window Lifecycle (~250–350 lines of C#)

**New files (also add to `TypoZen.csproj` and check `Build_TypoZen.ps1`, `Build_TypoZen_NoTest.ps1`, `tools\Build-Portable.ps1`):**
- `DetachedTabWindow.cs` (~160 lines): Chrome-light themed WPF `Window` implementing `IDocSurfaceHost` (6 px `WindowChrome`, title + dirty dot + Dock/Min/Max/Close buttons, `Image` + `WindowsFormsHost`/`HostSlot` + transition `PictureBox`, `ForceClose()`, `ApplyTheme(...)`, `UpdateHeader(...)`).
- `TypoZen_DetachedTabs.cs` (~180 lines): Partial class on `TypoZenWindow` containing:
  - `_mainHost` adapter (`IDocSurfaceHost` around existing `webViewContainer`), `_currentHost`, `_lastDockedTab`.
  - `MoveSurfaceToHostAsync(IDocSurfaceHost target)` + bounded `CaptureHostSnapshotAsync()`.
  - `DetachTab(DocTab tab, Point? screenPos)` and `RedockTab(DocTab tab, int? insertSlot)`.
  - `HandleHostWindowActivated(IDocSurfaceHost host)` with deferred `_lastDockedTab` restore.
  - `CloseAllDetachedWindowsForExit()` and `ApplyThemeToDetachedWindows(...)`.

**Targeted edits to existing files (minimal, surgical):**
- `TypoZen_App.cs`:
  - Add `DetachedHost` field to `DocTab`.
  - Wrap `webViewContainer` in `_mainHost` during `InitializeWebViewAsync()`.
  - Update `OnThreadPreprocessMessage` active-window check + skip `Alt` menu cues when a detached window is active.
  - Guard `FitWindowToTab` / `ApplyColumnWindowGeometry` when `ActiveTab()?.DetachedHost != null`.
  - In `ResetViewSettings()` (`View > Reset View Settings`), also reset every open `DetachedTabWindow` to `WindowState.Normal` and the default window size.
  - Guard `TypoZenWindow_Closing` for `_tabOpInProgress`, and call `CloseAllDetachedWindowsForExit()` on confirmed close.
  - Call `ApplyThemeToDetachedWindows` at the end of `ApplyTheme`.
  - Update `Window_Activated` to route through `HandleHostWindowActivated(_mainHost)`.
- `TypoZen_Documents.cs`:
  - Call `await MoveSurfaceToHostAsync(targetHost)` at the top of `ShowTab(tab)` when `targetHost != _currentHost`, and `RevealLiveSurface()` once ready.
  - Update `_lastDockedTab` when showing a docked tab.
  - Guard `IsReusableEmptyUntitled` with `tab.DetachedHost == null`.
  - In `RemoveTab`: if the removed tab had a `DetachedHost`, close its `DetachedTabWindow` via `ForceClose()` after moving `_webViewPanel` away.
- `TypoZen_TabStrip.cs`:
  - Skip detached tabs (indices `>= D`) when building main strip chips; clamp `MoveTabToSlot` to `0 .. D` so docked tabs remain a contiguous prefix of `_tabs`.
  - Update every `DetachedTabWindow`'s title & dirty dot inside `RebuildTabStrip()`.
  - Add **"Detach tab to window"** to the tab right-click menu.
- `TypoZen_Documents.cs` (`NewTab` / `AddTab` / `EnsureAtLeastOneDockedTab`):
  - Insert new docked tabs at index `D` (end of the docked prefix, before any detached tabs) rather than `_tabs.Add(...)`, preserving the `docked first, detached last` invariant.
  - Ensure the main window always has at least one docked tab (creating a fresh blank untitled tab if the last docked tab is detached or closed).

---

### Phase 2 — Drag-to-Detach & Drag-to-Redock (~100 lines of C#)

1. **Vertical tear-off in `WireTabDrag` (`TypoZen_TabStrip.cs`):**
   - Start drag on either horizontal or vertical drag threshold.
   - When `Math.Abs(p.Y - _tabDragStart.Y) > 42`, end strip drag and call `DetachTab(tab, cursorScreenPos)`.
   - Position the newly spawned `DetachedTabWindow` with its title bar centered under the pointer.
2. **Drag-to-redock from `DetachedTabWindow`:**
   - When a title-bar move finishes (`WM_EXITSIZEMOVE` / mouse release), check whether the cursor is inside the main window's `tabBar` screen rect (while the main window is visible and not minimized).
   - If inside, call `RedockTab(tab, slot)` at the hovered strip slot; optionally highlight the main tab strip's `TabDropMarker` while dragging over it.

---

### Phase 3 — Verification (Aligned with `docs/testing-strategy.md`)

1. Run `node tests/run-gate.mjs` (verifies single-owner / error-handling invariants in `one-path-selftest.mjs` and zero regressions).
2. Add detached-tab moves directly into `tests/app-chaos-fuzz.mjs` (never a separate test file):
   - Detach a tab → edit in detached window → click main window → verify detached tab's edits survived and main tab is intact → switch back → verify caret/text → dirty close + Cancel → re-dock → verify strip order and clean exit.
3. Manual 2-minute check: tear-off drag, Dock button, drag-back-to-strip, Markdown + PDF side by side, theme switch while detached, mixed-DPI monitor move, and closing the main window with a dirty detached tab.

---

## 6. Estimated Footprint

| Area | Change size |
| --- | --- |
| `js/modules/*.js` | **0 lines** |
| `DetachedTabWindow.cs` | ~160 lines (new) |
| `TypoZen_DetachedTabs.cs` | ~180 lines (new) |
| Edits to `TypoZen_App.cs`, `TypoZen_Documents.cs`, `TypoZen_TabStrip.cs`, `TypoZen.csproj` | ~80–120 lines |
| **Total** | **~420–460 lines of C#** |

---

## 7. Lessons Learned from the 2026-12-27 Spike (Reverted)

A first prototype was built against `0.40.0` (`36c3a83`) and reverted cleanly. The spike proved one major positive — **reparenting `_webViewPanel` across two top-level WPF windows via WinForms `Controls.Add` (`SetParent`) keeps `CoreWebView2` alive and interactive** — and exposed seven concrete mistakes that any future implementation must design out from the start.

### Process mistakes (why the spike went off the rails)
1. **Skipped the Phase 0 spike and built Phases 0–2 in one shot.** Implementing ~600 lines of custom chrome, drag-detach, drag-redock, wake deferral, and cover hacks before proving the minimal two-window surface swap made every bug compound across four files at once.
2. **Handed untested multi-window behaviour to the user.** Only the single-window smoke test (`core-smoke-app.mjs`) was run; none of detach, cross-window switch, re-dock, close, or exit/restart session preservation were verified automatically before asking the user to test `bin\TypoZen.exe`.
3. **Patched symptoms with flag-piling instead of fixing entity ownership.** Adding `SuspendWake`, `SuppressWakeBriefly`, `ScheduleMainWindowRestoreIfDetached`, and three different cover mechanisms (`PictureBox`, `Visibility.Hidden`, off-clip `Top = +4000`) papered over the lack of a clean window/surface/tab state machine.

### Technical & architectural traps discovered
1. **Never unload/reload the active tab just to detach it.** Trying to switch the main window to the next tab (e.g. a 2-page ePub) *during* active-tab detach caused double document loads, resized the main window before the detached window copied its size, and made the detached window visibly morph into the ePub and back. **Rule:** detaching the active tab must move the already-live `_webViewPanel` straight into the detached window with zero unload/reload.
2. **Win32 DirectComposition + Chromium swapchain defeats naive transition covers:**
   - A WinForms `PictureBox` sibling inside `HostSlot` **cannot** cover WebView2 — Chromium's DirectComposition visual composites above GDI siblings.
   - `WindowsFormsHost.Visibility = Visibility.Hidden` (`SW_HIDE`) hides DComp, **but** Chromium stops compositing new GPU frames while hidden, so on `SW_SHOW` DWM briefly displays Chromium's stale pre-hide GPU swapchain frame (the outgoing document!) before the new frame commits.
   - Any future cross-window switch must either keep WebView2 un-occluded while clipped off-rect until the incoming frame has genuinely composited, or verify via real screenshots that zero outgoing-document frames bleed into the incoming window.
3. **Entity separation in `TypoZenWindow` is still single-window.** `_viewColumns`, `_viewMode`, `_viewScroll`, `_prefs.IsTwoCol`, `_prefs.IsCode`, `_currentFilePath`, `_isDirty`, and `Window_Activated` all assume one window owns one active tab:
   - Loading or switching a tab in the main window mutated shared layout/column globals (`ShowColumns`, `_prefs.IsTwoCol`, `FitWindowToTab`) in ways that leaked across to detached windows and broke window-size restoration on re-dock.
   - Removing a detached tab via `EvacuateWebViewFromClosingHost` set `_currentHost = _mainHost` *before* `ShowTab`, making `ShowTab` see `hostChanged == false` and skip both geometry reconciliation and surface reveal.
   - Before adding detached windows again, **window geometry (`_prefs.IsTwoCol`/`_prefs.IsCode`/`ShowColumns`) and surface ownership must be cleanly scoped to the main window vs. a detached window** — never mutated by the wrong window.
4. **Never call `Window.Close()` re-entrantly inside a WPF `Closing` handler.** Routing a detached window's `X` synchronously from `Closing` into `CloseTabAt` → `ForceClose()` threw `InvalidOperationException` ("Cannot call Close while a Window is closing"), which both left a blank zombie window on first click *and* tripped `App_DispatcherUnhandledException` → `Program.DocumentStateSuspect = true`, silently disabling `PersistTabSession()` for the rest of that run. Always defer `CloseTabAt` off `Closing` (or bind the custom `X` button directly to `CloseTabAt` and only defer OS/Alt+F4 `Closing`).
5. **Tear-off drag must check all four directions and monitor DPI:**
   - Near the top of the screen, upward travel is bounded by the monitor edge (`< 42 px`), so upward tear-off needs a tight threshold (`p.Y < -12`), and sideways tear-off must trigger when crossing the main window's left/right edges.
   - Converting screen cursor coordinates with the *main window's* DPI misplaces detached windows dragged onto a mixed-DPI second monitor.
6. **Guard `TypoZen.csproj` fallback references properly.** Don't hardcode `$(FrameworkPathOverride)\Facades\System.Runtime.dll` without checking `$(FrameworkPathOverride) != ''`, and keep `TypoZen.csproj` changes minimal and separate from feature work.
7. **Always test exit + restart session preservation explicitly.** Every detach/close/exit path must verify `tabs_session.txt` still holds all expected tabs on restart (and that no unhandled exception sets `DocumentStateSuspect = true`).
