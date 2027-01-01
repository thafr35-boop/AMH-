#include "local_server.hpp"
#include "win_printer.hpp"

#include <ws2tcpip.h>
#include <winhttp.h>
#include <shlwapi.h>
#include <shellapi.h>

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <ctime>
#include <fstream>
#include <random>
#include <sstream>
#include <unordered_map>

namespace amh {

static constexpr const char* kAmhCppVersion = "2.51.10";
#ifndef AMH_DEFAULT_CLOUD_ORIGIN
#define AMH_DEFAULT_CLOUD_ORIGIN "https://amh-studio.ai.studio"
#endif
static constexpr const char* kPermanentProdOrigin = AMH_DEFAULT_CLOUD_ORIGIN;

static std::string SanitizeCloudOriginUtf8(std::string raw) {
  while (!raw.empty() && raw.back() == '/') raw.pop_back();
  std::string lower = raw;
  for (auto& ch : lower) ch = static_cast<char>(tolower(static_cast<unsigned char>(ch)));
  if (raw.rfind("http", 0) != 0 ||
      lower.find("ais-dev-") != std::string::npos ||
      lower.find("localhost") != std::string::npos ||
      lower.find("127.0.0.1") != std::string::npos ||
      lower.find("0.0.0.0") != std::string::npos ||
      lower.find("amh-studio-") != std::string::npos) {
    return kPermanentProdOrigin;
  }
  return raw;
}

static std::string WideToUtf8S(const std::wstring& w) {
  if (w.empty()) return "";
  int len = WideCharToMultiByte(CP_UTF8, 0, w.c_str(), static_cast<int>(w.size()), nullptr, 0, nullptr, nullptr);
  if (len <= 0) return "";
  std::string out(len, '\0');
  WideCharToMultiByte(CP_UTF8, 0, w.c_str(), static_cast<int>(w.size()), &out[0], len, nullptr, nullptr);
  return out;
}

static std::wstring Utf8ToWideS(const std::string& s) {
  if (s.empty()) return L"";
  int len = MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), nullptr, 0);
  if (len <= 0) return L"";
  std::wstring out(len, L'\0');
  MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), &out[0], len);
  return out;
}

