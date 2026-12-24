@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
title AMH Accounting C++ Desktop Builder (v2.35.0)

echo ========================================================
echo   بناء برنامج AMH للمحاسبة بلغة C++ الأصلية (Win32 + WebView2)
echo ========================================================

set "SRC_DIR=%~dp0"
set "OUT_DIR=%SRC_DIR%build_out"
if not exist "%OUT_DIR%" mkdir "%OUT_DIR%"

REM 1. Prefer CMake + MSVC / Ninja / MinGW
where cmake >nul 2>nul
if %ERRORLEVEL%==0 (
  echo [1/3] Compiling via CMake...
  cmake -S "%SRC_DIR%" -B "%SRC_DIR%build_cmake" -DCMAKE_BUILD_TYPE=Release
  if %ERRORLEVEL%==0 (
    cmake --build "%SRC_DIR%build_cmake" --config Release
    if exist "%SRC_DIR%build_cmake\Release\AMH-Accounting.exe" copy /Y "%SRC_DIR%build_cmake\Release\AMH-Accounting.exe" "%OUT_DIR%\AMH-Accounting.exe" >nul
    if exist "%SRC_DIR%build_cmake\AMH-Accounting.exe" copy /Y "%SRC_DIR%build_cmake\AMH-Accounting.exe" "%OUT_DIR%\AMH-Accounting.exe" >nul
  )
)

REM 2. Fallback to direct g++ (MinGW-w64) if CMake didn't emit binary
if not exist "%OUT_DIR%\AMH-Accounting.exe" (
  where g++ >nul 2>nul
  if %ERRORLEVEL%==0 (
    echo [1/3] Compiling via MinGW g++...
    windres "%SRC_DIR%src\resources.rc" -O coff -o "%OUT_DIR%\resources.res"
    g++ -std=c++17 -O2 -municode -mwindows -DUNICODE -D_UNICODE -DWIN32_LEAN_AND_MEAN -DNOMINMAX ^
      -I"%SRC_DIR%src" ^
      "%SRC_DIR%src\main.cpp" "%SRC_DIR%src\local_server.cpp" "%SRC_DIR%src\win_printer.cpp" "%OUT_DIR%\resources.res" ^
      -o "%OUT_DIR%\AMH-Accounting.exe" ^
      -static -static-libgcc -static-libstdc++ ^
      -lws2_32 -lwinhttp -lwinspool -lgdiplus -lgdi32 -luser32 -lole32 -loleaut32 -lshlwapi -lshell32 -ladvapi32
  )
)

if not exist "%OUT_DIR%\AMH-Accounting.exe" (
  echo [ERROR] لم يتم العثور على CMake/Visual Studio أو MinGW g++.
  echo         ثبّت Visual Studio Desktop C++ أو MSYS2 MinGW-w64 ثم أعد تشغيل build_cpp.bat.
  pause
  exit /b 1
)

echo [2/3] Bundling embedded Web UI assets (app/)...
if exist "%SRC_DIR%app\index.html" (
  xcopy /E /I /Y "%SRC_DIR%app" "%OUT_DIR%\app" >nul
) else if exist "%SRC_DIR%..\dist\index.html" (
  xcopy /E /I /Y "%SRC_DIR%..\dist" "%OUT_DIR%\app" >nul
)

REM Copy WebView2Loader.dll if Edge/WebView2 loader is present on system
for %%P in (
  "%SRC_DIR%WebView2Loader.dll"
  "%ProgramFiles(x86)%\Microsoft\EdgeWebView\Application"
  "%LocalAppData%\Programs\AMH-Accounting\WebView2Loader.dll"
) do (
  if exist "%%~P" if not exist "%OUT_DIR%\WebView2Loader.dll" copy /Y "%%~P" "%OUT_DIR%\" >nul 2>nul
)

echo [3/3] Completed! Output binary:
echo       %OUT_DIR%\AMH-Accounting.exe
start "" "%OUT_DIR%\AMH-Accounting.exe"
exit /b 0
