#include <winsock2.h>
#include <windows.h>
#include <windowsx.h>
#include <shellapi.h>
#include <winhttp.h>
#include <objbase.h>
#include <objidl.h>
#include <algorithm>
using std::min;
using std::max;
#include <gdiplus.h>
#include <shlobj.h>
#include <shlwapi.h>

#include "local_server.hpp"
#include "webview2_host.hpp"

#include <atomic>
#include <memory>
#include <string>
#include <vector>

namespace {

constexpr int kLocalUiPort = 45731;
constexpr const wchar_t* kAppUrl = L"http://localhost:45731/?platform=exe&embedded=1&autosync=1";
constexpr const wchar_t* kWindowClassName = L"AMHAccountingCppHostWnd";
constexpr const wchar_t* kWindowTitle = L"AMH للمحاسبة والمستودعات والصيانة — الإصدار v2.51.0";

constexpr UINT_PTR kSplashAnimTimerId = 101;
constexpr UINT_PTR kSplashHideTimerId = 102;

std::unique_ptr<amh::LocalHttpServer> g_server;
amh::ICoreWebView2Controller* g_wvController = nullptr;
amh::ICoreWebView2* g_wvCore = nullptr;
HWND g_mainHwnd = nullptr;
std::wstring g_windowStatePath;
bool g_splashDone = false;
int g_splashProgressTick = 0;

void EnablePerMonitorDpiV2() {
  HMODULE hUser32 = GetModuleHandleW(L"user32.dll");
  if (!hUser32) hUser32 = LoadLibraryW(L"user32.dll");
  if (hUser32) {
    using PFN_SetProcessDpiAwarenessContext = BOOL(WINAPI*)(HANDLE);
    auto fnSetCtx = reinterpret_cast<PFN_SetProcessDpiAwarenessContext>(
        GetProcAddress(hUser32, "SetProcessDpiAwarenessContext"));
    if (fnSetCtx) {
      // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = (DPI_AWARENESS_CONTEXT)-4
      if (fnSetCtx(reinterpret_cast<HANDLE>(static_cast<LONG_PTR>(-4)))) {
        return;
      }
    }
  }
  SetProcessDPIAware();
}

void ApplyWindows11ObsidianTheme(HWND hwnd) {
  if (!hwnd) return;
  HMODULE hDwm = LoadLibraryW(L"dwmapi.dll");
  if (!hDwm) return;
  using PFN_DwmSetWindowAttribute = HRESULT(WINAPI*)(HWND, DWORD, LPCVOID, DWORD);
  auto fnSetAttr = reinterpret_cast<PFN_DwmSetWindowAttribute>(
      GetProcAddress(hDwm, "DwmSetWindowAttribute"));
  if (fnSetAttr) {
    BOOL useDark = TRUE;
    // DWMWA_USE_IMMERSIVE_DARK_MODE (Win11 / Win10 20H1+: 20, older Win10: 19)
    if (FAILED(fnSetAttr(hwnd, 20, &useDark, sizeof(useDark)))) {
      fnSetAttr(hwnd, 19, &useDark, sizeof(useDark));
    }
    // DWMWA_WINDOW_CORNER_PREFERENCE = 33, DWMWCP_ROUND = 2
    DWORD cornerPref = 2;
    fnSetAttr(hwnd, 33, &cornerPref, sizeof(cornerPref));
    // DWMWA_BORDER_COLOR = 34 -> subtle metallic gold-steel hairline (#3A311D)
    COLORREF borderCol = RGB(58, 49, 29);
    fnSetAttr(hwnd, 34, &borderCol, sizeof(borderCol));
    // DWMWA_CAPTION_COLOR = 35 -> Obsidian Elevated Surface (#12161F)
    COLORREF captionCol = RGB(18, 22, 31);
    fnSetAttr(hwnd, 35, &captionCol, sizeof(captionCol));
    // DWMWA_TEXT_COLOR = 36 -> Champagne Gold (#F4D87B)
    COLORREF textCol = RGB(244, 216, 123);
    fnSetAttr(hwnd, 36, &textCol, sizeof(textCol));
  }
  FreeLibrary(hDwm);
}

std::wstring GetExeDirW() {
  wchar_t buf[MAX_PATH] = {};
  GetModuleFileNameW(nullptr, buf, MAX_PATH);
  PathRemoveFileSpecW(buf);
  return buf;
}

std::wstring GetLocalAppDataW() {
  wchar_t buf[MAX_PATH] = {};
  if (SUCCEEDED(SHGetFolderPathW(nullptr, CSIDL_LOCAL_APPDATA, nullptr, 0, buf))) {
    return buf;
  }
  GetEnvironmentVariableW(L"LOCALAPPDATA", buf, MAX_PATH);
  return buf;
}

bool DirExistsW(const std::wstring& p) {
  DWORD attr = GetFileAttributesW(p.c_str());
  return attr != INVALID_FILE_ATTRIBUTES && (attr & FILE_ATTRIBUTE_DIRECTORY);
}

bool FileExistsW(const std::wstring& p) {
  DWORD attr = GetFileAttributesW(p.c_str());
  return attr != INVALID_FILE_ATTRIBUTES && !(attr & FILE_ATTRIBUTE_DIRECTORY);
}

void EnsureDirTreeW(const std::wstring& dirPath) {
  if (dirPath.empty()) return;
  std::wstring cur;
  for (size_t i = 0; i < dirPath.size(); ++i) {
    wchar_t c = dirPath[i];
    cur.push_back(c);
    if ((c == L'\\' || c == L'/') && cur.size() > 3) {
      CreateDirectoryW(cur.c_str(), nullptr);
    }
  }
  CreateDirectoryW(dirPath.c_str(), nullptr);
}

void SaveWindowPlacementToDisk(HWND hwnd) {
  if (!hwnd || g_windowStatePath.empty()) return;
  WINDOWPLACEMENT wp{};
  wp.length = sizeof(WINDOWPLACEMENT);
  if (!GetWindowPlacement(hwnd, &wp)) return;
  size_t sep = g_windowStatePath.find_last_of(L"\\/");
  if (sep != std::wstring::npos) {
    EnsureDirTreeW(g_windowStatePath.substr(0, sep));
  }
  HANDLE h = CreateFileW(
      g_windowStatePath.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
  if (h != INVALID_HANDLE_VALUE) {
    DWORD written = 0;
    WriteFile(h, &wp, sizeof(wp), &written, nullptr);
    CloseHandle(h);
  }
}

bool LoadWindowPlacementFromDisk(HWND hwnd, int defaultCmdShow) {
  if (!hwnd || g_windowStatePath.empty() || !FileExistsW(g_windowStatePath)) {
    return false;
  }
  HANDLE h = CreateFileW(
      g_windowStatePath.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
  if (h == INVALID_HANDLE_VALUE) return false;
  WINDOWPLACEMENT wp{};
  DWORD rd = 0;
  BOOL ok = ReadFile(h, &wp, sizeof(wp), &rd, nullptr);
  CloseHandle(h);
  if (!ok || rd != sizeof(WINDOWPLACEMENT) || wp.length != sizeof(WINDOWPLACEMENT)) {
    return false;
  }
  HMONITOR mon = MonitorFromRect(&wp.rcNormalPosition, MONITOR_DEFAULTTONEAREST);
  if (!mon) return false;
  MONITORINFO mi{};
  mi.cbSize = sizeof(mi);
  if (GetMonitorInfoW(mon, &mi)) {
    int workW = mi.rcWork.right - mi.rcWork.left;
    int workH = mi.rcWork.bottom - mi.rcWork.top;
    int w = wp.rcNormalPosition.right - wp.rcNormalPosition.left;
    int hPx = wp.rcNormalPosition.bottom - wp.rcNormalPosition.top;
    if (w < 640 || hPx < 480 || workW < 640 || workH < 480) return false;
    if (w > workW) w = workW;
    if (hPx > workH) hPx = workH;
    if (wp.rcNormalPosition.left < mi.rcWork.left) wp.rcNormalPosition.left = mi.rcWork.left;
    if (wp.rcNormalPosition.top < mi.rcWork.top) wp.rcNormalPosition.top = mi.rcWork.top;
    if (wp.rcNormalPosition.left + w > mi.rcWork.right) {
      wp.rcNormalPosition.left = mi.rcWork.right - w;
    }
    if (wp.rcNormalPosition.top + hPx > mi.rcWork.bottom) {
      wp.rcNormalPosition.top = mi.rcWork.bottom - hPx;
    }
    wp.rcNormalPosition.right = wp.rcNormalPosition.left + w;
    wp.rcNormalPosition.bottom = wp.rcNormalPosition.top + hPx;
  }
  if (wp.showCmd == SW_SHOWMINIMIZED) wp.showCmd = defaultCmdShow;
  SetWindowPlacement(hwnd, &wp);
  return true;
}

std::string ReadSmallUtf8File(const std::wstring& p) {
  HANDLE h = CreateFileW(p.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
  if (h == INVALID_HANDLE_VALUE) return "";
  DWORD sz = GetFileSize(h, nullptr);
  if (sz == INVALID_FILE_SIZE || sz > 256 * 1024) {
    CloseHandle(h);
    return "";
  }
  std::string out(sz, '\0');
  DWORD rd = 0;
  ReadFile(h, &out[0], sz, &rd, nullptr);
  CloseHandle(h);
  out.resize(rd);
  return out;
}

std::string ReadCloudOriginFromConfig(const std::wstring& cfgPath) {
#ifndef AMH_DEFAULT_CLOUD_ORIGIN
#define AMH_DEFAULT_CLOUD_ORIGIN "https://amh-studio.ai.studio"
#endif
  static const char* kProdOrigin = AMH_DEFAULT_CLOUD_ORIGIN;
  std::string raw = ReadSmallUtf8File(cfgPath);
  std::string needle = "\"cloudOrigin\"";
  size_t pos = raw.find(needle);
  if (pos != std::string::npos) {
    size_t colonPos = raw.find(':', pos + needle.size());
    size_t q1 = (colonPos != std::string::npos) ? raw.find('"', colonPos + 1) : std::string::npos;
    size_t q2 = (q1 != std::string::npos) ? raw.find('"', q1 + 1) : std::string::npos;
    if (q1 != std::string::npos && q2 != std::string::npos && q2 > q1 + 1) {
      std::string url = raw.substr(q1 + 1, q2 - q1 - 1);
      while (!url.empty() && url.back() == '/') url.pop_back();
      std::string lower = url;
      for (auto& ch : lower) ch = static_cast<char>(tolower(static_cast<unsigned char>(ch)));
      bool blocked = (url.rfind("http", 0) != 0) ||
                     lower.find("ais-dev-") != std::string::npos ||
                     lower.find("localhost") != std::string::npos ||
                     lower.find("127.0.0.1") != std::string::npos ||
                     lower.find("0.0.0.0") != std::string::npos ||
                     lower.find("amh-studio-") != std::string::npos;
      if (!blocked) return url;
    }
  }
  return kProdOrigin;
}

// Resolve canonical unified persistent data directory under %LOCALAPPDATA%\AMH-Accounting\Data
// so EXE updates, restarts, and browser cache clears NEVER touch accounting data.
// Performs safe, non-destructive one-time copy from legacy paths if the new DB doesn't exist yet.
std::wstring ResolveUnifiedDataDir(const std::wstring& exeDir, const std::wstring& localAppData) {
  std::wstring localPortable = exeDir + L"\\data";
  std::wstring legacyProgramData = localAppData.empty() ? L"" : (localAppData + L"\\Programs\\AMH-Accounting\\data");
  std::wstring unifiedData = localAppData.empty() ? localPortable : (localAppData + L"\\AMH-Accounting\\Data");

  EnsureDirTreeW(unifiedData);
  EnsureDirTreeW(unifiedData + L"\\backups");

  std::wstring newDb = unifiedData + L"\\amh-database.json";
  if (!FileExistsW(newDb)) {
    std::wstring candidates[] = {
      legacyProgramData.empty() ? L"" : (legacyProgramData + L"\\amh-database.json"),
      localPortable + L"\\amh-database.json"
    };
    for (const auto& src : candidates) {
      if (!src.empty() && FileExistsW(src)) {
        CopyFileW(src.c_str(), newDb.c_str(), TRUE);
        std::wstring srcBak = src + L".bak";
        if (FileExistsW(srcBak)) {
          CopyFileW(srcBak.c_str(), (newDb + L".bak").c_str(), TRUE);
        }
        break;
      }
    }
  }
  return unifiedData;
}

std::wstring ResolveAppUiDir(const std::wstring& exeDir, const std::wstring& localAppData) {
  if (FileExistsW(exeDir + L"\\app\\index.html")) return exeDir + L"\\app";
  if (FileExistsW(exeDir + L"\\..\\..\\dist\\index.html")) return exeDir + L"\\..\\..\\dist";
  if (FileExistsW(exeDir + L"\\..\\dist\\index.html")) return exeDir + L"\\..\\dist";
  if (FileExistsW(exeDir + L"\\dist\\index.html")) return exeDir + L"\\dist";
  std::wstring installedApp = localAppData + L"\\Programs\\AMH-Accounting\\app";
  if (FileExistsW(installedApp + L"\\index.html")) return installedApp;
  return exeDir + L"\\app";
}

void ResizeWebViewToClient(HWND hwnd) {
  if (!g_wvController) return;
  RECT rc{};
  GetClientRect(hwnd, &rc);
  g_wvController->put_Bounds(rc);
}

void PaintObsidianGoldSplash(HWND hwnd, HDC hdc, const RECT& rc) {
  const int w = rc.right - rc.left;
  const int h = rc.bottom - rc.top;
  if (w <= 0 || h <= 0) return;

  Gdiplus::Graphics g(hdc);
  g.SetSmoothingMode(Gdiplus::SmoothingModeAntiAlias);
  g.SetTextRenderingHint(Gdiplus::TextRenderingHintClearTypeGridFit);

  // Base Deep Obsidian (#0B0D11)
  Gdiplus::SolidBrush obsidianBrush(Gdiplus::Color(255, 11, 13, 17));
  g.FillRectangle(&obsidianBrush, 0, 0, w, h);

  // Centered splash card (#12161F) with hairline gold border
  const Gdiplus::REAL cardW = 420.0f;
  const Gdiplus::REAL cardH = 190.0f;
  const Gdiplus::REAL cx = (static_cast<Gdiplus::REAL>(w) - cardW) * 0.5f;
  const Gdiplus::REAL cy = (static_cast<Gdiplus::REAL>(h) - cardH) * 0.5f;

  Gdiplus::SolidBrush cardBrush(Gdiplus::Color(255, 18, 22, 31));
  g.FillRectangle(&cardBrush, cx, cy, cardW, cardH);

  Gdiplus::Pen borderPen(Gdiplus::Color(115, 212, 175, 55), 1.2f);
  g.DrawRectangle(&borderPen, cx, cy, cardW, cardH);

  // Gold emblem box
  const Gdiplus::REAL badgeSize = 48.0f;
  const Gdiplus::REAL bx = cx + (cardW - badgeSize) * 0.5f;
  const Gdiplus::REAL by = cy + 24.0f;
  Gdiplus::LinearGradientBrush goldGrad(
      Gdiplus::PointF(bx, by),
      Gdiplus::PointF(bx, by + badgeSize),
      Gdiplus::Color(255, 229, 193, 88),
      Gdiplus::Color(255, 184, 142, 26));
  g.FillRectangle(&goldGrad, bx, by, badgeSize, badgeSize);

  Gdiplus::FontFamily monoFamily(L"Consolas");
  Gdiplus::Font badgeFont(&monoFamily, 14.0f, Gdiplus::FontStyleBold, Gdiplus::UnitPoint);
  Gdiplus::SolidBrush darkInk(Gdiplus::Color(255, 11, 13, 17));
  Gdiplus::StringFormat centerFmt;
  centerFmt.SetAlignment(Gdiplus::StringAlignmentCenter);
  centerFmt.SetLineAlignment(Gdiplus::StringAlignmentCenter);
  g.DrawString(L"AMH", -1, &badgeFont, Gdiplus::RectF(bx, by, badgeSize, badgeSize), &centerFmt, &darkInk);

  // Arabic Title + Version
  Gdiplus::FontFamily uiFamily(L"Segoe UI");
  Gdiplus::Font titleFont(&uiFamily, 12.0f, Gdiplus::FontStyleBold, Gdiplus::UnitPoint);
  Gdiplus::SolidBrush goldText(Gdiplus::Color(255, 229, 193, 88));
  g.DrawString(
      L"AMH للمحاسبة والمستودعات — v2.51.0",
      -1,
      &titleFont,
      Gdiplus::RectF(cx + 16.0f, cy + 84.0f, cardW - 32.0f, 28.0f),
      &centerFmt,
      &goldText);

  Gdiplus::Font subFont(&uiFamily, 9.2f, Gdiplus::FontStyleRegular, Gdiplus::UnitPoint);
  Gdiplus::SolidBrush mutedText(Gdiplus::Color(255, 156, 163, 175));
  g.DrawString(
      L"جارٍ تجهيز الواجهة التنفيذية وقاعدة البيانات الموحدة...",
      -1,
      &subFont,
      Gdiplus::RectF(cx + 16.0f, cy + 114.0f, cardW - 32.0f, 22.0f),
      &centerFmt,
      &mutedText);

  // Subtle gold indeterminate progress bar
  const Gdiplus::REAL barW = cardW - 72.0f;
  const Gdiplus::REAL barH = 4.0f;
  const Gdiplus::REAL barX = cx + 36.0f;
  const Gdiplus::REAL barY = cy + 150.0f;
  Gdiplus::SolidBrush railBrush(Gdiplus::Color(255, 30, 36, 52));
  g.FillRectangle(&railBrush, barX, barY, barW, barH);

  const Gdiplus::REAL thumbW = barW * 0.34f;
  const int span = static_cast<int>(barW - thumbW);
  int offset = (span > 0) ? ((g_splashProgressTick * 12) % (span * 2)) : 0;
  if (offset > span) offset = (span * 2) - offset;
  g.FillRectangle(&goldGrad, barX + static_cast<Gdiplus::REAL>(offset), barY, thumbW, barH);
}

class ScriptDialogHandler final : public amh::ICoreWebView2ScriptDialogOpeningEventHandler {
public:
  ULONG STDMETHODCALLTYPE AddRef() override { return ++ref_; }
  ULONG STDMETHODCALLTYPE Release() override {
    ULONG r = --ref_;
    if (r == 0) delete this;
    return r;
  }
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
    if (!ppv) return E_POINTER;
    *ppv = (riid == IID_IUnknown) ? static_cast<IUnknown*>(this) : nullptr;
    if (*ppv) { AddRef(); return S_OK; }
    return E_NOINTERFACE;
  }
  HRESULT STDMETHODCALLTYPE Invoke(amh::ICoreWebView2*, amh::ICoreWebView2ScriptDialogOpeningEventArgs* args) override {
    if (!args) return S_OK;
    amh::COREWEBVIEW2_SCRIPT_DIALOG_KIND kind = amh::COREWEBVIEW2_SCRIPT_DIALOG_KIND_ALERT;
    if (SUCCEEDED(args->get_Kind(&kind)) && kind == amh::COREWEBVIEW2_SCRIPT_DIALOG_KIND_BEFOREUNLOAD) {
      // Automatically dismiss "Leave this page?" browser prompts
      args->Accept();
    }
    return S_OK;
  }
private:
  std::atomic<ULONG> ref_{1};
};

class NewWindowHandler final : public amh::ICoreWebView2NewWindowRequestedEventHandler {
public:
  ULONG STDMETHODCALLTYPE AddRef() override { return ++ref_; }
  ULONG STDMETHODCALLTYPE Release() override {
    ULONG r = --ref_;
    if (r == 0) delete this;
    return r;
  }
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
    if (!ppv) return E_POINTER;
    *ppv = (riid == IID_IUnknown) ? static_cast<IUnknown*>(this) : nullptr;
    if (*ppv) { AddRef(); return S_OK; }
    return E_NOINTERFACE;
  }
  HRESULT STDMETHODCALLTYPE Invoke(amh::ICoreWebView2*, amh::ICoreWebView2NewWindowRequestedEventArgs* args) override {
    if (!args) return S_OK;
    LPWSTR rawUri = nullptr;
    if (SUCCEEDED(args->get_Uri(&rawUri)) && rawUri) {
      std::wstring uri(rawUri);
      CoTaskMemFree(rawUri);
      // Block embedded popup browser tabs; open only explicit HTTPS OAuth/external links in system browser
      args->put_Handled(TRUE);
      bool isExternalAuthUrl =
          (uri.rfind(L"https://", 0) == 0) ||
          ((uri.rfind(L"http://localhost:45731/", 0) == 0 || uri.rfind(L"http://127.0.0.1:45731/", 0) == 0) &&
           uri.find(L"authBridge=1") != std::wstring::npos);
      if (isExternalAuthUrl && uri.length() <= 2048) {
        ShellExecuteW(nullptr, L"open", uri.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
      }
    } else {
      args->put_Handled(TRUE);
    }
    return S_OK;
  }
private:
  std::atomic<ULONG> ref_{1};
};

class ControllerHandler final : public amh::ICoreWebView2CreateCoreWebView2ControllerCompletedHandler {
public:
  explicit ControllerHandler(HWND hwnd) : hwnd_(hwnd) {}
  ULONG STDMETHODCALLTYPE AddRef() override { return ++ref_; }
  ULONG STDMETHODCALLTYPE Release() override {
    ULONG r = --ref_;
    if (r == 0) delete this;
    return r;
  }
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
    if (!ppv) return E_POINTER;
    *ppv = (riid == IID_IUnknown) ? static_cast<IUnknown*>(this) : nullptr;
    if (*ppv) { AddRef(); return S_OK; }
    return E_NOINTERFACE;
  }
  HRESULT STDMETHODCALLTYPE Invoke(HRESULT errorCode, amh::ICoreWebView2Controller* controller) override {
    if (FAILED(errorCode) || !controller) return S_OK;
    g_wvController = controller;
    g_wvController->AddRef();

    // Enforce strict Obsidian Dark (#0B0D11) default background color on WebView2 so startup/resize NEVER flash white
    amh::ICoreWebView2Controller2* ctrl2 = nullptr;
    if (SUCCEEDED(g_wvController->QueryInterface(amh::IID_ICoreWebView2Controller2, reinterpret_cast<void**>(&ctrl2))) && ctrl2) {
      amh::COREWEBVIEW2_COLOR obsidianBg{ 255, 11, 13, 17 };
      ctrl2->put_DefaultBackgroundColor(obsidianBg);
      ctrl2->Release();
    }

    ResizeWebViewToClient(hwnd_);
    g_wvController->put_IsVisible(FALSE);

    if (SUCCEEDED(g_wvController->get_CoreWebView2(&g_wvCore)) && g_wvCore) {
      amh::ICoreWebView2Settings* settings = nullptr;
      if (SUCCEEDED(g_wvCore->get_Settings(&settings)) && settings) {
        settings->put_IsScriptEnabled(TRUE);
        settings->put_AreDefaultScriptDialogsEnabled(TRUE);
        settings->put_IsStatusBarEnabled(FALSE);
        settings->put_AreDevToolsEnabled(FALSE);
        settings->put_AreDefaultContextMenusEnabled(FALSE);
        settings->put_IsZoomControlEnabled(FALSE);
        settings->put_IsBuiltInErrorPageEnabled(FALSE);
        amh::ICoreWebView2Settings3* s3 = nullptr;
        if (SUCCEEDED(settings->QueryInterface(amh::IID_ICoreWebView2Settings3, reinterpret_cast<void**>(&s3))) && s3) {
          s3->put_AreBrowserAcceleratorKeysEnabled(FALSE);
          s3->Release();
        }
        settings->Release();
      }
      long long dialogToken = 0;
      auto* dlgHandler = new ScriptDialogHandler();
      g_wvCore->add_ScriptDialogOpening(dlgHandler, &dialogToken);
      dlgHandler->Release();

      long long newWinToken = 0;
      auto* nwHandler = new NewWindowHandler();
      g_wvCore->add_NewWindowRequested(nwHandler, &newWinToken);
      nwHandler->Release();

      g_wvCore->AddScriptToExecuteOnDocumentCreated(
          L"window.AMHDesktopBridge = { nativeCpp: true, standalone: true, version: '2.51.0', shell: 'obsidian-gold-win11' };",
          nullptr);
      g_wvCore->Navigate(kAppUrl);
    }

    // Smooth < 200ms splash handoff once WebView2 controller is initialized with #0B0D11 surface
    SetTimer(hwnd_, kSplashHideTimerId, 150, nullptr);
    return S_OK;
  }
private:
  HWND hwnd_;
  std::atomic<ULONG> ref_{1};
};

class EnvironmentHandler final : public amh::ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler {
public:
  explicit EnvironmentHandler(HWND hwnd) : hwnd_(hwnd) {}
  ULONG STDMETHODCALLTYPE AddRef() override { return ++ref_; }
  ULONG STDMETHODCALLTYPE Release() override {
    ULONG r = --ref_;
    if (r == 0) delete this;
    return r;
  }
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
    if (!ppv) return E_POINTER;
    *ppv = (riid == IID_IUnknown) ? static_cast<IUnknown*>(this) : nullptr;
    if (*ppv) { AddRef(); return S_OK; }
    return E_NOINTERFACE;
  }
  HRESULT STDMETHODCALLTYPE Invoke(HRESULT errorCode, amh::ICoreWebView2Environment* env) override {
    if (FAILED(errorCode) || !env) return S_OK;
    auto* ctrlHandler = new ControllerHandler(hwnd_);
    env->CreateCoreWebView2Controller(hwnd_, ctrlHandler);
    ctrlHandler->Release();
    return S_OK;
  }
private:
  HWND hwnd_;
  std::atomic<ULONG> ref_{1};
};

bool TryAttachWebView2(HWND hwnd, const std::wstring& exeDir, const std::wstring& userDataDir) {
  std::wstring loaderPaths[] = {
    exeDir + L"\\WebView2Loader.dll",
    L"WebView2Loader.dll"
  };
  HMODULE hMod = nullptr;
  for (const auto& lp : loaderPaths) {
    hMod = LoadLibraryW(lp.c_str());
    if (hMod) break;
  }
  if (!hMod) return false;

  auto fnCreate = reinterpret_cast<amh::PFN_CreateCoreWebView2EnvironmentWithOptions>(
    GetProcAddress(hMod, "CreateCoreWebView2EnvironmentWithOptions")
  );
  if (!fnCreate) return false;

  // Enable hardware GPU acceleration for 60fps scrolling & disable background throttling for WhatsApp/sync
  SetEnvironmentVariableW(
    L"WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
    L"--disable-features=BlockInsecurePrivateNetworkRequests "
    L"--disable-background-timer-throttling --disable-renderer-backgrounding "
    L"--enable-gpu-rasterization --ignore-gpu-blocklist"
  );

  auto* envHandler = new EnvironmentHandler(hwnd);
  HRESULT hr = fnCreate(nullptr, userDataDir.c_str(), nullptr, envHandler);
  envHandler->Release();
  return SUCCEEDED(hr);
}

bool LaunchChromiumAppWindowFallback(const std::wstring& userDataDir) {
  std::wstring pf = L"C:\\Program Files";
  std::wstring pf86 = L"C:\\Program Files (x86)";
  wchar_t buf[MAX_PATH] = {};
  if (GetEnvironmentVariableW(L"ProgramFiles", buf, MAX_PATH)) pf = buf;
  if (GetEnvironmentVariableW(L"ProgramFiles(x86)", buf, MAX_PATH)) pf86 = buf;
  std::wstring lad = GetLocalAppDataW();

  std::vector<std::wstring> candidates = {
    pf86 + L"\\Microsoft\\Edge\\Application\\msedge.exe",
    pf + L"\\Microsoft\\Edge\\Application\\msedge.exe",
    lad + L"\\Microsoft\\Edge\\Application\\msedge.exe",
    pf + L"\\Google\\Chrome\\Application\\chrome.exe",
    pf86 + L"\\Google\\Chrome\\Application\\chrome.exe",
    lad + L"\\Google\\Chrome\\Application\\chrome.exe",
    pf + L"\\BraveSoftware\\Brave-Browser\\Application\\brave.exe"
  };

  std::wstring browser;
  for (const auto& c : candidates) {
    if (FileExistsW(c)) { browser = c; break; }
  }
  if (browser.empty()) return false;

  std::wstring args =
    L"--disable-features=BlockInsecurePrivateNetworkRequests "
    L"--disable-background-timer-throttling --disable-renderer-backgrounding "
    L"--enable-gpu-rasterization --ignore-gpu-blocklist --no-first-run --no-default-browser-check --disable-infobars "
    L"--start-maximized "
    L"--user-data-dir=\"" + userDataDir + L"\" --app=\"" + kAppUrl + L"\"";

  SHELLEXECUTEINFOW sei{};
  sei.cbSize = sizeof(sei);
  sei.fMask = SEE_MASK_NOCLOSEPROCESS;
  sei.lpVerb = L"open";
  sei.lpFile = browser.c_str();
  sei.lpParameters = args.c_str();
  sei.nShow = SW_SHOWNORMAL;
  if (!ShellExecuteExW(&sei)) return false;
  if (sei.hProcess) {
    WaitForInputIdle(sei.hProcess, 4000);
    // Keep server alive until browser window closes
    WaitForSingleObject(sei.hProcess, INFINITE);
    CloseHandle(sei.hProcess);
  }
  return true;
}

LRESULT CALLBACK WndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
  switch (msg) {
    case WM_CREATE:
      SetTimer(hwnd, kSplashAnimTimerId, 35, nullptr);
      return 0;
    case WM_TIMER:
      if (wParam == kSplashAnimTimerId) {
        if (!g_splashDone) {
          ++g_splashProgressTick;
          InvalidateRect(hwnd, nullptr, FALSE);
        } else {
          KillTimer(hwnd, kSplashAnimTimerId);
        }
        return 0;
      }
      if (wParam == kSplashHideTimerId) {
        KillTimer(hwnd, kSplashHideTimerId);
        KillTimer(hwnd, kSplashAnimTimerId);
        g_splashDone = true;
        if (g_wvController) {
          g_wvController->put_IsVisible(TRUE);
          ResizeWebViewToClient(hwnd);
        }
        InvalidateRect(hwnd, nullptr, FALSE);
        return 0;
      }
      break;
    case WM_NCCALCSIZE:
      if (wParam == TRUE && lParam != 0) {
        if (IsZoomed(hwnd)) {
          auto* params = reinterpret_cast<NCCALCSIZE_PARAMS*>(lParam);
          HMONITOR hMon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
          MONITORINFO mi{};
          mi.cbSize = sizeof(mi);
          if (GetMonitorInfoW(hMon, &mi)) {
            params->rgrc[0] = mi.rcWork;
          }
        }
        return 0;
      }
      return 0;
    case WM_GETMINMAXINFO: {
      auto* mmi = reinterpret_cast<MINMAXINFO*>(lParam);
      if (mmi) {
        mmi->ptMinTrackSize.x = 960;
        mmi->ptMinTrackSize.y = 600;
        HMONITOR hMon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        MONITORINFO mi{};
        mi.cbSize = sizeof(mi);
        if (GetMonitorInfoW(hMon, &mi)) {
          mmi->ptMaxPosition.x = mi.rcWork.left - mi.rcMonitor.left;
          mmi->ptMaxPosition.y = mi.rcWork.top - mi.rcMonitor.top;
          mmi->ptMaxSize.x = mi.rcWork.right - mi.rcWork.left;
          mmi->ptMaxSize.y = mi.rcWork.bottom - mi.rcWork.top;
        }
      }
      return 0;
    }
    case WM_SIZE:
      ResizeWebViewToClient(hwnd);
      return 0;
    case WM_ERASEBKGND:
      return 1;
    case WM_PAINT: {
      PAINTSTRUCT ps{};
      HDC hdc = BeginPaint(hwnd, &ps);
      RECT rc{};
      GetClientRect(hwnd, &rc);
      if (!g_splashDone || !g_wvController) {
        PaintObsidianGoldSplash(hwnd, hdc, rc);
      } else {
        HBRUSH bg = CreateSolidBrush(RGB(11, 13, 17));
        FillRect(hdc, &rc, bg);
        DeleteObject(bg);
      }
      EndPaint(hwnd, &ps);
      return 0;
    }
    case WM_KEYDOWN:
      // Reload only with Ctrl+F5 so plain F5 stays free for the accounting shortcut inside React
      if (wParam == VK_F5 && (GetKeyState(VK_CONTROL) & 0x8000) && g_wvCore) {
        g_wvCore->Reload();
        return 0;
      }
      if (wParam == VK_BROWSER_BACK && g_wvCore) {
        g_wvCore->ExecuteScript(L"window.__amhPerformAppBack && window.__amhPerformAppBack();", nullptr);
        return 0;
      }
      break;
    case WM_XBUTTONDOWN:
      if (GET_XBUTTON_WPARAM(wParam) == XBUTTON1 && g_wvCore) {
        g_wvCore->ExecuteScript(L"window.__amhPerformAppBack && window.__amhPerformAppBack();", nullptr);
        return 0;
      }
      break;
    case WM_APPCOMMAND:
      if (GET_APPCOMMAND_LPARAM(lParam) == APPCOMMAND_BROWSER_BACKWARD && g_wvCore) {
        g_wvCore->ExecuteScript(L"window.__amhPerformAppBack && window.__amhPerformAppBack();", nullptr);
        return TRUE;
      }
      break;
    case WM_CLOSE:
      if (g_wvCore) {
        g_wvCore->ExecuteScript(L"try{window.__amhFlushDbForClose&&window.__amhFlushDbForClose();}catch(_){}", nullptr);
        DWORD t0 = GetTickCount();
        MSG tmp{};
        while (GetTickCount() - t0 < 120) {
          if (PeekMessageW(&tmp, nullptr, 0, 0, PM_REMOVE)) {
            TranslateMessage(&tmp);
            DispatchMessageW(&tmp);
          } else {
            Sleep(10);
          }
        }
      }
      SaveWindowPlacementToDisk(hwnd);
      DestroyWindow(hwnd);
      return 0;
    case WM_DESTROY:
      KillTimer(hwnd, kSplashAnimTimerId);
      KillTimer(hwnd, kSplashHideTimerId);
      SaveWindowPlacementToDisk(hwnd);
      if (g_wvCore) { g_wvCore->Release(); g_wvCore = nullptr; }
      if (g_wvController) { g_wvController->Close(); g_wvController->Release(); g_wvController = nullptr; }
      PostQuitMessage(0);
      return 0;
  }
  return DefWindowProcW(hwnd, msg, wParam, lParam);
}

} // namespace

