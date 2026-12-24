#pragma once
#include <string>
#include <vector>

namespace amh {

struct PrintResult {
  bool ok = false;
  bool hasPhysicalPrinter = false;
  std::string printer;
  std::string method;
  std::vector<std::string> printers;
};

bool IsVirtualPrinterName(const std::wstring& name);
bool IsThermalPrinterName(const std::wstring& name);
bool IsOfficeGdiPrinterName(const std::wstring& name);

std::vector<std::string> GetPhysicalPrintersUtf8();
std::wstring ResolvePhysicalPrinterW(const std::string& requestedUtf8);

bool SendRawEscPos(const std::wstring& printerName, const std::vector<unsigned char>& rawBytes, std::string& outMethod);
bool SendGdiPngImage(const std::wstring& printerName, const std::vector<unsigned char>& pngBytes, int paperWidthMm);

std::vector<unsigned char> Base64Decode(const std::string& input);
std::string EscapeJsonString(const std::string& s);
std::string BuildPrintersJsonArray(const std::vector<std::string>& printers);

} // namespace amh
