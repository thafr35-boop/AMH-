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

} // namespace amh