static void EnsureDirTreeW(const std::wstring& dirPath) {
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

static bool FileExistsW(const std::wstring& p) {
  DWORD attr = GetFileAttributesW(p.c_str());
  return attr != INVALID_FILE_ATTRIBUTES && !(attr & FILE_ATTRIBUTE_DIRECTORY);
}

static bool ReadFileBytesW(const std::wstring& p, std::string& out) {
  HANDLE h = CreateFileW(p.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
  if (h == INVALID_HANDLE_VALUE) return false;
  LARGE_INTEGER sz{};
  if (!GetFileSizeEx(h, &sz) || sz.QuadPart < 0 || sz.QuadPart > 128LL * 1024 * 1024) {
    CloseHandle(h);
    return false;
  }
  out.resize(static_cast<size_t>(sz.QuadPart));
  DWORD totalRead = 0;
  while (totalRead < static_cast<DWORD>(sz.QuadPart)) {
    DWORD chunk = 0;
    if (!ReadFile(h, &out[totalRead], static_cast<DWORD>(sz.QuadPart) - totalRead, &chunk, nullptr) || chunk == 0) break;
    totalRead += chunk;
  }
  CloseHandle(h);
  out.resize(totalRead);
  return true;
}

static bool WriteFileBytesW(const std::wstring& p, const char* data, size_t size) {
  HANDLE h = CreateFileW(p.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
  if (h == INVALID_HANDLE_VALUE) return false;
  size_t writtenTotal = 0;
  while (writtenTotal < size) {
    DWORD chunk = 0;
    DWORD toWrite = static_cast<DWORD>(std::min<size_t>(size - writtenTotal, 4 * 1024 * 1024));
    if (!WriteFile(h, data + writtenTotal, toWrite, &chunk, nullptr) || chunk == 0) {
      CloseHandle(h);
      return false;
    }
    writtenTotal += chunk;
  }
  CloseHandle(h);
  return true;
}

static std::string ExtractJsonStringField(const std::string& json, const std::string& key) {
  std::string needle = "\"" + key + "\"";
  size_t searchPos = 0;
  while (searchPos < json.size()) {
    size_t pos = json.find(needle, searchPos);
    if (pos == std::string::npos) return "";
    size_t afterKey = pos + needle.size();
    while (afterKey < json.size() && (json[afterKey] == ' ' || json[afterKey] == '\t' || json[afterKey] == '\r' || json[afterKey] == '\n')) ++afterKey;
    if (afterKey >= json.size() || json[afterKey] != ':') {
      searchPos = afterKey;
      continue;
    }
    size_t valPos = afterKey + 1;
    while (valPos < json.size() && (json[valPos] == ' ' || json[valPos] == '\t' || json[valPos] == '\r' || json[valPos] == '\n')) ++valPos;
    if (valPos >= json.size() || json[valPos] != '"') {
      searchPos = valPos;
      continue;
    }
    std::string out;
    for (size_t i = valPos + 1; i < json.size(); ++i) {
      if (json[i] == '\\' && i + 1 < json.size()) {
        char esc = json[i + 1];
        switch (esc) {
          case '"': out.push_back('"'); break;
          case '\\': out.push_back('\\'); break;
          case '/': out.push_back('/'); break;
          case 'n': out.push_back('\n'); break;
          case 'r': out.push_back('\r'); break;
          case 't': out.push_back('\t'); break;
          case 'b': out.push_back('\b'); break;
          case 'f': out.push_back('\f'); break;
          default: out.push_back(esc); break;
        }
        ++i;
      } else if (json[i] == '"') {
        return out;
      } else {
        out.push_back(json[i]);
      }
    }
    return "";
  }
  return "";
}

static int ExtractJsonIntField(const std::string& json, const std::string& key, int fallbackVal) {
  std::string needle = "\"" + key + "\"";
  size_t searchPos = 0;
  while (searchPos < json.size()) {
    size_t pos = json.find(needle, searchPos);
    if (pos == std::string::npos) return fallbackVal;
    size_t afterKey = pos + needle.size();
    while (afterKey < json.size() && (json[afterKey] == ' ' || json[afterKey] == '\t' || json[afterKey] == '\r' || json[afterKey] == '\n')) ++afterKey;
    if (afterKey >= json.size() || json[afterKey] != ':') {
      searchPos = afterKey;
      continue;
    }
    size_t p = afterKey + 1;
    while (p < json.size() && (json[p] == ' ' || json[p] == '\t' || json[p] == '"')) ++p;
    bool neg = false;
    if (p < json.size() && json[p] == '-') {
      neg = true;
      ++p;
    }
    long long v = 0;
    bool any = false;
    while (p < json.size() && json[p] >= '0' && json[p] <= '9') {
      if (v < 2000000000LL) {
        v = v * 10 + (json[p] - '0');
      }
      any = true;
      ++p;
    }
    if (!any) return fallbackVal;
    long long signedVal = neg ? -v : v;
    if (signedVal > 2147483647LL) return 2147483647;
    if (signedVal < -2147483648LL) return -2147483647 - 1;
    return static_cast<int>(signedVal);
  }
  return fallbackVal;
}

static std::string FindHeaderValueCI(const std::string& headersBlock, const std::string& headerName) {
  std::string lowerHdr = headersBlock;
  std::string lowerKey = headerName + ":";
  for (auto& c : lowerHdr) c = static_cast<char>(tolower(static_cast<unsigned char>(c)));
  for (auto& c : lowerKey) c = static_cast<char>(tolower(static_cast<unsigned char>(c)));

  size_t pos = 0;
  while ((pos = lowerHdr.find(lowerKey, pos)) != std::string::npos) {
    if (pos == 0 || headersBlock[pos - 1] == '\n') {
      size_t valStart = pos + lowerKey.size();
      while (valStart < headersBlock.size() && (headersBlock[valStart] == ' ' || headersBlock[valStart] == '\t')) ++valStart;
      size_t valEnd = headersBlock.find('\r', valStart);
      if (valEnd == std::string::npos) valEnd = headersBlock.find('\n', valStart);
      if (valEnd == std::string::npos) valEnd = headersBlock.size();
      return headersBlock.substr(valStart, valEnd - valStart);
    }
    pos += lowerKey.size();
  }
  return "";
}

static std::string UrlDecode(const std::string& s) {
  std::string out;
  out.reserve(s.size());
  for (size_t i = 0; i < s.size(); ++i) {
    if (s[i] == '%' && i + 2 < s.size()) {
      auto hexVal = [](char c) -> int {
        if (c >= '0' && c <= '9') return c - '0';
        if (c >= 'a' && c <= 'f') return c - 'a' + 10;
        if (c >= 'A' && c <= 'F') return c - 'A' + 10;
        return -1;
      };
      int hi = hexVal(s[i + 1]);
      int lo = hexVal(s[i + 2]);
      if (hi >= 0 && lo >= 0) {
        out.push_back(static_cast<char>((hi << 4) | lo));
        i += 2;
        continue;
      }
    }
    out.push_back(s[i]);
  }
  return out;
}

static long long NowUnixMsS() {
  return std::chrono::duration_cast<std::chrono::milliseconds>(
    std::chrono::system_clock::now().time_since_epoch()).count();
}

static std::string GenerateHexTokenS(int byteCount) {
  std::random_device rd;
  std::string out;
  out.reserve(static_cast<size_t>(byteCount) * 2);
  char buf[4] = {};
  for (int i = 0; i < byteCount; ++i) {
    unsigned int b = rd() & 0xFFu;
    std::snprintf(buf, sizeof(buf), "%02x", b);
    out.append(buf, 2);
  }
  return out;
}

static std::string GetQueryOrFormParamS(const std::string& data, const std::string& key) {
  if (data.empty() || key.empty()) return "";
  size_t start = 0;
  while (start <= data.size()) {
    size_t amp = data.find('&', start);
    std::string part = (amp == std::string::npos) ? data.substr(start) : data.substr(start, amp - start);
    size_t eq = part.find('=');
    std::string k = (eq == std::string::npos) ? part : part.substr(0, eq);
    std::string v = (eq == std::string::npos) ? "" : part.substr(eq + 1);
    std::replace(k.begin(), k.end(), '+', ' ');
    std::replace(v.begin(), v.end(), '+', ' ');
    if (UrlDecode(k) == key) {
      return UrlDecode(v);
    }
    if (amp == std::string::npos) break;
    start = amp + 1;
  }
  return "";
}

static std::string BuildAuthDoneHtmlS() {
  // Keep <title> free of "AMH" so window-title lookup never targets this browser tab
  return
    "<!doctype html><html lang=\"ar\" dir=\"rtl\"><head><meta charset=\"utf-8\">"
    "<title>تم تسجيل الدخول بنجاح</title>"
    "<style>body{margin:0;min-height:100vh;background:#0B0D11;color:#F3EFE6;font-family:Tahoma,sans-serif;"
    "display:flex;align-items:center;justify-content:center;padding:24px;text-align:center}"
    ".card{max-width:420px;background:#12161F;border:1px solid rgba(212,175,55,.45);border-radius:16px;padding:28px 24px}"
    "h1{font-size:18px;color:#E5C158;margin:0 0 10px}p{font-size:13px;color:#cbd5e1;line-height:1.7;margin:0 0 18px}"
    "button{background:#D4AF37;color:#0B0D11;border:0;border-radius:10px;padding:10px 20px;font-weight:700;cursor:pointer;font-size:13px}</style>"
    "</head><body><div class=\"card\"><h1>تم تسجيل الدخول وربط حسابك بنجاح ✓</h1>"
    "<p>تمت العودة تلقائياً إلى برنامج المحاسبة. يمكنك إغلاق هذه الصفحة إذا لم تُغلق تلقائياً.</p>"
    "<button onclick=\"try{window.open('','_self');window.close();}catch(e){}\">إغلاق الصفحة</button></div>"
    "<script>try{window.open('','_self');window.close();}catch(e){}"
    "setTimeout(function(){try{window.close();}catch(e){}},200);</script></body></html>";
}

static std::string GetMimeType(const std::wstring& filePath) {
  const wchar_t* extW = PathFindExtensionW(filePath.c_str());
  std::string ext = extW ? WideToUtf8S(extW) : "";
  for (auto& c : ext) c = static_cast<char>(tolower(static_cast<unsigned char>(c)));
  static const std::unordered_map<std::string, std::string> kMimes = {
    { ".html", "text/html; charset=utf-8" },
    { ".htm", "text/html; charset=utf-8" },
    { ".js", "application/javascript; charset=utf-8" },
    { ".mjs", "application/javascript; charset=utf-8" },
    { ".css", "text/css; charset=utf-8" },
    { ".json", "application/json; charset=utf-8" },
    { ".webmanifest", "application/manifest+json; charset=utf-8" },
    { ".svg", "image/svg+xml" },
    { ".png", "image/png" },
    { ".jpg", "image/jpeg" },
    { ".jpeg", "image/jpeg" },
    { ".gif", "image/gif" },
    { ".webp", "image/webp" },
    { ".ico", "image/x-icon" },
    { ".woff", "font/woff" },
    { ".woff2", "font/woff2" },
    { ".ttf", "font/ttf" },
    { ".wasm", "application/wasm" },
    { ".pdf", "application/pdf" },
    { ".apk", "application/vnd.android.package-archive" },
    { ".exe", "application/vnd.microsoft.portable-executable" },
    { ".txt", "text/plain; charset=utf-8" },
    { ".xml", "application/xml; charset=utf-8" },
    { ".map", "application/json; charset=utf-8" }
  };
  auto it = kMimes.find(ext);
  return it != kMimes.end() ? it->second : "application/octet-stream";
}

static bool SendAll(SOCKET s, const char* data, size_t len) {
  size_t sent = 0;
  while (sent < len) {
    int n = send(s, data + sent, static_cast<int>(std::min<size_t>(len - sent, 65536)), 0);
    if (n <= 0) return false;
    sent += static_cast<size_t>(n);
  }
  return true;
}

static void WriteHttpResponse(
  SOCKET sock,
  int code,
  const std::string& statusText,
  const std::string& contentType,
  const char* body,
  size_t bodyLen,
  const std::string& cacheControl,
  bool headOnly
) {
  std::ostringstream hdr;
  hdr << "HTTP/1.1 " << code << " " << statusText << "\r\n"
      << "Content-Type: " << contentType << "\r\n"
      << "Content-Length: " << bodyLen << "\r\n"
      << "Cache-Control: " << cacheControl << "\r\n"
      << "Access-Control-Allow-Origin: *\r\n"
      << "Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS\r\n"
      << "Access-Control-Allow-Headers: Content-Type, Content-Encoding, Authorization, Last-Event-ID, Cache-Control, X-AMH-Refresh-Token, X-AMH-Poll-Secret, X-AMH-UID, X-Requested-With\r\n"
      << "Access-Control-Allow-Private-Network: true\r\n"
      << "Connection: close\r\n\r\n";
  std::string hdrStr = hdr.str();
  if (!SendAll(sock, hdrStr.data(), hdrStr.size())) return;
  if (!headOnly && bodyLen > 0 && body) {
    SendAll(sock, body, bodyLen);
  }
}

static void WriteHttpResponseStr(
  SOCKET sock,
  int code,
  const std::string& statusText,
  const std::string& contentType,
  const std::string& body,
  const std::string& cacheControl,
  bool headOnly = false
) {
  WriteHttpResponse(sock, code, statusText, contentType, body.data(), body.size(), cacheControl, headOnly);
}

LocalHttpServer::LocalHttpServer(
  std::wstring appDir,
  std::wstring dataDir,
  std::wstring downloadsDir,
  std::string cloudOrigin,
  std::wstring configPath,
  int port
)
  : appDir_(std::move(appDir)),
    dataDir_(std::move(dataDir)),
    downloadsDir_(std::move(downloadsDir)),
    configPath_(std::move(configPath)),
    port_(port),
    cloudOrigin_(SanitizeCloudOriginUtf8(std::move(cloudOrigin))) {
  EnsureDirTreeW(dataDir_);
  backupsDir_ = dataDir_ + L"\\backups";
  EnsureDirTreeW(backupsDir_);
  dbFilePath_ = dataDir_ + L"\\amh-database.json";
}

LocalHttpServer::~LocalHttpServer() {
  Stop();
}

std::string LocalHttpServer::CloudOrigin() const {
  std::lock_guard<std::mutex> lk(cloudMutex_);
  return cloudOrigin_;
}

bool LocalHttpServer::Start() {
  if (running_.load()) return true;
  WSADATA wsa{};
  if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) return false;
  wsaReady_.store(true);

  sockV4_ = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
  if (sockV4_ == INVALID_SOCKET) return false;
  int opt = 1;
  setsockopt(sockV4_, SOL_SOCKET, SO_REUSEADDR, reinterpret_cast<const char*>(&opt), sizeof(opt));

  sockaddr_in addr4{};
  addr4.sin_family = AF_INET;
  addr4.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  addr4.sin_port = htons(static_cast<u_short>(port_));
  if (bind(sockV4_, reinterpret_cast<sockaddr*>(&addr4), sizeof(addr4)) != 0 || listen(sockV4_, 128) != 0) {
    closesocket(sockV4_);
    sockV4_ = INVALID_SOCKET;
    return false;
  }

  running_.store(true);
  threadV4_ = std::thread(&LocalHttpServer::AcceptLoop, this, sockV4_);

  // Optional IPv6 ::1 listener so `localhost` resolves in 0ms
  sockV6_ = socket(AF_INET6, SOCK_STREAM, IPPROTO_TCP);
  if (sockV6_ != INVALID_SOCKET) {
    int v6only = 1;
    setsockopt(sockV6_, IPPROTO_IPV6, IPV6_V6ONLY, reinterpret_cast<const char*>(&v6only), sizeof(v6only));
    setsockopt(sockV6_, SOL_SOCKET, SO_REUSEADDR, reinterpret_cast<const char*>(&opt), sizeof(opt));
    sockaddr_in6 addr6{};
    addr6.sin6_family = AF_INET6;
    addr6.sin6_addr = in6addr_loopback;
    addr6.sin6_port = htons(static_cast<u_short>(port_));
    if (bind(sockV6_, reinterpret_cast<sockaddr*>(&addr6), sizeof(addr6)) == 0 && listen(sockV6_, 128) == 0) {
      threadV6_ = std::thread(&LocalHttpServer::AcceptLoop, this, sockV6_);
    } else {
      closesocket(sockV6_);
      sockV6_ = INVALID_SOCKET;
    }
  }
  return true;
}

void LocalHttpServer::Stop() {
  if (!running_.exchange(false)) return;
  if (sockV4_ != INVALID_SOCKET) {
    closesocket(sockV4_);
    sockV4_ = INVALID_SOCKET;
  }
  if (sockV6_ != INVALID_SOCKET) {
    closesocket(sockV6_);
    sockV6_ = INVALID_SOCKET;
  }
  if (threadV4_.joinable()) threadV4_.join();
  if (threadV6_.joinable()) threadV6_.join();
  if (wsaReady_.exchange(false)) {
    WSACleanup();
  }
}

void LocalHttpServer::AcceptLoop(SOCKET listenSock) {
  while (running_.load()) {
    SOCKET client = accept(listenSock, nullptr, nullptr);
    if (client == INVALID_SOCKET) {
      if (!running_.load()) break;
      Sleep(15);
      continue;
    }
    std::thread(&LocalHttpServer::HandleClient, this, client).detach();
  }
}

void LocalHttpServer::HandleClient(SOCKET clientSock) {
  int nodelay = 1;
  setsockopt(clientSock, IPPROTO_TCP, TCP_NODELAY, reinterpret_cast<const char*>(&nodelay), sizeof(nodelay));
  DWORD rcvTimeout = 60000;
  DWORD sndTimeout = 60000;
  setsockopt(clientSock, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&rcvTimeout), sizeof(rcvTimeout));
  setsockopt(clientSock, SOL_SOCKET, SO_SNDTIMEO, reinterpret_cast<const char*>(&sndTimeout), sizeof(sndTimeout));

  std::string rawReq;
  rawReq.reserve(16384);
  char buf[16384];
  size_t headerEnd = std::string::npos;
  size_t contentLength = 0;

  while (true) {
    int n = recv(clientSock, buf, sizeof(buf), 0);
    if (n <= 0) break;
    rawReq.append(buf, static_cast<size_t>(n));
    if (headerEnd == std::string::npos) {
      size_t pos = rawReq.find("\r\n\r\n");
      if (pos != std::string::npos) {
        headerEnd = pos + 4;
        std::string hdrOnly = rawReq.substr(0, pos);
        std::string clStr = FindHeaderValueCI(hdrOnly, "Content-Length");
        if (!clStr.empty()) {
          contentLength = static_cast<size_t>(std::max(0LL, _atoi64(clStr.c_str())));
        }
      }
    }
    if (headerEnd != std::string::npos && (rawReq.size() - headerEnd) >= contentLength) break;
    if (rawReq.size() > 36 * 1024 * 1024) break;
  }

  if (headerEnd == std::string::npos) {
    closesocket(clientSock);
    return;
  }

  std::string headerText = rawReq.substr(0, headerEnd);
  size_t lineEnd = headerText.find("\r\n");
  std::string reqLine = lineEnd != std::string::npos ? headerText.substr(0, lineEnd) : headerText;
  size_t sp1 = reqLine.find(' ');
  size_t sp2 = sp1 != std::string::npos ? reqLine.find(' ', sp1 + 1) : std::string::npos;
  std::string method = sp1 != std::string::npos ? reqLine.substr(0, sp1) : "GET";
  for (auto& c : method) c = static_cast<char>(toupper(static_cast<unsigned char>(c)));
  std::string rawTarget = (sp1 != std::string::npos)
    ? (sp2 != std::string::npos ? reqLine.substr(sp1 + 1, sp2 - sp1 - 1) : reqLine.substr(sp1 + 1))
    : "/";
  size_t qPos = rawTarget.find('?');
  std::string pathOnly = qPos != std::string::npos ? rawTarget.substr(0, qPos) : rawTarget;
  std::string body = rawReq.size() > headerEnd
    ? rawReq.substr(headerEnd, contentLength > 0 ? std::min(contentLength, rawReq.size() - headerEnd) : rawReq.size() - headerEnd)
    : "";

  if (method == "OPTIONS") {
    WriteHttpResponseStr(clientSock, 204, "No Content", "text/plain", "", "no-store");
    closesocket(clientSock);
    return;
  }

  // 1. Heartbeat
  if (pathOnly == "/__amh_heartbeat") {
    std::string out = std::string("{\"ok\":true,\"mode\":\"native-cpp-webview2\",\"version\":\"") + kAmhCppVersion + "\"}";
    WriteHttpResponseStr(clientSock, 200, "OK", "application/json; charset=utf-8", out, "no-store", method == "HEAD");
    closesocket(clientSock);
    return;
  }

  // 2. Runtime Config
  if (pathOnly == "/__amh_config") {
    std::string cfgOut;
    if (configPath_.empty() || !ReadFileBytesW(configPath_, cfgOut)) {
      cfgOut = std::string("{\"mode\":\"native-cpp-webview2\",\"version\":\"") + kAmhCppVersion +
               "\",\"cloudOrigin\":\"" + EscapeJsonString(CloudOrigin()) + "\"}";
    }
    WriteHttpResponseStr(clientSock, 200, "OK", "application/json; charset=utf-8", cfgOut, "no-store", method == "HEAD");
    closesocket(clientSock);
    return;
  }

  // 3. Cloud Health Check
  if (pathOnly == "/__amh_cloud_check") {
    std::string origin = CloudOrigin();
    bool reachable = false;
    long long latencyMs = 0;
    bool dbExists = FileExistsW(dbFilePath_);
    long long dbSizeBytes = 0;
    if (dbExists) {
      WIN32_FILE_ATTRIBUTE_DATA fad{};
      if (GetFileAttributesExW(dbFilePath_.c_str(), GetFileExInfoStandard, &fad)) {
        LARGE_INTEGER li{};
        li.LowPart = fad.nFileSizeLow;
        li.HighPart = static_cast<LONG>(fad.nFileSizeHigh);
        dbSizeBytes = li.QuadPart;
      }
    }
    if (origin.rfind("http", 0) == 0) {
      auto t0 = std::chrono::steady_clock::now();
      std::wstring wUrl = Utf8ToWideS(origin + "/api/health");
      URL_COMPONENTSW uc{};
      uc.dwStructSize = sizeof(uc);
      wchar_t hostBuf[256] = {};
      wchar_t pathBuf[512] = {};
      uc.lpszHostName = hostBuf; uc.dwHostNameLength = 256;
      uc.lpszUrlPath = pathBuf; uc.dwUrlPathLength = 512;
      if (WinHttpCrackUrl(wUrl.c_str(), 0, 0, &uc)) {
        HINTERNET hSess = WinHttpOpen(L"AMH-Cpp-Desktop/2.51.0", WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
        if (hSess) {
          WinHttpSetTimeouts(hSess, 4000, 4000, 4000, 4000);
          HINTERNET hConn = WinHttpConnect(hSess, hostBuf, uc.nPort, 0);
          if (hConn) {
            DWORD flags = (uc.nScheme == INTERNET_SCHEME_HTTPS) ? WINHTTP_FLAG_SECURE : 0;
            HINTERNET hReq = WinHttpOpenRequest(hConn, L"GET", pathBuf, nullptr, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, flags);
            if (hReq) {
              if (WinHttpSendRequest(hReq, WINHTTP_NO_ADDITIONAL_HEADERS, 0, WINHTTP_NO_REQUEST_DATA, 0, 0, 0) && WinHttpReceiveResponse(hReq, nullptr)) {
                DWORD statusCode = 0, sz = sizeof(statusCode);
                WinHttpQueryHeaders(hReq, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, nullptr, &statusCode, &sz, nullptr);
                reachable = (statusCode >= 200 && statusCode < 400);
              }
              WinHttpCloseHandle(hReq);
            }
            WinHttpCloseHandle(hConn);
          }
          WinHttpCloseHandle(hSess);
        }
      }
      latencyMs = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - t0).count();
    }
    std::ostringstream os;
    os << "{\"ok\":true,\"version\":\"" << kAmhCppVersion << "\",\"cloudOrigin\":\"" << EscapeJsonString(origin)
       << "\",\"cloudReachable\":" << (reachable ? "true" : "false")
       << ",\"latencyMs\":" << latencyMs
       << ",\"dbExists\":" << (dbExists ? "true" : "false")
       << ",\"dbSizeBytes\":" << dbSizeBytes << "}";
    WriteHttpResponseStr(clientSock, 200, "OK", "application/json; charset=utf-8", os.str(), "no-store", method == "HEAD");
    closesocket(clientSock);
    return;
  }

  // 4. Update Cloud Origin at runtime
  if (pathOnly == "/__amh_update_cloud" && method == "POST") {
    std::string nextOrigin = ExtractJsonStringField(body, "cloudOrigin");
    while (!nextOrigin.empty() && nextOrigin.back() == '/') nextOrigin.pop_back();
    if (nextOrigin.rfind("http", 0) == 0) {
      nextOrigin = SanitizeCloudOriginUtf8(std::move(nextOrigin));
      {
        std::lock_guard<std::mutex> lk(cloudMutex_);
        cloudOrigin_ = nextOrigin;
      }
      if (!configPath_.empty()) {
        std::string updatedCfg = std::string("{\"mode\":\"native-cpp-webview2\",\"version\":\"") + kAmhCppVersion +
                                 "\",\"cloudOrigin\":\"" + EscapeJsonString(nextOrigin) + "\"}";
        WriteFileBytesW(configPath_, updatedCfg.data(), updatedCfg.size());
      }
      WriteHttpResponseStr(clientSock, 200, "OK", "application/json; charset=utf-8",
        "{\"ok\":true,\"cloudOrigin\":\"" + EscapeJsonString(nextOrigin) + "\"}", "no-store");
    } else {
      WriteHttpResponseStr(clientSock, 400, "Bad Request", "application/json; charset=utf-8",
        "{\"ok\":false,\"error\":\"INVALID_CLOUD_ORIGIN\"}", "no-store");
    }
    closesocket(clientSock);
    return;
  }

  // 5. Launch external system browser safely for Google OAuth / Drive Auth Bridge
  if (pathOnly == "/__amh_open_external" && method == "POST") {
    std::string targetUrl = ExtractJsonStringField(body, "url");
    bool safeUrl = (targetUrl.rfind("https://", 0) == 0 ||
                    targetUrl.rfind("http://localhost:45731/", 0) == 0 ||
                    targetUrl.rfind("http://127.0.0.1:45731/", 0) == 0) &&
                   targetUrl.size() <= 2048;
    if (safeUrl) {
      for (char ch : targetUrl) {
        unsigned char uc = static_cast<unsigned char>(ch);
        if (uc <= 0x20 || ch == '"' || ch == '\'' || ch == '<' || ch == '>' || ch == '\\' || ch == '`') {
          safeUrl = false;
          break;
        }
      }
    }
    if (!safeUrl) {
      WriteHttpResponseStr(clientSock, 400, "Bad Request", "application/json; charset=utf-8",
        "{\"ok\":false,\"error\":\"INVALID_EXTERNAL_URL\"}", "no-store");
      closesocket(clientSock);
      return;
    }
    std::wstring wTarget = Utf8ToWideS(targetUrl);
    HINSTANCE res = ShellExecuteW(nullptr, L"open", wTarget.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
    bool launched = reinterpret_cast<INT_PTR>(res) > 32;
    WriteHttpResponseStr(clientSock, launched ? 200 : 500, launched ? "OK" : "Error",
      "application/json; charset=utf-8",
      launched ? "{\"ok\":true}" : "{\"ok\":false,\"error\":\"SHELL_EXECUTE_FAILED\"}", "no-store");
    closesocket(clientSock);
    return;
  }

  // 5a. Integrated frameless window controls (state / minimize / maximize / close / drag)
  if (pathOnly.rfind("/__amh_window/", 0) == 0) {
    if (method == "OPTIONS") {
      WriteHttpResponseStr(clientSock, 204, "No Content", "text/plain; charset=utf-8", "", "no-store", true);
      closesocket(clientSock);
      return;
    }
    std::string action = pathOnly.substr(std::strlen("/__amh_window/"));
    HWND target = FindWindowW(L"AMHAccountingCppHostWnd", nullptr);
    if (!target) {
      WriteHttpResponseStr(clientSock, 200, "OK", "application/json; charset=utf-8",
        "{\"ok\":true,\"supported\":false,\"frameless\":false,\"maximized\":false}",
        "no-store", method == "HEAD");
      closesocket(clientSock);
      return;
    }
    if (action == "apply-frameless" && method == "POST") {
      WriteHttpResponseStr(clientSock, 200, "OK", "application/json; charset=utf-8",
        "{\"ok\":true,\"frameless\":true,\"topCrop\":0}",
        "no-store", false);
      closesocket(clientSock);
      return;
    }
    if (action == "state") {
      bool maxState = IsZoomed(target) != FALSE;
      WriteHttpResponseStr(clientSock, 200, "OK", "application/json; charset=utf-8",
        std::string("{\"ok\":true,\"supported\":true,\"frameless\":true,\"maximized\":") +
          (maxState ? "true}" : "false}"),
        "no-store", method == "HEAD");
      closesocket(clientSock);
      return;
    }
    if (action == "minimize" && method == "POST") {
      ShowWindow(target, SW_MINIMIZE);
      WriteHttpResponseStr(clientSock, 200, "OK", "application/json; charset=utf-8", "{\"ok\":true}", "no-store", false);
      closesocket(clientSock);
      return;
    }
    if (action == "maximize" && method == "POST") {
      bool currentlyMax = IsZoomed(target) != FALSE;
      ShowWindow(target, currentlyMax ? SW_RESTORE : SW_MAXIMIZE);
      bool nextMax = !currentlyMax;
      WriteHttpResponseStr(clientSock, 200, "OK", "application/json; charset=utf-8",
        std::string("{\"ok\":true,\"maximized\":") + (nextMax ? "true}" : "false}"),
        "no-store", false);
      closesocket(clientSock);
      return;
    }
    if (action == "close" && method == "POST") {
      PostMessageW(target, WM_CLOSE, 0, 0);
      WriteHttpResponseStr(clientSock, 200, "OK", "application/json; charset=utf-8", "{\"ok\":true}", "no-store", false);
      closesocket(clientSock);
      return;
    }
    if (action == "drag" && method == "POST") {
      ReleaseCapture();
      PostMessageW(target, WM_SYSCOMMAND, 0xF012, 0);
      WriteHttpResponseStr(clientSock, 200, "OK", "application/json; charset=utf-8", "{\"ok\":true}", "no-store", false);
      closesocket(clientSock);
      return;
    }
    WriteHttpResponseStr(clientSock, 404, "Not Found", "application/json; charset=utf-8",
      "{\"ok\":false,\"error\":\"UNKNOWN_WINDOW_ACTION\"}", "no-store", false);
    closesocket(clientSock);
    return;
  }

  auto focusAmhHwnd = []() -> bool {
    HWND target = FindWindowW(L"AMHAccountingCppHostWnd", nullptr);
    if (!target) {
      EnumWindows([](HWND h, LPARAM lp) -> BOOL {
        if (!IsWindowVisible(h)) return TRUE;
        wchar_t title[256] = {};
        int len = GetWindowTextW(h, title, 255);
        if (len <= 0) return TRUE;
        std::wstring t(title, len);
        if (t.find(L"تأكيد تسجيل الدخول") != std::wstring::npos ||
            t.find(L"تم تسجيل الدخول") != std::wstring::npos ||
            t.find(L"Google") != std::wstring::npos) {
          return TRUE;
        }
        if (t.find(L"عبدالرحمن ظافر") != std::wstring::npos ||
            t.find(L"AMH —") != std::wstring::npos ||
            t.find(L"AMH للمحاسبة") != std::wstring::npos) {
          *reinterpret_cast<HWND*>(lp) = h;
          return FALSE;
        }
        return TRUE;
      }, reinterpret_cast<LPARAM>(&target));
    }
    if (!target) return false;
    if (IsIconic(target)) {
      ShowWindow(target, SW_RESTORE);
    } else {
      ShowWindow(target, SW_SHOW);
    }
    SetWindowPos(target, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
    SetWindowPos(target, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
    BringWindowToTop(target);
    SetForegroundWindow(target);
    return true;
  };

  // 5a. Loopback OAuth callback alias (/oauth-callback) supporting query or hash token handoff
  if (_stricmp(pathOnly.c_str(), "/oauth-callback") == 0) {
    if (method == "GET") {
      size_t qPos = rawTarget.find('?');
      std::string qs = (qPos != std::string::npos) ? rawTarget.substr(qPos + 1) : "";
      std::string sid = GetQueryOrFormParamS(qs, "sid");
      if (sid.empty()) sid = GetQueryOrFormParamS(qs, "state");
      std::string idToken = GetQueryOrFormParamS(qs, "idToken");
      if (idToken.empty()) idToken = GetQueryOrFormParamS(qs, "id_token");
      std::string accessToken = GetQueryOrFormParamS(qs, "accessToken");
      if (accessToken.empty()) accessToken = GetQueryOrFormParamS(qs, "access_token");
      std::string email = GetQueryOrFormParamS(qs, "email");

      if (!sid.empty() && (!idToken.empty() || !accessToken.empty())) {
        long long nowMs = NowUnixMsS();
        bool stored = false;
        {
          std::lock_guard<std::mutex> lk(authBridgeMutex_);
          auto it = authBridgeSessions_.find(sid);
          if (it != authBridgeSessions_.end() && it->second.expiresAtMs > nowMs && !it->second.ready) {
            it->second.idToken = idToken;
            it->second.accessToken = accessToken;
            it->second.email = email;
            it->second.ready = true;
            stored = true;
          }
        }
        if (stored) {
          focusAmhHwnd();
          WriteHttpResponseStr(clientSock, 200, "OK", "text/html; charset=utf-8", BuildAuthDoneHtmlS(), "no-store", false);
          closesocket(clientSock);
          return;
        }
      }

      // If tokens arrived in URL #hash fragment, extract client-side and POST back to /__amh_auth_bridge/complete
      std::string hashRelayHtml =
        "<!doctype html><html lang=\"ar\" dir=\"rtl\"><head><meta charset=\"utf-8\">"
        "<title>إكمال تسجيل الدخول — AMH</title></head>"
        "<body style=\"background:#0B0D11;color:#F4D87B;font-family:Tahoma,sans-serif;text-align:center;padding:48px\">"
        "<h2>جارٍ إعادة الجلسة بأمان إلى برنامج AMH للمحاسبة...</h2>"
        "<script>(function(){"
        "var q=new URLSearchParams(location.search);"
        "var h=new URLSearchParams((location.hash||'').replace(/^#/,''));"
        "var sid=q.get('sid')||q.get('state')||h.get('sid')||h.get('state')||'';"
        "var idToken=h.get('id_token')||h.get('idToken')||q.get('id_token')||q.get('idToken')||'';"
        "var accessToken=h.get('access_token')||h.get('accessToken')||q.get('access_token')||q.get('accessToken')||'';"
        "var email=h.get('email')||q.get('email')||'';"
        "if(sid&&(idToken||accessToken)){"
        "fetch('/__amh_auth_bridge/complete',{method:'POST',headers:{'Content-Type':'application/json'},"
        "body:JSON.stringify({sid:sid,idToken:idToken,accessToken:accessToken,email:email})})"
        ".then(function(){location.replace('/__amh_auth_done');})"
        ".catch(function(){document.body.innerHTML='<h2 style=\"color:#f87171\">تعذر إرسال بيانات الدخول إلى البرنامج</h2>';});"
        "}else{location.replace('/__amh_auth_done');}"
        "})();</script></body></html>";
      WriteHttpResponseStr(clientSock, 200, "OK", "text/html; charset=utf-8", hashRelayHtml, "no-store", false);
      closesocket(clientSock);
      return;
    }
    if (method == "POST") {
      // Rewrite alias to /__amh_auth_bridge/complete handler right below
      pathOnly = "/__amh_auth_bridge/complete";
    }
  }

  // 5b. Local Loopback Google Auth Bridge (/__amh_auth_bridge/start, /complete, /poll)
  if (pathOnly.rfind("/__amh_auth_bridge/", 0) == 0) {
    std::string bridgeAction = pathOnly.substr(std::strlen("/__amh_auth_bridge/"));
    while (!bridgeAction.empty() && bridgeAction.front() == '/') bridgeAction.erase(bridgeAction.begin());
    for (auto& c : bridgeAction) c = static_cast<char>(tolower(static_cast<unsigned char>(c)));
    long long nowMs = NowUnixMsS();

    if (bridgeAction == "start" && method == "POST") {
      std::string sid = GenerateHexTokenS(16);
      std::string pollSecret = GenerateHexTokenS(24);
      long long ttlMs = 300000;
      {
        std::lock_guard<std::mutex> lk(authBridgeMutex_);
        for (auto it = authBridgeSessions_.begin(); it != authBridgeSessions_.end();) {
          if (it->second.expiresAtMs <= nowMs) it = authBridgeSessions_.erase(it);
          else ++it;
        }
        LocalAuthBridgeEntry entry;
        entry.pollSecret = pollSecret;
        entry.expiresAtMs = nowMs + ttlMs;
        entry.ready = false;
        authBridgeSessions_[sid] = std::move(entry);
      }
      std::ostringstream os;
      os << "{\"ok\":true,\"sid\":\"" << sid << "\",\"pollSecret\":\"" << pollSecret
         << "\",\"expiresInMs\":" << ttlMs << "}";
      WriteHttpResponseStr(clientSock, 200, "OK", "application/json; charset=utf-8", os.str(), "no-store", false);
      closesocket(clientSock);
      return;
    }

    if (bridgeAction == "complete" && method == "POST") {
      std::string reqCt = FindHeaderValueCI(headerText, "Content-Type");
      std::string reqCtLow = reqCt;
      for (auto& c : reqCtLow) c = static_cast<char>(tolower(static_cast<unsigned char>(c)));
      bool isForm = reqCtLow.find("application/x-www-form-urlencoded") != std::string::npos;

      std::string sid = isForm ? GetQueryOrFormParamS(body, "sid") : ExtractJsonStringField(body, "sid");
      std::string idToken = isForm ? GetQueryOrFormParamS(body, "idToken") : ExtractJsonStringField(body, "idToken");
      std::string accessToken = isForm ? GetQueryOrFormParamS(body, "accessToken") : ExtractJsonStringField(body, "accessToken");
      std::string email = isForm ? GetQueryOrFormParamS(body, "email") : ExtractJsonStringField(body, "email");

      if (sid.empty() || (idToken.empty() && accessToken.empty())) {
        if (isForm) {
          WriteHttpResponseStr(clientSock, 400, "Bad Request", "text/html; charset=utf-8",
            "<!doctype html><html lang=\"ar\" dir=\"rtl\"><head><meta charset=\"utf-8\"><title>خطأ</title></head>"
            "<body style=\"background:#0B0D11;color:#f87171;font-family:Tahoma,sans-serif;text-align:center;padding:40px\">"
            "بيانات جلسة تسجيل الدخول غير مكتملة.</body></html>",
            "no-store", false);
        } else {
          WriteHttpResponseStr(clientSock, 400, "Bad Request", "application/json; charset=utf-8",
            "{\"ok\":false,\"error\":\"MISSING_FIELDS\"}", "no-store", false);
        }
        closesocket(clientSock);
        return;
      }

      bool stored = false;
      {
        std::lock_guard<std::mutex> lk(authBridgeMutex_);
        auto it = authBridgeSessions_.find(sid);
        if (it != authBridgeSessions_.end() && it->second.expiresAtMs > nowMs && !it->second.ready) {
          it->second.idToken = idToken;
          it->second.accessToken = accessToken;
          it->second.email = email;
          it->second.ready = true;
          stored = true;
        }
      }

      if (!stored) {
        if (isForm) {
          WriteHttpResponseStr(clientSock, 410, "Gone", "text/html; charset=utf-8",
            "<!doctype html><html lang=\"ar\" dir=\"rtl\"><head><meta charset=\"utf-8\"><title>انتهت الجلسة</title></head>"
            "<body style=\"background:#0B0D11;color:#fbbf24;font-family:Tahoma,sans-serif;text-align:center;padding:40px\">"
            "انتهت صلاحية جلسة تسجيل الدخول. أعد المحاولة من داخل البرنامج.</body></html>",
            "no-store", false);
        } else {
          WriteHttpResponseStr(clientSock, 410, "Gone", "application/json; charset=utf-8",
            "{\"ok\":false,\"error\":\"SESSION_EXPIRED_OR_USED\"}", "no-store", false);
        }
        closesocket(clientSock);
        return;
      }

      focusAmhHwnd();
      if (isForm) {
        WriteHttpResponseStr(clientSock, 200, "OK", "text/html; charset=utf-8", BuildAuthDoneHtmlS(), "no-store", false);
      } else {
        WriteHttpResponseStr(clientSock, 200, "OK", "application/json; charset=utf-8", "{\"ok\":true}", "no-store", false);
      }
      closesocket(clientSock);
      return;
    }

    if (bridgeAction == "poll" && method == "GET") {
      std::string qs = (qPos != std::string::npos) ? rawTarget.substr(qPos + 1) : "";
      std::string sid = GetQueryOrFormParamS(qs, "sid");
      std::string secret = FindHeaderValueCI(headerText, "X-AMH-Poll-Secret");
      if (sid.empty() || secret.empty()) {
        WriteHttpResponseStr(clientSock, 400, "Bad Request", "application/json; charset=utf-8",
          "{\"status\":\"expired\",\"error\":\"MISSING_SESSION_OR_SECRET\"}", "no-store", false);
        closesocket(clientSock);
        return;
      }

      std::string outJson;
      int statusCode = 200;
      std::string statusText = "OK";
      {
        std::lock_guard<std::mutex> lk(authBridgeMutex_);
        auto it = authBridgeSessions_.find(sid);
        if (it == authBridgeSessions_.end() || it->second.expiresAtMs <= nowMs) {
          if (it != authBridgeSessions_.end()) authBridgeSessions_.erase(it);
          statusCode = 410;
          statusText = "Gone";
          outJson = "{\"status\":\"expired\"}";
        } else if (it->second.pollSecret != secret) {
          statusCode = 403;
          statusText = "Forbidden";
          outJson = "{\"status\":\"expired\",\"error\":\"INVALID_SECRET\"}";
        } else if (!it->second.ready) {
          outJson = "{\"status\":\"pending\"}";
        } else {
          outJson = std::string("{\"status\":\"ready\",\"idToken\":\"") + EscapeJsonString(it->second.idToken) +
            "\",\"accessToken\":\"" + EscapeJsonString(it->second.accessToken) +
            "\",\"email\":\"" + EscapeJsonString(it->second.email) + "\"}";
          authBridgeSessions_.erase(it);
        }
      }
      WriteHttpResponseStr(clientSock, statusCode, statusText, "application/json; charset=utf-8", outJson, "no-store", false);
      closesocket(clientSock);
      return;
    }

    WriteHttpResponseStr(clientSock, 404, "Not Found", "application/json; charset=utf-8",
      "{\"ok\":false,\"error\":\"UNKNOWN_BRIDGE_ACTION\"}", "no-store", false);
    closesocket(clientSock);
    return;
  }

  // 5c. Bring AMH EXE window back to front and auto-close the external OAuth browser tab
  if (pathOnly == "/__amh_focus_app" || pathOnly == "/__amh_auth_done") {
    bool focused = focusAmhHwnd();
    if (pathOnly == "/__amh_auth_done") {
      WriteHttpResponseStr(clientSock, 200, "OK", "text/html; charset=utf-8", BuildAuthDoneHtmlS(), "no-store", method == "HEAD");
    } else {
      WriteHttpResponseStr(clientSock, 200, "OK", "application/json; charset=utf-8",
        focused ? "{\"ok\":true,\"focused\":true}" : "{\"ok\":true,\"focused\":false}", "no-store", method == "HEAD");
    }
    closesocket(clientSock);
    return;
  }

  // 6. Graceful shutdown
  if (pathOnly == "/__amh_shutdown") {
    WriteHttpResponseStr(clientSock, 200, "OK", "application/json; charset=utf-8", "{\"ok\":true,\"stopping\":true}", "no-store");
    closesocket(clientSock);
    std::thread([this]() {
      Sleep(120);
      Stop();
      PostQuitMessage(0);
    }).detach();
    return;
  }

  // 6. Unified Local Windows Disk Database (/__amh_db/load & /__amh_db/save)
  if (pathOnly.rfind("/__amh_db/", 0) == 0) {
    if (method == "GET" && _stricmp(pathOnly.c_str(), "/__amh_db/load") == 0) {
      std::string dbContent = "{}";
      {
        std::lock_guard<std::mutex> lk(dbMutex_);
        if (!ReadFileBytesW(dbFilePath_, dbContent)) {
          if (!ReadFileBytesW(dbFilePath_ + L".bak", dbContent)) {
            dbContent = "{}";
          }
        }
      }
      WriteHttpResponseStr(clientSock, 200, "OK", "application/json; charset=utf-8", dbContent, "no-store");
      closesocket(clientSock);
      return;
    }
    if (method == "POST" && _stricmp(pathOnly.c_str(), "/__amh_db/save") == 0) {
      bool savedOk = false;
      if (!body.empty()) {
        std::lock_guard<std::mutex> lk(dbMutex_);
        EnsureDirTreeW(dataDir_);
        EnsureDirTreeW(backupsDir_);
        std::wstring tmpPath = dbFilePath_ + L".tmp";
        std::wstring bakPath = dbFilePath_ + L".bak";
        if (WriteFileBytesW(tmpPath, body.data(), body.size())) {
          if (FileExistsW(dbFilePath_)) {
            CopyFileW(dbFilePath_.c_str(), bakPath.c_str(), FALSE);
          }
          if (MoveFileExW(tmpPath.c_str(), dbFilePath_.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
            savedOk = true;
          }
        }
        // Throttle rolling daily backup write to at most once every 15 minutes so large datasets never stall!
        long long nowMs = std::chrono::duration_cast<std::chrono::milliseconds>(
          std::chrono::steady_clock::now().time_since_epoch()).count();
        if (savedOk && (lastDailyBackupMs_ == 0 || (nowMs - lastDailyBackupMs_) >= 15LL * 60 * 1000)) {
          SYSTEMTIME st{};
          GetLocalTime(&st);
          std::wstring dateStr = L"amh-" +
            std::to_wstring(st.wYear) + L"-" +
            (st.wMonth < 10 ? L"0" : L"") + std::to_wstring(st.wMonth) + L"-" +
            (st.wDay < 10 ? L"0" : L"") + std::to_wstring(st.wDay) + L".json";
          std::wstring dailyPath = backupsDir_ + L"\\" + dateStr;
          WriteFileBytesW(dailyPath, body.data(), body.size());
          lastDailyBackupMs_ = nowMs;
        }
      }
      WriteHttpResponseStr(clientSock, savedOk ? 200 : 500, savedOk ? "OK" : "Error",
        "application/json; charset=utf-8", savedOk ? "{\"ok\":true}" : "{\"ok\":false}", "no-store");
      closesocket(clientSock);
      return;
    }
  }

  // 7. Built-in Same-Origin Dual-Mode Windows Printer Engine (/__amh_print/*)
  if (pathOnly.rfind("/__amh_print/", 0) == 0) {
    auto physical = GetPhysicalPrintersUtf8();
    std::wstring bestPrinterW = ResolvePhysicalPrinterW("");
    std::string bestPrinter = WideToUtf8S(bestPrinterW);
    bool hasPhysical = !physical.empty() && !bestPrinter.empty();
    std::string printersJson = BuildPrintersJsonArray(physical);

    if (method == "POST" && (_stricmp(pathOnly.c_str(), "/__amh_print/print-raw") == 0 || _stricmp(pathOnly.c_str(), "/__amh_print/raw") == 0)) {
      std::string reqPrinter = ExtractJsonStringField(body, "printer");
      std::wstring targetPrinterW = ResolvePhysicalPrinterW(reqPrinter);
      if (targetPrinterW.empty()) {
        WriteHttpResponseStr(clientSock, 404, "Not Found", "application/json; charset=utf-8",
          "{\"ok\":false,\"hasPhysicalPrinter\":false,\"error\":\"NO_PHYSICAL_PRINTER\",\"printers\":" + printersJson + "}", "no-store");
        closesocket(clientSock);
        return;
      }

      std::string dataB64 = ExtractJsonStringField(body, "dataBase64");
      std::string imgB64 = ExtractJsonStringField(body, "imageBase64");
      std::string mode = ExtractJsonStringField(body, "mode");
      for (auto& c : mode) c = static_cast<char>(tolower(static_cast<unsigned char>(c)));
      int paperWidthMm = ExtractJsonIntField(body, "paperWidthMm", 80);

      bool ok = false;
      std::string methodUsed = "raw";
      bool preferGdi = (mode == "gdi") || (IsOfficeGdiPrinterName(targetPrinterW) && !IsThermalPrinterName(targetPrinterW));

      if (preferGdi && !imgB64.empty()) {
        auto pngBytes = Base64Decode(imgB64);
        ok = SendGdiPngImage(targetPrinterW, pngBytes, paperWidthMm);
        if (ok) methodUsed = "gdi";
      }
      if (!ok && !dataB64.empty() && mode != "gdi") {
        auto rawBytes = Base64Decode(dataB64);
        ok = SendRawEscPos(targetPrinterW, rawBytes, methodUsed);
      }
      if (!ok && !imgB64.empty()) {
        auto pngBytes = Base64Decode(imgB64);
        ok = SendGdiPngImage(targetPrinterW, pngBytes, paperWidthMm);
        if (ok) methodUsed = "gdi";
      }

      std::string resp = std::string("{\"ok\":") + (ok ? "true" : "false") +
        ",\"hasPhysicalPrinter\":true,\"printer\":\"" + EscapeJsonString(WideToUtf8S(targetPrinterW)) +
        "\",\"method\":\"" + methodUsed + "\",\"printers\":" + printersJson + "}";
      WriteHttpResponseStr(clientSock, ok ? 200 : 500, ok ? "OK" : "Error", "application/json; charset=utf-8", resp, "no-store");
      closesocket(clientSock);
      return;
    }

    std::string statusJson = std::string("{\"ok\":true,\"engine\":\"cpp-native-winspool-gdi\",\"hasPhysicalPrinter\":") +
      (hasPhysical ? "true" : "false") + ",\"printer\":\"" + EscapeJsonString(bestPrinter) +
      "\",\"printers\":" + printersJson + "}";
    WriteHttpResponseStr(clientSock, 200, "OK", "application/json; charset=utf-8", statusJson, "no-store", method == "HEAD");
    closesocket(clientSock);
    return;
  }

  // 8. Cloud /api/* Reverse Proxy
  if (pathOnly.rfind("/api/", 0) == 0) {
    ProxyApiRequest(clientSock, method, rawTarget, headerText, body);
    closesocket(clientSock);
    return;
  }

  // 9. Locally bundled APK/setup downloads
  if (!downloadsDir_.empty() && pathOnly.rfind("/downloads/", 0) == 0) {
    std::string decodedDl = UrlDecode(pathOnly.substr(11));
    if (decodedDl.find('/') == std::string::npos && decodedDl.find('\\') == std::string::npos && decodedDl.find("..") == std::string::npos) {
      std::wstring dlFile = downloadsDir_ + L"\\" + Utf8ToWideS(decodedDl);
      std::string dlBytes;
      if (ReadFileBytesW(dlFile, dlBytes)) {
        WriteHttpResponse(clientSock, 200, "OK", GetMimeType(dlFile), dlBytes.data(), dlBytes.size(), "no-store", method == "HEAD");
        closesocket(clientSock);
        return;
      }
    }
  }

  // 10. Serve Static Embedded Web UI (dist/ files with SPA fallback to index.html)
  std::string decoded = UrlDecode(pathOnly);
  while (!decoded.empty() && decoded.front() == '/') decoded.erase(decoded.begin());
  if (decoded.empty()) decoded = "index.html";
  if (decoded.find("..") != std::string::npos) decoded = "index.html";

  std::wstring relW = Utf8ToWideS(decoded);
  std::replace(relW.begin(), relW.end(), L'/', L'\\');
  std::wstring candidate = appDir_ + L"\\" + relW;
  std::wstring targetFile = FileExistsW(candidate) ? candidate : (appDir_ + L"\\index.html");

  std::string fileBytes;
  if (!ReadFileBytesW(targetFile, fileBytes)) {
    std::string msg = "AMH embedded app/index.html missing";
    WriteHttpResponseStr(clientSock, 404, "Not Found", "text/plain; charset=utf-8", msg, "no-store", method == "HEAD");
    closesocket(clientSock);
    return;
  }

  std::string mime = GetMimeType(targetFile);
  std::string cacheHdr = (decoded == "index.html" || decoded == "sw.js" || decoded == "manifest.webmanifest")
    ? "no-store, no-cache, must-revalidate"
    : (decoded.rfind("assets/", 0) == 0 ? "public, max-age=31536000, immutable" : "public, max-age=3600");
  WriteHttpResponse(clientSock, 200, "OK", mime, fileBytes.data(), fileBytes.size(), cacheHdr, method == "HEAD");
  closesocket(clientSock);
}

void LocalHttpServer::ProxyApiRequest(
  SOCKET clientSock,
  const std::string& method,
  const std::string& rawTarget,
  const std::string& headersBlock,
  const std::string& body
) {
  std::string origin = CloudOrigin();
  if (origin.rfind("http", 0) != 0) {
    WriteHttpResponseStr(clientSock, 503, "Service Unavailable", "application/json; charset=utf-8",
      "{\"ok\":false,\"offline\":true,\"error\":\"البرنامج يعمل محلياً بدون خادم سحابي مضبوط.\"}", "no-store");
    return;
  }

  std::wstring fullW = Utf8ToWideS(origin + rawTarget);
  URL_COMPONENTSW uc{};
  uc.dwStructSize = sizeof(uc);
  wchar_t hostBuf[256] = {};
  wchar_t pathBuf[2048] = {};
  uc.lpszHostName = hostBuf; uc.dwHostNameLength = 256;
  uc.lpszUrlPath = pathBuf; uc.dwUrlPathLength = 2048;

  if (!WinHttpCrackUrl(fullW.c_str(), 0, 0, &uc)) {
    WriteHttpResponseStr(clientSock, 502, "Bad Gateway", "application/json; charset=utf-8",
      "{\"ok\":false,\"error\":\"INVALID_PROXY_URL\"}", "no-store");
    return;
  }

  bool isSseTarget =
    rawTarget.rfind("/api/sync/events", 0) == 0 ||
    rawTarget.rfind("/api/relay/events", 0) == 0;
  std::string acceptHdr = FindHeaderValueCI(headersBlock, "Accept");
  if (acceptHdr.find("text/event-stream") != std::string::npos) {
    isSseTarget = true;
  }

#ifdef WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY
  HINTERNET hSess = WinHttpOpen(L"AMH-Cpp-Desktop/2.51.0", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
  if (!hSess) {
    hSess = WinHttpOpen(L"AMH-Cpp-Desktop/2.51.0", WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
  }
#else
  HINTERNET hSess = WinHttpOpen(L"AMH-Cpp-Desktop/2.51.0", WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
#endif
  if (!hSess) {
    WriteHttpResponseStr(clientSock, 503, "Service Unavailable", "application/json; charset=utf-8",
      "{\"ok\":false,\"offline\":true}", "no-store");
    return;
  }
  bool isUploadTarget =
    rawTarget.rfind("/api/sync/backup", 0) == 0 ||
    rawTarget.rfind("/api/backup/", 0) == 0;
  int reqTimeoutMs = isSseTarget ? 600000 : (isUploadTarget ? 125000 : 75000);
  WinHttpSetTimeouts(hSess, 10000, 15000, reqTimeoutMs, reqTimeoutMs);
  HINTERNET hConn = WinHttpConnect(hSess, hostBuf, uc.nPort, 0);
  if (!hConn) {
    WinHttpCloseHandle(hSess);
    WriteHttpResponseStr(clientSock, 503, "Service Unavailable", "application/json; charset=utf-8",
      "{\"ok\":false,\"offline\":true,\"error\":\"تعذر الاتصال بالسحابة.\"}", "no-store");
    return;
  }

  DWORD flags = (uc.nScheme == INTERNET_SCHEME_HTTPS) ? WINHTTP_FLAG_SECURE : 0;
  std::wstring wMethod = Utf8ToWideS(method);
  HINTERNET hReq = WinHttpOpenRequest(hConn, wMethod.c_str(), pathBuf, nullptr, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, flags);
  if (!hReq) {
    WinHttpCloseHandle(hConn);
    WinHttpCloseHandle(hSess);
    WriteHttpResponseStr(clientSock, 503, "Service Unavailable", "application/json; charset=utf-8",
      "{\"ok\":false,\"offline\":true}", "no-store");
    return;
  }

  DWORD redirectPolicy = WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
  WinHttpSetOption(hReq, WINHTTP_OPTION_REDIRECT_POLICY, &redirectPolicy, sizeof(redirectPolicy));

  std::ostringstream extraHeaders;
  const char* passHdrs[] = { "Content-Type", "Content-Encoding", "Authorization", "X-AMH-Refresh-Token", "X-AMH-Poll-Secret", "X-AMH-UID", "Last-Event-ID", "Origin", "Accept" };
  for (const char* hn : passHdrs) {
    std::string val = FindHeaderValueCI(headersBlock, hn);
    if (!val.empty()) extraHeaders << hn << ": " << val << "\r\n";
  }
  std::wstring wExtra = Utf8ToWideS(extraHeaders.str());

  LPVOID bodyPtr = body.empty() ? WINHTTP_NO_REQUEST_DATA : const_cast<char*>(body.data());
  DWORD bodyLen = static_cast<DWORD>(body.size());

  BOOL ok = WinHttpSendRequest(hReq, wExtra.empty() ? WINHTTP_NO_ADDITIONAL_HEADERS : wExtra.c_str(),
    static_cast<DWORD>(wExtra.size()), bodyPtr, bodyLen, bodyLen, 0);
  if (ok) ok = WinHttpReceiveResponse(hReq, nullptr);

  if (!ok) {
    WinHttpCloseHandle(hReq);
    WinHttpCloseHandle(hConn);
    WinHttpCloseHandle(hSess);
    WriteHttpResponseStr(clientSock, 503, "Service Unavailable", "application/json; charset=utf-8",
      "{\"ok\":false,\"offline\":true,\"error\":\"تعذر الوصول للخادم السحابي — البيانات محفوظة محلياً.\"}", "no-store");
    return;
  }

  DWORD statusCode = 200, sz = sizeof(statusCode);
  WinHttpQueryHeaders(hReq, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, nullptr, &statusCode, &sz, nullptr);

  if (statusCode >= 300 && statusCode < 400) {
    wchar_t locBuf[2048] = {};
    DWORD locSz = sizeof(locBuf);
    std::string locStr;
    if (WinHttpQueryHeaders(hReq, WINHTTP_QUERY_LOCATION, nullptr, locBuf, &locSz, nullptr)) {
      locStr = WideToUtf8S(locBuf);
    }
    WinHttpCloseHandle(hReq);
    WinHttpCloseHandle(hConn);
    WinHttpCloseHandle(hSess);
    std::string locLow = locStr;
    for (auto& c : locLow) c = static_cast<char>(tolower(static_cast<unsigned char>(c)));
    if (locLow.find("__cookie_check") != std::string::npos ||
        locLow.find("applet-auth-bridge") != std::string::npos ||
        locLow.find("accounts.google.com") != std::string::npos ||
        locLow.find("aistudio.google.com") != std::string::npos) {
      WriteHttpResponseStr(clientSock, 502, "Bad Gateway", "application/json; charset=utf-8",
        "{\"ok\":false,\"authGate\":true,\"error\":\"الرابط السحابي الحالي هو رابط معاينة خاص محمي بـ AI Studio ولا يسمح بالربط المباشر من تطبيق الويندوز. احتفظ بالتطبيق المثبّت من GitHub، وانشر التطبيق مرة واحدة من زر Publish ثم الصق الرابط العام المنشور في الخانة أدناه واضغط «حفظ وتحديث الآن» (أو أضفه في متغير AMH_CLOUD_URL على GitHub).\"}",
        "no-store");
      return;
    }
    WriteHttpResponseStr(clientSock, 502, "Bad Gateway", "application/json; charset=utf-8",
      "{\"ok\":false,\"error\":\"تم توجيه طلب الخادم السحابي إلى صفحة غير متوقعة — يرجى التحقق من رابط النشر العام.\"}",
      "no-store");
    return;
  }

  wchar_t ctBuf[256] = {};
  DWORD ctSz = sizeof(ctBuf);
  std::string respCt = "application/json; charset=utf-8";
  if (WinHttpQueryHeaders(hReq, WINHTTP_QUERY_CONTENT_TYPE, nullptr, ctBuf, &ctSz, nullptr)) {
    std::string s = WideToUtf8S(ctBuf);
    if (!s.empty()) respCt = s;
  }

  std::string ctLow = respCt;
  for (auto& c : ctLow) c = static_cast<char>(tolower(static_cast<unsigned char>(c)));
  if (statusCode == 200 && (isSseTarget || ctLow.find("text/event-stream") != std::string::npos)) {
    std::ostringstream sseHdr;
    sseHdr << "HTTP/1.1 200 OK\r\n"
           << "Content-Type: " << (ctLow.find("text/event-stream") != std::string::npos ? respCt : "text/event-stream; charset=utf-8") << "\r\n"
           << "Cache-Control: no-cache, no-transform\r\n"
           << "X-Accel-Buffering: no\r\n"
           << "Access-Control-Allow-Origin: *\r\n"
           << "Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS\r\n"
           << "Access-Control-Allow-Headers: Content-Type, Content-Encoding, Authorization, X-AMH-Refresh-Token, X-AMH-Poll-Secret, X-AMH-UID, Last-Event-ID, X-Requested-With\r\n"
           << "Access-Control-Allow-Private-Network: true\r\n"
           << "Connection: close\r\n\r\n";
    std::string sseHdrStr = sseHdr.str();
    if (SendAll(clientSock, sseHdrStr.data(), sseHdrStr.size())) {
      DWORD avail = 0;
      while (running_.load() && WinHttpQueryDataAvailable(hReq, &avail) && avail > 0) {
        std::string chunk(avail, '\0');
        DWORD read = 0;
        if (!WinHttpReadData(hReq, &chunk[0], avail, &read) || read == 0) {
          break;
        }
        if (!SendAll(clientSock, chunk.data(), static_cast<size_t>(read))) {
          break;
        }
      }
    }
    WinHttpCloseHandle(hReq);
    WinHttpCloseHandle(hConn);
    WinHttpCloseHandle(hSess);
    return;
  }

  std::string respBody;
  DWORD avail = 0;
  while (WinHttpQueryDataAvailable(hReq, &avail) && avail > 0) {
    size_t oldSz = respBody.size();
    respBody.resize(oldSz + avail);
    DWORD read = 0;
    if (!WinHttpReadData(hReq, &respBody[oldSz], avail, &read) || read == 0) {
      respBody.resize(oldSz);
      break;
    }
    respBody.resize(oldSz + read);
  }

  WinHttpCloseHandle(hReq);
  WinHttpCloseHandle(hConn);
  WinHttpCloseHandle(hSess);

  bool isApiAuthCheckRoute =
    rawTarget.rfind("/api/whatsapp/", 0) == 0 ||
    rawTarget.rfind("/api/sync/", 0) == 0 ||
    rawTarget.rfind("/api/relay/", 0) == 0 ||
    rawTarget.rfind("/api/backup/", 0) == 0;
  if (isApiAuthCheckRoute &&
      (ctLow.find("text/html") != std::string::npos ||
       respBody.find("__cookie_check") != std::string::npos ||
       respBody.find("applet-auth-bridge") != std::string::npos ||
       respBody.find("<!DOCTYPE html") != std::string::npos ||
       respBody.find("<!doctype html") != std::string::npos)) {
    WriteHttpResponseStr(clientSock, 502, "Bad Gateway", "application/json; charset=utf-8",
      "{\"ok\":false,\"authGate\":true,\"error\":\"الرابط السحابي الحالي هو رابط معاينة خاص محمي بـ AI Studio ولا يسمح بالربط المباشر من تطبيق الويندوز. احتفظ بالتطبيق المثبّت من GitHub، وانشر التطبيق مرة واحدة من زر Publish ثم الصق الرابط العام المنشور في الخانة أدناه واضغط «حفظ وتحديث الآن» (أو أضفه في متغير AMH_CLOUD_URL على GitHub).\"}",
      "no-store");
    return;
  }

  WriteHttpResponse(clientSock, static_cast<int>(statusCode), "OK", respCt, respBody.data(), respBody.size(), "no-store", false);
}

} // namespace amh
