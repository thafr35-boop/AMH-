#include "win_printer.hpp"

#include <windows.h>
#include <winspool.h>
#include <objidl.h>
#include <gdiplus.h>
#include <shlwapi.h>

#include <algorithm>
#include <cmath>
#include <cwctype>
#include <memory>
#include <sstream>

namespace amh {

static std::wstring ToLowerW(const std::wstring& s) {
  std::wstring out = s;
  for (auto& ch : out) ch = static_cast<wchar_t>(towlower(ch));
  return out;
}

static std::string WideToUtf8(const std::wstring& w) {
  if (w.empty()) return "";
  int len = WideCharToMultiByte(CP_UTF8, 0, w.c_str(), static_cast<int>(w.size()), nullptr, 0, nullptr, nullptr);
  if (len <= 0) return "";
  std::string out(len, '\0');
  WideCharToMultiByte(CP_UTF8, 0, w.c_str(), static_cast<int>(w.size()), &out[0], len, nullptr, nullptr);
  return out;
}

static std::wstring Utf8ToWide(const std::string& s) {
  if (s.empty()) return L"";
  int len = MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), nullptr, 0);
  if (len <= 0) return L"";
  std::wstring out(len, L'\0');
  MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), &out[0], len);
  return out;
}

static bool ContainsAnyCI(const std::wstring& haystack, const wchar_t* const* needles, size_t count) {
  std::wstring lo = ToLowerW(haystack);
  for (size_t i = 0; i < count; ++i) {
    if (lo.find(needles[i]) != std::wstring::npos) return true;
  }
  return false;
}

bool IsVirtualPrinterName(const std::wstring& name) {
  if (name.empty()) return true;
  static const wchar_t* const kVirtual[] = {
    L"microsoft print to pdf", L"microsoft xps", L"onenote", L"fax", L"send to",
    L"adobe pdf", L"foxit", L"cutepdf", L"pdfcreator", L"webex", L"anydesk",
    L"snagit", L"dopdf", L"primopdf", L"bullzip"
  };
  return ContainsAnyCI(name, kVirtual, sizeof(kVirtual) / sizeof(kVirtual[0]));
}

bool IsThermalPrinterName(const std::wstring& name) {
  if (name.empty()) return false;
  static const wchar_t* const kThermal[] = {
    L"bixolon", L"srp", L"350", L"330", L"pos", L"thermal", L"receipt",
    L"80mm", L"58mm", L"xp-", L"xprinter", L"rongta", L"tm-", L"star",
    L"tsp", L"citizen", L"sewoo", L"zebra", L"gprinter", L"gp-", L"80series", L"58series"
  };
  return ContainsAnyCI(name, kThermal, sizeof(kThermal) / sizeof(kThermal[0]));
}

bool IsOfficeGdiPrinterName(const std::wstring& name) {
  if (name.empty()) return false;
  static const wchar_t* const kOffice[] = {
    L"hp ", L"hewlett", L"laserjet", L"deskjet", L"officejet", L"canon",
    L"brother", L"ricoh", L"kyocera", L"xerox", L"konica", L"lexmark",
    L"pantum", L"samsung ml", L"samsung sl", L"epson l", L"ecotank"
  };
  return ContainsAnyCI(name, kOffice, sizeof(kOffice) / sizeof(kOffice[0]));
}

static std::vector<std::wstring> GetPhysicalPrintersW() {
  std::vector<std::wstring> result;
  DWORD needed = 0, returned = 0;
  DWORD flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
  EnumPrintersW(flags, nullptr, 2, nullptr, 0, &needed, &returned);
  if (needed == 0) return result;

  std::vector<BYTE> buffer(needed);
  if (!EnumPrintersW(flags, nullptr, 2, buffer.data(), needed, &needed, &returned)) {
    return result;
  }

  auto* infos = reinterpret_cast<PRINTER_INFO_2W*>(buffer.data());
  for (DWORD i = 0; i < returned; ++i) {
    if (!infos[i].pPrinterName) continue;
    std::wstring pname = infos[i].pPrinterName;
    if (!pname.empty() && !IsVirtualPrinterName(pname)) {
      result.push_back(pname);
    }
  }
  return result;
}