int WINAPI wWinMain(HINSTANCE hInstance, HINSTANCE, PWSTR, int nCmdShow) {
  EnablePerMonitorDpiV2();

  HANDLE hMutex = CreateMutexW(nullptr, TRUE, L"Local\\AMH_Accounting_NativeCpp_Host");
  bool alreadyRunning = (GetLastError() == ERROR_ALREADY_EXISTS);
  if (alreadyRunning) {
    AllowSetForegroundWindow(ASFW_ANY);
    HWND existing = FindWindowW(kWindowClassName, nullptr);
    if (existing) {
      ShowWindow(existing, IsIconic(existing) ? SW_RESTORE : SW_SHOW);
      SetWindowPos(existing, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
      SetWindowPos(existing, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
      BringWindowToTop(existing);
      SetForegroundWindow(existing);
    } else {
      // Primary instance may be running via Chromium app-mode fallback: ask its local HTTP server to focus it.
      HINTERNET hSess = WinHttpOpen(L"AMH-SingleInstance/1.0", WINHTTP_ACCESS_TYPE_NO_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
      if (hSess) {
        WinHttpSetTimeouts(hSess, 600, 600, 1000, 1000);
        HINTERNET hConn = WinHttpConnect(hSess, L"127.0.0.1", static_cast<INTERNET_PORT>(kLocalUiPort), 0);
        if (hConn) {
          HINTERNET hReq = WinHttpOpenRequest(hConn, L"GET", L"/__amh_focus_app", nullptr, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, 0);
          if (hReq) {
            if (WinHttpSendRequest(hReq, WINHTTP_NO_ADDITIONAL_HEADERS, 0, WINHTTP_NO_REQUEST_DATA, 0, 0, 0)) {
              WinHttpReceiveResponse(hReq, nullptr);
            }
            WinHttpCloseHandle(hReq);
          }
          WinHttpCloseHandle(hConn);
        }
        WinHttpCloseHandle(hSess);
      }
    }
    if (hMutex) CloseHandle(hMutex);
    return 0;
  }

  CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
  Gdiplus::GdiplusStartupInput gpInput{};
  ULONG_PTR gpToken = 0;
  Gdiplus::GdiplusStartup(&gpToken, &gpInput, nullptr);

  std::wstring exeDir = GetExeDirW();
  std::wstring localAppData = GetLocalAppDataW();
  std::wstring appDir = ResolveAppUiDir(exeDir, localAppData);
  std::wstring dataDir = ResolveUnifiedDataDir(exeDir, localAppData);
  std::wstring downloadsDir = exeDir + L"\\downloads";
  std::wstring configPath = exeDir + L"\\app-config.json";
  if (!FileExistsW(configPath) && !localAppData.empty()) {
    std::wstring installedCfg = localAppData + L"\\Programs\\AMH-Accounting\\app-config.json";
    if (FileExistsW(installedCfg)) configPath = installedCfg;
  }
  std::string cloudOrigin = ReadCloudOriginFromConfig(configPath);
  std::wstring webProfileDir = dataDir + L"\\WebView2";
  EnsureDirTreeW(webProfileDir);
  g_windowStatePath = webProfileDir + L"\\window-state.bin";

  g_server = std::make_unique<amh::LocalHttpServer>(appDir, dataDir, downloadsDir, cloudOrigin, configPath, kLocalUiPort);
  g_server->Start();

  std::wstring iconPath = exeDir + L"\\AMH-Accounting.ico";
  HICON hAppIconBig = static_cast<HICON>(LoadImageW(nullptr, iconPath.c_str(), IMAGE_ICON, 48, 48, LR_LOADFROMFILE));
  HICON hAppIconSm = static_cast<HICON>(LoadImageW(nullptr, iconPath.c_str(), IMAGE_ICON, 16, 16, LR_LOADFROMFILE));

  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = WndProc;
  wc.hInstance = hInstance;
  wc.hIcon = hAppIconBig;
  wc.hIconSm = hAppIconSm;
  wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
  wc.hbrBackground = CreateSolidBrush(RGB(11, 13, 17));
  wc.lpszClassName = kWindowClassName;
  RegisterClassExW(&wc);

  g_mainHwnd = CreateWindowExW(
    0,
    kWindowClassName,
    kWindowTitle,
    WS_OVERLAPPEDWINDOW & ~(WS_CAPTION),
    CW_USEDEFAULT, CW_USEDEFAULT, 1366, 860,
    nullptr, nullptr, hInstance, nullptr
  );
  if (hAppIconBig) SendMessageW(g_mainHwnd, WM_SETICON, ICON_BIG, reinterpret_cast<LPARAM>(hAppIconBig));
  if (hAppIconSm) SendMessageW(g_mainHwnd, WM_SETICON, ICON_SMALL, reinterpret_cast<LPARAM>(hAppIconSm));
  SetWindowPos(g_mainHwnd, nullptr, 0, 0, 0, 0,
               SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_FRAMECHANGED);

  ApplyWindows11ObsidianTheme(g_mainHwnd);

  if (TryAttachWebView2(g_mainHwnd, exeDir, webProfileDir)) {
    if (!LoadWindowPlacementFromDisk(g_mainHwnd, nCmdShow ? nCmdShow : SW_MAXIMIZE)) {
      ShowWindow(g_mainHwnd, SW_MAXIMIZE);
    }
    UpdateWindow(g_mainHwnd);

    MSG msg{};
    while (GetMessageW(&msg, nullptr, 0, 0)) {
      TranslateMessage(&msg);
      DispatchMessageW(&msg);
    }
  } else {
    DestroyWindow(g_mainHwnd);
    g_mainHwnd = nullptr;
    if (!LaunchChromiumAppWindowFallback(webProfileDir)) {
      MessageBoxW(
        nullptr,
        L"يتطلب تشغيل البرنامج المستقل وجود Microsoft Edge WebView2 Runtime.\nيرجى تثبيت WebView2 Runtime ثم إعادة تشغيل البرنامج.",
        L"AMH للمحاسبة",
        MB_OK | MB_ICONWARNING | MB_RTLREADING | MB_RIGHT
      );
    }
  }

  if (g_server) {
    g_server->Stop();
    g_server.reset();
  }
  if (gpToken) Gdiplus::GdiplusShutdown(gpToken);
  CoUninitialize();
  if (hMutex) CloseHandle(hMutex);
  return 0;
}
