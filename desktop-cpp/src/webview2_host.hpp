#pragma once
#include <windows.h>
#include <unknwn.h>
#include <string>

// Minimal self-contained WebView2 COM ABI bindings so desktop-cpp compiles cleanly
// with MSVC OR MinGW-w64 without external NuGet/SDK headers, using WebView2Loader.dll
// (or graceful fallback to Edge/Chrome --app window if WebView2Loader.dll is absent).

namespace amh {

struct ICoreWebView2;
struct ICoreWebView2Controller;
struct ICoreWebView2Environment;
struct ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler;
struct ICoreWebView2CreateCoreWebView2ControllerCompletedHandler;

typedef HRESULT (STDMETHODCALLTYPE *PFN_CreateCoreWebView2EnvironmentWithOptions)(
  PCWSTR browserExecutableFolder,
  PCWSTR userDataFolder,
  void* environmentOptions,
  ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler* environmentCreatedHandler
);

struct ICoreWebView2CreateCoreWebView2ControllerCompletedHandler : public IUnknown {
  virtual HRESULT STDMETHODCALLTYPE Invoke(HRESULT errorCode, ICoreWebView2Controller* createdController) = 0;
};

struct ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler : public IUnknown {
  virtual HRESULT STDMETHODCALLTYPE Invoke(HRESULT errorCode, ICoreWebView2Environment* createdEnvironment) = 0;
};

struct ICoreWebView2Environment : public IUnknown {
  virtual HRESULT STDMETHODCALLTYPE CreateCoreWebView2Controller(
    HWND parentWindow,
    ICoreWebView2CreateCoreWebView2ControllerCompletedHandler* handler
  ) = 0;
};

struct ICoreWebView2Settings : public IUnknown {
  virtual HRESULT STDMETHODCALLTYPE get_IsScriptEnabled(BOOL*) = 0;
  virtual HRESULT STDMETHODCALLTYPE put_IsScriptEnabled(BOOL) = 0;
  virtual HRESULT STDMETHODCALLTYPE get_IsWebMessageEnabled(BOOL*) = 0;
  virtual HRESULT STDMETHODCALLTYPE put_IsWebMessageEnabled(BOOL) = 0;
  virtual HRESULT STDMETHODCALLTYPE get_AreDefaultScriptDialogsEnabled(BOOL*) = 0;
  virtual HRESULT STDMETHODCALLTYPE put_AreDefaultScriptDialogsEnabled(BOOL) = 0;
  virtual HRESULT STDMETHODCALLTYPE get_IsStatusBarEnabled(BOOL*) = 0;
  virtual HRESULT STDMETHODCALLTYPE put_IsStatusBarEnabled(BOOL) = 0;
  virtual HRESULT STDMETHODCALLTYPE get_AreDevToolsEnabled(BOOL*) = 0;
  virtual HRESULT STDMETHODCALLTYPE put_AreDevToolsEnabled(BOOL) = 0;
  virtual HRESULT STDMETHODCALLTYPE get_AreDefaultContextMenusEnabled(BOOL*) = 0;
  virtual HRESULT STDMETHODCALLTYPE put_AreDefaultContextMenusEnabled(BOOL) = 0;
  virtual HRESULT STDMETHODCALLTYPE get_AreHostObjectsAllowed(BOOL*) = 0;
  virtual HRESULT STDMETHODCALLTYPE put_AreHostObjectsAllowed(BOOL) = 0;
  virtual HRESULT STDMETHODCALLTYPE get_IsZoomControlEnabled(BOOL*) = 0;
  virtual HRESULT STDMETHODCALLTYPE put_IsZoomControlEnabled(BOOL) = 0;
  virtual HRESULT STDMETHODCALLTYPE get_IsBuiltInErrorPageEnabled(BOOL*) = 0;
  virtual HRESULT STDMETHODCALLTYPE put_IsBuiltInErrorPageEnabled(BOOL) = 0;
};

struct ICoreWebView2Settings2 : public ICoreWebView2Settings {
  virtual HRESULT STDMETHODCALLTYPE get_UserAgent(LPWSTR*) = 0;
  virtual HRESULT STDMETHODCALLTYPE put_UserAgent(PCWSTR) = 0;
};

// {fdb5ab74-af33-4854-84f0-0a631deb5eba}
static const GUID IID_ICoreWebView2Settings3 = {
  0xfdb5ab74, 0xaf33, 0x4854, { 0x84, 0xf0, 0x0a, 0x63, 0x1d, 0xeb, 0x5e, 0xba }
};

struct ICoreWebView2Settings3 : public ICoreWebView2Settings2 {
  virtual HRESULT STDMETHODCALLTYPE get_AreBrowserAcceleratorKeysEnabled(BOOL*) = 0;
  virtual HRESULT STDMETHODCALLTYPE put_AreBrowserAcceleratorKeysEnabled(BOOL) = 0;
};

enum COREWEBVIEW2_SCRIPT_DIALOG_KIND {
  COREWEBVIEW2_SCRIPT_DIALOG_KIND_ALERT = 0,
  COREWEBVIEW2_SCRIPT_DIALOG_KIND_CONFIRM = 1,
  COREWEBVIEW2_SCRIPT_DIALOG_KIND_PROMPT = 2,
  COREWEBVIEW2_SCRIPT_DIALOG_KIND_BEFOREUNLOAD = 3
};

struct ICoreWebView2ScriptDialogOpeningEventArgs : public IUnknown {
  virtual HRESULT STDMETHODCALLTYPE get_Uri(LPWSTR*) = 0;
  virtual HRESULT STDMETHODCALLTYPE get_Kind(COREWEBVIEW2_SCRIPT_DIALOG_KIND*) = 0;
  virtual HRESULT STDMETHODCALLTYPE get_Message(LPWSTR*) = 0;
  virtual HRESULT STDMETHODCALLTYPE Accept() = 0;
  virtual HRESULT STDMETHODCALLTYPE get_DefaultText(LPWSTR*) = 0;
  virtual HRESULT STDMETHODCALLTYPE get_ResultText(LPWSTR*) = 0;
  virtual HRESULT STDMETHODCALLTYPE put_ResultText(PCWSTR) = 0;
  virtual HRESULT STDMETHODCALLTYPE GetDeferral(void**) = 0;
};

struct ICoreWebView2ScriptDialogOpeningEventHandler : public IUnknown {
  virtual HRESULT STDMETHODCALLTYPE Invoke(
    ICoreWebView2* sender,
    ICoreWebView2ScriptDialogOpeningEventArgs* args
  ) = 0;
};

struct ICoreWebView2NewWindowRequestedEventArgs : public IUnknown {
  virtual HRESULT STDMETHODCALLTYPE get_Uri(LPWSTR*) = 0;
  virtual HRESULT STDMETHODCALLTYPE put_NewWindow(ICoreWebView2*) = 0;
  virtual HRESULT STDMETHODCALLTYPE get_NewWindow(ICoreWebView2**) = 0;
  virtual HRESULT STDMETHODCALLTYPE put_Handled(BOOL) = 0;
  virtual HRESULT STDMETHODCALLTYPE get_Handled(BOOL*) = 0;
  virtual HRESULT STDMETHODCALLTYPE get_IsUserInitiated(BOOL*) = 0;
  virtual HRESULT STDMETHODCALLTYPE GetDeferral(void**) = 0;
  virtual HRESULT STDMETHODCALLTYPE get_WindowFeatures(void**) = 0;
};

struct ICoreWebView2NewWindowRequestedEventHandler : public IUnknown {
  virtual HRESULT STDMETHODCALLTYPE Invoke(
    ICoreWebView2* sender,
    ICoreWebView2NewWindowRequestedEventArgs* args
  ) = 0;
};

struct ICoreWebView2 : public IUnknown {
  virtual HRESULT STDMETHODCALLTYPE get_Settings(ICoreWebView2Settings** settings) = 0;
  virtual HRESULT STDMETHODCALLTYPE get_Source(LPWSTR* uri) = 0;
  virtual HRESULT STDMETHODCALLTYPE Navigate(PCWSTR uri) = 0;
  virtual HRESULT STDMETHODCALLTYPE NavigateToString(PCWSTR htmlContent) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_NavigationStarting(void*, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_NavigationStarting(long long) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_ContentLoading(void*, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_ContentLoading(long long) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_SourceChanged(void*, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_SourceChanged(long long) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_HistoryChanged(void*, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_HistoryChanged(long long) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_NavigationCompleted(void*, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_NavigationCompleted(long long) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_FrameNavigationStarting(void*, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_FrameNavigationStarting(long long) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_FrameNavigationCompleted(void*, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_FrameNavigationCompleted(long long) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_ScriptDialogOpening(void*, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_ScriptDialogOpening(long long) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_PermissionRequested(void*, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_PermissionRequested(long long) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_ProcessFailed(void*, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_ProcessFailed(long long) = 0;
  virtual HRESULT STDMETHODCALLTYPE AddScriptToExecuteOnDocumentCreated(PCWSTR, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE RemoveScriptToExecuteOnDocumentCreated(PCWSTR) = 0;
  virtual HRESULT STDMETHODCALLTYPE ExecuteScript(PCWSTR, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE CapturePreview(int, void*, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE Reload() = 0;
  virtual HRESULT STDMETHODCALLTYPE PostWebMessageAsJson(PCWSTR) = 0;
  virtual HRESULT STDMETHODCALLTYPE PostWebMessageAsString(PCWSTR) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_WebMessageReceived(void*, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_WebMessageReceived(long long) = 0;
  virtual HRESULT STDMETHODCALLTYPE CallDevToolsProtocolMethod(PCWSTR, PCWSTR, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE get_BrowserProcessId(UINT32*) = 0;
  virtual HRESULT STDMETHODCALLTYPE get_CanGoBack(BOOL*) = 0;
  virtual HRESULT STDMETHODCALLTYPE get_CanGoForward(BOOL*) = 0;
  virtual HRESULT STDMETHODCALLTYPE GoBack() = 0;
  virtual HRESULT STDMETHODCALLTYPE GoForward() = 0;
  virtual HRESULT STDMETHODCALLTYPE GetDevToolsProtocolEventReceiver(PCWSTR, void**) = 0;
  virtual HRESULT STDMETHODCALLTYPE Stop() = 0;
  virtual HRESULT STDMETHODCALLTYPE add_NewWindowRequested(void*, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_NewWindowRequested(long long) = 0;
};

struct ICoreWebView2Controller : public IUnknown {
  virtual HRESULT STDMETHODCALLTYPE get_IsVisible(BOOL* isVisible) = 0;
  virtual HRESULT STDMETHODCALLTYPE put_IsVisible(BOOL isVisible) = 0;
  virtual HRESULT STDMETHODCALLTYPE get_Bounds(RECT* bounds) = 0;
  virtual HRESULT STDMETHODCALLTYPE put_Bounds(RECT bounds) = 0;
  virtual HRESULT STDMETHODCALLTYPE get_ZoomFactor(double* zoomFactor) = 0;
  virtual HRESULT STDMETHODCALLTYPE put_ZoomFactor(double zoomFactor) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_ZoomFactorChanged(void*, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_ZoomFactorChanged(long long) = 0;
  virtual HRESULT STDMETHODCALLTYPE SetBoundsAndZoomFactor(RECT bounds, double zoomFactor) = 0;
  virtual HRESULT STDMETHODCALLTYPE MoveFocus(int reason) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_MoveFocusRequested(void*, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_MoveFocusRequested(long long) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_GotFocus(void*, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_GotFocus(long long) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_LostFocus(void*, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_LostFocus(long long) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_AcceleratorKeyPressed(void*, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_AcceleratorKeyPressed(long long) = 0;
  virtual HRESULT STDMETHODCALLTYPE get_ParentWindow(HWND* parentWindow) = 0;
  virtual HRESULT STDMETHODCALLTYPE put_ParentWindow(HWND parentWindow) = 0;
  virtual HRESULT STDMETHODCALLTYPE NotifyParentWindowPositionChanged() = 0;
  virtual HRESULT STDMETHODCALLTYPE Close() = 0;
  virtual HRESULT STDMETHODCALLTYPE get_CoreWebView2(ICoreWebView2** coreWebView2) = 0;
};

struct COREWEBVIEW2_COLOR {
  BYTE A;
  BYTE R;
  BYTE G;
  BYTE B;
};

// {c979903e-d4ca-4228-92eb-47ee3fa96eab}
static const GUID IID_ICoreWebView2Controller2 = {
  0xc979903e, 0xd4ca, 0x4228, { 0x92, 0xeb, 0x47, 0xee, 0x3f, 0xa9, 0x6e, 0xab }
};

struct ICoreWebView2Controller2 : public ICoreWebView2Controller {
  virtual HRESULT STDMETHODCALLTYPE get_DefaultBackgroundColor(COREWEBVIEW2_COLOR* backgroundColor) = 0;
  virtual HRESULT STDMETHODCALLTYPE put_DefaultBackgroundColor(COREWEBVIEW2_COLOR backgroundColor) = 0;
};

} // namespace amh