std::vector<std::string> GetPhysicalPrintersUtf8() {
  auto list = GetPhysicalPrintersW();
  std::vector<std::string> out;
  out.reserve(list.size());
  for (const auto& w : list) out.push_back(WideToUtf8(w));
  return out;
}

std::wstring ResolvePhysicalPrinterW(const std::string& requestedUtf8) {
  auto physical = GetPhysicalPrintersW();
  if (physical.empty()) return L"";

  std::wstring reqW = Utf8ToWide(requestedUtf8);
  std::wstring reqLo = ToLowerW(reqW);
  if (!reqW.empty() && reqLo != L"bixolon") {
    for (const auto& p : physical) {
      if (ToLowerW(p) == reqLo) return p;
    }
    for (const auto& p : physical) {
      if (ToLowerW(p).find(reqLo) != std::wstring::npos) return p;
    }
  }

  for (const auto& p : physical) {
    if (IsThermalPrinterName(p)) return p;
  }

  wchar_t defName[512] = {};
  DWORD sz = 512;
  if (GetDefaultPrinterW(defName, &sz)) {
    std::wstring defW(defName);
    if (!defW.empty() && !IsVirtualPrinterName(defW)) return defW;
  }

  return physical[0];
}

bool SendRawEscPos(const std::wstring& printerName, const std::vector<unsigned char>& rawBytes, std::string& outMethod) {
  outMethod = "raw";
  if (printerName.empty() || IsVirtualPrinterName(printerName) || rawBytes.empty()) return false;

  HANDLE hPrinter = nullptr;
  if (!OpenPrinterW(const_cast<LPWSTR>(printerName.c_str()), &hPrinter, nullptr)) {
    return false;
  }

  bool ok = false;
  const wchar_t* docName = L"AMH Thermal Slip";
  const wchar_t* modes[] = { L"RAW", L"XPS_PASS", nullptr };
  const char* modeNames[] = { "raw", "xps_pass", "raw_default" };

  for (int i = 0; i < 3; ++i) {
    DOC_INFO_1W di = {};
    di.pDocName = const_cast<LPWSTR>(docName);
    di.pOutputFile = nullptr;
    di.pDatatype = const_cast<LPWSTR>(modes[i]);

    if (StartDocPrinterW(hPrinter, 1, reinterpret_cast<LPBYTE>(&di))) {
      outMethod = modeNames[i];
      if (StartPagePrinter(hPrinter)) {
        DWORD written = 0;
        if (WritePrinter(hPrinter, const_cast<unsigned char*>(rawBytes.data()), static_cast<DWORD>(rawBytes.size()), &written) && written > 0) {
          ok = true;
        }
        EndPagePrinter(hPrinter);
      }
      EndDocPrinter(hPrinter);
      if (ok) break;
    }
  }

  ClosePrinter(hPrinter);
  return ok;
}

