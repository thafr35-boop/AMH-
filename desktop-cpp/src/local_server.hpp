#pragma once
#include <atomic>
#include <mutex>
#include <string>
#include <thread>
#include <unordered_map>
#include <vector>
#include <winsock2.h>

namespace amh {

class LocalHttpServer {
public:
  LocalHttpServer(
    std::wstring appDir,
    std::wstring dataDir,
    std::wstring downloadsDir,
    std::string cloudOrigin,
    std::wstring configPath,
    int port = 45731
  );
  ~LocalHttpServer();

  bool Start();
  void Stop();
  bool IsRunning() const { return running_.load(); }
  int Port() const { return port_; }
  std::string CloudOrigin() const;

private:
  void AcceptLoop(SOCKET listenSock);
  void HandleClient(SOCKET clientSock);
  void ProxyApiRequest(
    SOCKET clientSock,
    const std::string& method,
    const std::string& rawTarget,
    const std::string& headersBlock,
    const std::string& body
  );

  std::wstring appDir_;
  std::wstring dataDir_;
  std::wstring backupsDir_;
  std::wstring dbFilePath_;
  std::wstring downloadsDir_;
  std::wstring configPath_;
  int port_;

  mutable std::mutex cloudMutex_;
  std::string cloudOrigin_;

  mutable std::mutex dbMutex_;
  long long lastDailyBackupMs_ = 0;

  struct LocalAuthBridgeEntry {
    std::string pollSecret;
    long long expiresAtMs = 0;
    bool ready = false;
    std::string idToken;
    std::string accessToken;
    std::string email;
  };
  mutable std::mutex authBridgeMutex_;
  std::unordered_map<std::string, LocalAuthBridgeEntry> authBridgeSessions_;

  std::atomic<bool> running_{false};
  std::atomic<bool> wsaReady_{false};
  SOCKET sockV4_ = INVALID_SOCKET;
  SOCKET sockV6_ = INVALID_SOCKET;
  std::thread threadV4_;
  std::thread threadV6_;
};

} // namespace amh
