#include <windows.h>
#include <objbase.h>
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
constexpr const wchar_t* kWindowTitle = L"AMH للمحاسبة والمستودعات والصيانة — الإصدار v2.35.0";

std::unique_ptr<amh::LocalHttpServer> g_server;
amh::ICoreWebView2Controller* g_wvController = nullptr;
amh::ICoreWebView2* g_wvCore = nullptr;
HWND g_mainHwnd = nullptr;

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
  static const char* kProdOrigin =
      "https://ais-pre-c7rzelhpabxm7rzgk4m4bd-25640570767.europe-west2.run.app";
  std::string raw = ReadSmallUtf8File(cfgPath);
  std::string needle = "\"cloudOrigin\"";
  size_t pos = raw.find(needle);
  if (pos != std::string::npos) {
    size_t q1 = raw.find('"', raw.find(':', pos) + 1);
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

// Resolve canonical unified data directory so Setup EXE and C++ Desktop EXE share 100% same DB:
// 1. If local portable ./data/amh-database.json exists beside AMH-Accounting.exe, use ./data
// 2. Else if %LOCALAPPDATA%\Programs\AMH-Accounting\data\amh-database.json exists, use it
// 3. Else use %LOCALAPPDATA%\Programs\AMH-Accounting\data (shared with Setup EXE)
std::wstring ResolveUnifiedDataDir(const std::wstring& exeDir, const std::wstring& localAppData) {
  std::wstring localPortable = exeDir + L"\\data";
  if (FileExistsW(localPortable + L"\\amh-database.json")) return localPortable;

  std::wstring setupProgramData = localAppData + L"\\Programs\\AMH-Accounting\\data";
  if (!localAppData.empty()) {
    if (FileExistsW(setupProgramData + L"\\amh-database.json") || DirExistsW(localAppData + L"\\Programs\\AMH-Accounting")) {
      return setupProgramData;
    }
    return setupProgramData;
  }
  return localPortable;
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
    g_wvController->put_IsVisible(TRUE);
    ResizeWebViewToClient(hwnd_);

    if (SUCCEEDED(g_wvController->get_CoreWebView2(&g_wvCore)) && g_wvCore) {
      amh::ICoreWebView2Settings* settings = nullptr;
      if (SUCCEEDED(g_wvCore->get_Settings(&settings)) && settings) {
        settings->put_IsScriptEnabled(TRUE);
        settings->put_AreDefaultScriptDialogsEnabled(TRUE);
        settings->put_IsStatusBarEnabled(FALSE);
        settings->Release();
      }
      g_wvCore->AddScriptToExecuteOnDocumentCreated(L"window.AMHDesktopBridge = { nativeCpp: true, version: '2.35.0' };", nullptr);
      g_wvCore->Navigate(kAppUrl);
    }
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

  // Disable background throttling so WhatsApp mirroring, auto-sync, and backups run reliably
  SetEnvironmentVariableW(
    L"WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
    L"--disable-features=BlockInsecurePrivateNetworkRequests --disable-background-timer-throttling --disable-renderer-backgrounding"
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
    L"--window-size=1366,860 --start-maximized "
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
    case WM_SIZE:
      ResizeWebViewToClient(hwnd);
      return 0;
    case WM_PAINT: {
      PAINTSTRUCT ps{};
      HDC hdc = BeginPaint(hwnd, &ps);
      RECT rc{};
      GetClientRect(hwnd, &rc);
      HBRUSH bg = CreateSolidBrush(RGB(17, 18, 20));
      FillRect(hdc, &rc, bg);
      DeleteObject(bg);
      if (!g_wvController) {
        SetBkMode(hdc, TRANSPARENT);
        SetTextColor(hdc, RGB(244, 216, 123));
        DrawTextW(hdc, L"AMH للمحاسبة والمستودعات — جارٍ تشغيل الواجهة الرئيسية...", -1, &rc,
          DT_CENTER | DT_VCENTER | DT_SINGLELINE);
      }
      EndPaint(hwnd, &ps);
      return 0;
    }
    case WM_KEYDOWN:
      if (wParam == VK_F5 && g_wvCore) {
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
    case WM_DESTROY:
      if (g_wvCore) { g_wvCore->Release(); g_wvCore = nullptr; }
      if (g_wvController) { g_wvController->Close(); g_wvController->Release(); g_wvController = nullptr; }
      PostQuitMessage(0);
      return 0;
  }
  return DefWindowProcW(hwnd, msg, wParam, lParam);
}

} // namespace

int WINAPI wWinMain(HINSTANCE hInstance, HINSTANCE, PWSTR, int nCmdShow) {
  HANDLE hMutex = CreateMutexW(nullptr, TRUE, L"Local\\AMH_Accounting_NativeCpp_Host");
  bool alreadyRunning = (GetLastError() == ERROR_ALREADY_EXISTS);
  if (alreadyRunning) {
    HWND existing = FindWindowW(kWindowClassName, nullptr);
    if (existing) {
      ShowWindow(existing, SW_RESTORE);
      SetForegroundWindow(existing);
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
  std::wstring webProfileDir = localAppData.empty() ? (exeDir + L"\\WebViewData") : (localAppData + L"\\AMH-Edge-Direct");

  g_server = std::make_unique<amh::LocalHttpServer>(appDir, dataDir, downloadsDir, cloudOrigin, configPath, kLocalUiPort);
  g_server->Start();

  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = WndProc;
  wc.hInstance = hInstance;
  wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
  wc.hbrBackground = CreateSolidBrush(RGB(17, 18, 20));
  wc.lpszClassName = kWindowClassName;
  RegisterClassExW(&wc);

  g_mainHwnd = CreateWindowExW(
    0,
    kWindowClassName,
    kWindowTitle,
    WS_OVERLAPPEDWINDOW,
    CW_USEDEFAULT, CW_USEDEFAULT, 1366, 860,
    nullptr, nullptr, hInstance, nullptr
  );

  if (TryAttachWebView2(g_mainHwnd, exeDir, webProfileDir)) {
    ShowWindow(g_mainHwnd, SW_MAXIMIZE);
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
      ShellExecuteW(nullptr, L"open", kAppUrl, nullptr, nullptr, SW_SHOWNORMAL);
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