bool SendGdiPngImage(const std::wstring& printerName, const std::vector<unsigned char>& pngBytes, int paperWidthMm) {
  if (printerName.empty() || IsVirtualPrinterName(printerName) || pngBytes.empty()) return false;

  HGLOBAL hMem = GlobalAlloc(GMEM_MOVEABLE, pngBytes.size());
  if (!hMem) return false;
  void* pData = GlobalLock(hMem);
  if (!pData) {
    GlobalFree(hMem);
    return false;
  }
  memcpy(pData, pngBytes.data(), pngBytes.size());
  GlobalUnlock(hMem);

  IStream* pStream = nullptr;
  if (FAILED(CreateStreamOnHGlobal(hMem, TRUE, &pStream))) {
    GlobalFree(hMem);
    return false;
  }

  bool printed = false;
  {
    std::unique_ptr<Gdiplus::Bitmap> img(Gdiplus::Bitmap::FromStream(pStream));
    if (img && img->GetLastStatus() == Gdiplus::Ok && img->GetWidth() > 0 && img->GetHeight() > 0) {
      HDC hdc = CreateDCW(L"WINSPOOL", printerName.c_str(), nullptr, nullptr);
      if (hdc) {
        DOCINFOW di = {};
        di.cbSize = sizeof(DOCINFOW);
        di.lpszDocName = L"AMH Receipt";
        if (StartDocW(hdc, &di) > 0) {
          if (StartPage(hdc) > 0) {
            int dpiX = std::max(72, GetDeviceCaps(hdc, LOGPIXELSX));
            int dpiY = std::max(72, GetDeviceCaps(hdc, LOGPIXELSY));
            int pagePxW = std::max(100, GetDeviceCaps(hdc, HORZRES));

            float targetWidthInches = IsThermalPrinterName(printerName)
              ? (paperWidthMm <= 58 ? 1.85f : 2.80f)
              : 3.15f;
            int targetPxW = std::min(pagePxW - 12, std::max(180, static_cast<int>(std::round(targetWidthInches * dpiX))));
            float scale = static_cast<float>(targetPxW) / static_cast<float>(img->GetWidth());
            int targetPxH = std::max(60, static_cast<int>(std::round(img->GetHeight() * scale * (static_cast<float>(dpiY) / static_cast<float>(dpiX)))));
            int drawX = std::max(0, (pagePxW - targetPxW) / 2);

            Gdiplus::Graphics g(hdc);
            g.SetInterpolationMode(Gdiplus::InterpolationModeHighQualityBicubic);
            g.DrawImage(img.get(), drawX, 8, targetPxW, targetPxH);
            printed = true;
            EndPage(hdc);
          }
          EndDoc(hdc);
        }
        DeleteDC(hdc);
      }
    }
  }
  pStream->Release();
  return printed;
}

std::vector<unsigned char> Base64Decode(const std::string& input) {
  static const int T[256] = {
    -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
    -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
    -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,62,-1,-1,-1,63,
    52,53,54,55,56,57,58,59,60,61,-1,-1,-1,-1,-1,-1,
    -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9,10,11,12,13,14,
    15,16,17,18,19,20,21,22,23,24,25,-1,-1,-1,-1,-1,
    -1,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,
    41,42,43,44,45,46,47,48,49,50,51,-1,-1,-1,-1,-1,
    -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
    -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
    -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
    -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
    -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
    -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
    -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
    -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1
  };
  std::vector<unsigned char> out;
  out.reserve(input.size() * 3 / 4);
  int val = 0, valb = -8;
  for (unsigned char c : input) {
    int d = T[c];
    if (d == -1) continue;
    val = (val << 6) + d;
    valb += 6;
    if (valb >= 0) {
      out.push_back(static_cast<unsigned char>((val >> valb) & 0xFF));
      valb -= 8;
    }
  }
  return out;
}

std::string EscapeJsonString(const std::string& s) {
  std::string out;
  out.reserve(s.size() + 8);
  for (unsigned char c : s) {
    switch (c) {
      case '\\': out += "\\\\"; break;
      case '"': out += "\\\""; break;
      case '\r': break;
      case '\n': out += "\\n"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c >= 0x20) out.push_back(static_cast<char>(c));
        break;
    }
  }
  return out;
}

std::string BuildPrintersJsonArray(const std::vector<std::string>& printers) {
  std::ostringstream os;
  os << '[';
  for (size_t i = 0; i < printers.size(); ++i) {
    if (i > 0) os << ',';
    os << '"' << EscapeJsonString(printers[i]) << '"';
  }
  os << ']';
  return os.str();
}

} // namespace amh
